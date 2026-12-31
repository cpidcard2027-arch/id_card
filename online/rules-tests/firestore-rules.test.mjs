import {test,before,after,beforeEach} from 'node:test'
import {readFile} from 'node:fs/promises'
import {initializeTestEnvironment,assertSucceeds,assertFails} from '@firebase/rules-unit-testing'
import {collection,doc,getDoc,getDocs,query,where,setDoc,updateDoc,writeBatch,serverTimestamp,Timestamp} from 'firebase/firestore'

const host=process.env.FIRESTORE_EMULATOR_HOST
if (!host || !/^127\.0\.0\.1:8088$/.test(host)) throw Error('This test must run only against the local Firestore emulator on port 8088.')
const projectId='demo-rajeshid-rules'
const A='SCH-AAAAAAAA',B='SCH-BBBBBBBB',C='SCH-CCCCCCCC'
const IDA='00000000-0000-4000-8000-000000000001', IDB='00000000-0000-4000-8000-000000000002'
const KA='a'.repeat(64),KB='b'.repeat(64)
const image=Buffer.alloc(520,3);image[0]=255;image[1]=216;image[518]=255;image[519]=217
const photo='data:image/jpeg;base64,'+image.toString('base64')
const details={fullName:'Sample Student',dob:'2014-07-12',admission:'001',year:'',grade:'Class 5',degree:'',section:'',roll:'',gender:'',blood:'',father:'',mother:'',guardian:'',mobile:'',alternate:'',address:''}
const fixed=Timestamp.fromDate(new Date('2026-01-01T00:00:00Z'))
const record=(schoolId,key,status='Pending')=>({schoolId,details,photo,status,version:1,key,createdAt:fixed,updatedAt:fixed})
let env
before(async()=>{env=await initializeTestEnvironment({projectId,firestore:{host:'127.0.0.1',port:8088,rules:await readFile(new URL('../firestore.rules',import.meta.url),'utf8')}})})
after(async()=>{await env?.cleanup()})
beforeEach(async()=>{
  await env.clearFirestore()
  await env.withSecurityRulesDisabled(async context=>{
    const db=context.firestore()
    await setDoc(doc(db,'previewSchools',A),{name:'School A',city:'Test City',active:true})
    await setDoc(doc(db,'previewSchools',B),{name:'School B',city:'Test City',active:true})
    await setDoc(doc(db,'previewAssignments',A),{email:'principal-a@example.test'})
    await setDoc(doc(db,'previewAssignments',B),{email:'principal-b@example.test'})
    await setDoc(doc(db,'previewStudents',IDA),record(A,KA))
    await setDoc(doc(db,'previewStudents',IDB),record(B,KB,'Approved'))
    await setDoc(doc(db,'previewKeys',KA),{studentId:IDA})
    await setDoc(doc(db,'previewKeys',KB),{studentId:IDB})
  })
})
const principalA=()=>env.authenticatedContext('principal-a',{email:'principal-a@example.test',email_verified:true}).firestore()
const owner=()=>env.authenticatedContext('owner',{email:'cpidcard2027@gmail.com',email_verified:true}).firestore()

test('Public access reveals active school choices but not students or duplicate keys',async()=>{
  const db=env.unauthenticatedContext().firestore()
  await assertSucceeds(getDoc(doc(db,'previewSchools',A)))
  await assertFails(getDoc(doc(db,'previewStudents',IDA)))
  await assertFails(getDocs(collection(db,'previewStudents')))
  await assertFails(updateDoc(doc(db,'previewStudents',IDA),{status:'Approved',version:2,updatedAt:serverTimestamp()}))
  await assertFails(getDoc(doc(db,'previewKeys',KA)))
  await assertFails(getDoc(doc(db,'unrelated','record')))
})

test('Principals can read their school only and need a verified email',async()=>{
  const db=principalA()
  await assertSucceeds(getDoc(doc(db,'previewStudents',IDA)))
  await assertFails(getDoc(doc(db,'previewStudents',IDB)))
  await assertFails(getDoc(doc(db,'previewAssignments',B)))
  await assertSucceeds(getDocs(query(collection(db,'previewStudents'),where('schoolId','==',A),where('status','in',['Pending','Approved']))))
  await assertFails(getDocs(query(collection(db,'previewStudents'),where('schoolId','==',B),where('status','in',['Pending','Approved']))))
  const unverified=env.authenticatedContext('principal-a',{email:'principal-a@example.test',email_verified:false}).firestore()
  await assertFails(getDoc(doc(unverified,'previewStudents',IDA)))
})

test('Only the verified owner can manage schools and see approved records',async()=>{
  const db=owner(), principal=principalA()
  await assertFails(getDoc(doc(db,'previewStudents',IDA)))
  await assertSucceeds(getDoc(doc(db,'previewStudents',IDB)))
  const batch=writeBatch(db)
  batch.set(doc(db,'previewSchools',C),{name:'School C',city:'Test City',active:true})
  batch.set(doc(db,'previewAssignments',C),{email:'principal-c@example.test'})
  await assertSucceeds(batch.commit())
  await assertFails(setDoc(doc(principal,'previewSchools','SCH-DDDDDDDD'),{name:'Other',city:'Test',active:true}))
  await assertFails(setDoc(doc(principal,'previewAssignments',A),{email:'intruder@example.test'}))
  const unverified=env.authenticatedContext('owner',{email:'cpidcard2027@gmail.com',email_verified:false}).firestore()
  await assertFails(getDoc(doc(unverified,'previewStudents',IDB)))
})

test('A public registration must create its linked key atomically and cannot overwrite a key',async()=>{
  const db=env.unauthenticatedContext().firestore(), id='00000000-0000-4000-8000-000000000003',key='c'.repeat(64)
  const newRecord={schoolId:A,details:{...details,admission:'003'},photo,status:'Pending',version:1,key,createdAt:serverTimestamp(),updatedAt:serverTimestamp()}
  await assertFails(setDoc(doc(db,'previewStudents',id),newRecord))
  const batch=writeBatch(db)
  batch.set(doc(db,'previewKeys',key),{studentId:id})
  batch.set(doc(db,'previewStudents',id),newRecord)
  await assertSucceeds(batch.commit())
  const duplicate=writeBatch(db), second='00000000-0000-4000-8000-000000000004'
  duplicate.set(doc(db,'previewKeys',key),{studentId:second})
  duplicate.set(doc(db,'previewStudents',second),newRecord)
  await assertFails(duplicate.commit())
})

test('Approval, stale updates, deletion and owner recovery follow the permitted transitions',async()=>{
  const db=principalA(), own=owner(), student=doc(db,'previewStudents',IDA)
  await assertSucceeds(updateDoc(student,{status:'Approved',version:2,updatedAt:serverTimestamp()}))
  await assertFails(updateDoc(student,{status:'Deleted',version:2,updatedAt:serverTimestamp()}))
  await assertFails(updateDoc(student,{schoolId:B,version:3,updatedAt:serverTimestamp()}))
  const remove=writeBatch(db)
  remove.delete(doc(db,'previewKeys',KA))
  remove.update(student,{status:'Deleted',version:3,updatedAt:serverTimestamp()})
  await assertSucceeds(remove.commit())
  await assertFails(getDoc(student))
  await assertSucceeds(getDoc(doc(own,'previewStudents',IDA)))
  const tamper=writeBatch(own)
  tamper.set(doc(own,'previewKeys',KA),{studentId:IDA})
  tamper.update(doc(own,'previewStudents',IDA),{status:'Pending',version:4,updatedAt:serverTimestamp(),'details.fullName':'Changed during restore'})
  await assertFails(tamper.commit())
  const restore=writeBatch(own)
  restore.set(doc(own,'previewKeys',KA),{studentId:IDA})
  restore.update(doc(own,'previewStudents',IDA),{status:'Pending',version:4,updatedAt:serverTimestamp()})
  await assertSucceeds(restore.commit())
  await assertSucceeds(getDoc(student))
})

test('Updates cannot add fields, oversize data or change the school',async()=>{
  const db=principalA(), student=doc(db,'previewStudents',IDA)
  await assertFails(updateDoc(student,{'details.fullName':'x'.repeat(101),version:2,updatedAt:serverTimestamp()}))
  await assertFails(updateDoc(student,{extra:'unexpected',version:2,updatedAt:serverTimestamp()}))
  await assertFails(updateDoc(student,{schoolId:B,version:2,updatedAt:serverTimestamp()}))
  await assertFails(updateDoc(student,{photo:'data:image/jpeg;base64," onerror="alert(1)',version:2,updatedAt:serverTimestamp()}))
})

import {test} from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import {readFile} from 'node:fs/promises'
import {registrationPath,principalPath,registrationContext} from '../online/public/school-links.js'
import {cleanDetails,duplicateKey} from '../online/public/domain.js'

// This tests the app adapter against an in-memory Firebase substitute. It does
// not replace testing the actual deployed Firestore Security Rules.
const appSource=await readFile(new URL('../online/public/cloud.js',import.meta.url),'utf8')
const domainSource=await readFile(new URL('../online/public/domain.js',import.meta.url),'utf8')
const fieldsSource=await readFile(new URL('../online/public/fields.js',import.meta.url),'utf8')
const ownerEmail='cpidcard2027@gmail.com'
const denied=()=>Object.assign(Error('permission denied'),{code:'permission-denied'})
const requiredDetails={grade:'Class 5',gender:'Male',father:'Sample parent',mobile:'0000000000',address:'Sample address'}

async function client(store, pathname) {
  const auth={currentUser:null,authStateReady:async()=>{}}
  const location={origin:'https://example.test',pathname}
  const isOwner=()=>auth.currentUser?.email===ownerEmail && auth.currentUser.emailVerified
  const principalFor=id=>{
    const a=store.get('previewAssignments/'+id),s=store.get('previewSchools/'+id)
    return !!auth.currentUser?.emailVerified && a?.email===auth.currentUser.email && s?.active===true
  }
  const canSeeStudent=data=>isOwner()&&['Approved','Deleted'].includes(data.status) ||
    principalFor(data.schoolId)&&['Pending','Approved'].includes(data.status)
  const collection=(_db,name)=>({name})
  const doc=(col,id)=>({name:col.name,id,path:col.name+'/'+id})
  const where=(field,op,value)=>({field,op,value})
  const limit=n=>({limit:n})
  const query=(col,...conditions)=>({...col,conditions})
  const snap=(ref,data)=>({id:ref.id,exists:()=>data!==undefined,data:()=>data})
  const getDoc=async ref=>{
    const data=store.get(ref.path)
    if(ref.name==='previewSchools' && data && !data.active && !isOwner()) throw denied()
    if(ref.name==='previewAssignments' && !isOwner() && data?.email!==auth.currentUser?.email) throw denied()
    if(ref.name==='previewStudents' && data && !canSeeStudent(data)) throw denied()
    if(ref.name==='previewKeys') throw denied()
    return snap(ref,data)
  }
  const getDocs=async ref=>{
    if(ref.name==='previewAssignments'&&!isOwner()) throw denied()
    const conditions=ref.conditions||[]
    if(ref.name==='previewStudents'&&!isOwner()) {
      const scoped=conditions.find(c=>c.field==='schoolId'&&c.op==='==')
      if(!scoped||!principalFor(scoped.value)) throw denied()
    }
    let rows=[...store.entries()].filter(([path])=>path.startsWith(ref.name+'/')).map(([path,data])=>({id:path.slice(ref.name.length+1),data}))
    for(const c of conditions) {
      if(c.field) rows=rows.filter(r=>c.op==='==' ? r.data[c.field]===c.value : c.op==='in'&&c.value.includes(r.data[c.field]))
      if(c.limit) rows=rows.slice(0,c.limit)
    }
    if(ref.name==='previewSchools'&&!isOwner()&&rows.some(r=>!r.data.active)) throw denied()
    if(ref.name==='previewStudents'&&rows.some(r=>!canSeeStudent(r.data))) throw denied()
    return {docs:rows.map(r=>snap({id:r.id},r.data))}
  }
  const writeBatch=()=>{
    const ops=[]
    return {
      set:(ref,data)=>ops.push({type:'set',ref,data}),
      update:(ref,data)=>ops.push({type:'update',ref,data}),
      delete:ref=>ops.push({type:'delete',ref}),
      commit:async()=>{
        const next=new Map(store)
        for(const op of ops) {
          const old=store.get(op.ref.path)
          if(['previewSchools','previewAssignments'].includes(op.ref.name)&&!isOwner()) throw denied()
          if(op.ref.name==='previewKeys'&&op.type==='set'&&old) throw denied()
          if(op.ref.name==='previewStudents'&&op.type==='update') {
            if(!old || !(principalFor(old.schoolId)||isOwner()&&old.status==='Deleted') || op.data.version!==old.version+1) throw denied()
          }
          if(op.type==='delete') next.delete(op.ref.path)
          else next.set(op.ref.path,op.type==='update'?{...next.get(op.ref.path),...op.data}:op.data)
        }
        store.clear();for(const [key,value] of next) store.set(key,value)
      }
    }
  }
  const mockApp={initializeApp:()=>({})}
  const mockAuth={
    getAuth:()=>auth,browserSessionPersistence:{},setPersistence:async()=>{},
    signInWithEmailAndPassword:async(_auth,email)=>{auth.currentUser={email,emailVerified:true};return {user:auth.currentUser}},
    createUserWithEmailAndPassword:async(_auth,email)=>{auth.currentUser={email,emailVerified:false};return {user:auth.currentUser}},
    sendEmailVerification:async()=>{},sendPasswordResetEmail:async()=>{},signOut:async()=>{auth.currentUser=null}
  }
  let clock=0
  const mockDb={getFirestore:()=>({}),collection,doc,getDoc,getDocs,query,where,limit,writeBatch,
    serverTimestamp:()=>({toMillis:()=>++clock})}
  const context=vm.createContext({URL,TextEncoder,Uint8Array,crypto,atob,location,console})
  function synthetic(values,id){return new vm.SyntheticModule(Object.keys(values),function(){for(const [key,value] of Object.entries(values))this.setExport(key,value)},{context,identifier:id})}
  const modules={
    app:synthetic(mockApp,'firebase-app'),auth:synthetic(mockAuth,'firebase-auth'),db:synthetic(mockDb,'firebase-firestore'),
    fields:new vm.SourceTextModule(fieldsSource,{context,identifier:'fields.js'}),
    domain:new vm.SourceTextModule(domainSource,{context,identifier:'domain.js'})
  }
  const module=new vm.SourceTextModule(appSource,{context,identifier:'cloud.js'})
  await module.link(spec=>spec.endsWith('firebase-app.js')?modules.app:spec.endsWith('firebase-auth.js')?modules.auth:
    spec.endsWith('firebase-firestore.js')?modules.db:spec==='./domain.js'?modules.domain:modules.fields)
  await module.evaluate()
  return {api:module.namespace.api,location}
}

test('Shared preview workflow supports school-scoped review and owner recovery',async()=>{
  const store=new Map(), owner=await client(store,'/owner')
  await owner.api('login',{id:'owner',email:ownerEmail,password:'test-password'})
  const created=await owner.api('manage',{action:'create',name:'Fictional School',city:'Test City',email:'principal@example.test'})
  assert.match(created.id,/^SCH-[A-F0-9]{8}$/)
  const parent=await client(store,'/')
  assert.equal((await parent.api('schools')).length,1)
  const photo=Buffer.alloc(520,4);photo[0]=255;photo[1]=216;photo[518]=255;photo[519]=217
  const data={schoolId:created.id,requestId:crypto.randomUUID(),details:{...requiredDetails,fullName:'Fictional Student',dob:'2014-07-12',admission:'001'},photo:'data:image/jpeg;base64,'+photo.toString('base64')}
  for(const field of ['grade','gender','father','mobile','address']) {
    const missing={...data,requestId:crypto.randomUUID(),details:{...data.details,[field]:''}}
    await assert.rejects(parent.api('register',missing))
    assert.equal(store.has('previewStudents/'+missing.requestId),false)
  }
  await parent.api('register',data)
  await assert.rejects(parent.api('register',{...data,requestId:crypto.randomUUID()}),/matching student/)
  await assert.rejects(parent.api('records?view=list'),/sign in/)
  const outsider=await client(store,'/principal/'+created.id)
  await assert.rejects(outsider.api('login',{id:created.id,email:'other@example.test',password:'test-password'}))
  const principal=await client(store,'/principal/'+created.id)
  await principal.api('login',{id:created.id,email:'principal@example.test',password:'test-password'})
  const pending=(await principal.api('records?view=list')).students
  assert.equal(pending.length,1);assert.equal(pending[0].status,'Pending')
  assert.equal((await owner.api('records?view=list')).students.length,0)
  await principal.api('record/'+pending[0].id,{action:'approve',version:1})
  assert.equal((await owner.api('records?view=list')).students[0].status,'Approved')
  await assert.rejects(principal.api('record/'+pending[0].id,{action:'delete',version:1}),/changed/)
  await principal.api('record/'+pending[0].id,{action:'delete',version:2})
  assert.equal((await owner.api('records?view=deleted')).students[0].status,'Deleted')
  await owner.api('record/'+pending[0].id,{action:'restore',version:3})
  assert.equal((await principal.api('records?view=list')).students[0].status,'Pending')
  await owner.api('manage',{action:'toggle',id:created.id})
  await assert.rejects(principal.api('records?view=list'),/denied/)
})

test('Older records with incomplete new fields remain available to principals',async()=>{
  const store=new Map(),owner=await client(store,'/owner')
  await owner.api('login',{id:'owner',email:ownerEmail,password:'test-password'})
  const school=await owner.api('manage',{action:'create',name:'Legacy Test School',city:'Test City',email:'principal@example.test'})
  const details=cleanDetails({fullName:'Older Sample Student',dob:'2014-07-12',admission:'005'})
  const key=await duplicateKey(details),id=crypto.randomUUID()
  const image=Buffer.alloc(520,4);image[0]=255;image[1]=216;image[518]=255;image[519]=217
  store.set('previewKeys/'+key,{studentId:id})
  store.set('previewStudents/'+id,{schoolId:school.id,details,photo:'data:image/jpeg;base64,'+image.toString('base64'),status:'Pending',version:1,key})
  const principal=await client(store,principalPath(school.id))
  await principal.api('login',{id:school.id,email:'principal@example.test',password:'test-password'})
  assert.equal((await principal.api('records?view=list')).students[0].id,id)
  await principal.api('record/'+id,{action:'approve',version:1})
  assert.equal((await owner.api('records?view=list')).students[0].status,'Approved')
})

test('School links send registrations to the matching principal for approval',async()=>{
  const store=new Map(),owner=await client(store,'/owner')
  await owner.api('login',{id:'owner',email:ownerEmail,password:'test-password'})
  const schoolA=await owner.api('manage',{action:'create',name:'Fictional School A',city:'Test City',email:'a@example.test'})
  const schoolB=await owner.api('manage',{action:'create',name:'Fictional School B',city:'Test City',email:'b@example.test'})
  const parentA=await client(store,registrationPath(schoolA.id))
  const parentB=await client(store,registrationPath(schoolB.id))
  const available=await parentA.api('schools')
  const schoolForA=registrationContext(parentA.location.pathname,available).school
  const schoolForB=registrationContext(parentB.location.pathname,available).school
  assert.equal(schoolForA.id,schoolA.id);assert.equal(schoolForB.id,schoolB.id)
  const image=Buffer.alloc(520,4);image[0]=255;image[1]=216;image[518]=255;image[519]=217
  const photo='data:image/jpeg;base64,'+image.toString('base64')
  const recordA={schoolId:schoolForA.id,requestId:crypto.randomUUID(),details:{...requiredDetails,fullName:'Fictional Student A',dob:'2014-07-12',admission:'101'},photo}
  const recordB={schoolId:schoolForB.id,requestId:crypto.randomUUID(),details:{...requiredDetails,fullName:'Fictional Student B',dob:'2014-07-12',admission:'102'},photo}
  await parentA.api('register',recordA);await parentB.api('register',recordB)
  const principalA=await client(store,principalPath(schoolA.id)),principalB=await client(store,principalPath(schoolB.id))
  await principalA.api('login',{id:schoolA.id,email:'a@example.test',password:'test-password'})
  await principalB.api('login',{id:schoolB.id,email:'b@example.test',password:'test-password'})
  assert.deepEqual((await principalA.api('records?view=list')).students.map(s=>s.id),[recordA.requestId])
  assert.deepEqual((await principalB.api('records?view=list')).students.map(s=>s.id),[recordB.requestId])
  await assert.rejects(principalA.api('record/'+recordB.requestId,{action:'approve',version:1}),/denied/i)
  await principalA.api('record/'+recordA.requestId,{action:'approve',version:1})
  assert.deepEqual((await owner.api('records?view=list')).students.map(s=>s.id),[recordA.requestId])
  assert.equal((await principalB.api('records?view=list')).students[0].status,'Pending')
})

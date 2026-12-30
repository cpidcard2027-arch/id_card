import {test,before,after} from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {mkdtempSync,readFileSync,rmSync,rmdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import jpeg from '../vendor/jpeg-js/index.js'
import JSZip from '../vendor/jszip/jszip.cjs'
import {manifest,workbookName} from '../api/printing.ts'

const scratch=mkdtempSync(join(tmpdir(),'rajeshid-test-'))
const image=jpeg.encode({width:600,height:800,data:Buffer.alloc(600*800*4,223)},85).data
const photo='data:image/jpeg;base64,'+image.toString('base64')
const details={fullName:'ಆಕಾಶ ನರೋಣಿ',dob:'2014-07-12',admission:'001',roll:'007',grade:'Class 5'}
const registration=(student=details,schoolId='SCH-A')=>({requestId:crypto.randomUUID(),details:student,schoolId,photo})
let server,base
before(async()=>{
  process.env.RAJESHID_TEST='1'
  process.env.RAJESHID_TEST_DIR=scratch
  process.env.RAJESHID_PORT='0'
  server=(await import('../api/server.ts')).server
  if(!server.listening)await once(server,'listening')
  base='http://127.0.0.1:'+server.address().port
})
after(async()=>{
  if(server?.listening)await new Promise(resolve=>server.close(resolve))
  for(const name of ['Local_staff_codes.txt','demo.sqlite','demo.sqlite-wal','demo.sqlite-shm']){
    rmSync(join(scratch,name),{force:true})
  }
  rmdirSync(scratch)
})
async function request(path,cookie='',data,expected=200){
  const headers={'Content-Type':'application/json',origin:base,cookie}
  const r=await fetch(base+'/api/'+path,{method:data?'POST':'GET',headers,body:data?JSON.stringify(data):undefined})
  assert.equal(r.status,expected,path+' returned '+r.status)
  return r
}
async function login(id){
  const lines=readFileSync(join(scratch,'Local_staff_codes.txt'),'utf8').split(/\r?\n/)
  const pin=lines.find(line=>line.startsWith(id==='owner'?'Owner PIN':id+' ')).match(/(\d{6})\s*$/)[1]
  const res=await request('login','',{id,pin})
  return res.headers.get('set-cookie').split(';')[0]
}
async function rows(token,suffix=''){
  return (await (await request('records'+suffix,token)).json()).students
}
const archive=async r=>JSZip.loadAsync(await r.arrayBuffer(),{checkCRC32:true})
const sheet=async zip=>zip.file('xl/worksheets/sheet1.xml').async('string')

test('Registration validates school, degree, date, photo and required fields',async()=>{
  const schools=await (await request('schools')).json()
  assert.deepEqual(schools.map(s=>s.id),['SCH-A','SCH-B'])
  assert.ok(schools.every(s=>!('pin' in s)))
  await request('records','',null,401)
  await request('login','',{id:'owner',pin:'000000'},401)
  for(const patch of [{schoolId:'other'},{photo:'not a JPEG'},{details:{}},
      {details:{...details,dob:'2015-02-30'}},{details:{...details,grade:'Other Graduate Degree'}}]){
    await request('register','',{...registration(),...patch},422)
  }
  const wrongOrigin=await fetch(base+'/api/register',{method:'POST',headers:{origin:'https://example.org','Content-Type':'application/json'},body:JSON.stringify(registration())})
  assert.equal(wrongOrigin.status,403)
  assert.equal((await fetch(base+'/Local_staff_codes.txt')).status,404)
})

test('Only one overlapping registration succeeds, and an exact retry is safe',async()=>{
  const first=registration({...details,fullName:'  ಆಕಾಶ   ನರೋಣಿ  '})
  const second=registration(details,'SCH-B')
  const results=await Promise.all([first,second].map(data=>fetch(base+'/api/register',{
    method:'POST',headers:{origin:base,'Content-Type':'application/json'},body:JSON.stringify(data)
  })))
  assert.deepEqual(results.map(r=>r.status).sort(),[201,409])
  const winner=results[0].status===201?first:second
  await request('register','',winner)
  await request('register','',{...winner,details:{...details,roll:'123'}},409)
  const school=await login(winner.schoolId)
  const [student]=await rows(school)
  assert.equal(student.fullName,details.fullName)
  await request('record/'+student.id,school,{action:'delete',version:student.version})
})

test('A principal can only review their school. Owners see approved students in production files',async()=>{
  const a=await login('SCH-A'),b=await login('SCH-B'),owner=await login('owner')
  await request('register','',registration(),201)
  const [item]=await rows(a)
  const record='record/'+item.id,picture='photo/'+item.id
  assert.equal(item.status,'Pending')
  assert.deepEqual(await rows(b),[])
  assert.deepEqual(await rows(owner),[])
  await request(picture,'',null,401)
  await request(picture,b,null,404)
  await request(picture,owner,null,404)
  await request(record,b,{action:'approve',version:1},404)
  await request(record,owner,{action:'approve',version:1},403)
  await request('export?type=zip',a,null,403)
  await request('export?type=xlsx',owner,null,409)
  assert.deepEqual(Buffer.from(await (await request(picture,a)).arrayBuffer()),image)
  await request(record,a,{action:'approve',version:1,details:{...details,roll:'005',father:'=1+1'}})
  await request(record,a,{action:'delete',version:1},409)
  await request(picture+'?v=1',a,null,404)
  assert.equal((await rows(owner))[0].roll,'005')
  await request('export?type=zip&school=SCH-B',owner,null,409)
  const zip=await archive(await request('export?type=zip&school=SCH-A',owner))
  const name='Photos/SCH-A/'+details.fullName+'.jpg'
  assert.deepEqual(await zip.file(name).async('nodebuffer'),image)
  const xml=await sheet(await JSZip.loadAsync(await zip.file(workbookName).async('nodebuffer')))
  assert.ok(xml.includes(name)&&xml.includes('>005<')&&xml.includes('>001<'))
  assert.ok(xml.includes('>=1+1<')&&!xml.includes('<f>'))
  assert.equal(xml,await sheet(await archive(await request('export?type=xlsx',owner))))
  await request(record,a,{action:'unapprove',version:2})
  await request('export?type=zip',owner,null,409)
  await request('export?type=photo&id='+item.id,owner,null,409)
  assert.deepEqual(await rows(owner),[])
  await request(record,a,{action:'delete',version:3})
  await request(picture,a,null,404)
  await request('recovery-photo/'+item.id,a,null,404)
  await request('recovery-photo/'+item.id,owner)
  await request(record,a,{action:'restore',version:4},403)
  assert.ok((await rows(owner,'?view=deleted')).some(r=>r.id===item.id))
  await request(record,owner,{action:'restore',version:4})
  assert.equal((await rows(a))[0].status,'Pending')
  await request(record,a,{action:'delete',version:5})
  await request('register','',registration(),201)
  await request(record,owner,{action:'restore',version:6},409)
  assert.equal((await rows(a)).length,1)
  const [duplicate]=await rows(a)
  await request('record/'+duplicate.id,a,{action:'delete',version:duplicate.version})
})

test('Thirty records in two schools produce fifteen approved rows and fifteen distinct photo paths',async()=>{
  const a=await login('SCH-A'),b=await login('SCH-B'),owner=await login('owner')
  const batchName='ಸಮೀಕ್ಷೆ ಮಾದರಿ'
  for(let i=1;i<=30;i++){
    const data=registration({...details,admission:'B'+String(i).padStart(2,'0'),fullName:batchName},i<=15?'SCH-A':'SCH-B')
    await request('register','',data,201)
  }
  for(const token of [a,b]){
    const group=(await rows(token)).filter(r=>r.fullName===batchName)
    assert.equal(group.length,15)
    for(const r of group)if(Number(r.admission.slice(1))%2===0)await request('record/'+r.id,token,{action:'approve',version:r.version})
  }
  const zip=await archive(await request('export?type=zip',owner))
  const paths=Object.keys(zip.files).filter(p=>p.endsWith('.jpg'))
  const xml=await sheet(await JSZip.loadAsync(await zip.file(workbookName).async('nodebuffer')))
  assert.equal(paths.length,15)
  assert.equal(paths.filter(path=>path.startsWith('Photos/SCH-A/')).length,7)
  assert.equal((xml.match(/<row /g)||[]).length,16)
  assert.ok(paths.every(p=>xml.includes(p)))
  assert.ok(paths.some(p=>p.endsWith(' (2).jpg')))
  assert.ok(!xml.includes('>B01<')&&xml.includes('>B30<'))
  const approved=await rows(owner)
  assert.equal(approved.length,15)
  const r=approved[0]
  await request('record/'+r.id,r.schoolId==='SCH-A'?a:b,{action:'save',version:r.version,details:{...r,roll:'008'}})
  assert.equal((await rows(owner)).length,14)
  await request('export?type=photo&id='+r.id,owner,null,404)
})

test('Only the owner manages schools and deactivation revokes the old session',async()=>{
  const b=await login('SCH-B'),owner=await login('owner')
  const add={action:'create',name:'Sample Academy',city:'Test area'}
  await request('manage',b,add,403)
  const {id}=await (await request('manage',owner,add)).json()
  assert.ok(id.startsWith('SCH-'))
  await request('manage',owner,add,409)
  await request('manage',owner,{action:'toggle',id:'SCH-B'})
  await request('records',b,null,401)
  assert.ok(!(await (await request('schools')).json()).some(s=>s.id==='SCH-B'))
  await request('register','',registration({...details,admission:'T-99'},'SCH-B'),422)
  await request('logout',owner,{})
  await request('records',owner,null,401)
})

test('Photo names handle Windows reserved words, forbidden characters and case collisions',()=>{
  const paths=manifest(['CON','A/B','a\\b','../x'].map(fullName=>({fullName,schoolId:'SCH-A'}))).map(r=>r.path)
  assert.deepEqual(paths.slice(0,3),['Photos/SCH-A/_CON.jpg','Photos/SCH-A/A_B.jpg','Photos/SCH-A/a_b (2).jpg'])
  assert.ok(paths.every(p=>p.split('/').length===3))
})

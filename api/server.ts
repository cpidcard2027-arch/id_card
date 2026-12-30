import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { DatabaseSync } from 'node:sqlite'
import { randomBytes, randomInt, createHash } from 'node:crypto'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import jpeg from '../vendor/jpeg-js/index.js'
import { fields, normalizedName, validate, duplicateMessage, isOther } from '../shared/fields.js'
import { manifest, printFile } from './printing.ts'

const root=dirname(dirname(fileURLToPath(import.meta.url)))
const port=Number(process.env.RAJESHID_PORT||4836)
let host='127.0.0.1:'+port
let pageLoads=0
const test=process.env.RAJESHID_TEST==='1'
const folder=test?process.env.RAJESHID_TEST_DIR:join(root,'.local')
if(!folder)throw Error('Missing isolated test directory')
mkdirSync(folder,{recursive:true})
const db=new DatabaseSync(join(folder,'demo.sqlite'))
db.exec("PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=2000;")
db.exec([
  'CREATE TABLE IF NOT EXISTS schools(id TEXT PRIMARY KEY, name TEXT NOT NULL, city TEXT NOT NULL, active INTEGER DEFAULT 1)',
  "INSERT OR IGNORE INTO schools(id,name,city) VALUES ('SCH-A','Mallige Public School','Afzalpur'),('SCH-B','Nandi Valley School','Kalaburagi')",
  'CREATE TABLE IF NOT EXISTS students(id INTEGER PRIMARY KEY,school TEXT NOT NULL REFERENCES schools(id),details TEXT NOT NULL,photo BLOB NOT NULL,canon TEXT NOT NULL,dob TEXT NOT NULL,admission TEXT NOT NULL,status TEXT NOT NULL,version INTEGER NOT NULL DEFAULT 1,request TEXT UNIQUE NOT NULL,fingerprint TEXT NOT NULL,updated TEXT NOT NULL)',
  "CREATE UNIQUE INDEX IF NOT EXISTS active_identity ON students(canon,dob,admission) WHERE status IN ('Pending','Approved')",
  'CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY,actor TEXT,action TEXT,target TEXT,at TEXT)'
].join(';\n'))
const codes=new Map<string,string>()
function newCode(id:string){
  let code:string
  do{code=String(randomInt(100000,1000000))}while([...codes.values()].includes(code))
  codes.set(id,code)
}
const schools=()=>db.prepare('SELECT * FROM schools ORDER BY name').all()
const getSchool=(id:string)=>db.prepare('SELECT * FROM schools WHERE id=?').get(id)
newCode('owner')
for(const s of schools())newCode(String(s.id))
function saveCodes(){
  const lines=['RajeshID  /  LOCAL DEMO ONLY','Use fictional records only. PINs change on each server start.', '',
    'Owner PIN    '+codes.get('owner'),'',...schools().map(s=>s.id+'   '+s.name+'    '+codes.get(String(s.id))+(s.active?'':'   (inactive)'))]
  writeFileSync(join(test?folder!:root,'Local_staff_codes.txt'),lines.join('\r\n')+'\r\n',{mode:0o600})
}
type Session={id:string,expires:number}
const sessions=new Map<string,Session>()
const attempts:number[]=[]
const at=()=>new Date().toISOString()
const audit=(actor:string,action:string,target:string|number)=>db.prepare('INSERT INTO audit(actor,action,target,at) VALUES (?,?,?,?)').run(actor,action,String(target),at())
const revision=()=>db.prepare("SELECT COALESCE(MAX(id),0) AS n FROM audit WHERE action NOT LIKE 'export%'").get()!.n
function atomic<T>(work:()=>T){
  db.exec('BEGIN IMMEDIATE')
  try{const result=work();db.exec('COMMIT');return result}
  catch(e){db.exec('ROLLBACK');throw e}
}
class Rejection extends Error {status:number;constructor(status:number,reason:string){super(reason);this.status=status}}
function reject(n:number,s:string):never{throw new Rejection(n,s)}
const deny=()=>reject(403,'You do not have access to this action.')
const gone=()=>reject(404,'This record is unavailable.')
const expired=()=>reject(401,'Please sign in again.')
async function body(req:IncomingMessage){
  if(!/^application\/json\b/i.test(req.headers['content-type']||''))reject(415,'Send a JSON request.')
  let length=0;const buffers:Buffer[]=[]
  for await(const chunk of req){length+=chunk.length;if(length>440000)reject(413,'The photo is too large. Crop it again.');buffers.push(chunk)}
  try{const obj=JSON.parse(Buffer.concat(buffers).toString());if(obj&&typeof obj==='object'&&!Array.isArray(obj))return obj}catch{}
  reject(400,'The request is incomplete.')
}
function details(raw:any){
  if(!raw||typeof raw!=='object'||Array.isArray(raw))reject(400,'Student information is required.')
  const errors=validate(raw)
  if(Object.keys(errors).length)reject(422,String(Object.values(errors)[0]))
  const d=Object.fromEntries(Object.keys(fields).map(k=>[k,(raw[k]||'').normalize('NFC').trim()]))
  if(!isOther(d.grade))d.degree=''
  d.fullName=d.fullName.replace(/\s+/gu,' ')
  return d
}
function photo(raw:unknown):Buffer{
  if(typeof raw!=='string'||!raw.startsWith('data:image/jpeg;base64,'))reject(422,'Please apply the photo crop first.')
  const bytes=Buffer.from(raw.slice(23),'base64')
  if(bytes.length>300000||bytes.length<512||bytes.readUInt16BE(0)!==0xffd8||bytes.readUInt16BE(bytes.length-2)!==0xffd9)reject(422,'Use a valid cropped JPEG under 300 KB.')
  try{
    const image=jpeg.decode(bytes,{maxResolutionInMP:0.5,maxMemoryUsageInMB:32,tolerantDecoding:false})
    if(image.width!==600||image.height!==800||image.exifBuffer)throw Error('Invalid crop')
  }catch{reject(422,'Use a 600 × 800 cropped JPEG without location metadata.')}
  return bytes
}
const unpack=(r:any)=>({...JSON.parse(r.details),id:r.id,schoolId:r.school,school:r.schoolName,status:r.status,version:r.version,updated:r.updated})
const student=(id:number)=>db.prepare('SELECT * FROM students WHERE id=?').get(id)
const sessionKey=(req:IncomingMessage)=>req.headers.cookie?.match(/(?:^|;\s*)rid=([a-f0-9]{64})(?:;|$)/)?.[1]||''
function session(req:IncomingMessage){
  const key=sessionKey(req)
  const s=sessions.get(key)
  if(!s||s.expires<Date.now()||(s.id!=='owner'&&!getSchool(s.id)?.active)){sessions.delete(key);return null}
  return s.id
}
function info(id:string){return {role:id==='owner'?'owner':'principal',schoolId:id==='owner'?null:id,school:id==='owner'?null:getSchool(id)?.name}}
const staticFiles=new Map<string,[string,string]>([
  ['/app.js',['web/app.js','text/javascript']],['/style.css',['web/style.css','text/css']],
  ['/fields.js',['shared/fields.js','text/javascript']],['/crop.js',['web/crop.js','text/javascript']],
  ['/icons.js',['web/icons.js','text/javascript']],['/mark.svg',['web/mark.svg','image/svg+xml']]
])
function send(res:ServerResponse,type:string,bytes:Buffer|Uint8Array,filename?:string){
  if(filename)res.setHeader('Content-Disposition',"attachment; filename*=UTF-8''"+encodeURIComponent(filename).replaceAll("'","%27"))
  res.setHeader('Content-Type',type);res.end(bytes)
}
async function handle(req:IncomingMessage,res:ServerResponse){
  const json=(data:any,code=200)=>{res.writeHead(code,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(data))}
  res.setHeader('Content-Security-Policy',"default-src 'self'; object-src 'none'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
  res.setHeader('Cache-Control','private, no-store')
  res.setHeader('Referrer-Policy','no-referrer')
  res.setHeader('X-Content-Type-Options','nosniff')
  res.setHeader('Cross-Origin-Resource-Policy','same-origin')
  const method=req.method||'GET'
  if(req.headers.host!==host||(method!=='GET'&&req.headers.origin!=='http://'+host))deny()
  const url=new URL(req.url||'/','http://'+host),path=url.pathname
  if(req.headers['sec-fetch-site']==='cross-site'&&(method!=='GET'||path.startsWith('/api/')))deny()
  if(!path.startsWith('/api/')){
    if(method!=='GET')gone()
    const route=staticFiles.get(path)
    if(route){
      if(path==='/app.js')pageLoads++
      return send(res,route[1]+'; charset=utf-8',readFileSync(join(root,route[0])))
    }
    if(!/^\/(owner|principal(\/SCH-[A-Z0-9]+)?|register)?$/.test(path))gone()
    return send(res,'text/html; charset=utf-8',readFileSync(join(root,'web/index.html')))
  }
  const key=sessionKey(req)
  const payload=method==='POST'?await body(req):{}
  const staff=session(req)
  if(path==='/api/health'&&method==='GET')return json({app:'RajeshID',environment:test?'test':'local',version:'0.1.0',pageLoads})
  if(path==='/api/schools'&&method==='GET')return json(schools().filter(s=>!!s.active).map(({id,name,city})=>({id,name,city})))
  if(path==='/api/session'&&method==='GET')return json(staff?info(staff):null)
  if(path==='/api/login'&&method==='POST'){
    const id=payload.id
    while(attempts.length&&attempts[0]<Date.now()-60000)attempts.shift()
    if(attempts.length>=10)reject(429,'Too many attempts. Wait one minute.')
    if(typeof id!=='string'||!codes.has(id)||codes.get(id)!==payload.pin||(id!=='owner'&&!getSchool(id)?.active)){
      attempts.push(Date.now());reject(401,'Check the selected school and current staff PIN.')
    }
    sessions.delete(key)
    const token=randomBytes(32).toString('hex')
    sessions.set(token,{id,expires:Date.now()+3600000})
    res.setHeader('Set-Cookie','rid='+token+'; Path=/; HttpOnly; SameSite=Strict; Max-Age=3600')
    return json(info(id))
  }
  if(path==='/api/logout'&&method==='POST'){
    sessions.delete(key);res.setHeader('Set-Cookie','rid=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0');return json({ok:true})
  }
  if(path==='/api/register'&&method==='POST'){
    const {schoolId,requestId}=payload
    if(typeof schoolId!=='string'||!getSchool(schoolId)?.active)reject(422,'Choose an active school.')
    if(typeof requestId!=='string'||!/^[0-9a-f-]{36}$/.test(requestId))reject(400,'Reload the registration form.')
    const d=details(payload.details)
    const bytes=photo(payload.photo)
    const fingerprint=createHash('sha256').update(JSON.stringify([schoolId,d])).update(bytes).digest('hex')
    const previous=db.prepare('SELECT fingerprint FROM students WHERE request=?').get(requestId)
    if(previous){
      if(previous.fingerprint!==fingerprint)reject(409,'The earlier submission differs. Start a new registration.')
      return json({ok:true})
    }
    atomic(()=>{
      const added=db.prepare("INSERT INTO students (school,details,photo,canon,dob,admission,status,request,fingerprint,updated) VALUES (?,?,?,?,?,?,'Pending',?,?,?)")
        .run(schoolId,JSON.stringify(d),bytes,normalizedName(d.fullName),d.dob,d.admission,requestId,fingerprint,at())
      audit('registrar','register',added.lastInsertRowid as number)
    })
    return json({ok:true},201)
  }
  if(!staff)return expired()
  const owner=staff==='owner'
  if(path==='/api/manage'&&method==='POST'){
    if(!owner)deny()
    const {action,id}=payload
    if(action==='create'){
      const name=String(payload.name||'').trim().replace(/\s+/gu,' '),city=String(payload.city||'').trim().replace(/\s+/gu,' ')
      if(!name||!city||name.length>100||city.length>100)reject(422,'Enter a school name and location.')
      if(schools().some(s=>normalizedName(s.name)===normalizedName(name)&&normalizedName(s.city)===normalizedName(city)))reject(409,'This school is already listed.')
      const sid='SCH-'+randomBytes(4).toString('hex').toUpperCase()
      atomic(()=>{db.prepare('INSERT INTO schools(id,name,city) VALUES(?,?,?)').run(sid,name,city);audit(staff,'school added',sid)})
      newCode(sid);saveCodes()
      return json({ok:true,id:sid})
    }
    if(action!=='toggle'||typeof id!=='string'||!getSchool(id))gone()
    atomic(()=>{db.prepare('UPDATE schools SET active=1-active WHERE id=?').run(id);audit(staff,'school status',id)})
    for(const [token,s] of sessions)if(s.id===id)sessions.delete(token)
    newCode(id);saveCodes();return json({ok:true})
  }
  if(path==='/api/records'&&method==='GET'){
    const deleted=owner&&url.searchParams.get('view')==='deleted'
    const condition=owner?'s.status=?':"s.school=? AND s.status!='Deleted'"
    const students=db.prepare('SELECT s.id,s.details,s.school,s.status,s.version,s.updated,c.name AS schoolName FROM students s JOIN schools c ON c.id=s.school WHERE '+condition+' ORDER BY s.updated DESC,s.id DESC').all(owner?(deleted?'Deleted':'Approved'):staff)
    return json({identity:info(staff),students:students.map(unpack),schools:owner?schools():[getSchool(staff)],revision:revision()})
  }
  const target=path.match(/^\/api\/(photo|recovery-photo|record)\/(\d+)$/)
  if(target){
    const id=Number(target[2]),r=student(id)
    if(!r||(!owner&&r.school!==staff))return gone()
    if(method==='GET'&&target[1]!=='record'){
      if(target[1]==='recovery-photo'){if(!owner||r.status!=='Deleted')return gone()}
      else if(r.status==='Deleted'||(owner&&r.status!=='Approved'))return gone()
      if(url.searchParams.has('v')&&String(r.version)!==url.searchParams.get('v'))return gone()
      return send(res,'image/jpeg',r.photo as Uint8Array)
    }
    if(method!=='POST'||target[1]!=='record')return gone()
    const action=payload.action
    if(owner?(action!=='restore'||r.status!=='Deleted'):(!['approve','save','delete','unapprove'].includes(action)||r.status==='Deleted'))return deny()
    if(payload.version!==r.version)reject(409,'This record changed. Refresh and try again.')
    if(action==='unapprove'&&r.status!=='Approved')reject(409,'This student is already pending.')
    const editable=action==='approve'||action==='save'
    const d=details(editable&&payload.details!==undefined?payload.details:JSON.parse(String(r.details)))
    const image=editable&&payload.photo!==undefined?photo(payload.photo):r.photo
    const next=action==='delete'?'Deleted':action==='approve'?'Approved':'Pending'
    atomic(()=>{
      db.prepare('UPDATE students SET details=?,canon=?,dob=?,admission=?,photo=?,status=?,version=version+1,updated=? WHERE id=?')
        .run(JSON.stringify(d),normalizedName(d.fullName),d.dob,d.admission,image,next,at(),id)
      audit(staff,action,id)
    })
    return json({ok:true,status:next})
  }
  if(path==='/api/export'&&method==='GET'){
    if(!owner)return deny()
    const fmt=url.searchParams.get('type'),school=url.searchParams.get('school')||''
    if(!['zip','xlsx','photo'].includes(fmt||'')||(school&&!getSchool(school)))return gone()
    const rev=revision()
    const q=" FROM students s JOIN schools c ON c.id=s.school WHERE s.status='Approved' AND (?='' OR s.school=?)"
    const size=Number(db.prepare('SELECT SUM(length(s.photo)) AS total'+q).get(school,school)?.total)
    if(fmt==='zip'&&size>50_000_000)reject(413,'This local demo supports ZIPs up to 50 MB. Export one school at a time.')
    const base='SELECT s.id,s.school,s.details,s.status,s.version,c.name AS schoolName'
    const rows=db.prepare(base+(fmt==='zip'?',s.photo':'')+q+' ORDER BY s.school,s.id').all(school,school).map(r=>({...unpack(r),photo:r.photo}))
    if(!rows.length)reject(409,'No approved students to download.')
    if(fmt==='photo'){
      const r=manifest(rows).find(v=>String(v.id)===url.searchParams.get('id'))
      if(!r)return gone()
      return send(res,'image/jpeg',student(r.id)!.photo as Uint8Array,r.path.split('/').pop())
    }
    const file=await printFile(rows,fmt==='zip')
    if(session(req)!=='owner')return expired()
    if(revision()!==rev)reject(409,'Records changed during export. Download the updated list again.')
    audit(staff,'export '+fmt,school||'all')
    return send(res,file.type,file.bytes,file.filename)
  }
  return gone()
}
export const server=createServer((req,res)=>{
  handle(req,res).catch(error=>{
    const collision=String(error.message).includes('UNIQUE constraint failed: students.canon')
    const known=error instanceof Rejection
    if(!collision&&!known)console.error('Local request failed.',error.code||error.name)
    if(!res.headersSent)res.writeHead(collision?409:known?error.status:500,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'})
    res.end(JSON.stringify({error:collision?duplicateMessage:known?error.message:'The local request failed. Please try again.'}))
  })
})
server.on('error',err=>{console.error('Cannot start local server.',err.message);process.exitCode=1})
server.on('close',()=>db.close())
server.listen(port,'127.0.0.1',()=>{
  const address=server.address()
  if(address&&typeof address==='object')host='127.0.0.1:'+address.port
  saveCodes()
  console.log('RajeshID local demo at http://'+host)
  console.log('Fictional data only. Staff PINs are in Local_staff_codes.txt. Stop with Ctrl+C.')
})

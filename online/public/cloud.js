// Test-only Firebase adapter. Use fictional names and portraits only.
import {initializeApp} from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js'
import {getAuth, browserSessionPersistence, setPersistence, signInWithEmailAndPassword,
  createUserWithEmailAndPassword, sendEmailVerification, sendPasswordResetEmail, signOut}
  from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js'
import {getFirestore, collection, doc, getDoc, getDocs, query, where, limit,
  writeBatch, serverTimestamp} from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js'
import {cleanDetails, duplicateKey, validPhoto, nextStatus} from './domain.js'

const app = initializeApp({
  apiKey:'AIzaSyD6JUlndObiJHl-Y-_8MneySyCPyf5I1Ys',
  authDomain:'idcards-rajesh-7a3a1.firebaseapp.com',
  projectId:'idcards-rajesh-7a3a1',
  appId:'1:53307881531:web:510ce096d4852526c0441e'
})
const auth = getAuth(app), db = getFirestore(app)
const ready = setPersistence(auth, browserSessionPersistence).then(() => auth.authStateReady())
const schools = collection(db, 'previewSchools')
const assignments = collection(db, 'previewAssignments')
const students = collection(db, 'previewStudents')
const keys = collection(db, 'previewKeys')
let activeSession = null

function failure(message, status=400) { const error = Error(message); error.status = status; return error }
function friendly(error) {
  if (error?.status) return error
  if (error?.code === 'permission-denied') return failure('Access was denied. Check the school assignment, duplicate details, or sign in again.', 403)
  if (error?.code === 'unavailable' || error?.code === 'deadline-exceeded') return failure('The online service is unavailable. Check your connection and try again.', 503)
  return failure('The test service could not complete this action. Please try again.')
}
function schoolData(snapshot) { return {id:snapshot.id, ...snapshot.data()} }
async function activeSchools() {
  const rows = await getDocs(query(schools, where('active', '==', true)))
  return rows.docs.map(schoolData).sort((a,b) => a.name.localeCompare(b.name))
}
async function allSchools() {
  const rows = await getDocs(schools)
  return rows.docs.map(schoolData).sort((a,b) => a.name.localeCompare(b.name))
}
async function identity(role, schoolId='') {
  await ready
  const user = auth.currentUser
  if (!user || !user.emailVerified) return null
  if (role === 'owner') {
    await getDocs(query(assignments, limit(1)))
    return {role:'owner', schoolId:null, school:null}
  }
  if (role !== 'principal' || !/^SCH-[A-F0-9]{8}$/.test(schoolId)) return null
  const [school, assignment] = await Promise.all([getDoc(doc(schools, schoolId)), getDoc(doc(assignments, schoolId))])
  if (!school.exists() || !school.data().active || !assignment.exists() ||
      assignment.data().email !== user.email?.toLowerCase()) return null
  return {role:'principal', schoolId, school:school.data().name}
}
async function currentIdentity() {
  const parts = location.pathname.split('/')
  const role = parts[1] === 'owner' ? 'owner' : parts[1] === 'principal' ? 'principal' : ''
  if (!role) return null
  try { return await identity(role, parts[2] || '') } catch { return null }
}
async function requireSession() {
  if (!activeSession || !auth.currentUser || !auth.currentUser.emailVerified) throw failure('Please sign in again.', 401)
  return activeSession
}

export async function createAccount(email, password) {
  await ready
  try {
    const result = await createUserWithEmailAndPassword(auth, email.trim().toLowerCase(), password)
    await sendEmailVerification(result.user)
    await signOut(auth)
    activeSession = null
  } catch {
    await signOut(auth).catch(() => {})
    activeSession=null
    throw failure('Could not create the account. If it already exists, try signing in or resend verification.')
  }
}
export async function resetPassword(email) {
  await ready
  if (!email.trim()) throw failure('Enter your email address first.')
  try { await sendPasswordResetEmail(auth, email.trim().toLowerCase()) }
  catch { throw failure('Could not send the reset email. Check the address and try again.') }
}
export async function resendVerification(email, password) {
  await ready
  try {
    const result=await signInWithEmailAndPassword(auth,email.trim().toLowerCase(),password)
    await sendEmailVerification(result.user)
    await signOut(auth)
    activeSession=null
  } catch {
    await signOut(auth).catch(() => {})
    throw failure('Could not send the verification email. Check the email and password.')
  }
}
async function login(payload) {
  await ready
  try {
    const credential = await signInWithEmailAndPassword(auth, String(payload.email || '').trim().toLowerCase(), String(payload.password || ''))
    if (!credential.user.emailVerified) {
      await signOut(auth)
      throw failure('Verify your email using the message from Firebase, then sign in again.', 401)
    }
    const role = payload.id === 'owner' ? 'owner' : 'principal'
    const found = await identity(role, role === 'principal' ? String(payload.id || '') : '')
    if (!found) { await signOut(auth); throw failure('This account is not assigned to the selected school.', 403) }
    activeSession = found
    return found
  } catch (error) {
    if (error?.status) throw error
    await signOut(auth).catch(() => {})
    throw failure('Sign-in failed. Check your email, password and school assignment.', 401)
  }
}
async function logout() { activeSession = null; await signOut(auth); return {ok:true} }

export async function ownerIdToken() {
  const session = await requireSession()
  if (session.role !== 'owner' || !auth.currentUser) throw failure('Only the owner can manage Drive access.', 403)
  return auth.currentUser.getIdToken()
}

async function register(payload) {
  const schoolId = String(payload.schoolId || ''), id = String(payload.requestId || '')
  if (!/^SCH-[A-F0-9]{8}$/.test(schoolId) || !/^[a-f0-9-]{36}$/.test(id)) throw failure('Choose a school and reload the registration form.')
  const details = cleanDetails(payload.details,{registration:true})
  if (!validPhoto(payload.photo)) throw failure('Apply a JPEG crop under 300 KB first.')
  const key = await duplicateKey(details), batch = writeBatch(db)
  batch.set(doc(keys, key), {studentId:id})
  batch.set(doc(students, id), {schoolId, details, photo:payload.photo, status:'Pending', version:1, key,
    createdAt:serverTimestamp(), updatedAt:serverTimestamp()})
  try { await batch.commit() }
  catch (error) {
    if (error?.code === 'permission-denied') throw failure('Could not submit. A matching student may already be registered, or the school may be inactive.', 409)
    throw error
  }
  return {ok:true}
}
async function manage(payload) {
  const session = await requireSession()
  if (session.role !== 'owner') throw failure('Only the owner can manage schools.', 403)
  if (payload.action === 'create') {
    const name=String(payload.name || '').trim().replace(/\s+/gu, ' ')
    const city=String(payload.city || '').trim().replace(/\s+/gu, ' ')
    const email=String(payload.email || '').trim().toLowerCase()
    if (!name || !city || name.length > 100 || city.length > 100 || !/^[^@]+@[^@]+\.[^@]+$/.test(email) || email.length > 254)
      throw failure('Enter a school name, location and principal email.')
    const existing=await allSchools()
    if (existing.some(s => s.name.toLowerCase()===name.toLowerCase() && s.city.toLowerCase()===city.toLowerCase())) throw failure('This school is already listed.', 409)
    const id='SCH-'+crypto.randomUUID().replaceAll('-', '').slice(0,8).toUpperCase()
    const batch=writeBatch(db)
    batch.set(doc(schools,id), {name,city,active:true})
    batch.set(doc(assignments,id), {email})
    await batch.commit()
    return {ok:true,id}
  }
  if (payload.action === 'toggle' && /^SCH-[A-F0-9]{8}$/.test(String(payload.id || ''))) {
    const ref=doc(schools,payload.id), current=await getDoc(ref)
    if (!current.exists()) throw failure('School unavailable.', 404)
    const batch=writeBatch(db)
    batch.update(ref, {active:!current.data().active})
    await batch.commit()
    return {ok:true}
  }
  throw failure('School action unavailable.', 404)
}
async function records(view) {
  const session=await requireSession()
  const owner=session.role==='owner'
  const schoolRows=owner ? await allSchools() : (await activeSchools()).filter(s=>s.id===session.schoolId)
  const q=owner ? query(students,where('status','==',view==='deleted'?'Deleted':'Approved')) :
    query(students,where('schoolId','==',session.schoolId),where('status','in',['Pending','Approved']))
  const result=await getDocs(q)
  const names=new Map(schoolRows.map(s=>[s.id,s.name]))
  const rows=result.docs.map(snapshot=>{
    const data=snapshot.data()
    return {...data.details,id:snapshot.id,schoolId:data.schoolId,school:names.get(data.schoolId)||'School',
      status:data.status,version:data.version,photo:data.photo,updated:data.updatedAt?.toMillis?.()||0}
  }).sort((a,b)=>b.updated-a.updated)
  const revision=JSON.stringify([rows.map(r=>[r.id,r.version]),schoolRows.map(s=>[s.id,s.active,s.name])])
  return {identity:session,students:rows,schools:schoolRows,revision}
}
async function changeRecord(id, payload) {
  const session=await requireSession()
  if (!/^[a-f0-9-]{36}$/.test(id)) throw failure('Record unavailable.', 404)
  const ref=doc(students,id), snapshot=await getDoc(ref)
  if (!snapshot.exists()) throw failure('Record unavailable.', 404)
  const old=snapshot.data()
  if (old.version!==payload.version) throw failure('This record changed. Refresh and try again.', 409)
  const status=nextStatus(session.role,old.status,payload.action)
  const canEdit=payload.action==='approve'||payload.action==='save'
  const details=cleanDetails(canEdit && payload.details ? payload.details : old.details)
  const photo=canEdit && payload.photo ? payload.photo : old.photo
  if (!validPhoto(photo)) throw failure('Apply a JPEG crop under 300 KB first.')
  const key=status==='Deleted' ? old.key : await duplicateKey(details)
  const batch=writeBatch(db)
  if (status==='Deleted') batch.delete(doc(keys,old.key))
  else if (old.status==='Deleted' || key!==old.key) {
    if (old.status!=='Deleted') batch.delete(doc(keys,old.key))
    batch.set(doc(keys,key),{studentId:id})
  }
  batch.update(ref,{details,photo,status,key,version:old.version+1,updatedAt:serverTimestamp()})
  try { await batch.commit() }
  catch (error) {
    if (error?.code === 'permission-denied') throw failure('The record changed, the school access changed, or matching details already exist. Refresh and try again.', 409)
    throw error
  }
  return {ok:true,status}
}

export async function api(url, payload) {
  await ready
  const parsed=new URL('/api/'+url,location.origin), path=parsed.pathname.slice(5)
  try {
    if (path==='schools') return await activeSchools()
    if (path==='session') { activeSession=await currentIdentity(); return activeSession }
    if (path==='login') return await login(payload || {})
    if (path==='logout') return await logout()
    if (path==='register') return await register(payload || {})
    if (path==='manage') return await manage(payload || {})
    if (path==='records') return await records(parsed.searchParams.get('view') || 'list')
    if (path.startsWith('record/')) return await changeRecord(path.slice(7),payload || {})
    throw failure('Action unavailable.',404)
  } catch (error) { throw friendly(error) }
}

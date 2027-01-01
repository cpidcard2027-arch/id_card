// Private owner connection only. There is intentionally no public upload,
// photo retrieval, student-record, or school-management endpoint in this step.
import {ConnectionError, createAuthorization, exchangeAuthorization, sealRefreshToken,
  openRefreshToken, refreshAccessToken, verifyRootFolder} from './connection.mjs'
import {generateSampleIds, uploadAndVerifySample} from './sample-drive.mjs'

const headers = {'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff'}
const internalOrigin = 'https://connection-state.invalid'
const error = (code, message) => { throw new ConnectionError(code, message) }
function json(data, status = 200, origin) {
  return new Response(JSON.stringify(data), {status, headers: {...headers, 'Content-Type': 'application/json; charset=utf-8',
    ...(origin ? {'Access-Control-Allow-Origin': origin, 'Vary': 'Origin'} : {})}})
}
function config(env) {
  const required = ['APP_ORIGIN', 'WORKER_ORIGIN', 'OWNER_EMAIL', 'FIREBASE_PROJECT_ID', 'FIREBASE_API_KEY',
    'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'TOKEN_ENCRYPTION_KEY', 'DRIVE_ROOT_ID', 'DRIVE_ROOT_PARENT_ID']
  if (required.some(key => typeof env[key] !== 'string' || !env[key].trim()) || !env.DRIVE_CONNECTION)
    error('configuration', 'The private Drive connection is not configured.')
  for (const key of ['APP_ORIGIN', 'WORKER_ORIGIN']) {
    let url
    try { url = new URL(env[key]) } catch { error('configuration', 'The private Drive connection is not configured.') }
    if (url.protocol !== 'https:' || url.origin !== env[key] || url.username || url.password)
      error('configuration', 'The private Drive connection is not configured.')
  }
  if (!/^[a-z0-9-]+$/.test(env.FIREBASE_PROJECT_ID) || !/^[^\s@]+@[^\s@]+$/.test(env.OWNER_EMAIL) ||
      !/^[A-Za-z0-9_-]+$/.test(env.DRIVE_ROOT_ID) || !/^[A-Za-z0-9_-]+$/.test(env.DRIVE_ROOT_PARENT_ID))
    error('configuration', 'The private Drive connection is not configured.')
  return env
}

async function bodyJson(request) {
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json'))
    error('invalid_request', 'Invalid request.')
  if (Number(request.headers.get('content-length') || 0) > 4096) error('invalid_request', 'Invalid request.')
  const reader = request.body?.getReader(), chunks = []
  let total = 0
  if (!reader) error('invalid_request', 'Invalid request.')
  try {
    while (true) {
      const {done, value} = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > 4096) { await reader.cancel(); error('invalid_request', 'Invalid request.') }
      chunks.push(value)
    }
    const bytes = new Uint8Array(total)
    let offset = 0
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength }
    const parsed = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes))
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw Error('object required')
    return parsed
  } catch { error('invalid_request', 'Invalid request.') }
}

// Identity Toolkit validates the Firebase ID token; the Firestore request
// independently enforces the project's owner-only rule for assignment lists.
async function authenticateOwner(request, env, fetcher) {
  const match = /^Bearer ([A-Za-z0-9._-]{1,8192})$/.exec(request.headers.get('authorization') || '')
  if (!match) error('unauthorized', 'Sign in as the owner to manage Drive access.')
  const token = match[1]
  const lookup = new URL('https://identitytoolkit.googleapis.com/v1/accounts:lookup')
  lookup.searchParams.set('key', env.FIREBASE_API_KEY)
  let result, user
  try {
    result = await fetcher(lookup, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({idToken: token})})
    if (!result.ok) throw Error('invalid authentication')
    const data = await result.json()
    if (!Array.isArray(data.users) || data.users.length !== 1) throw Error('invalid account')
    user = data.users[0]
    if (user.emailVerified !== true || user.disabled === true || typeof user.localId !== 'string' || !user.localId ||
        typeof user.email !== 'string' || user.email.toLowerCase() !== env.OWNER_EMAIL.toLowerCase()) throw Error('not owner')
    const path = `https://firestore.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents/previewAssignments?pageSize=1`
    result = await fetcher(path, {headers: {Authorization: `Bearer ${token}`}})
    if (!result.ok) throw Error('not owner')
  } catch { error('unauthorized', 'Sign in as the verified owner to manage Drive access.') }
  return user.localId
}

async function stateCall(env, path, data) {
  const id = env.DRIVE_CONNECTION.idFromName('owner-drive-connection')
  const response = await env.DRIVE_CONNECTION.get(id).fetch(`${internalOrigin}${path}`, {
    method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(data)})
  if (!response.ok) error('state_unavailable', 'The Drive connection is temporarily unavailable.')
  return response.json()
}
async function connection(env, ownerUid) {
  const saved = await stateCall(env, '/connection/read', {})
  if (!saved.connection || saved.connection.ownerUid !== ownerUid) error('reconnect_required', 'Connect the owner Google account first.')
  return saved.connection
}
async function accessToken(env, saved, fetcher) {
  const refreshToken = await openRefreshToken(saved.sealed, env.TOKEN_ENCRYPTION_KEY)
  return refreshAccessToken({refreshToken, clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET, fetcher})
}
function toApp(env, result) {
  const destination = new URL('/owner', env.APP_ORIGIN)
  destination.searchParams.set('drive', result)
  return new Response(null, {status: 303, headers: {...headers, Location: destination.toString()}})
}

export function createHandler(fetcher = fetch) {
  return async function handle(request, rawEnv) {
    let env, origin
    try {
      env = config(rawEnv)
      const url = new URL(request.url)
      if (url.origin !== env.WORKER_ORIGIN) error('invalid_request', 'Invalid request.')
      if (url.pathname === '/oauth/callback' && request.method === 'GET') {
        const state = url.searchParams.get('state') || ''
        if (!/^[A-Za-z0-9_-]{43}$/.test(state)) return toApp(env, 'failed')
        const {pending} = await stateCall(env, '/pending/consume', {state, now: Date.now()})
        if (!pending) return toApp(env, 'expired')
        if (url.searchParams.has('error')) return toApp(env, 'cancelled')
        const result = await exchangeAuthorization({code: url.searchParams.get('code'), verifier: pending.verifier,
          clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET,
          redirectUri: `${env.WORKER_ORIGIN}/oauth/callback`, ownerEmail: env.OWNER_EMAIL, fetcher})
        const sealed = await sealRefreshToken(result.refreshToken, env.TOKEN_ENCRYPTION_KEY)
        await stateCall(env, '/connection/store', {connection: {id: crypto.randomUUID(), ownerUid: pending.ownerUid, sealed, folderReady: false}})
        return toApp(env, 'select-folder')
      }
      origin = request.headers.get('origin')
      if (origin !== env.APP_ORIGIN) error('unauthorized', 'This request is not authorized.')
      if (request.method === 'OPTIONS') return new Response(null, {status: 204, headers: {...headers,
        'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Vary': 'Origin'}})
      if (!['GET', 'POST'].includes(request.method)) error('invalid_request', 'Invalid request.')
      const ownerUid = await authenticateOwner(request, env, fetcher)
      if (url.pathname === '/owner/drive/connect' && request.method === 'POST') {
        const attempt = await createAuthorization({clientId: env.GOOGLE_CLIENT_ID, redirectUri: `${env.WORKER_ORIGIN}/oauth/callback`,
          ownerEmail: env.OWNER_EMAIL, ownerUid})
        await stateCall(env, '/pending/set', {pending: attempt.pending})
        return json({authorizationUrl: attempt.authorizationUrl}, 200, origin)
      }
      if (url.pathname === '/owner/drive/status' && request.method === 'GET') {
        const saved = await stateCall(env, '/connection/read', {})
        if (!saved.connection || saved.connection.ownerUid !== ownerUid) return json({state: 'not-connected'}, 200, origin)
        const token = await accessToken(env, saved.connection, fetcher)
        if (saved.connection.folderReady) {
          await verifyRootFolder({folderId: env.DRIVE_ROOT_ID, parentId: env.DRIVE_ROOT_PARENT_ID,
            ownerEmail: env.OWNER_EMAIL, accessToken: token, fetcher})
        }
        return json({state: saved.connection.folderReady ? 'folder-verified' : 'select-folder'}, 200, origin)
      }
      if (url.pathname === '/owner/drive/picker-token' && request.method === 'POST') {
        const saved = await connection(env, ownerUid)
        return json({accessToken: await accessToken(env, saved, fetcher)}, 200, origin)
      }
      if (url.pathname === '/owner/drive/picker-config' && request.method === 'GET') {
        if (typeof env.GOOGLE_PICKER_API_KEY !== 'string' || !env.GOOGLE_PICKER_API_KEY ||
            typeof env.GOOGLE_PROJECT_NUMBER !== 'string' || !/^\d+$/.test(env.GOOGLE_PROJECT_NUMBER))
          error('configuration', 'Google folder selection is not configured yet.')
        return json({apiKey: env.GOOGLE_PICKER_API_KEY, appId: env.GOOGLE_PROJECT_NUMBER}, 200, origin)
      }
      if (url.pathname === '/owner/drive/select-folder' && request.method === 'POST') {
        const body = await bodyJson(request)
        if (body.folderId !== env.DRIVE_ROOT_ID) error('folder_unsafe', 'Select the existing IDCards folder.')
        const saved = await connection(env, ownerUid)
        const token = await accessToken(env, saved, fetcher)
        await verifyRootFolder({folderId: env.DRIVE_ROOT_ID, parentId: env.DRIVE_ROOT_PARENT_ID,
          ownerEmail: env.OWNER_EMAIL, accessToken: token, fetcher})
        const marked = await stateCall(env, '/connection/mark-folder', {id: saved.id})
        if (!marked.updated) error('reconnect_required', 'The connection changed. Please select the folder again.')
        return json({state: 'folder-verified'}, 200, origin)
      }
      if (url.pathname === '/owner/drive/test-photo' && request.method === 'POST') {
        const saved = await connection(env, ownerUid)
        if (!saved.folderReady) error('reconnect_required', 'Select and verify the existing IDCards folder first.')
        const token = await accessToken(env, saved, fetcher)
        const current = await stateCall(env, '/sample/read', {})
        const candidate = current.sample || await generateSampleIds({accessToken: token, fetcher})
        const reserved = await stateCall(env, '/sample/reserve', {connectionId: saved.id, ownerUid, rootId: env.DRIVE_ROOT_ID,
          folderId: candidate.folderId, fileId: candidate.fileId})
        if (!reserved.sample) error('reconnect_required', 'The connection changed. Check the folder and try again.')
        await uploadAndVerifySample({rootId: env.DRIVE_ROOT_ID, rootParentId: env.DRIVE_ROOT_PARENT_ID,
          folderId: reserved.sample.folderId, fileId: reserved.sample.fileId, ownerEmail: env.OWNER_EMAIL,
          accessToken: token, fetcher})
        return json({state: 'sample-verified'}, 200, origin)
      }
      return json({error: 'Not found.'}, 404, origin)
    } catch (cause) {
      if (env && new URL(request.url).pathname === '/oauth/callback') return toApp(env, 'failed')
      const known = cause instanceof ConnectionError
      const status = !known ? 503 : cause.code === 'unauthorized' ? 403 : cause.code === 'invalid_request' ? 400 :
        ['folder_unsafe', 'reconnect_required'].includes(cause.code) ? 409 : 503
      return json({error: known ? cause.message : 'The Drive connection is temporarily unavailable.',
        code: known ? cause.code : 'service_unavailable'}, status, origin === env?.APP_ORIGIN ? origin : undefined)
    }
  }
}

// One instance holds the owner's encrypted connection and a single pending
// authorization. Consuming a matching state is atomic, including expiry.
export class DriveConnection {
  constructor(state) { this.storage = state.storage }
  async fetch(request) {
    if (request.method !== 'POST' || new URL(request.url).origin !== internalOrigin) return json({error: 'Not found.'}, 404)
    const data = await request.json(), path = new URL(request.url).pathname
    if (path === '/pending/set') { await this.storage.put('pending', data.pending); return json({ok: true}) }
    if (path === '/pending/consume') {
      const pending = await this.storage.transaction(async tx => {
        const item = await tx.get('pending')
        if (!item || item.state !== data.state) return null
        await tx.delete('pending')
        return item.expiresAt > data.now ? item : null
      })
      return json({pending})
    }
    if (path === '/connection/store') { await this.storage.put('connection', data.connection); return json({ok: true}) }
    if (path === '/connection/read') return json({connection: await this.storage.get('connection') || null})
    if (path === '/sample/read') return json({sample: await this.storage.get('sample') || null})
    if (path === '/sample/reserve') {
      const sample = await this.storage.transaction(async tx => {
        const active = await tx.get('connection')
        if (!active || active.id !== data.connectionId || active.ownerUid !== data.ownerUid || !active.folderReady) return null
        const existing = await tx.get('sample')
        if (existing) return existing.ownerUid === data.ownerUid && existing.rootId === data.rootId ? existing : null
        const item = {ownerUid: data.ownerUid, rootId: data.rootId, folderId: data.folderId, fileId: data.fileId}
        await tx.put('sample', item)
        return item
      })
      return json({sample})
    }
    if (path === '/connection/mark-folder') {
      const updated = await this.storage.transaction(async tx => {
        const item = await tx.get('connection')
        if (!item || item.id !== data.id) return false
        await tx.put('connection', {...item, folderReady: true})
        return true
      })
      return json({updated})
    }
    return json({error: 'Not found.'}, 404)
  }
}

export default {fetch(request, env) { return createHandler()(request, env) }}

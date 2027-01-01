import {test} from 'node:test'
import assert from 'node:assert/strict'
import {DriveConnection, createHandler} from '../online/drive-backend/worker.mjs'
import {DRIVE_SCOPE} from '../online/drive-backend/connection.mjs'

const owner = 'cpidcard2027@gmail.com', app = 'https://idcards-rajesh-7a3a1.web.app', worker = 'https://worker.example'
const response = (body, status = 200) => new Response(JSON.stringify(body), {status, headers: {'content-type': 'application/json'}})

// Model the Durable Object's serialized transaction interface. This does not
// replace a test in the actual Workers runtime before deployment.
function setup() {
  const values = new Map()
  const storage = {
    async get(key) { return structuredClone(values.get(key)) },
    async put(key, value) { values.set(key, structuredClone(value)) },
    async delete(key) { return values.delete(key) },
    async transaction(fn) { return fn(this) }
  }
  const object = new DriveConnection({storage})
  const binding = {idFromName: value => value, get: () => ({fetch: (url, init) => object.fetch(new Request(url, init))})}
  const env = {APP_ORIGIN: app, WORKER_ORIGIN: worker, OWNER_EMAIL: owner, FIREBASE_PROJECT_ID: 'idcards-rajesh-7a3a1',
    FIREBASE_API_KEY: 'public-test-key', GOOGLE_CLIENT_ID: 'test-client', GOOGLE_CLIENT_SECRET: 'test-secret',
    TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 9).toString('base64url'), DRIVE_ROOT_ID: 'existing-root',
    DRIVE_ROOT_PARENT_ID: 'my-drive-root', DRIVE_CONNECTION: binding}
  const state = {user: {localId: 'owner-uid', email: owner, emailVerified: true}, revoked: false,
    folder: {id: 'existing-root', name: 'IDCards', mimeType: 'application/vnd.google-apps.folder', parents: ['my-drive-root'],
      trashed: false, shared: false, ownedByMe: true, owners: [{emailAddress: owner}]},
    permissions: {permissions: [{type: 'user', role: 'owner', emailAddress: owner}]}, exchanges: 0}
  const fetcher = async (url, options = {}) => {
    const parsed = new URL(url)
    if (parsed.hostname === 'identitytoolkit.googleapis.com') return response({users: [state.user]})
    if (parsed.hostname === 'firestore.googleapis.com') {
      assert.equal(options.headers.Authorization, 'Bearer owner.firebase.token')
      return response({documents: []})
    }
    if (parsed.hostname === 'oauth2.googleapis.com') {
      if (options.body.get('grant_type') === 'authorization_code') {
        state.exchanges++
        return response({access_token: 'temporary-access', refresh_token: 'private-refresh', token_type: 'Bearer',
          scope: `openid https://www.googleapis.com/auth/userinfo.email ${DRIVE_SCOPE}`})
      }
      if (state.revoked) return response({error: 'invalid_grant'}, 400)
      return response({access_token: 'temporary-access', token_type: 'Bearer', scope: `openid email ${DRIVE_SCOPE}`})
    }
    if (parsed.hostname === 'openidconnect.googleapis.com') return response({email: owner, email_verified: true})
    if (parsed.hostname === 'www.googleapis.com') return response(parsed.pathname.endsWith('/permissions') ? state.permissions : state.folder)
    throw Error('Unexpected request')
  }
  const handle = createHandler(fetcher)
  const call = (path, {method = 'GET', token = 'owner.firebase.token', origin = app, data} = {}) => {
    const requestHeaders = {}
    if (token) requestHeaders.Authorization = `Bearer ${token}`
    if (origin) requestHeaders.Origin = origin
    if (data !== undefined) requestHeaders['Content-Type'] = 'application/json'
    return handle(new Request(`${worker}${path}`, {method, headers: requestHeaders,
      ...(data !== undefined ? {body: JSON.stringify(data)} : {})}), env)
  }
  return {call, env, object, state, values}
}

test('owner connection completes once, verifies the selected folder and keeps tokens private', async () => {
  const {call, state, values} = setup()
  let result = await call('/owner/drive/status')
  assert.deepEqual(await result.json(), {state: 'not-connected'})
  result = await call('/owner/drive/connect', {method: 'POST'})
  const {authorizationUrl} = await result.json(), googleUrl = new URL(authorizationUrl)
  assert.equal(result.status, 200)
  assert.equal(googleUrl.searchParams.get('redirect_uri'), `${worker}/oauth/callback`)
  const csrfState = googleUrl.searchParams.get('state')
  result = await call(`/oauth/callback?state=${csrfState}&code=one-time-code`, {origin: null, token: null})
  assert.equal(result.status, 303)
  assert.equal(result.headers.get('location'), `${app}/owner?drive=select-folder`)
  assert.ok(!result.headers.get('location').includes('one-time-code'))
  assert.ok(!JSON.stringify([...values.values()]).includes('private-refresh'))
  assert.equal(state.exchanges, 1)
  result = await call(`/oauth/callback?state=${csrfState}&code=one-time-code`, {origin: null, token: null})
  assert.equal(result.headers.get('location'), `${app}/owner?drive=expired`)
  assert.equal(state.exchanges, 1)
  result = await call('/owner/drive/status')
  assert.deepEqual(await result.json(), {state: 'select-folder'})
  result = await call('/owner/drive/select-folder', {method: 'POST', data: {folderId: 'wrong-root'}})
  assert.equal(result.status, 409)
  result = await call('/owner/drive/select-folder', {method: 'POST', data: {folderId: 'existing-root'}})
  assert.deepEqual(await result.json(), {state: 'folder-verified'})
  result = await call('/owner/drive/status')
  assert.deepEqual(await result.json(), {state: 'folder-verified'})
  assert.equal(result.headers.get('cache-control'), 'no-store')
  state.folder.shared = true
  result = await call('/owner/drive/status')
  assert.equal(result.status, 409)
  assert.equal((await result.json()).code, 'folder_unsafe')
  state.folder.shared = false
  state.revoked = true
  result = await call('/owner/drive/status')
  assert.equal(result.status, 409)
  assert.equal((await result.json()).code, 'reconnect_required')
})

test('only the verified owner from the app origin can start or read the connection', async () => {
  const {call, state} = setup()
  assert.equal((await call('/owner/drive/connect', {method: 'POST', token: null})).status, 403)
  assert.equal((await call('/owner/drive/test-photo', {method: 'POST', token: null})).status, 403)
  assert.equal((await call('/owner/drive/connect', {method: 'POST', origin: 'https://attacker.example'})).status, 403)
  state.user = {localId: 'principal', email: 'principal@example.com', emailVerified: true}
  assert.equal((await call('/owner/drive/connect', {method: 'POST'})).status, 403)
  state.user = {localId: 'owner-uid', email: owner, emailVerified: false}
  assert.equal((await call('/owner/drive/connect', {method: 'POST'})).status, 403)
  state.user = {localId: 'owner-uid', email: owner, emailVerified: true, disabled: true}
  assert.equal((await call('/owner/drive/connect', {method: 'POST'})).status, 403)
})

test('sample reservations retain the first IDs and require the current verified connection', async () => {
  const {object} = setup()
  async function internal(path, data) {
    return (await object.fetch(new Request(`https://connection-state.invalid${path}`,
      {method: 'POST', body: JSON.stringify(data)}))).json()
  }
  await internal('/connection/store', {connection: {id: 'current', ownerUid: 'owner', folderReady: true}})
  const first = {connectionId: 'current', ownerUid: 'owner', rootId: 'root', folderId: 'folder-one', fileId: 'file-one'}
  assert.equal((await internal('/sample/reserve', first)).sample.fileId, 'file-one')
  assert.equal((await internal('/sample/reserve', {...first, folderId: 'folder-two', fileId: 'file-two'})).sample.fileId, 'file-one')
  assert.equal((await internal('/sample/reserve', {...first, connectionId: 'old'})).sample, null)
  assert.equal((await internal('/sample/reserve', {...first, rootId: 'different-root'})).sample, null)
})

test('pending states expire, cannot be replayed, and wrong states do not consume them', async () => {
  const {object} = setup()
  async function internal(path, data) {
    const request = new Request(`https://connection-state.invalid${path}`, {method: 'POST', body: JSON.stringify(data)})
    return (await object.fetch(request)).json()
  }
  await internal('/pending/set', {pending: {state: 'right', verifier: 'private', ownerUid: 'owner', expiresAt: 200}})
  assert.equal((await internal('/pending/consume', {state: 'wrong', now: 100})).pending, null)
  assert.equal((await internal('/pending/consume', {state: 'right', now: 100})).pending.ownerUid, 'owner')
  assert.equal((await internal('/pending/consume', {state: 'right', now: 100})).pending, null)
  await internal('/pending/set', {pending: {state: 'old', expiresAt: 200}})
  assert.equal((await internal('/pending/consume', {state: 'old', now: 200})).pending, null)
  assert.equal((await internal('/pending/consume', {state: 'old', now: 100})).pending, null)
})

test('a stale folder check cannot mark a replacement connection ready', async () => {
  const {object} = setup()
  async function internal(path, data) {
    return (await object.fetch(new Request(`https://connection-state.invalid${path}`,
      {method: 'POST', body: JSON.stringify(data)}))).json()
  }
  await internal('/connection/store', {connection: {id: 'new', folderReady: false}})
  assert.deepEqual(await internal('/connection/mark-folder', {id: 'old'}), {updated: false})
  assert.equal((await internal('/connection/read', {})).connection.folderReady, false)
})

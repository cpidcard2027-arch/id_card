import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createNetlifyHandler} from '../online/drive-backend/netlify-adapter.mjs'
import {createAtomicStorage} from '../online/drive-backend/netlify-state.mjs'
import {DriveConnection} from '../online/drive-backend/worker.mjs'
import {DRIVE_SCOPE} from '../online/drive-backend/connection.mjs'

// Models Netlify's documented strong reads and conditional writes. The real
// service and its build still need an authorized live test.
class FakeBlobs {
  value = null
  revision = 0
  conflicts = 0

  async getWithMetadata(key, options) {
    assert.equal(key, 'owner-connection-v1')
    assert.deepEqual(options, {type: 'json', consistency: 'strong'})
    return this.value === null ? null : {data: structuredClone(this.value), etag: `v${this.revision}`}
  }

  async setJSON(key, value, options) {
    assert.equal(key, 'owner-connection-v1')
    const matches = options.onlyIfNew === true ? this.value === null : options.onlyIfMatch === `v${this.revision}`
    if (!matches) { this.conflicts++; return {modified: false} }
    this.value = structuredClone(value)
    this.revision++
    return {modified: true, etag: `v${this.revision}`}
  }
}

const app = 'https://app.example', backend = 'https://backend.example', owner = 'owner@example.invalid'
const response = (body, status = 200) => new Response(JSON.stringify(body),
  {status, headers: {'Content-Type': 'application/json'}})

function setup() {
  const blobs = new FakeBlobs()
  const environment = {APP_ORIGIN: app, WORKER_ORIGIN: backend, OWNER_EMAIL: owner,
    FIREBASE_PROJECT_ID: 'test-project', FIREBASE_API_KEY: 'test-api-key',
    GOOGLE_CLIENT_ID: 'test-client', GOOGLE_CLIENT_SECRET: 'test-secret',
    TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64url'),
    DRIVE_ROOT_ID: 'root-id', DRIVE_ROOT_PARENT_ID: 'parent-id'}
  const state = {exchanges: 0, owner: true}
  const fetcher = async (url, options = {}) => {
    const parsed = new URL(url)
    if (parsed.hostname === 'identitytoolkit.googleapis.com') return response({users: [{localId: 'owner-uid',
      email: state.owner ? owner : 'other@example.invalid', emailVerified: true}]})
    if (parsed.hostname === 'firestore.googleapis.com') return response({documents: []})
    if (parsed.hostname === 'oauth2.googleapis.com') {
      if (options.body.get('grant_type') === 'authorization_code') {
        state.exchanges++
        return response({access_token: 'temporary-token', refresh_token: 'private-refresh-token', token_type: 'Bearer',
          scope: `openid email ${DRIVE_SCOPE}`})
      }
      if (options.body.get('grant_type') === 'refresh_token')
        return response({access_token: 'temporary-token', token_type: 'Bearer', scope: `openid email ${DRIVE_SCOPE}`})
    }
    if (parsed.hostname === 'openidconnect.googleapis.com') return response({email: owner, email_verified: true})
    throw Error('Unexpected network call')
  }
  const getStore = options => {
    assert.deepEqual(options, {name: 'rajeshid-private-drive-test', consistency: 'strong'})
    return blobs
  }
  // Separate handlers represent separate serverless invocations.
  const call = (path, {method = 'GET', origin = app, token = 'test.firebase.token'} = {}) => {
    const headers = {}
    if (origin) headers.Origin = origin
    if (token) headers.Authorization = `Bearer ${token}`
    return createNetlifyHandler({getStore, environment, fetcher})(new Request(`${backend}${path}`, {method, headers}))
  }
  return {blobs, call, state}
}

test('separate Netlify invocations accept one OAuth callback and encrypt the refresh token', async () => {
  const {blobs, call, state} = setup()
  const start = await call('/owner/drive/connect', {method: 'POST'})
  assert.equal(start.status, 200)
  const authorization = new URL((await start.json()).authorizationUrl)
  assert.equal(authorization.searchParams.get('redirect_uri'), `${backend}/oauth/callback`)
  const csrf = authorization.searchParams.get('state')
  const callbacks = await Promise.all(Array.from({length: 12}, () =>
    call(`/oauth/callback?state=${csrf}&code=single-use-code`, {origin: null, token: null})))
  const destinations = callbacks.map(result => result.headers.get('location'))
  assert.equal(destinations.filter(value => value === `${app}/owner?drive=select-folder`).length, 1)
  assert.equal(destinations.filter(value => value === `${app}/owner?drive=expired`).length, 11)
  assert.equal(state.exchanges, 1)
  assert.ok(blobs.conflicts > 0)
  assert.ok(!JSON.stringify(blobs.value).includes('private-refresh-token'))
  assert.equal((await (await call('/owner/drive/status')).json()).state, 'select-folder')
})

test('concurrent sample reservations keep the same file and reject stale connections', async () => {
  const blobs = new FakeBlobs()
  const object = () => new DriveConnection({storage: createAtomicStorage(blobs)})
  async function internal(path, data) {
    return (await object().fetch(new Request(`https://connection-state.invalid${path}`,
      {method: 'POST', body: JSON.stringify(data)}))).json()
  }
  await internal('/connection/store', {connection: {id: 'current', ownerUid: 'owner', folderReady: true}})
  const reservations = await Promise.all(Array.from({length: 12}, (_, index) => internal('/sample/reserve',
    {connectionId: 'current', ownerUid: 'owner', rootId: 'root', folderId: `folder-${index}`, fileId: `file-${index}`})))
  assert.equal(new Set(reservations.map(result => result.sample.fileId)).size, 1)
  assert.ok(blobs.conflicts > 0)
  assert.equal((await internal('/sample/reserve', {connectionId: 'stale', ownerUid: 'owner', rootId: 'root',
    folderId: 'other-folder', fileId: 'other-file'})).sample, null)
  assert.deepEqual(await internal('/connection/mark-folder', {id: 'stale'}), {updated: false})
})

test('the adapter refuses other origins and non-owner accounts', async () => {
  const {call, state} = setup()
  assert.equal((await call('/owner/drive/connect', {method: 'POST', origin: 'https://attacker.example'})).status, 403)
  assert.equal((await call('/owner/drive/connect', {method: 'POST', token: null})).status, 403)
  state.owner = false
  assert.equal((await call('/owner/drive/connect', {method: 'POST'})).status, 403)
})

test('storage failures and repeated write conflicts fail closed without exposing details', async () => {
  const storage = createAtomicStorage({getWithMetadata: async () => null, setJSON: async () => ({modified: false})})
  await assert.rejects(storage.put('pending', {state: 'state'}), /busy/)
  const handler = createNetlifyHandler({getStore: () => { throw Error('private provider detail') }})
  const result = await handler(new Request(`${backend}/owner/drive/status`))
  assert.equal(result.status, 503)
  assert.ok(!(await result.text()).includes('private provider detail'))
})

test('malformed state and unknown keys are rejected', async () => {
  const storage = createAtomicStorage({getWithMetadata: async () => ({data: {unexpected: 'value'}, etag: 'v1'})})
  await assert.rejects(storage.get('pending'), /Invalid connection state/)
  await assert.rejects(storage.get('unexpected'), /Invalid connection-state key/)
})

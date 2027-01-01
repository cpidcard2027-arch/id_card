import {test} from 'node:test'
import assert from 'node:assert/strict'
import jpeg from '../vendor/jpeg-js/index.js'
import {sampleJpeg} from '../online/drive-backend/sample-jpeg.mjs'
import {generateSampleIds, uploadAndVerifySample} from '../online/drive-backend/sample-drive.mjs'
import {sealRefreshToken} from '../online/drive-backend/connection.mjs'
import {DriveConnection, createHandler} from '../online/drive-backend/worker.mjs'

const owner = 'cpidcard2027@gmail.com', rootId = 'existing-root', parentId = 'my-drive-root'
const folderType = 'application/vnd.google-apps.folder', folderId = 'reserved-folder', fileId = 'reserved-photo'
const token = 'test-access', json = (value, status = 200) => new Response(JSON.stringify(value), {status})

function fakeDrive() {
  const files = new Map([[rootId, {id: rootId, name: 'IDCards', mimeType: folderType, parents: [parentId],
    trashed: false, shared: false, ownedByMe: true, owners: [{emailAddress: owner}]}]])
  const content = new Map(), calls = []
  const state = {quota: {limit: '10000000', usage: '1000000'}, interrupted: false, corrupt: false, sharedRoot: false}
  const fetcher = async (input, options = {}) => {
    const url = new URL(input), path = url.pathname, method = options.method || 'GET'
    calls.push({path, method})
    assert.equal(options.headers.Authorization, `Bearer ${token}`)
    if (path.endsWith('/generateIds')) return json({ids: [folderId, fileId]})
    if (path.endsWith('/about')) return json({storageQuota: state.quota})
    if (path === '/drive/v3/files' && method === 'POST') {
      const metadata = JSON.parse(options.body)
      if (files.has(metadata.id)) return json({error: 'already exists'}, 409)
      files.set(metadata.id, {...metadata, trashed: false, shared: false, ownedByMe: true, owners: [{emailAddress: owner}]})
      return json({id: metadata.id})
    }
    if (path === '/upload/drive/v3/files' && method === 'POST') {
      const boundary = options.headers['Content-Type'].split('boundary=')[1], body = Buffer.from(options.body)
      const text = body.toString('latin1')
      const start = text.indexOf('\r\n\r\n') + 4, next = text.indexOf(`\r\n--${boundary}\r\n`, start)
      const metadata = JSON.parse(text.slice(start, next))
      const imageStart = text.indexOf('\r\n\r\n', next + 4) + 4
      const imageEnd = text.lastIndexOf(`\r\n--${boundary}--\r\n`)
      if (files.has(metadata.id)) return json({error: 'already exists'}, 409)
      const bytes = new Uint8Array(body.subarray(imageStart, imageEnd))
      files.set(metadata.id, {...metadata, size: String(bytes.length), trashed: false, shared: false,
        ownedByMe: true, owners: [{emailAddress: owner}]})
      content.set(metadata.id, bytes)
      if (state.interrupted) { state.interrupted = false; throw Error('connection lost after write') }
      return json({id: metadata.id})
    }
    const match = /^\/drive\/v3\/files\/([^/]+)(\/permissions)?$/.exec(path)
    if (!match || !files.has(match[1])) return json({error: 'not found'}, 404)
    if (match[2]) {
      const permissions = [{type: 'user', role: 'owner', emailAddress: owner}]
      if (match[1] === rootId && state.sharedRoot) permissions.push({type: 'anyone', role: 'reader'})
      return json({permissions})
    }
    if (url.searchParams.get('alt') === 'media') {
      const bytes = new Uint8Array(content.get(match[1]))
      if (state.corrupt) bytes[bytes.length - 1] ^= 1
      return new Response(bytes)
    }
    return json(files.get(match[1]))
  }
  return {files, content, calls, state, fetcher}
}

const args = {rootId, rootParentId: parentId, folderId, fileId, ownerEmail: owner, accessToken: token}

test('the built-in sample is a bounded 600 by 800 JPEG without personal data', () => {
  assert.ok(sampleJpeg.length <= 300000)
  const decoded = jpeg.decode(Buffer.from(sampleJpeg), {useTArray: true})
  assert.equal(decoded.width, 600)
  assert.equal(decoded.height, 800)
})

test('a private fictional sample is uploaded and read back, with safe retries', async () => {
  const {files, content, calls, state, fetcher} = fakeDrive()
  assert.deepEqual(await generateSampleIds({accessToken: token, fetcher}), {folderId, fileId})
  state.interrupted = true
  await assert.rejects(uploadAndVerifySample({...args, fetcher}), {code: 'sample_uncertain'})
  assert.equal(files.size, 3)
  assert.deepEqual(await uploadAndVerifySample({...args, fetcher}), {verified: true})
  assert.equal(files.size, 3)
  assert.equal(files.get(folderId).name, 'TEST-ONLY-SCH-A1B2C3D4')
  assert.deepEqual(files.get(folderId).parents, [rootId])
  assert.deepEqual(files.get(fileId).parents, [folderId])
  assert.ok(files.get(fileId).name.startsWith('TEST-ONLY-'))
  assert.deepEqual(content.get(fileId), sampleJpeg)
  assert.equal(calls.filter(call => call.path === '/upload/drive/v3/files').length, 2)
})

test('the sample stops on shared folders, insufficient space or altered bytes', async () => {
  let drive = fakeDrive()
  drive.state.sharedRoot = true
  await assert.rejects(uploadAndVerifySample({...args, fetcher: drive.fetcher}), {code: 'folder_unsafe'})
  assert.equal(drive.files.size, 1)
  drive = fakeDrive()
  drive.state.quota = {limit: '1000000', usage: '999999'}
  await assert.rejects(uploadAndVerifySample({...args, fetcher: drive.fetcher}), {code: 'storage_full'})
  assert.equal(drive.files.size, 1)
  drive = fakeDrive()
  drive.state.corrupt = true
  await assert.rejects(uploadAndVerifySample({...args, fetcher: drive.fetcher}), {code: 'sample_mismatch'})
  assert.equal(drive.files.size, 3)
})

test('the complete owner endpoint stores only the built-in image and reuses its reserved IDs', async () => {
  const drive = fakeDrive(), values = new Map()
  const storage = {
    async get(key) { return structuredClone(values.get(key)) },
    async put(key, value) { values.set(key, structuredClone(value)) },
    async delete(key) { return values.delete(key) },
    async transaction(fn) { return fn(this) }
  }
  const object = new DriveConnection({storage})
  const encryptionKey = Buffer.alloc(32, 11).toString('base64url')
  await storage.put('connection', {id: 'connection-one', ownerUid: 'owner-uid', folderReady: true,
    sealed: await sealRefreshToken('refresh-secret', encryptionKey)})
  const app = 'https://idcards-rajesh-7a3a1.web.app', worker = 'https://worker.example'
  const env = {APP_ORIGIN: app, WORKER_ORIGIN: worker, OWNER_EMAIL: owner, FIREBASE_PROJECT_ID: 'idcards-rajesh-7a3a1',
    FIREBASE_API_KEY: 'test-key', GOOGLE_CLIENT_ID: 'test-client', GOOGLE_CLIENT_SECRET: 'test-secret',
    TOKEN_ENCRYPTION_KEY: encryptionKey, DRIVE_ROOT_ID: rootId, DRIVE_ROOT_PARENT_ID: parentId,
    DRIVE_CONNECTION: {idFromName: value => value, get: () => ({fetch: (url, options) => object.fetch(new Request(url, options))})}}
  const fetcher = async (input, options = {}) => {
    const url = new URL(input)
    if (url.hostname === 'identitytoolkit.googleapis.com') return json({users: [{localId: 'owner-uid', email: owner, emailVerified: true}]})
    if (url.hostname === 'firestore.googleapis.com') return json({documents: []})
    if (url.hostname === 'oauth2.googleapis.com') return json({access_token: token, token_type: 'Bearer'})
    return drive.fetcher(input, options)
  }
  const handler = createHandler(fetcher)
  const request = () => new Request(`${worker}/owner/drive/test-photo`, {method: 'POST',
    headers: {Origin: app, Authorization: 'Bearer owner.firebase.token', 'Content-Type': 'application/json'},
    body: JSON.stringify({ignoredPhoto: 'not the built-in sample'})})
  let response = await handler(request(), env)
  assert.deepEqual(await response.json(), {state: 'sample-verified'})
  response = await handler(request(), env)
  assert.deepEqual(await response.json(), {state: 'sample-verified'})
  assert.equal(drive.files.size, 3)
  assert.deepEqual(drive.content.get(fileId), sampleJpeg)
  assert.equal(values.get('sample').fileId, fileId)
})

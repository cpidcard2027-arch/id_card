import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createAuthorization, exchangeAuthorization, sealRefreshToken, openRefreshToken,
  refreshAccessToken, verifyRootFolder, DRIVE_SCOPE} from '../online/drive-backend/connection.mjs'

const owner = 'cpidcard2027@gmail.com'
const clientId = 'example-client.apps.googleusercontent.com'
const clientSecret = 'example-client-secret'
const redirectUri = 'https://worker.example/oauth/callback'
const key = Buffer.alloc(32, 7).toString('base64url')
const requiredScopes = `openid email ${DRIVE_SCOPE}`
const json = (value, status = 200) => new Response(JSON.stringify(value), {status, headers: {'Content-Type': 'application/json'}})

test('authorization uses one-time state, PKCE, offline access and the minimum Drive scope', async () => {
  const first = await createAuthorization({clientId, redirectUri, ownerEmail: owner, ownerUid: 'owner-uid', now: 1000})
  const second = await createAuthorization({clientId, redirectUri, ownerEmail: owner, ownerUid: 'owner-uid', now: 1000})
  const url = new URL(first.authorizationUrl)
  assert.equal(url.origin, 'https://accounts.google.com')
  assert.equal(url.searchParams.get('client_id'), clientId)
  assert.equal(url.searchParams.get('redirect_uri'), redirectUri)
  assert.equal(url.searchParams.get('access_type'), 'offline')
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256')
  assert.deepEqual(new Set(url.searchParams.get('scope').split(' ')), new Set(['openid', 'email', DRIVE_SCOPE]))
  assert.equal(url.searchParams.get('state'), first.pending.state)
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(first.pending.verifier))
  assert.equal(url.searchParams.get('code_challenge'), Buffer.from(digest).toString('base64url'))
  assert.notEqual(first.pending.state, second.pending.state)
  assert.notEqual(first.pending.verifier, second.pending.verifier)
  assert.equal(first.pending.expiresAt, 601000)
  assert.equal(first.pending.ownerUid, 'owner-uid')
  assert.ok(!first.authorizationUrl.includes(first.pending.verifier))
  await assert.rejects(createAuthorization({clientId, redirectUri: 'http://worker.example/callback', ownerEmail: owner, ownerUid: 'uid'}), {code: 'configuration'})
})

test('exchange accepts only the verified owner and never exposes provider errors', async () => {
  const calls = []
  const fetcher = async (url, options) => {
    calls.push([String(url), options])
    return calls.length === 1
      ? json({access_token: 'short-access', refresh_token: 'private-refresh', token_type: 'Bearer', scope: requiredScopes})
      : json({email: owner, email_verified: true})
  }
  const args = {code: 'one-time-code', verifier: 'verifier-value', clientId, clientSecret, redirectUri, ownerEmail: owner}
  const result = await exchangeAuthorization({...args, fetcher})
  assert.deepEqual(result, {accessToken: 'short-access', refreshToken: 'private-refresh'})
  assert.equal(calls[0][1].body.get('grant_type'), 'authorization_code')
  assert.equal(calls[0][1].body.get('code_verifier'), 'verifier-value')
  assert.equal(calls[1][1].headers.Authorization, 'Bearer short-access')
  const tokenResponse = () => json({access_token: 'short-access', refresh_token: 'private-refresh', token_type: 'Bearer', scope: requiredScopes})
  let count = 0
  await assert.rejects(exchangeAuthorization({...args, fetcher: async () => ++count === 1 ? tokenResponse() : json({email: 'other@gmail.com', email_verified: true})}), {code: 'wrong_account'})
  count = 0
  await assert.rejects(exchangeAuthorization({...args, fetcher: async () => ++count === 1 ? tokenResponse() : json({email: owner, email_verified: false})}), {code: 'wrong_account'})
  await assert.rejects(exchangeAuthorization({...args, fetcher: async () => json({access_token: 'x', token_type: 'Bearer', scope: requiredScopes})}), {code: 'authorization_failed'})
  await assert.rejects(exchangeAuthorization({...args, fetcher: async () => json({access_token: 'x', refresh_token: 'y', token_type: 'Bearer', scope: 'openid email'})}), {code: 'authorization_failed'})
  await assert.rejects(exchangeAuthorization({...args, fetcher: async () => { throw Error('leaked-secret-example') }}), error => {
    assert.equal(error.code, 'authorization_failed')
    assert.ok(!error.message.includes('leaked-secret-example'))
    assert.ok(!error.message.includes('one-time-code'))
    return true
  })
})

test('refresh token is encrypted at rest and authenticated against tampering', async () => {
  const first = await sealRefreshToken('private-refresh-token', key)
  const second = await sealRefreshToken('private-refresh-token', key)
  assert.ok(!JSON.stringify(first).includes('private-refresh-token'))
  assert.notEqual(first.iv, second.iv)
  assert.notEqual(first.ciphertext, second.ciphertext)
  assert.equal(await openRefreshToken(first, key), 'private-refresh-token')
  const bytes = Buffer.from(first.ciphertext, 'base64url')
  bytes[0] ^= 1
  await assert.rejects(openRefreshToken({...first, ciphertext: bytes.toString('base64url')}, key), {code: 'connection_invalid'})
  await assert.rejects(openRefreshToken(first, Buffer.alloc(32, 8).toString('base64url')), {code: 'connection_invalid'})
  await assert.rejects(sealRefreshToken('token', Buffer.alloc(16).toString('base64url')), {code: 'configuration'})
})

test('expired or revoked Google access does not produce a successful refresh', async () => {
  const args = {refreshToken: 'secret-refresh', clientId, clientSecret}
  const token = await refreshAccessToken({...args, fetcher: async (url, options) => {
    assert.equal(String(url), 'https://oauth2.googleapis.com/token')
    assert.equal(options.body.get('grant_type'), 'refresh_token')
    return json({access_token: 'new-access', token_type: 'Bearer', scope: requiredScopes})
  }})
  assert.equal(token, 'new-access')
  await assert.rejects(refreshAccessToken({...args, fetcher: async () => json({error: 'invalid_grant'}, 400)}), {code: 'reconnect_required'})
  await assert.rejects(refreshAccessToken({...args, fetcher: async () => json({access_token: 'a', token_type: 'Bearer', scope: 'openid email'})}), {code: 'reconnect_required'})
})

function folderFixture() {
  return {id: 'existing-root', name: 'IDCards', mimeType: 'application/vnd.google-apps.folder',
    parents: ['my-drive-root'], trashed: false, shared: false, ownedByMe: true, owners: [{emailAddress: owner}]}
}
function permissionsFixture() { return {permissions: [{type: 'user', role: 'owner', emailAddress: owner}]} }
const folderArgs = {folderId: 'existing-root', parentId: 'my-drive-root', ownerEmail: owner, accessToken: 'short-access'}
function mockDrive(file, permissions) {
  return async (url, options) => {
    assert.equal(options.headers.Authorization, 'Bearer short-access')
    const parsed = new URL(url)
    assert.equal(parsed.origin, 'https://www.googleapis.com')
    return json(parsed.pathname.endsWith('/permissions') ? permissions : file)
  }
}

test('only the original owner-only IDCards folder passes the Drive privacy check', async () => {
  assert.deepEqual(await verifyRootFolder({...folderArgs, fetcher: mockDrive(folderFixture(), permissionsFixture())}), {verified: true})
  const badFiles = [
    {...folderFixture(), shared: true}, {...folderFixture(), parents: ['other-folder']},
    {...folderFixture(), ownedByMe: false}, {...folderFixture(), trashed: true},
    {...folderFixture(), id: 'different-root'}, {...folderFixture(), name: 'Other'},
    {...folderFixture(), owners: [{emailAddress: 'other@gmail.com'}]},
    {...folderFixture(), driveId: 'shared-drive'}, {...folderFixture(), shared: undefined}
  ]
  for (const file of badFiles)
    await assert.rejects(verifyRootFolder({...folderArgs, fetcher: mockDrive(file, permissionsFixture())}), {code: 'folder_unsafe'})
  const badPermissions = [
    {}, {permissions: []}, {...permissionsFixture(), nextPageToken: 'more'},
    {permissions: [...permissionsFixture().permissions, {type: 'anyone', role: 'reader'}]},
    {permissions: [{type: 'user', role: 'owner', emailAddress: owner, permissionDetails: [{inherited: true}]}]}
  ]
  for (const permissions of badPermissions)
    await assert.rejects(verifyRootFolder({...folderArgs, fetcher: mockDrive(folderFixture(), permissions)}), {code: 'folder_unsafe'})
  await assert.rejects(verifyRootFolder({...folderArgs, fetcher: async () => json({error: {message: 'private details'}}, 403)}), error => {
    assert.equal(error.code, 'folder_unavailable')
    assert.ok(!error.message.includes('private details'))
    return true
  })
})

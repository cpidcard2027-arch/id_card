// Connection primitives for a future private server. This module is not wired
// to the public registration form and must not be served as a static asset.
const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file'
const SCOPES = ['openid', 'email', DRIVE_SCOPE]
const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const USERINFO_URL = 'https://openidconnect.googleapis.com/v1/userinfo'
const DRIVE_URL = 'https://www.googleapis.com/drive/v3'
const FOLDER_TYPE = 'application/vnd.google-apps.folder'
const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', {fatal: true})
const aad = encoder.encode('RajeshID Drive refresh token v1')

export class ConnectionError extends Error {
  constructor(code, message) { super(message); this.name = 'ConnectionError'; this.code = code }
}

function fail(code, message) { throw new ConnectionError(code, message) }
function base64url(bytes) {
  let data = ''
  for (const byte of bytes) data += String.fromCharCode(byte)
  return btoa(data).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}
function unbase64url(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]+$/.test(value)) fail('configuration', 'Invalid encrypted-token configuration.')
  try {
    const bytes = Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0))
    if (base64url(bytes) !== value) throw Error('noncanonical')
    return bytes
  } catch { fail('configuration', 'Invalid encrypted-token configuration.') }
}
function randomToken(length = 32) { return base64url(crypto.getRandomValues(new Uint8Array(length))) }
function validOpaque(value, max = 512) { return typeof value === 'string' && value.length > 0 && value.length <= max && !/[\u0000-\u0020\u007f]/.test(value) }
function scopesAllowed(value) {
  if (typeof value !== 'string') return false
  const granted = value.split(/\s+/)
  return granted.includes('openid') && granted.includes(DRIVE_SCOPE) &&
    (granted.includes('email') || granted.includes('https://www.googleapis.com/auth/userinfo.email'))
}

// Store pending privately on the server. A caller must atomically consume it
// only once and check its expiration and owner before exchanging a code.
export async function createAuthorization({clientId, redirectUri, ownerEmail, ownerUid, now = Date.now()}) {
  if (!validOpaque(clientId) || !validOpaque(ownerUid) || typeof ownerEmail !== 'string' || !ownerEmail.includes('@'))
    fail('configuration', 'Drive authorization is not configured.')
  let redirect
  try { redirect = new URL(redirectUri) } catch { fail('configuration', 'Drive authorization is not configured.') }
  if (redirect.protocol !== 'https:' || redirect.username || redirect.password || redirect.search || redirect.hash)
    fail('configuration', 'Drive authorization is not configured.')
  const state = randomToken(), verifier = randomToken()
  const challenge = base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(verifier))))
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth')
  url.search = new URLSearchParams({client_id: clientId, redirect_uri: redirect.toString(), response_type: 'code',
    scope: SCOPES.join(' '), access_type: 'offline', prompt: 'consent', login_hint: ownerEmail,
    state, code_challenge: challenge, code_challenge_method: 'S256'}).toString()
  return {authorizationUrl: url.toString(), pending: {state, verifier, ownerUid, expiresAt: now + 10 * 60 * 1000}}
}

// Token exchange errors deliberately omit Google's response, the code and all
// credentials. A caller must not retry an exchange after an unknown outcome.
export async function exchangeAuthorization({code, verifier, clientId, clientSecret, redirectUri, ownerEmail, fetcher = fetch}) {
  if (!validOpaque(code, 4096) || !validOpaque(verifier) || !validOpaque(clientId) || !validOpaque(clientSecret))
    fail('authorization_failed', 'Drive authorization could not be completed. Please reconnect.')
  let response, data
  try {
    response = await fetcher(TOKEN_URL, {method: 'POST', headers: {'Content-Type': 'application/x-www-form-urlencoded'},
      body: new URLSearchParams({code, code_verifier: verifier, client_id: clientId, client_secret: clientSecret,
        redirect_uri: redirectUri, grant_type: 'authorization_code'})})
    if (!response.ok) throw Error('token exchange failed')
    data = await response.json()
  } catch { fail('authorization_failed', 'Drive authorization could not be completed. Please reconnect.') }
  if (!validOpaque(data?.access_token, 8192) || !validOpaque(data?.refresh_token, 8192) ||
      String(data.token_type).toLowerCase() !== 'bearer' || !scopesAllowed(data.scope))
    fail('authorization_failed', 'Google did not grant the required offline Drive access. Please reconnect.')
  let profile
  try {
    response = await fetcher(USERINFO_URL, {headers: {Authorization: `Bearer ${data.access_token}`}})
    if (!response.ok) throw Error('account check failed')
    profile = await response.json()
  } catch { fail('authorization_failed', 'The Google account could not be verified. Please reconnect.') }
  if (profile?.email_verified !== true || typeof profile.email !== 'string' || profile.email.toLowerCase() !== ownerEmail.toLowerCase())
    fail('wrong_account', 'Connect the designated owner Google account.')
  return {refreshToken: data.refresh_token, accessToken: data.access_token}
}

async function encryptionKey(keyText) {
  const bytes = unbase64url(keyText)
  if (bytes.length !== 32) fail('configuration', 'A 256-bit Drive encryption key is required.')
  return crypto.subtle.importKey('raw', bytes, {name: 'AES-GCM'}, false, ['encrypt', 'decrypt'])
}

// Only ciphertext and IV belong in server-only storage. Keep the key in a
// separate secret and keep every plaintext token out of logs and source code.
export async function sealRefreshToken(refreshToken, keyText) {
  if (!validOpaque(refreshToken, 8192)) fail('authorization_failed', 'A valid Drive connection is required.')
  const key = await encryptionKey(keyText), iv = crypto.getRandomValues(new Uint8Array(12))
  const encrypted = await crypto.subtle.encrypt({name: 'AES-GCM', iv, additionalData: aad}, key, encoder.encode(refreshToken))
  return {version: 1, iv: base64url(iv), ciphertext: base64url(new Uint8Array(encrypted))}
}

export async function openRefreshToken(record, keyText) {
  const key = await encryptionKey(keyText)
  try {
    if (record?.version !== 1) throw Error('version')
    const iv = unbase64url(record.iv), ciphertext = unbase64url(record.ciphertext)
    if (iv.length !== 12 || ciphertext.length < 17 || ciphertext.length > 8208) throw Error('size')
    const plain = await crypto.subtle.decrypt({name: 'AES-GCM', iv, additionalData: aad}, key, ciphertext)
    const token = decoder.decode(plain)
    if (!validOpaque(token, 8192)) throw Error('token')
    return token
  } catch { fail('connection_invalid', 'The Drive connection cannot be read. Please reconnect.') }
}

export async function refreshAccessToken({refreshToken, clientId, clientSecret, fetcher = fetch}) {
  if (!validOpaque(refreshToken, 8192) || !validOpaque(clientId) || !validOpaque(clientSecret))
    fail('configuration', 'Drive authorization is not configured.')
  let response, data
  try {
    response = await fetcher(TOKEN_URL, {method: 'POST', headers: {'Content-Type': 'application/x-www-form-urlencoded'},
      body: new URLSearchParams({refresh_token: refreshToken, client_id: clientId, client_secret: clientSecret,
        grant_type: 'refresh_token'})})
    if (!response.ok) throw Error('refresh failed')
    data = await response.json()
  } catch { fail('reconnect_required', 'Drive access needs to be reconnected before photos can be used.') }
  if (!validOpaque(data?.access_token, 8192) || String(data.token_type).toLowerCase() !== 'bearer' ||
      (data.scope !== undefined && !scopesAllowed(data.scope)))
    fail('reconnect_required', 'Drive access needs to be reconnected before photos can be used.')
  return data.access_token
}

async function driveGet(url, accessToken, fetcher) {
  try {
    const response = await fetcher(url, {headers: {Authorization: `Bearer ${accessToken}`}})
    if (!response.ok) throw Error('Drive request failed')
    return await response.json()
  } catch { fail('folder_unavailable', 'The existing Drive folder could not be checked. Reconnect or select it again.') }
}

// Both the folder and its original My Drive parent are fixed by server config.
// Missing or paginated permission data fails closed instead of guessing privacy.
export async function verifyPrivateItem({folderId, parentId, ownerEmail, accessToken, expectedName, mimeType, expectedSize, fetcher = fetch}) {
  if (!validOpaque(folderId) || !validOpaque(parentId) || !validOpaque(accessToken, 8192) || typeof ownerEmail !== 'string')
    fail('configuration', 'The existing Drive folder is not configured.')
  const base = `${DRIVE_URL}/files/${encodeURIComponent(folderId)}`
  const metadataUrl = new URL(base)
  metadataUrl.searchParams.set('fields', 'id,name,mimeType,parents,trashed,shared,ownedByMe,owners(emailAddress),driveId,size')
  const permissionsUrl = new URL(`${base}/permissions`)
  permissionsUrl.searchParams.set('fields', 'nextPageToken,permissions(type,role,emailAddress,deleted,permissionDetails(inherited))')
  permissionsUrl.searchParams.set('pageSize', '100')
  const [file, list] = await Promise.all([driveGet(metadataUrl, accessToken, fetcher), driveGet(permissionsUrl, accessToken, fetcher)])
  const sameOwner = email => typeof email === 'string' && email.toLowerCase() === ownerEmail.toLowerCase()
  const ownerOnly = Array.isArray(list?.permissions) && list.permissions.length === 1 && !list.nextPageToken &&
    list.permissions[0].type === 'user' && list.permissions[0].role === 'owner' &&
    list.permissions[0].deleted !== true && sameOwner(list.permissions[0].emailAddress) &&
    (!list.permissions[0].permissionDetails || (Array.isArray(list.permissions[0].permissionDetails) &&
      list.permissions[0].permissionDetails.every(detail => detail.inherited === false)))
  if (file?.id !== folderId || file.name !== expectedName || file.mimeType !== mimeType || file.trashed !== false ||
      file.shared !== false || file.ownedByMe !== true || file.driveId || !Array.isArray(file.parents) ||
      file.parents.length !== 1 || file.parents[0] !== parentId || !Array.isArray(file.owners) ||
      file.owners.length !== 1 || !sameOwner(file.owners[0].emailAddress) || !ownerOnly ||
      (expectedSize !== undefined && String(file.size) !== String(expectedSize)))
    fail('folder_unsafe', 'A Drive item is not private, owned by this account, and in its expected location.')
  return {verified: true}
}

export async function verifyRootFolder(options) {
  return verifyPrivateItem({...options, expectedName: 'IDCards', mimeType: FOLDER_TYPE})
}

export {DRIVE_SCOPE}

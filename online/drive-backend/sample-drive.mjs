// Owner-only fictional photo test. This is not a student-upload endpoint.
import {ConnectionError, verifyPrivateItem, verifyRootFolder} from './connection.mjs'
import {sampleJpeg} from './sample-jpeg.mjs'

const api = 'https://www.googleapis.com/drive/v3'
const folderName = 'TEST-ONLY-SCH-A1B2C3D4'
const folderType = 'application/vnd.google-apps.folder'
const photoType = 'image/jpeg'
const maxSampleBytes = 300000
const fail = (code, message) => { throw new ConnectionError(code, message) }
const auth = token => ({Authorization: `Bearer ${token}`})
const validId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,512}$/.test(value)

async function googleJson(url, token, fetcher) {
  try {
    const response = await fetcher(url, {headers: auth(token)})
    if (!response.ok) throw Error('Google request failed')
    return await response.json()
  } catch { fail('sample_unavailable', 'The sample photo test is unavailable. Please try again later.') }
}

export async function generateSampleIds({accessToken, fetcher = fetch}) {
  const url = new URL(`${api}/files/generateIds`)
  url.search = new URLSearchParams({count: '2', space: 'drive', type: 'files'}).toString()
  const result = await googleJson(url, accessToken, fetcher)
  if (!Array.isArray(result.ids) || result.ids.length !== 2 || !result.ids.every(validId) || result.ids[0] === result.ids[1])
    fail('sample_unavailable', 'The sample photo test is unavailable. Please try again later.')
  return {folderId: result.ids[0], fileId: result.ids[1]}
}

async function checkQuota(token, fetcher) {
  const url = new URL(`${api}/about`)
  url.searchParams.set('fields', 'storageQuota(limit,usage)')
  const {storageQuota} = await googleJson(url, token, fetcher)
  if (!/^\d+$/.test(storageQuota?.limit || '') || !/^\d+$/.test(storageQuota?.usage || ''))
    fail('sample_unavailable', 'Drive storage space could not be checked.')
  if (BigInt(storageQuota.limit) - BigInt(storageQuota.usage) < 1000000n)
    fail('storage_full', 'Drive does not have enough free space for the sample test.')
}

// IDs are reserved in durable storage before creation. A 409 is reconciled by
// checking ownership, location, permissions and bytes; no file is overwritten.
async function createOnce(url, token, contentType, body, fetcher) {
  let response
  try { response = await fetcher(url, {method: 'POST', headers: {...auth(token), 'Content-Type': contentType}, body}) }
  catch { fail('sample_uncertain', 'The sample upload was interrupted. Retry to check the same test file.') }
  if (!response.ok && response.status !== 409) {
    if (response.status >= 500) fail('sample_uncertain', 'The sample upload was interrupted. Retry to check the same test file.')
    fail('sample_unavailable', 'The sample photo test could not be completed. Check the Drive connection.')
  }
}

function multipart(metadata, image) {
  const boundary = `rajeshid-${crypto.randomUUID()}`
  const encoder = new TextEncoder()
  const first = encoder.encode(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n--${boundary}\r\nContent-Type: image/jpeg\r\n\r\n`)
  const last = encoder.encode(`\r\n--${boundary}--\r\n`)
  const body = new Uint8Array(first.length + image.length + last.length)
  body.set(first); body.set(image, first.length); body.set(last, first.length + image.length)
  return {body, contentType: `multipart/related; boundary=${boundary}`}
}

async function sampleBytes(fileId, token, fetcher) {
  let response
  try { response = await fetcher(`${api}/files/${encodeURIComponent(fileId)}?alt=media`, {headers: auth(token)}) }
  catch { fail('sample_unavailable', 'The saved sample photo could not be checked.') }
  if (!response.ok || !response.body) fail('sample_unavailable', 'The saved sample photo could not be checked.')
  const reader = response.body.getReader(), chunks = []
  let size = 0
  try {
    while (true) {
      const {done, value} = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > maxSampleBytes) { await reader.cancel(); throw Error('too large') }
      chunks.push(value)
    }
  } catch { fail('sample_unavailable', 'The saved sample photo could not be checked.') }
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength }
  return bytes
}

export async function uploadAndVerifySample({rootId, rootParentId, folderId, fileId, ownerEmail, accessToken, fetcher = fetch}) {
  if (![rootId, rootParentId, folderId, fileId].every(validId) || folderId === fileId ||
      sampleJpeg.length < 1 || sampleJpeg.length > maxSampleBytes)
    fail('configuration', 'The sample photo test is not configured.')
  await verifyRootFolder({folderId: rootId, parentId: rootParentId, ownerEmail, accessToken, fetcher})
  await checkQuota(accessToken, fetcher)
  const folder = {id: folderId, name: folderName, mimeType: folderType, parents: [rootId]}
  await createOnce(`${api}/files`, accessToken, 'application/json', JSON.stringify(folder), fetcher)
  await verifyPrivateItem({folderId, parentId: rootId, ownerEmail, accessToken, expectedName: folderName, mimeType: folderType, fetcher})
  const name = `TEST-ONLY-${fileId}.jpg`
  const metadata = {id: fileId, name, mimeType: photoType, parents: [folderId], appProperties: {rajeshid: 'fictional-test-v1'}}
  const upload = multipart(metadata, sampleJpeg)
  await createOnce('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart', accessToken,
    upload.contentType, upload.body, fetcher)
  await verifyPrivateItem({folderId: fileId, parentId: folderId, ownerEmail, accessToken, expectedName: name,
    mimeType: photoType, expectedSize: sampleJpeg.length, fetcher})
  const downloaded = await sampleBytes(fileId, accessToken, fetcher)
  if (downloaded.length !== sampleJpeg.length || downloaded.some((value, index) => value !== sampleJpeg[index]))
    fail('sample_mismatch', 'The saved sample photo did not match the test image. No success was recorded.')
  return {verified: true}
}

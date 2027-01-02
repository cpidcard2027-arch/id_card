import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFile,readdir,access} from 'node:fs/promises'

const root=new URL('../online/',import.meta.url), publicDir=new URL('public/',root)

test('Hosting includes the required browser files and excludes local credentials',async()=>{
  const config=JSON.parse(await readFile(new URL('firebase.json',root),'utf8'))
  assert.equal(config.hosting.public,'public')
  const names=await readdir(publicDir)
  for(const name of ['index.html','app.js','cloud.js','domain.js','fields.js','school-links.js','printing.js','crop.js','icons.js','style.css','mark.svg','jszip.js']) assert.ok(names.includes(name),name)
  for(const forbidden of ['Local_staff_codes.txt','.env','.local','firestore.rules']) assert.ok(!names.includes(forbidden),forbidden)
  const html=await readFile(new URL('index.html',publicDir),'utf8')
  assert.match(html,/ONLINE TEST ONLY/)
  assert.match(html,/Do not enter real student data/)
  assert.match(html,/src="\/jszip\.js"/)
  assert.match(html,/src="\/app\.js"/)
  const app=await readFile(new URL('app.js',publicDir),'utf8')
  assert.ok(app.includes('ಪರೀಕ್ಷೆ - SAMPLE ONLY'))
  for(const name of ['app.js','cloud.js','domain.js','printing.js','crop.js']) {
    const source=await readFile(new URL(name,publicDir),'utf8')
    for(const match of source.matchAll(/from\s+['"](\.\/[^'"]+)['"]/g)) await access(new URL(match[1],publicDir))
  }
})

test('Hosting allows the configured Drive backend without allowing all Netlify apps',async()=>{
  const config=JSON.parse(await readFile(new URL('firebase.json',root),'utf8'))
  const client=await readFile(new URL('drive.js',publicDir),'utf8')
  const origin=client.match(/const backend = '(https:\/\/[^']+)'/)?.[1]
  assert.ok(origin)
  const headers=config.hosting.headers.flatMap(entry=>entry.headers)
  const policy=headers.find(header=>header.key==='Content-Security-Policy')?.value
  const connect=policy?.split(';').find(part=>part.trim().startsWith('connect-src '))?.trim().split(/\s+/)
  assert.ok(connect?.includes(origin))
  assert.ok(!connect.includes('https://*.netlify.app'))
})

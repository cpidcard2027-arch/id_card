import {test} from 'node:test'
import assert from 'node:assert/strict'
import JSZip from '../vendor/jszip/jszip.cjs'

globalThis.JSZip=JSZip
const {printFile}=await import('../online/public/printing.js')

test('Online export produces a workbook and matching, distinct photo paths',async()=>{
  const photo=new Uint8Array([255,216,1,2,3,255,217])
  const rows=[
    {id:'one',schoolId:'SCH-12345678',school:'Sample',fullName:'Rajesh Test',admission:'001',father:'=1+1',photo},
    {id:'two',schoolId:'SCH-12345678',school:'Sample',fullName:'Rajesh Test',admission:'002',photo}
  ]
  const file=await printFile(rows,true)
  assert.equal(file.filename,'RajeshID_Final_Export.zip')
  assert.ok(file.bytes instanceof Uint8Array)
  const zip=await JSZip.loadAsync(file.bytes,{checkCRC32:true})
  const paths=Object.keys(zip.files).filter(p=>p.endsWith('.jpg'))
  assert.deepEqual(paths,['Photos/SCH-12345678/Rajesh Test.jpg','Photos/SCH-12345678/Rajesh Test (2).jpg'])
  const workbook=await JSZip.loadAsync(await zip.file('RajeshID_Approved_Students.xlsx').async('uint8array'))
  const sheet=await workbook.file('xl/worksheets/sheet1.xml').async('string')
  assert.ok(paths.every(path=>sheet.includes(path)))
  assert.ok(sheet.includes('>001<')&&sheet.includes('>002<'))
  assert.ok(sheet.includes('>=1+1<')&&!sheet.includes('<f>'))
  assert.deepEqual(await zip.file(paths[0]).async('uint8array'),photo)
})

test('Online export preserves a Kannada photo filename',async()=>{
  const name='ರಾಜೇಶ ಪರೀಕ್ಷೆ',photo=new Uint8Array([255,216,255,217])
  const file=await printFile([{id:'one',schoolId:'SCH-12345678',school:'Sample',fullName:name,photo}],true)
  const zip=await JSZip.loadAsync(file.bytes,{checkCRC32:true})
  assert.ok(zip.file('Photos/SCH-12345678/'+name+'.jpg'))
})

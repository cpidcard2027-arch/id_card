import {test} from 'node:test'
import assert from 'node:assert/strict'
import {cleanDetails, duplicateKey, validPhoto, nextStatus} from '../online/public/domain.js'
import {validate} from '../online/public/fields.js'

const student = {fullName:'  Rajesh   Test ', dob:'2014-07-12', admission:'001', grade:'Class 5'}

test('Student information is normalized while leading zeros are preserved', () => {
  const result = cleanDetails(student)
  assert.equal(result.fullName, 'Rajesh Test')
  assert.equal(result.admission, '001')
  assert.equal(result.degree, '')
  assert.throws(() => cleanDetails({...student, dob:'2014-02-30'}))
  assert.throws(() => cleanDetails({...student, grade:'Other Graduate Degree'}))
})

test('New registrations require class, gender and family contact details',()=>{
  const complete={...student,gender:'Male',father:'Sample parent',mobile:'0000000000',address:'Sample address'}
  assert.deepEqual(validate(complete,{registration:true}),{})
  for(const field of ['grade','gender','father','mobile','address']) {
    assert.equal(validate({...complete,[field]:'  '},{registration:true})[field],'This field is required.',field)
    assert.throws(()=>cleanDetails({...complete,[field]:''},{registration:true}))
  }
  assert.match(validate({...complete,mobile:'123'},{registration:true}).mobile,/valid phone/)
  assert.doesNotThrow(()=>cleanDetails(student),'older records can still be edited or restored')
})

test('Duplicate keys treat name spacing and case consistently', async () => {
  const a = await duplicateKey(cleanDetails(student))
  const b = await duplicateKey(cleanDetails({...student, fullName:'rajesh test'}))
  const c = await duplicateKey(cleanDetails({...student, admission:'1'}))
  assert.equal(a, b)
  assert.notEqual(a, c)
  assert.match(a, /^[a-f0-9]{64}$/)
})

test('Preview photos must be bounded JPEG data URLs', () => {
  const image = Buffer.alloc(520, 3)
  image[0]=0xff; image[1]=0xd8; image[518]=0xff; image[519]=0xd9
  assert.equal(validPhoto('data:image/jpeg;base64,'+image.toString('base64')), true)
  assert.equal(validPhoto('data:image/png;base64,'+image.toString('base64')), false)
  assert.equal(validPhoto('data:image/jpeg;base64,broken'), false)
  const oversized=Buffer.alloc(300001, 3)
  oversized[0]=0xff; oversized[1]=0xd8; oversized[299999]=0xff; oversized[300000]=0xd9
  assert.equal(validPhoto('data:image/jpeg;base64,'+oversized.toString('base64')), false)
})

test('Principal and owner status transitions remain separate', () => {
  assert.equal(nextStatus('principal','Pending','approve'), 'Approved')
  assert.equal(nextStatus('principal','Approved','save'), 'Pending')
  assert.equal(nextStatus('principal','Pending','delete'), 'Deleted')
  assert.equal(nextStatus('owner','Deleted','restore'), 'Pending')
  assert.throws(() => nextStatus('principal','Deleted','restore'))
  assert.throws(() => nextStatus('owner','Pending','approve'))
  assert.throws(() => nextStatus('principal','Pending','unapprove'))
})

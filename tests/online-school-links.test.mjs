import {test} from 'node:test'
import assert from 'node:assert/strict'
import {registrationPath, principalPath, registrationContext} from '../online/public/school-links.js'

const schoolA={id:'SCH-AAAAAAAA',name:'Sample School A',active:true}
const schoolB={id:'SCH-BBBBBBBB',name:'Sample School B',active:true}
const inactive={id:'SCH-CCCCCCCC',name:'Inactive School',active:false}
const schools=[schoolA,schoolB,inactive]

test('Each school has distinct registration and matching principal links',()=>{
  assert.equal(registrationPath(schoolA.id),'/register/SCH-AAAAAAAA')
  assert.equal(principalPath(schoolA.id),'/principal/SCH-AAAAAAAA')
  assert.notEqual(registrationPath(schoolA.id),registrationPath(schoolB.id))
  assert.deepEqual(registrationContext(registrationPath(schoolB.id),schools),{linked:true,school:schoolB})
  assert.deepEqual(registrationContext(registrationPath(schoolA.id)+'/',schools),{linked:true,school:schoolA})
})

test('Invalid, missing or inactive school links do not select another school',()=>{
  for(const path of ['/register','/register/','/register/invalid','/register/SCH-DDDDDDDD',
    '/register/SCH-CCCCCCCC','/register/SCH-AAAAAAAA/extra']) {
    assert.deepEqual(registrationContext(path,schools),{linked:true,school:null},path)
  }
  assert.deepEqual(registrationContext('/',schools),{linked:false,school:null})
})

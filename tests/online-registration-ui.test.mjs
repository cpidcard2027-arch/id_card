import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {webcrypto} from 'node:crypto'
import vm from 'node:vm'

const root=new URL('../online/public/',import.meta.url)
const [source,fieldsSource,linksSource]=await Promise.all(
  ['app.js','fields.js','school-links.js'].map(file=>readFile(new URL(file,root),'utf8'))
)
const schoolA={id:'SCH-AAAAAAAA',name:'Sample School A',city:'Test City',active:true}
const schoolB={id:'SCH-BBBBBBBB',name:'Sample School B',city:'Test City',active:true}

// Exercise the real page code with a small DOM and a fake backend; live
// Firestore authorization is covered separately by the emulator tests.
async function page(pathname,{session=null,clipboardFails=false,driveClient={}}={}){
  const registrations=[],copied=[],prompts=[]
  const basic=()=>({classList:{add(){},remove(){},toggle(){}},focus(){},scrollIntoView(){},setAttribute(){},removeAttribute(){}})
  const form=(html='')=>{
    const inputs=[...html.matchAll(/<(?:input|select|textarea)\b[^>]*\bname="([^"]+)"[^>]*>/g)]
      .map(m=>({...basic(),name:m[1],closest:()=>({hidden:false})}))
    const errors=new Map(inputs.map(input=>[input.name,basic()]))
    return {...basic(),errors,querySelector(s){
      if(s==='[type=submit]')return basic()
      if(s.startsWith('#err-'))return errors.get(s.slice(5))||null
      const named=/^\[name=(.+)\]$/.exec(s)
      return named?inputs.find(input=>input.name===named[1])||null:null
    },querySelectorAll:s=>s==='[name]'?inputs:[]}
  }
  const main={...basic(),_html:'',actions:[],form:null,
    set innerHTML(value){
      this._html=value;this.form=form(value)
      this.actions=[...value.matchAll(/<button\b[^>]*data-action="([^"]*)"[^>]*>/g)].map(m=>({...basic(),dataset:{action:m[1]}}))
    },
    get innerHTML(){return this._html},
    querySelector:()=>null,querySelectorAll:s=>s==='[data-action]'?main.actions:[]
  }
  const top={...basic(),_html:'',actions:[],
    set innerHTML(value){this._html=value;this.actions=[...value.matchAll(/<button\b[^>]*data-action="([^"]*)"[^>]*>/g)].map(m=>({...basic(),dataset:{action:m[1]}}))},
    get innerHTML(){return this._html}
  }
  const manager={...basic(),_html:'',registration:[],principal:[],toggles:[],
    set innerHTML(value){
      this._html=value
      this.registration=[...value.matchAll(/data-registration-link="([^"]+)"/g)].map(m=>({...basic(),dataset:{registrationLink:m[1]}}))
      this.principal=[...value.matchAll(/data-principal-link="([^"]+)"/g)].map(m=>({...basic(),dataset:{principalLink:m[1]}}))
      this.toggles=[...value.matchAll(/data-toggle="([^"]+)"/g)].map(m=>({...basic(),dataset:{toggle:m[1]}}))
    },get innerHTML(){return this._html}
  }
  const drivePanel={...basic(),_html:'',actions:[],
    set innerHTML(value){this._html=value;this.actions=[...value.matchAll(/<button\b[^>]*data-action="([^"]*)"[^>]*>/g)].map(m=>({...basic(),dataset:{action:m[1]}}))},
    get innerHTML(){return this._html},querySelector(selector){
      const action=/^\[data-action=(.+)\]$/.exec(selector)
      return action?this.actions.find(button=>button.dataset.action===action[1])||null:null
    }}
  const dialog={...basic(),open:false},toast=basic(),records={...basic(),innerHTML:''}
  const addSchool=form(),controls=new Map(),confirmBox={checked:true,reportValidity(){}}
  const getControl=s=>{if(!controls.has(s))controls.set(s,basic());return controls.get(s)}
  const document={hidden:false,querySelector(selector){
    if(selector==='#main')return main
    if(selector==='#top')return top
    if(selector==='#dialog')return dialog
    if(selector==='#toast')return toast
    if(selector==='#registration')return main.form
    if(selector==='#confirm')return confirmBox
    if(selector==='#management')return manager
    if(selector==='#drive-connection')return drivePanel
    if(selector==='#add-school')return addSchool
    if(selector==='#records')return records
    if(selector==='#dlcount'&&!main.innerHTML.includes('id="dlcount"'))return null
    const action=/^\[data-action=(.+)\]$/.exec(selector)
    if(action)return [...main.actions,...top.actions].find(b=>b.dataset.action===action[1])||null
    return getControl(selector)
  },querySelectorAll(selector){
    if(selector==='[data-registration-link]')return manager.registration
    if(selector==='[data-principal-link]')return manager.principal
    if(selector==='[data-toggle]')return manager.toggles
    return []
  }}
  const api=async (url,payload)=>{
    if(url==='schools')return [schoolA,schoolB]
    if(url==='session')return session
    if(url.startsWith('records?'))return {identity:session,students:[],schools:[schoolA,schoolB],revision:'1'}
    if(url==='register'){registrations.push(payload);return {ok:true}}
    throw Error('Unexpected test request: '+url)
  }
  const context=vm.createContext({document,location:{pathname,origin:'https://example.test'},
    window:{scrollTo(){},addEventListener(){}},navigator:{clipboard:{writeText:async value=>{
      if(clipboardFails)throw Error('clipboard unavailable')
      copied.push(value)
    }}},
    confirm:()=>true,prompt:(...args)=>prompts.push(args),crypto:webcrypto,URL,Date,
    setInterval(){},setTimeout(){},clearTimeout(){},console})
  const synthetic=(values,id)=>new vm.SyntheticModule(Object.keys(values),function(){
    for(const [key,value] of Object.entries(values))this.setExport(key,value)
  },{context,identifier:id})
  const modules={
    './icons.js':synthetic({icons:{}},'icons'),
    './fields.js':new vm.SourceTextModule(fieldsSource,{context,identifier:'fields'}),
    './school-links.js':new vm.SourceTextModule(linksSource,{context,identifier:'school-links'}),
    './crop.js':synthetic({samplePhoto:()=> 'data:image/jpeg;base64,c2FtcGxl',cropper(){}},'crop'),
    './cloud.js':synthetic({api,createAccount(){},resetPassword(){},resendVerification(){}},'cloud'),
    './printing.js':synthetic({manifest(){},printFile(){}},'printing'),
    './drive.js':synthetic({driveClient},'drive')
  }
  const testSource=source.replace(/\nroute\(\)\s*$/, '\nexport {route,schoolAdmin,driveOffice}; export function setSchoolData(value){staffData=value}\n')
  assert.notEqual(testSource,source,'test harness must call the page route explicitly')
  const app=new vm.SourceTextModule(testSource,{context,identifier:'app'})
  await app.link(spec=>{if(!modules[spec])throw Error('Unknown import '+spec);return modules[spec]})
  await app.evaluate()
  return {app:app.namespace,main,manager,drivePanel,records,copied,prompts,registrations,controls}
}

test('Drive connection screen explains test storage and requires selecting the existing folder',async()=>{
  const driveClient={status:async()=>({state:'select-folder'}),chooseFolder:async()=>({state:'folder-verified'}),
    testPhoto:async()=>({state:'sample-verified'}),connect:async()=>{}}
  const p=await page('/owner',{session:{role:'owner'},driveClient})
  await p.app.driveOffice()
  assert.match(p.drivePanel.innerHTML,/Student photos still use fictional-data test storage/)
  assert.match(p.drivePanel.innerHTML,/Choose the existing IDCards folder/)
  const choose=p.drivePanel.querySelector('[data-action=drive-folder]')
  await choose.onclick({currentTarget:choose})
  assert.match(p.drivePanel.innerHTML,/owner account and existing IDCards folder have been verified/)
  const testPhoto=p.drivePanel.querySelector('[data-action=drive-test]')
  await testPhoto.onclick({currentTarget:testPhoto})
  assert.match(p.drivePanel.innerHTML,/fictional sample image was saved privately in Drive and read back successfully/)
  assert.doesNotMatch(p.drivePanel.innerHTML,/photos are stored in Google Drive/i)
})

test('A school link locks the form, keeps the school for sample data, and returns to the same form',async()=>{
  const p=await page('/register/'+schoolB.id)
  await p.app.route()
  assert.ok(p.main.innerHTML.indexOf('data-school-heading')<p.main.innerHTML.indexOf('<h1>Student registration'))
  assert.equal(p.controls.get('[data-school-heading]').textContent,schoolB.name)
  assert.equal(p.controls.get('[data-school-heading]').hidden,false)
  assert.match(p.main.innerHTML,/value="Sample School B" readonly/)
  assert.match(p.main.innerHTML,/type="hidden" name="schoolId" value="SCH-BBBBBBBB"/)
  assert.doesNotMatch(p.main.innerHTML,/<select[^>]*name="schoolId"/)
  const sample=p.main.actions.find(b=>b.dataset.action==='sample')
  assert.ok(sample);sample.onclick()
  p.main.form.oninput({target:{name:'schoolId',value:schoolA.id,tagName:'INPUT',removeAttribute(){}}})
  for(let step=0;step<4;step++)await p.main.form.onsubmit({preventDefault(){}})
  assert.equal(p.registrations.length,1)
  assert.equal(p.registrations[0].schoolId,schoolB.id)
  assert.match(p.main.innerHTML,/href="\/register\/SCH-BBBBBBBB">Register another student/)
  assert.match(p.main.innerHTML,/href="\/principal\/SCH-BBBBBBBB">Principal review/)
})

test('Class, gender and family contact fields are marked and enforced as required',async()=>{
  const p=await page('/register/'+schoolA.id)
  await p.app.route()
  for(const field of ['grade','gender']) {
    assert.match(p.main.innerHTML,new RegExp('<label for="f-'+field+'">[^<]+ <b>\\*</b>'))
    assert.match(p.main.innerHTML,new RegExp('name="'+field+'" id="f-'+field+'"[^>]* required'))
  }
  await p.main.form.onsubmit({preventDefault(){}})
  assert.equal(p.main.form.errors.get('grade').textContent,'This field is required.')
  assert.equal(p.main.form.errors.get('gender').textContent,'This field is required.')
  assert.match(p.main.innerHTML,/Student details/)
  p.main.actions.find(b=>b.dataset.action==='sample').onclick()
  await p.main.form.onsubmit({preventDefault(){}})
  for(const field of ['father','mobile','address']) {
    assert.match(p.main.innerHTML,new RegExp('<label for="f-'+field+'">[^<]+ <b>\\*</b>'))
    assert.match(p.main.innerHTML,new RegExp('name="'+field+'" id="f-'+field+'"[^>]* required'))
    p.main.form.oninput({target:{name:field,value:'',tagName:'INPUT',removeAttribute(){}}})
  }
  await p.main.form.onsubmit({preventDefault(){}})
  for(const field of ['father','mobile','address']) assert.equal(p.main.form.errors.get(field).textContent,'This field is required.')
  assert.match(p.main.innerHTML,/Family & contact/)
  assert.equal(p.registrations.length,0)
})

test('The school heading and family details update in the live card preview',async()=>{
  const p=await page('/')
  await p.app.route()
  assert.equal(p.controls.get('[data-school-heading]').hidden,true)
  p.main.form.oninput({target:{name:'schoolId',value:schoolB.id,tagName:'INPUT',removeAttribute(){}}})
  assert.equal(p.controls.get('[data-school-heading]').textContent,schoolB.name)
  assert.equal(p.controls.get('[data-school-heading]').hidden,false)
  p.main.actions.find(b=>b.dataset.action==='sample').onclick()
  await p.main.form.onsubmit({preventDefault(){}})
  for(const [field,value] of [['father','Sample Parent'],['mobile','0000000000'],['address','ಪರೀಕ್ಷೆ ರಸ್ತೆ, Sample City']]) {
    p.main.form.oninput({target:{name:field,value,tagName:'INPUT',removeAttribute(){}}})
    assert.equal(p.controls.get('[data-id='+field+']').textContent,value)
  }
})

test('The general registration page still offers a school choice',async()=>{
  const p=await page('/')
  await p.app.route()
  assert.match(p.main.innerHTML,/<select[^>]*name="schoolId"/)
  assert.match(p.main.innerHTML,/Sample School A/)
  assert.match(p.main.innerHTML,/Sample School B/)
  p.main.actions.find(b=>b.dataset.action==='sample').onclick()
  for(let step=0;step<4;step++)await p.main.form.onsubmit({preventDefault(){}})
  assert.equal(p.registrations[0].schoolId,schoolA.id)
  assert.match(p.main.innerHTML,/href="\/">Register another student/)
})

test('An unavailable school link shows an error rather than another school form',async()=>{
  const p=await page('/register/SCH-CCCCCCCC')
  await p.app.route()
  assert.match(p.main.innerHTML,/School link unavailable/)
  assert.doesNotMatch(p.main.innerHTML,/id="registration"/)
  assert.equal(p.registrations.length,0)
})

test('School management copies both links for each school',async()=>{
  const p=await page('/owner')
  p.app.setSchoolData({schools:[schoolA,schoolB]})
  p.app.schoolAdmin()
  assert.equal(p.manager.registration.length,2)
  assert.equal(p.manager.principal.length,2)
  await p.manager.registration[1].onclick()
  await p.manager.principal[1].onclick()
  assert.deepEqual(p.copied,['https://example.test/register/SCH-BBBBBBBB','https://example.test/principal/SCH-BBBBBBBB'])
})

test('The link remains available when clipboard access is blocked',async()=>{
  const p=await page('/owner',{clipboardFails:true})
  p.app.setSchoolData({schools:[schoolA]})
  p.app.schoolAdmin()
  await p.manager.registration[0].onclick()
  assert.deepEqual(p.prompts,[['Student registration link','https://example.test/register/SCH-AAAAAAAA']])
})

test('A principal can copy the registration link for their school',async()=>{
  const session={role:'principal',schoolId:schoolB.id,school:schoolB.name}
  const p=await page('/principal/'+schoolB.id,{session})
  await p.app.route()
  const copy=p.main.actions.find(b=>b.dataset.action==='copyRegistration')
  assert.ok(copy)
  await copy.onclick()
  assert.deepEqual(p.copied,['https://example.test/register/SCH-BBBBBBBB'])
  assert.match(p.records.innerHTML,/href="\/register\/SCH-BBBBBBBB"/)
})

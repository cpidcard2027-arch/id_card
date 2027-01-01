import {icons} from './icons.js'
import {grades,fields,maxLength,registrationRequired,choices,validate,normalizedName,isOther,formatDate} from './fields.js'
import {samplePhoto,cropper} from './crop.js'
import {api,createAccount,resetPassword,resendVerification} from './cloud.js'
import {manifest,printFile} from './printing.js'
import {registrationPath,principalPath,registrationContext} from './school-links.js'
import {driveClient} from './drive.js'
const $=(s,el=document)=>el.querySelector(s)
const $$=(s,el=document)=>Array.from(el.querySelectorAll(s))
const main=$('#main'),dialog=$('#dialog')
const h=v=>String(v??'').replace(/[&<>"']/g,s=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[s]))
const icon=(n,z=19)=>'<svg aria-hidden="true" width="'+z+'" height="'+z+'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">'+(icons[n]||[]).map(([tag,attrs])=>'<'+tag+' '+Object.entries(attrs).map(([k,v])=>k+'="'+h(v)+'"').join(' ')+'/>').join('')+'</svg>'
let noticeTimer
function notice(text){
  const problem=dialog.open&&$('#problem',dialog)
  if(problem){
    problem.innerHTML=hint(text,true)
    problem.scrollIntoView({block:'nearest'})
    return
  }
  const el=$('#toast');el.textContent=text;el.classList.add('show')
  clearTimeout(noticeTimer);noticeTimer=setTimeout(()=>el.classList.remove('show'),3900)
}
const button=(type,label,ic='',style='secondary',extra='')=>'<button type="button" data-action="'+type+'" class="'+style+'" '+extra+'>'+(ic?icon(ic,17):'')+h(label)+'</button>'
const hint=(text,bad=false)=>'<div class="hint'+(bad?' warning':'')+'">'+icon(bad?'CircleAlert':'Info',17)+'<span>'+h(text)+'</span></div>'
const options=(arr,val)=>arr.map(s=>'<option value="'+h(s)+'" '+(s===val?'selected':'')+'>'+h(s)+'</option>').join('')
const schoolOpts=(arr,val)=>arr.map(s=>'<option value="'+h(s.id)+'" '+(val===s.id?'selected':'')+'>'+h(s.name)+' · '+h(s.city)+'</option>').join('')
let active=[],session=null,staffData=null,mode='',phase=0,view='list',filter='',gradeFilter='',search='',draft={},saving=false,linkedSchool=null,driveNote=''
const levels=['Student','Family','Photo','Review']
const studentKeys=['fullName','dob','admission','year','grade','degree','section','gender','blood','roll']
const familyKeys=['father','mother','guardian','mobile','alternate','address']
const fresh=()=>({year:yearDefault(),requestId:crypto.randomUUID(),...(linkedSchool?{schoolId:linkedSchool.id}:{})})
function yearDefault(){const now=new Date(),y=now.getFullYear()-(now.getMonth()<5?1:0);return y+'–'+String(y+1).slice(-2)}
draft=fresh()
function header(){
  $('#top').innerHTML=`<div class="wrap headerbar">
    <a href="/" class="brand"><img src="/mark.svg" alt="" width="39" height="39">Rajesh<span>ID</span></a>
    <nav aria-label="Main navigation">${[['register','/','UserRoundPlus','Registration'],['principal','/principal','School','Principal'],['owner','/owner','Building2','School office']].map(([n,url,ic,name])=>`<a href="${url}" ${n===mode?'aria-current="page"':''}>${icon(ic,18)}${name}</a>`).join('')}</nav>
    <div class="local">${icon('Laptop',16)} Online test</div>
    ${session?button('out','Sign out','LogOut','text'):''}</div>`
  if(session)$('[data-action=out]').onclick=async()=>{try{await api('logout',{});location.reload()}catch(e){notice(e.message)}}
}
function head(title,sub,actions='',prefix=''){
  document.title='RajeshID · '+title
  return `<div class="pagehead"><div>${prefix}<h1>${h(title)}</h1><p>${h(sub)}</p></div>${actions}</div>`
}
function field(k,obj,cls=''){
  const val=obj[k]??'', required=['schoolId','fullName','dob','admission'].includes(k)||obj===draft&&registrationRequired.includes(k)||k==='degree'&&isOther(obj.grade)
  const label=k==='schoolId'?'School':fields[k]
  const attributes=`name="${k}" id="f-${k}" autocomplete="off" ${required?'required':''} maxlength="${maxLength[k]||100}" aria-describedby="err-${k}"`
  const placeholder={fullName:'Name as it should appear on the card',admission:'e.g. 00428',year:'2026–27',section:'e.g. A',roll:'e.g. 12',mobile:'Mobile number',alternate:'Optional',address:'House, street, town and postal code',degree:'Enter degree name'}[k]||''
  let input
  if(k==='schoolId'&&linkedSchool){
    input=`<input id="f-schoolId" type="text" value="${h(linkedSchool.name)}" readonly aria-describedby="school-linked"><input type="hidden" name="schoolId" value="${h(linkedSchool.id)}"><small id="school-linked">This registration link is for ${h(linkedSchool.name)}.</small>`
  }else if(k==='schoolId'||choices[k]){
    const opts=k==='schoolId'?schoolOpts(active,val):k==='grade'?Object.entries(grades).map(([group,list])=>'<optgroup label="'+group+'">'+options(list,val)+'</optgroup>').join(''):options(choices[k],val)
    input=`<div class="selectinput">${k==='schoolId'?icon('School',18):''}<select ${attributes} class="${!val?'muted':''}"><option value="">${k==='schoolId'?'Choose your school':k==='grade'?'Select class or degree':'Select'}</option>${opts}</select>${icon('ChevronDown',16)}</div>`
  }else if(k==='address')input=`<textarea ${attributes} rows="2" placeholder="${placeholder}">${h(val)}</textarea>`
  else input=`<input ${attributes} type="${k==='dob'?'date':k==='mobile'||k==='alternate'?'tel':'text'}" value="${h(val)}" placeholder="${placeholder}">`
  return `<div class="field ${cls}" ${k==='degree'&&!isOther(obj.grade)?'hidden':''}><label for="f-${k}">${label}${required?' <b>*</b>':''}</label>${input}<small id="err-${k}" class="field-err"></small></div>`
}
function formgrid(keys,obj){return '<div class="fields">'+keys.map(k=>field(k,obj,['fullName','address','degree','guardian'].includes(k)?'wide':'')).join('')+'</div>'}
function wireFields(form,obj){
  form.oninput=e=>{
    const el=e.target,k=el.name;if(!k)return
    obj[k]=el.value
    if(el.tagName==='SELECT')el.classList.toggle('muted',!el.value)
    el.removeAttribute('aria-invalid')
    const msg=$('#err-'+k,form);if(msg)msg.textContent=''
    if(k==='grade'){
      const degree=$('[name=degree]',form)
      degree.closest('.field').hidden=!isOther(el.value);degree.required=isOther(el.value)
      if(!isOther(el.value)){obj.degree='';degree.value=''}
    }
    if(obj===draft)updateID()
  }
}
function check(form,obj){
  const errs=validate(obj,{registration:obj===draft})
  if($('[name=schoolId]',form)&&!obj.schoolId)errs.schoolId='Please select a school.'
  let first
  for(const el of $$('[name]',form)){
    const k=el.name
    if(errs[k]){
      el.setAttribute('aria-invalid','true');$('#err-'+k,form).textContent=errs[k]
      first??=el
    }
  }
  first?.focus()
  return !first
}
function card(){
  return `<aside class="side"><div class="preview-banner"><span>${icon('IdCard',19)} Live preview</span><small><i></i> Draft</small></div>
    <div class="preview-stage">
      <div class="strap"></div>
      <div class="identity">
        <div class="punch"></div><div class="clasp"></div>
        <div class="card-top"><div class="badge-school">${icon('GraduationCap',27)}<span data-id="school">School name</span></div><div class="cardlabel">STUDENT IDENTITY CARD</div></div>
        <div class="badge-photo">${draft.photo?'<img src="'+draft.photo+'" alt="Cropped student">':'<svg class="avatar" viewBox="0 0 108 144" aria-hidden="true"><circle cx="54" cy="57" r="24"/><path d="M9 144v-11a45 42 0 0 1 90 0v11Z"/></svg>'}</div>
        <div class="badge-name" data-id="name">Student name</div><div class="badge-grade" data-id="class">Class &amp; section</div>
        <div class="badge-pair"><div>Student ID<strong data-id="id">—</strong></div><div>Year<strong data-id="year">—</strong></div></div>
        <div class="badge-details"><div><span>Father</span><strong data-id="father">—</strong></div><div><span>Address</span><strong data-id="address">—</strong></div><div><span>Mobile</span><strong data-id="mobile">—</strong></div></div>
        <div class="card-foot"></div>
      </div>
    </div>
    <p class="preview-note">${icon('Eye',16)} Updates as you fill out the form</p>
    <div class="privacy">${icon('ShieldCheck',20)}<span><strong>Fictional test data only</strong>Test records and sample photos are shared online. Do not enter real student information.</span></div>
  </aside>`
}
function updateID(){
  const item=active.find(s=>s.id===draft.schoolId)
  const grade=[draft.degree||draft.grade,draft.section].filter(Boolean).join(' · ')
  const schoolHeading=$('[data-school-heading]')
  if(schoolHeading){schoolHeading.textContent=item?.name||'';schoolHeading.hidden=!item}
  for(const [k,v] of Object.entries({school:item?.name||'School name',name:draft.fullName?.trim()||'Student name',class:grade||'Class & section',id:draft.admission||'—',year:draft.year||'—',father:draft.father?.trim()||'—',mobile:draft.mobile?.trim()||'—',address:draft.address?.trim()||'—'})){
    const target=$('[data-id='+k+']');if(!target)continue
    target.textContent=v;target.classList.toggle('compact',v.length>(k==='name'?19:24))
  }
}
const editPhoto=()=>`<div class="upload-area">
  <input type="file" accept="image/jpeg,image/png,image/webp" hidden>
  <div data-upload class="dropzone">${icon('Camera',42)}<h3>Choose a portrait</h3><p>JPG, PNG or WebP · Up to 15 MB</p>
    <button type="button" data-pick class="primary">${icon('ImagePlus')} Choose photo</button>
    <button type="button" data-sample-photo class="text">Use sample portrait</button></div>
  <div data-editor class="editor" hidden><div class="crop-frame"><canvas aria-label="Crop area. Drag or use arrow keys to reposition." width="600" height="800" tabindex="0"></canvas></div>
    <div class="edits"><h3>Adjust the crop</h3><p>Drag the portrait to centre the face. The photo will be saved at 600 × 800 pixels.</p>
    <div class="zoom-label">Zoom <span data-level></span></div><input aria-label="Zoom" type="range" min="1" max="4" step="0.01" value="1">
    <small data-weak hidden>Low resolution. A larger image may print better.</small>
    <div class="row"><button type="button" data-reset class="text">${icon('RotateCcw',16)} Reset</button><button type="button" data-pick class="text">Replace</button></div>
    <button type="button" data-apply class="primary">${icon('Crop')} Apply crop</button></div></div>
</div>`
function reviewPart(obj,keys){
  return '<dl>'+keys.filter(k=>obj[k]).map(k=>'<div><dt>'+fields[k]+'</dt><dd>'+h(k==='dob'?formatDate(obj[k]):obj[k])+'</dd></div>').join('')+'</dl>'
}
function drawForm(cropping=false){
  let html
  if(!phase){
    html=`<div class="fields student-fields">${field('schoolId',draft,'span2')}${field('year',draft)}${field('fullName',draft,'wide')}
    <div class="wide split">${field('dob',draft)}${field('admission',draft)}</div>
    ${field('grade',draft,'span2')}${field('section',draft)}${field('degree',draft,'wide')}
    ${['roll','gender','blood'].map(k=>field(k,draft)).join('')}</div>`
  }else if(phase===1)html=`<p class="desc">Add the family and contact details needed on the card. Fields marked * are required.</p>`+formgrid(familyKeys,draft)
  else if(phase===2){
    html=draft.photo&&!cropping?`<div class="photo-ready"><img src="${draft.photo}" alt="Student portrait"><div><h3>${icon('CircleCheck')} Portrait ready</h3><p>600 × 800 pixels · JPEG</p>${button('changePhoto','Edit or replace','Crop')}</div></div>`:editPhoto()
  }else{
    html=`<div class="review"><section><h3>${h(active.find(s=>s.id===draft.schoolId)?.name)} ${button('edit0','Edit','Pencil','text')}</h3>${reviewPart(draft,studentKeys)}</section><section><h3>Family details ${button('edit1','Edit','Pencil','text')}</h3>${familyKeys.some(k=>draft[k])?reviewPart(draft,familyKeys):'<p>No optional details added.</p>'}</section><div class="row"><img class="thumb" src="${draft.photo}" alt="Portrait"> 600 × 800 JPEG ${button('edit2','Edit','Pencil','text')}</div></div>
      <label class="confirm"><input type="checkbox" id="confirm" required> I’ve checked the details and used fictional data for this demo.</label>`
  }
  const titles=['Student details','Family & contact','Student photograph','Check your details']
  main.innerHTML=head('Student registration','Complete the form to submit an ID card request for school approval.',phase===0?button('sample','Fill sample data','WandSparkles','secondary',active.length?'':'disabled'):'','<p class="registration-school" data-school-heading hidden></p>')+
    `<div class="workspace"><form class="sheet" id="registration" novalidate>
      <ol class="steps">${levels.map((s,i)=>`<li class="${i<phase?'done':i===phase?'current':''}" ${i===phase?'aria-current="step"':''}><button type="button" data-phase="${i}" ${i>=phase?'disabled':''}><span>${i<phase?icon('Check',16):i+1}</span>${s}</button></li>`).join('')}</ol>
      <div class="section-main"><div class="section-line"><h2>${titles[phase]}</h2>${!phase?'<small><b>*</b> Required fields</small>':'<small>Step '+(phase+1)+' of 4</small>'}</div>
      ${active.length?'':hint('No active schools. Ask the school office to add or activate a school.',true)}
      ${html}
      <div role="alert" id="problem"></div></div>
      <div class="formfoot">${phase?button('back','Back','ArrowLeft','text'):'<span>'+icon('Languages',17)+' English &amp; ಕನ್ನಡ</span>'}
      <button class="primary" type="submit" ${!active.length||(phase===2&&(!draft.photo||cropping))?'disabled':''}>${phase===3?'Submit registration':'Continue'} ${icon(phase===3?'Check':'ArrowRight',18)}</button></div>
    </form>${card()}</div>`
  const form=$('#registration')
  updateID();wireFields(form,draft)
  if($('.upload-area',form))cropper($('.upload-area',form),photo=>{draft.photo=photo;drawForm()},notice,draft.photo)
  const go=i=>{phase=i;drawForm();window.scrollTo(0,0);main.focus({preventScroll:true})}
  for(const btn of $$('[data-phase]',form))btn.onclick=()=>go(Number(btn.dataset.phase))
  for(const btn of $$('[data-action]',main))btn.onclick=()=>{
    const act=btn.dataset.action
    if(act==='sample'){
      if((draft.fullName||draft.photo)&&!confirm('Replace this draft with sample details?'))return
      draft={...fresh(),schoolId:linkedSchool?.id||active[0].id,fullName:'ಪರೀಕ್ಷೆ - SAMPLE ONLY',dob:'2016-08-12',admission:'00'+crypto.randomUUID().slice(0,5).toUpperCase(),grade:'Class 5',section:'A',roll:'07',gender:'Male',father:'TEST ONLY - Sample parent',mobile:'0000000000',address:'TEST ONLY - Sample address',photo:samplePhoto()}
      drawForm();notice('Sample registration added. You can edit any field.')
    }
    if(act==='back')go(phase-1)
    if(act==='changePhoto')drawForm(true)
    if(act.startsWith('edit'))go(Number(act.slice(-1)))
  }
  form.onsubmit=async e=>{
    e.preventDefault()
    if(linkedSchool)draft.schoolId=linkedSchool.id
    if(saving||!active.length||!check(form,draft))return
    if(phase<3){if(phase===2&&(!draft.photo||cropping))return;go(phase+1);return}
    if(!$('#confirm').checked){$('#confirm').reportValidity();return}
    saving=true
    const btn=$('[type=submit]',form);btn.disabled=true;btn.textContent='Submitting…'
    try{
      const {photo,requestId,schoolId,...details}=draft
      await api('register',{schoolId,requestId,details,photo})
      draft=fresh();phase=0;main.innerHTML=`<div class="sheet receipt"><div class="big-icon">${icon('CheckCheck',38)}</div><h1>Registration submitted</h1><p>The student is pending review by ${h(active.find(s=>s.id===schoolId)?.name)}. Only approved records appear in the final downloads.</p>
      <div class="row"><a class="secondary" href="${linkedSchool?h(registrationPath(schoolId)):'/'}">Register another student</a><a class="primary" href="${h(principalPath(schoolId))}">Principal review ${icon('ArrowRight',16)}</a></div></div>`;window.scrollTo(0,0)
    }catch(err){$('#problem').innerHTML=hint(err.message,true);btn.disabled=false;btn.textContent='Submit registration'}
    finally{saving=false}
  }
}
function login(){
  const role=mode==='principal', requested=location.pathname.split('/')[2]||''
  main.innerHTML=`<section class="sheet signin"><div class="big-icon">${icon(role?'School':'Building2',30)}</div>
  <h1>${role?'Principal sign-in':'School office sign-in'}</h1><p>${role?'Review student details and photographs for your school.':'Manage schools, recover records and export approved students.'}</p>
  <form id="signin">${role?'<div class="field"><label for="staffschool">School</label><select id="staffschool" required><option value="">Select a school</option>'+schoolOpts(active,requested)+'</select></div>':''}
  <div class="field"><label for="email">Email</label><input type="email" id="email" autocomplete="username" required maxlength="254"></div>
  <div class="field"><label for="password">Password</label><input type="password" id="password" autocomplete="current-password" required minlength="6"></div>
  <div id="problem" role="alert"></div><button type="submit" class="primary">Sign in ${icon('ArrowRight',17)}</button></form>
  <div class="row"><button type="button" class="text" id="create-account">Create staff account</button><button type="button" class="text" id="reset-password">Forgot password?</button><button type="button" class="text" id="verify-again">Resend verification</button></div>
  ${hint('Verify your email before signing in. A principal must use the email assigned by the owner.')}
  <a class="text" href="/">${icon('ArrowLeft',16)} Back to registration</a></section>`
  document.title=(role?'Principal':'School office')+' sign-in · RajeshID'
  $('#signin').onsubmit=async e=>{
    e.preventDefault()
    const submit=$('button[type=submit]');submit.disabled=true
    try{
      session=await api('login',{id:role?$('#staffschool').value:'owner',email:$('#email').value,password:$('#password').value})
      if(role)history.replaceState({},'','/principal/'+session.schoolId)
      header();await refresh()
    }catch(err){$('#problem').innerHTML=hint(err.message,true);submit.disabled=false}
  }
  $('#create-account').onclick=async e=>{
    const control=e.currentTarget
    const email=$('#email').value,password=$('#password').value
    if(!email||password.length<6){$('#problem').innerHTML=hint('Enter an email and a password of at least six characters.',true);return}
    control.disabled=true
    try{await createAccount(email,password);$('#password').value='';$('#problem').innerHTML=hint('Verification email sent. Open it, verify your address, then sign in.')}
    catch(err){$('#problem').innerHTML=hint(err.message,true)}finally{control.disabled=false}
  }
  $('#reset-password').onclick=async e=>{
    const control=e.currentTarget;control.disabled=true
    try{await resetPassword($('#email').value);$('#problem').innerHTML=hint('If the account is eligible, a reset email has been sent.')}
    catch(err){$('#problem').innerHTML=hint(err.message,true)}finally{control.disabled=false}
  }
  $('#verify-again').onclick=async e=>{
    const control=e.currentTarget
    const email=$('#email').value,password=$('#password').value
    if(!email||!password){$('#problem').innerHTML=hint('Enter your email and password first.',true);return}
    control.disabled=true
    try{await resendVerification(email,password);$('#password').value='';$('#problem').innerHTML=hint('Verification email sent. Verify the address, then sign in.')}
    catch(err){$('#problem').innerHTML=hint(err.message,true)}finally{control.disabled=false}
  }
}
const statusLabel=s=>'<span class="status '+s.toLowerCase()+'"><i></i>'+s+'</span>'
const photoUrl=row=>row.photo
const photoBytes=url=>Uint8Array.from(atob(url.slice(url.indexOf(',')+1)),c=>c.charCodeAt(0))
async function download(kind,id,btn){
  const old=btn.innerHTML
  btn.disabled=true;btn.textContent='Preparing…'
  try{
    const latest=await api('records?view=list')
    const selected=latest.students.filter(r=>r.status==='Approved'&&(!filter||r.schoolId===filter))
    if(!selected.length)throw Error('No approved students to download.')
    if(kind==='zip'&&selected.reduce((n,r)=>n+r.photo.length*0.75,0)>50000000)throw Error('This test supports ZIPs up to 50 MB. Export one school at a time.')
    const rows=selected.map(r=>({...r,photo:photoBytes(r.photo)}))
    let result
    if(kind==='photo'){
      const row=manifest(rows).find(r=>r.id===id)
      if(!row)throw Error('This approved photo is no longer available.')
      result={bytes:row.photo,filename:row.path.split('/').pop(),type:'image/jpeg'}
    }else result=await printFile(rows,kind==='zip')
    if((await api('records?view=list')).revision!==latest.revision)throw Error('Records changed during export. Refresh and download again.')
    const blob=URL.createObjectURL(new Blob([result.bytes],{type:result.type}))
    const link=document.createElement('a');link.href=blob;link.download=result.filename;document.body.append(link);link.click();link.remove()
    setTimeout(()=>URL.revokeObjectURL(blob),60000)
  }catch(e){notice(e.message)}
  finally{btn.disabled=false;btn.innerHTML=old}
}
function renderList(){
  const owner=session.role==='owner'
  let list=staffData.students.filter(r=>!filter||r.schoolId===filter)
  const downloadCount=list.length
  const q=normalizedName(search)
  list=list.filter(r=>(!q||normalizedName(r.fullName).includes(q)||r.admission.toLowerCase().includes(q))&&(!gradeFilter||r.grade===gradeFilter)&&(owner||view==='list'||r.status.toLowerCase()===view))
  $('#rowcount').textContent=list.length+' '+(list.length===1?'record':'records')
  if($('#dlcount')){
    $('#dlcount').textContent='Download all '+downloadCount+' approved from '+(filter?staffData.schools.find(s=>s.id===filter)?.name:'all schools')+'. Search and class filters affect the table only.'
    for(const b of $$('[data-download]',main))b.disabled=!downloadCount
  }
  const pane=$('#records')
  if(!list.length){
    pane.innerHTML=`<div class="empty"><div class="big-icon">${icon(view==='deleted'?'Trash2':'ClipboardList',32)}</div><h3>${q||gradeFilter?'No matching students':view==='deleted'?'No deleted records':owner?'No approved students yet':'No students in this view'}</h3>
      <p>${q||gradeFilter?'Try a different name, ID or class.':view==='deleted'?'Students removed by a principal will appear here.':owner?'Students appear here after their principal approves them.':'New registrations will appear here for review.'}</p>${!owner?'<a href="'+h(registrationPath(session.schoolId))+'" class="secondary">Register a student</a>':''}</div>`;return
  }
  pane.innerHTML='<div class="table-head"><span>Student</span><span>'+(owner?'School':'Date of birth')+'</span><span>Class / Degree</span><span>Status</span><span>Action</span></div>'+list.map(r=>`<article class="record">
    <div class="who"><img class="thumb" loading="lazy" src="${h(photoUrl(r))}" alt=""><div><strong>${h(r.fullName)}</strong><small>${h(r.admission)}</small></div></div>
    <span>${h(owner?r.school:formatDate(r.dob))}</span><span>${h([r.degree||r.grade,r.section].filter(Boolean).join(' · ')||'—')}</span>
    <div>${statusLabel(r.status)}</div>
    <button class="secondary" type="button" data-student="${r.id}">${owner?'View':'Review'} ${icon('ChevronRight',15)}</button>
  </article>`).join('')
  for(const b of $$('[data-student]',pane))b.onclick=()=>review(list.find(r=>r.id===b.dataset.student))
}
function drawOffice(){
  const owner=session.role==='owner'
  const {students,schools}=staffData
  const isDeleted=view==='deleted',manage=view==='schools',drive=view==='drive'
  const tabs=owner?[['list','Approved students'],['schools','Manage schools'],['drive','Drive photos'],['deleted','Deleted students']]:[['list','All students'],['pending','Pending'],['approved','Approved']]
  const desc=owner?'Manage school access, review approved records and prepare print files.':'Principal dashboard · Review student details before approving them for print.'
  const actions=owner?button('refresh','Refresh','RefreshCw'):`<div class="row">${button('copyRegistration','Copy registration link','Copy')}${button('refresh','Refresh','RefreshCw')}</div>`
  const title=owner?'School office':session.school
  main.innerHTML=head(title,desc,actions)+`<section class="sheet office">
    <div class="tabs">${tabs.map(([v,label])=>`<button type="button" class="${view===v?'selected':''}" data-tab="${v}">${label}${!owner?'<span>'+students.filter(s=>v==='list'||s.status.toLowerCase()===v).length+'</span>':''}</button>`).join('')}</div>
    ${manage?'<div id="management"></div>':drive?'<div id="management"><div id="drive-connection"></div></div>':`<div class="toolbar">
       <div class="search">${icon('Search',17)}<input id="search" aria-label="Search by student name or ID" type="search" placeholder="Search name or ID" value="${h(search)}"></div>
       ${owner?'<select aria-label="Select school" id="scope"><option value="">All schools</option>'+schoolOpts(schools,filter)+'</select>':''}
       <select aria-label="Filter class" id="gradeFilter"><option value="">All classes</option>${options(choices.grade,gradeFilter)}</select>
       <strong id="rowcount"></strong>
    </div>
    ${owner&&!isDeleted?`<div class="downloadbar"><span id="dlcount"></span><div class="row">${button('','Excel','FileSpreadsheet','secondary','data-download="xlsx"')}${button('','Excel + photos','FolderArchive','primary','data-download="zip"')}</div></div>`:''}
    <div id="records"></div>`}
  </section>`
  $('[data-action=refresh]').onclick=()=>refresh()
  if(!owner)$('[data-action=copyRegistration]').onclick=()=>copySchoolLink('registration',session.schoolId)
  for(const b of $$('[data-tab]'))b.onclick=()=>{
    view=b.dataset.tab;search='';filter='';gradeFilter='';refresh()
  }
  if(manage){schoolAdmin();return}
  if(drive){driveOffice();return}
  $('#search').oninput=e=>{search=e.target.value;renderList()}
  $('#gradeFilter').onchange=e=>{gradeFilter=e.target.value;renderList()}
  if(owner)$('#scope').onchange=e=>{filter=e.target.value;renderList()}
  for(const b of $$('[data-download]'))b.onclick=()=>download(b.dataset.download,null,b)
  renderList()
}
async function driveOffice(){
  const panel=$('#drive-connection')
  if(!panel)return
  const intro='<h2>Google Drive photos</h2><p>Connect the owner account and select the existing IDCards folder.</p>'+hint('Student photos still use fictional-data test storage. Drive photo uploads are not ready yet.')
  function show(message,state='',bad=false){
    if($('#drive-connection')!==panel)return
    panel.innerHTML=intro+(driveNote?hint(driveNote,true):'')+hint(message,bad)+
      '<div class="row">'+button('drive-connect',state==='not-connected'?'Connect Google Drive':'Connect or reconnect Google Drive','','primary')+
      (state==='select-folder'?button('drive-folder','Choose IDCards folder','','secondary'):'')+
      (state==='folder-verified'?button('drive-test','Test sample photo','','secondary'):'')+'</div>'
    $('[data-action=drive-connect]',panel).onclick=async e=>{
      e.currentTarget.disabled=true
      try{await driveClient.connect()}catch(err){driveNote='';show(err.message,'not-connected',true)}
    }
    if(state==='select-folder')$('[data-action=drive-folder]',panel).onclick=async e=>{
      e.currentTarget.disabled=true
      try{
        const result=await driveClient.chooseFolder()
        if(result.cancelled)show('Folder selection cancelled. Select the existing IDCards folder to continue.','select-folder')
        else if(result.state==='folder-verified')show('The owner account and existing IDCards folder have been verified.','folder-verified')
        else throw Error('The selected folder could not be verified.')
      }catch(err){driveNote='';show(err.message,'select-folder',true)}
    }
    if(state==='folder-verified')$('[data-action=drive-test]',panel).onclick=async e=>{
      e.currentTarget.disabled=true
      try{
        const result=await driveClient.testPhoto()
        if(result.state!=='sample-verified')throw Error('The sample photo could not be verified.')
        show('A fictional sample image was saved privately in Drive and read back successfully.','folder-verified')
      }catch(err){driveNote='';show(err.message,'folder-verified',true)}
    }
  }
  panel.innerHTML=intro+hint('Checking Drive connection…')
  try{
    const {state}=await driveClient.status()
    const message=state==='folder-verified'?'The owner account and existing IDCards folder have been verified.':
      state==='select-folder'?'Google account connected. Choose the existing IDCards folder.':'Google Drive is not connected yet.'
    show(message,state)
  }catch(err){show(err.message,'not-connected',true)}
}
async function copySchoolLink(kind,id){
  const registration=kind==='registration'
  const label=registration?'Student registration':'Principal'
  const link=location.origin+(registration?registrationPath(id):principalPath(id))
  try{await navigator.clipboard.writeText(link);notice(label+' link copied.')}
  catch{prompt(label+' link',link)}
}
function schoolAdmin(){
  $('#management').innerHTML=`<h2>Manage schools</h2><p>Only active schools appear in registration. Assign each school a principal's verified email address.</p>
    <form id="add-school" class="toolbar"><input name="name" placeholder="School name" aria-label="School name" required maxlength="100"><input name="city" aria-label="Location" required maxlength="100" placeholder="Location"><input name="email" type="email" aria-label="Principal email" required maxlength="254" placeholder="Principal email">
    <button class="primary" type="submit">${icon('Plus',17)} Add school</button></form>
    ${staffData.schools.map(s=>`<div class="schoolrow"><div><strong>${h(s.name)}</strong><p>${h(s.city)} · ${h(s.id)} · ${s.active?'Active':'Inactive'}</p></div><div class="row">
      ${button('','Copy registration link','Copy','secondary','data-registration-link="'+h(s.id)+'"')}
      ${button('','Copy principal link','Copy','secondary','data-principal-link="'+h(s.id)+'"')}
      ${button('',s.active?'Deactivate':'Activate','','text','data-toggle="'+s.id+'"')}</div></div>`).join('')}`
  $('#add-school').onsubmit=async e=>{
    e.preventDefault()
    try{await api('manage',{action:'create',...Object.fromEntries(new FormData(e.target))});await refresh();notice('School added. Copy its registration and principal links below.')}catch(e){notice(e.message)}
  }
  for(const b of $$('[data-registration-link]'))b.onclick=()=>copySchoolLink('registration',b.dataset.registrationLink)
  for(const b of $$('[data-principal-link]'))b.onclick=()=>copySchoolLink('principal',b.dataset.principalLink)
  for(const b of $$('[data-toggle]'))b.onclick=async()=>{
    if(!confirm('Change this school’s status? Its principal will lose access when the school is inactive.'))return
    try{await api('manage',{action:'toggle',id:b.dataset.toggle});await refresh();notice('School status updated.')}catch(e){notice(e.message)}
  }
}
function review(record){
  const owner=session.role==='owner',deleted=record.status==='Deleted'
  const obj=Object.fromEntries(Object.keys(fields).map(k=>[k,record[k]||'']))
  let replacement=null,editingPhoto=false
  function display(){
    dialog.innerHTML=`<form id="reviewform" novalidate>
      <div class="dialog-title"><div><small>${h(record.school)}</small><h2>${owner?'Student details':'Review student'}</h2></div>${button('close','','X','text','aria-label="Close"')}</div>
      <div class="dialog-content"><div class="profile"><img alt="Current student portrait" src="${h(replacement||photoUrl(record))}">
      <div><h3>${h(obj.fullName)}</h3>${statusLabel(record.status)}
      ${owner?(deleted?'':button('download','Download photo','Download','text')):button('photo','Crop or replace','Crop','text')}</div></div>
      ${editingPhoto?editPhoto():''}
      ${owner?reviewPart(obj,[...studentKeys,...familyKeys]):formgrid([...studentKeys,...familyKeys],obj)}
      <div id="problem" role="alert"></div></div>
      <div class="dialog-actions">${owner?(deleted?button('restore','Restore to pending','Undo2','primary'):button('close','Close')):
      button('delete','Delete','Trash2','danger')+button('save',record.status==='Approved'?'Remove approval':'Save as pending','','secondary')+button('approve','Save & approve','Check','primary')}</div>
    </form>`
    const form=$('#reviewform')
    form.onsubmit=e=>e.preventDefault()
    if(!owner)wireFields(form,obj)
    if(editingPhoto)cropper($('.upload-area',form),v=>{replacement=v;editingPhoto=false;display()},notice,replacement||photoUrl(record))
    for(const b of $$('[data-action]',dialog))b.onclick=async()=>{
      const action=b.dataset.action
      if(action==='close')return dialog.close()
      if(action==='download')return download('photo',record.id,b)
      if(action==='photo'){editingPhoto=!editingPhoto;display();return}
      if(action==='delete'&&!confirm('Remove this student? The owner can restore the record to Pending.'))return
      if(action==='save'||action==='approve'){
        if(editingPhoto){notice('Apply the crop or close the photo editor first.');return}
        if(!check(form,obj))return
      }
      const data={action,version:record.version}
      if(action==='save'||action==='approve'){data.details=obj;if(replacement)data.photo=replacement}
      for(const control of $$('button',form))control.disabled=true
      try{
        const result=await api('record/'+record.id,data)
        dialog.close();await refresh();notice(action==='restore'?'Restored to Pending.':action==='delete'?'Student moved to Deleted.':'Saved as '+result.status+'.')
      }catch(e){
        $('#problem',form).innerHTML=hint(e.message,true);$('#problem',form).scrollIntoView({block:'nearest'})
        for(const control of $$('button',form))control.disabled=false
      }
    }
  }
  display();dialog.showModal()
}
let latestRefresh=0,refreshing=false
async function refresh(silent=false){
  if((silent&&refreshing)||!session||session.role!==mode)return
  const requested=view,request=++latestRefresh
  refreshing=true
  try{
    const next=await api('records?view='+requested)
    if(request!==latestRefresh||requested!==view)return
    if(next.identity.role!==session?.role||next.identity.schoolId!==session?.schoolId){
      location.reload()
      return
    }
    if(silent&&dialog.open)return
    const changed=staffData?.revision!==next.revision
    staffData=next
    if(!silent||changed||!$('#records')&&view!=='schools'&&view!=='drive'){
      if((!silent||!dialog.open)&&!(silent&&(view==='schools'||view==='drive')))drawOffice()
    }
  }catch(e){
    if(request!==latestRefresh)return
    if(dialog.open)dialog.close()
    staffData=null
    if(e.status===401){session=null;header();login();notice(e.message)}
    else main.innerHTML=hint(e.message+' Refresh the page to reconnect.',true)
  }finally{if(request===latestRefresh)refreshing=false}
}
async function route(){
  mode=location.pathname.startsWith('/principal')?'principal':location.pathname.startsWith('/owner')?'owner':'register'
  if(mode==='owner'){
    const result=/(?:^\?|&)drive=([a-z-]+)/.exec(location.search||'')?.[1]
    if(result){
      view='drive'
      driveNote={failed:'Google Drive authorization failed. Please try again.',expired:'The authorization expired. Please connect again.',cancelled:'Google Drive authorization was cancelled.'}[result]||''
      history.replaceState({},'',location.pathname)
    }
  }
  header()
  try{
    ;[active,session]=await Promise.all([api('schools'),api('session')])
    header()
    const requested=location.pathname.split('/')[2]
    if(mode==='register'){
      const context=registrationContext(location.pathname,active)
      if(context.linked&&!context.school){
        main.innerHTML=`<section class="sheet receipt"><h1>School link unavailable</h1><p>This registration link is invalid or the school is inactive. Please contact your school for an active link.</p><a class="secondary" href="/">Back to registration</a></section>`
        return
      }
      linkedSchool=context.school;draft=fresh();drawForm()
    }
    else if(session?.role===mode&&(!requested||requested===session.schoolId))await refresh()
    else login()
  }catch(e){main.innerHTML=hint(e.message+' Refresh to retry.',true)}
}
setInterval(()=>{if(!document.hidden&&!dialog.open&&staffData&&mode!=='register')refresh(true)},30000)
window.addEventListener('pageshow',e=>{if(e.persisted)location.reload()})
window.addEventListener('focus',()=>{if(staffData&&!dialog.open)refresh(true)})
route()

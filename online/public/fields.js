export const grades = {
  'School': ['Nursery','LKG','UKG', ...Array.from({length:12},(_,i)=>'Class '+(i+1))],
  'Graduate': ['B.A.','B.Sc.','B.Com.','B.B.A.','B.C.A.','B.E.','B.Tech.','B.Ed.','B.Pharm.','B.S.W.','Other Graduate Degree'],
  'Postgraduate': ['M.A.','M.Sc.','M.Com.','M.B.A.','M.C.A.','M.E.','M.Tech.','M.Ed.','M.Pharm.','M.S.W.','Other Postgraduate Degree']
}
export const choices = {
  grade: Object.values(grades).flat(),
  gender: ['Female','Male','Other','Prefer not to say'],
  blood: ['A+','A-','B+','B-','AB+','AB-','O+','O-','Unknown']
}
export const fields = {
  fullName: 'Student full name', dob:'Date of birth', admission:'Admission / Student ID',
  year:'Academic year', grade: 'Class / Degree', degree: 'Degree name', section: 'Section',
  roll:'Roll number', gender:'Gender', blood:'Blood group', father:"Father’s name", mother:"Mother’s name",
  guardian:'Guardian’s name', mobile:'Contact mobile', alternate:'Alternate mobile', address:'Residential address'
}
export const maxLength = { fullName:100, admission:50, year:12, section:20, roll:30, address:350, mobile:18, alternate:18 }
export const registrationRequired = ['fullName','dob','admission','grade','gender','father','mobile','address']
export const duplicateMessage='Student Already Registered. A student with the same full name, date of birth and admission number already exists.'
export const normalizedName = s=>s.normalize('NFC').trim().replace(/\s+/gu,' ').toLowerCase()
export const isOther = s=>s?.startsWith('Other ')
export const formatDate = s=>s?s.split('-').reverse().join('/'):''
export function validate(values,{registration=false}={}){
  const errors={}
  for(const k in fields){
    const v=values[k]??''
    if(typeof v!=='string'||v.length>(maxLength[k]??100)||/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(v)){
      errors[k]='Check this field and its length.'
      continue
    }
    if(choices[k]&&v&&!choices[k].includes(v)) errors[k]='Choose a listed option.'
    if(['mobile','alternate'].includes(k)&&v&&(!/^[0-9+() -]+$/.test(v)||!/^\d{7,15}$/.test(v.replace(/\D/g,'')))) errors[k]='Enter a valid phone number.'
  }
  for(const k of registration?registrationRequired:['fullName','dob','admission']) if(!String(values[k]??'').trim()) errors[k]='This field is required.'
  if(values.dob){
    const d=new Date(String(values.dob)+'T00:00:00Z')
    if(!/^\d{4}-\d{2}-\d{2}$/.test(values.dob)||!Number.isFinite(d.getTime())||d.toISOString().slice(0,10)!==values.dob||d>Date.now()||d.getUTCFullYear()<1900) errors.dob='Enter a valid date of birth.'
  }
  if(typeof values.grade==='string'&&isOther(values.grade)&&!String(values.degree??'').trim()) errors.degree='Enter the name of the degree.'
  return errors
}

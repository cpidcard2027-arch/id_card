export const registrationPath = id => '/register/' + encodeURIComponent(id)
export const principalPath = id => '/principal/' + encodeURIComponent(id)

export function registrationContext(pathname, schools) {
  if (!/^\/register(?:\/|$)/.test(pathname)) return {linked:false, school:null}
  const match = /^\/register\/(SCH-[A-F0-9]{8})\/?$/.exec(pathname)
  const school = match && schools.find(item => item.id === match[1] && item.active === true)
  return {linked:true, school:school || null}
}

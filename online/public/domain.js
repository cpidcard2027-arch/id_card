import {fields, normalizedName, validate, isOther} from './fields.js'

export function cleanDetails(raw, {registration=false}={}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw Error('Student information is required.')
  const errors = validate(raw,{registration})
  if (Object.keys(errors).length) throw Error(String(Object.values(errors)[0]))
  const result = Object.fromEntries(Object.keys(fields).map(key => [key, (raw[key] || '').normalize('NFC').trim()]))
  result.fullName = result.fullName.replace(/\s+/gu, ' ')
  if (!isOther(result.grade)) result.degree = ''
  return result
}

export async function duplicateKey(details) {
  const parts = [normalizedName(details.fullName), details.dob.trim(), details.admission.trim()]
  const input = new TextEncoder().encode(JSON.stringify(parts))
  const digest = await crypto.subtle.digest('SHA-256', input)
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('')
}

export function validPhoto(photo) {
  if (typeof photo !== 'string' || !photo.startsWith('data:image/jpeg;base64,')) return false
  const data = photo.slice(23)
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(data) || data.length % 4 !== 0) return false
  try {
    const bytes = atob(data)
    return bytes.length >= 512 && bytes.length <= 300000 &&
      bytes.charCodeAt(0) === 0xff && bytes.charCodeAt(1) === 0xd8 &&
      bytes.charCodeAt(bytes.length - 2) === 0xff && bytes.charCodeAt(bytes.length - 1) === 0xd9
  } catch { return false }
}

export function nextStatus(role, current, action) {
  if (role === 'owner' && current === 'Deleted' && action === 'restore') return 'Pending'
  if (role !== 'principal' || current === 'Deleted') throw Error('You do not have access to this action.')
  if (action === 'approve') return 'Approved'
  if (action === 'save') return 'Pending'
  if (action === 'delete') return 'Deleted'
  if (action === 'unapprove' && current === 'Approved') return 'Pending'
  throw Error('This action is not available for the current status.')
}

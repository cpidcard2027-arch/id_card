import {ownerIdToken} from './cloud.js'

// This service handles only owner authorization. Student uploads remain on
// the existing fictional-data preview until the full backend is ready.
const backend = 'https://rajeshid-drive-test.cpidcard2027.workers.dev'

async function loadPicker() {
  if (!window.gapi) {
    await new Promise((resolve, reject) => {
      const script = document.createElement('script')
      script.src = 'https://apis.google.com/js/api.js'
      script.onload = resolve
      script.onerror = () => reject(Error('Google folder selection could not load.'))
      document.head.appendChild(script)
    })
  }
  await new Promise((resolve, reject) => window.gapi.load('picker', {callback: resolve, timeout: 15000,
    ontimeout: () => reject(Error('Google folder selection timed out.')),
    onerror: () => reject(Error('Google folder selection could not load.'))}))
  if (!window.google?.picker) throw Error('Google folder selection could not load.')
  return window.google.picker
}

// Dependencies can be replaced with fakes in local tests. No tokens are placed
// in browser storage, URLs, console output or page content.
export function createDriveClient({getIdToken, fetcher = fetch, location = window.location, pickerLoader = loadPicker}) {
  async function request(path, method = 'GET', body) {
    const idToken = await getIdToken()
    let response, data
    try {
      response = await fetcher(`${backend}${path}`, {method, cache: 'no-store',
        headers: {Authorization: `Bearer ${idToken}`, ...(body ? {'Content-Type': 'application/json'} : {})},
        ...(body ? {body: JSON.stringify(body)} : {})})
      data = await response.json()
    } catch { throw Error('Drive connection is unavailable. Please try again later.') }
    if (!response.ok) throw Error(typeof data.error === 'string' ? data.error : 'Drive connection is unavailable.')
    return data
  }
  return {
    status: () => request('/owner/drive/status'),
    testPhoto: () => request('/owner/drive/test-photo', 'POST'),
    async connect() {
      const {authorizationUrl} = await request('/owner/drive/connect', 'POST')
      let url
      try { url = new URL(authorizationUrl) } catch { throw Error('Drive authorization could not start.') }
      if (url.origin !== 'https://accounts.google.com' || url.pathname !== '/o/oauth2/v2/auth')
        throw Error('Drive authorization could not start.')
      location.assign(url.toString())
    },
    async chooseFolder() {
      const [config, token, picker] = await Promise.all([
        request('/owner/drive/picker-config'), request('/owner/drive/picker-token', 'POST'), pickerLoader()
      ])
      if (!config.apiKey || !/^\d+$/.test(config.appId) || !token.accessToken) throw Error('Google folder selection is not configured yet.')
      const folderId = await new Promise((resolve, reject) => {
        try {
          const view = new picker.DocsView(picker.ViewId.FOLDERS).setIncludeFolders(true).setSelectFolderEnabled(true).setOwnedByMe(true)
          const selection = new picker.PickerBuilder().addView(view).setOAuthToken(token.accessToken)
            .setDeveloperKey(config.apiKey).setAppId(config.appId).setOrigin(location.origin).setMaxItems(1)
            .setCallback(data => {
              if (data.action === picker.Action.CANCEL) resolve(null)
              else if (data.action === picker.Action.PICKED) resolve(data.docs?.[0]?.id || null)
            }).build()
          selection.setVisible(true)
        } catch { reject(Error('Google folder selection could not open.')) }
      })
      if (!folderId) return {cancelled: true}
      return request('/owner/drive/select-folder', 'POST', {folderId})
    }
  }
}

export const driveClient = createDriveClient({getIdToken: ownerIdToken})

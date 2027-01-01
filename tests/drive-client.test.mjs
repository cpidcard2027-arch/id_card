import {test} from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import {readFile} from 'node:fs/promises'

const source = await readFile(new URL('../online/public/drive.js', import.meta.url), 'utf8')
const appOrigin = 'https://idcards-rajesh-7a3a1.web.app'
const service = 'https://rajeshid-drive-test.cpidcard2027.workers.dev'

async function clientFactory() {
  const context = vm.createContext({URL, fetch: async () => { throw Error('unexpected network') }, window: {location: {origin: appOrigin}}})
  const cloud = new vm.SyntheticModule(['ownerIdToken'], function () { this.setExport('ownerIdToken', async () => 'owner-token') }, {context})
  const module = new vm.SourceTextModule(source, {context})
  await module.link(specifier => {
    if (specifier !== './cloud.js') throw Error('Unexpected import')
    return cloud
  })
  await module.evaluate()
  return module.namespace.createDriveClient
}

function pickerFake(selection, observed) {
  class DocsView {
    constructor(id) { observed.view = id }
    setIncludeFolders(value) { observed.includeFolders = value; return this }
    setSelectFolderEnabled(value) { observed.canSelectFolder = value; return this }
    setOwnedByMe(value) { observed.owned = value; return this }
  }
  class PickerBuilder {
    addView(view) { observed.viewObject = view; return this }
    setOAuthToken(value) { observed.accessToken = value; return this }
    setDeveloperKey(value) { observed.key = value; return this }
    setAppId(value) { observed.appId = value; return this }
    setOrigin(value) { observed.origin = value; return this }
    setMaxItems(value) { observed.maxItems = value; return this }
    setCallback(callback) { this.callback = callback; return this }
    build() { return {setVisible: () => this.callback(selection)} }
  }
  return {DocsView, PickerBuilder, ViewId: {FOLDERS: 'folders'}, Action: {PICKED: 'picked', CANCEL: 'cancel'}}
}

test('owner starts authorization only at the expected Google endpoint', async () => {
  const factory = await clientFactory(), requests = [], navigations = []
  let authorizationUrl = 'https://accounts.google.com/o/oauth2/v2/auth?state=example'
  const client = factory({getIdToken: async () => 'firebase-id-token', location: {origin: appOrigin, assign: url => navigations.push(url)},
    pickerLoader: async () => ({}), fetcher: async (url, options) => {
      requests.push([url, options])
      return {ok: true, json: async () => ({authorizationUrl})}
    }})
  await client.connect()
  assert.equal(requests[0][0], `${service}/owner/drive/connect`)
  assert.equal(requests[0][1].method, 'POST')
  assert.equal(requests[0][1].headers.Authorization, 'Bearer firebase-id-token')
  assert.equal(requests[0][1].cache, 'no-store')
  assert.deepEqual(navigations, [authorizationUrl])
  authorizationUrl = 'https://attacker.example/o/oauth2/v2/auth?state=example'
  await assert.rejects(client.connect(), /could not start/)
  assert.equal(navigations.length, 1)
})

test('folder selection uses the owner Picker and submits only the selected folder ID', async () => {
  const factory = await clientFactory(), requests = [], observed = {}
  const client = factory({getIdToken: async () => 'firebase-id-token', location: {origin: appOrigin},
    pickerLoader: async () => pickerFake({action: 'picked', docs: [{id: 'existing-root'}]}, observed),
    fetcher: async (url, options) => {
      requests.push([url, options])
      const value = url.endsWith('/picker-config') ? {apiKey: 'browser-key', appId: '12345'} :
        url.endsWith('/picker-token') ? {accessToken: 'short-drive-token'} : {state: 'folder-verified'}
      return {ok: true, json: async () => value}
    }})
  assert.equal((await client.chooseFolder()).state, 'folder-verified')
  assert.deepEqual({view: observed.view, includeFolders: observed.includeFolders, canSelectFolder: observed.canSelectFolder,
    owned: observed.owned, origin: observed.origin, maxItems: observed.maxItems},
    {view: 'folders', includeFolders: true, canSelectFolder: true, owned: true, origin: appOrigin, maxItems: 1})
  assert.equal(observed.accessToken, 'short-drive-token')
  assert.equal(observed.appId, '12345')
  const selected = requests.find(([url]) => url.endsWith('/select-folder'))
  assert.deepEqual(JSON.parse(selected[1].body), {folderId: 'existing-root'})
  assert.ok(!selected[1].body.includes('short-drive-token'))
  assert.ok(requests.every(([url]) => !url.includes('short-drive-token')))
})

test('cancelling or failing folder selection never reports success', async () => {
  const factory = await clientFactory(), paths = []
  const client = factory({getIdToken: async () => 'firebase-id-token', location: {origin: appOrigin},
    pickerLoader: async () => pickerFake({action: 'cancel'}, {}),
    fetcher: async url => {
      paths.push(url)
      return {ok: true, json: async () => url.endsWith('/picker-config') ? {apiKey: 'key', appId: '12345'} : {accessToken: 'token'}}
    }})
  assert.equal((await client.chooseFolder()).cancelled, true)
  assert.ok(!paths.some(url => url.endsWith('/select-folder')))
  const offline = factory({getIdToken: async () => 'firebase-id-token', location: {origin: appOrigin},
    pickerLoader: async () => ({}), fetcher: async () => { throw Error('private-provider-response') }})
  await assert.rejects(offline.status(), error => error.message === 'Drive connection is unavailable. Please try again later.')
})

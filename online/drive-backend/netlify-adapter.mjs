import {createHandler, DriveConnection} from './worker.mjs'
import {createAtomicStorage} from './netlify-state.mjs'

// getStore is supplied by the Netlify function, or a fake in local tests.
// The blob store is site-wide and uses strong reads across deployments.
export function createNetlifyHandler({getStore, fetcher = fetch, environment = process.env}) {
  const handle = createHandler(fetcher)
  return async request => {
    try {
      const store = getStore({name: 'rajeshid-private-drive-test', consistency: 'strong'})
      const object = new DriveConnection({storage: createAtomicStorage(store)})
      const binding = {idFromName: name => name,
        get: () => ({fetch: (url, options) => object.fetch(new Request(url, options))})}
      return await handle(request, {...environment, DRIVE_CONNECTION: binding})
    } catch {
      return new Response(JSON.stringify({error: 'The Drive connection is temporarily unavailable.',
        code: 'service_unavailable'}), {status: 503, headers: {'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer'}})
    }
  }
}

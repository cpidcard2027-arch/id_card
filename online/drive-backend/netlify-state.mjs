// Store all connection state in one private blob so that conditional writes
// can provide the atomic operations required by the existing Drive handler.
const blobKey = 'owner-connection-v1'
const allowedKeys = new Set(['pending', 'connection', 'sample'])
const maxAttempts = 40

function checkKey(key) {
  if (!allowedKeys.has(key)) throw Error('Invalid connection-state key')
}

export function createAtomicStorage(store) {
  async function snapshot() {
    const entry = await store.getWithMetadata(blobKey, {type: 'json', consistency: 'strong'})
    if (entry === null) return {values: {}, etag: null}
    if (!entry || typeof entry.etag !== 'string' || !entry.etag || !entry.data ||
        typeof entry.data !== 'object' || Array.isArray(entry.data) ||
        Object.keys(entry.data).some(key => !allowedKeys.has(key)))
      throw Error('Invalid connection state')
    return {values: entry.data, etag: entry.etag}
  }

  async function transaction(callback) {
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const {values, etag} = await snapshot()
      const next = structuredClone(values)
      let changed = false
      const tx = {
        async get(key) { checkKey(key); return structuredClone(next[key]) },
        async put(key, value) { checkKey(key); next[key] = structuredClone(value); changed = true },
        async delete(key) { checkKey(key); delete next[key]; changed = true }
      }
      // Callbacks are limited to the pure state operations in DriveConnection;
      // they may be retried if another request wins the conditional write.
      const result = await callback(tx)
      if (!changed) return result
      const options = etag === null ? {onlyIfNew: true} : {onlyIfMatch: etag}
      const written = await store.setJSON(blobKey, next, options)
      if (written?.modified === true) return result
    }
    throw Error('Connection state is busy')
  }

  return {
    async get(key) { checkKey(key); return structuredClone((await snapshot()).values[key]) },
    async put(key, value) { return transaction(tx => tx.put(key, value)) },
    transaction
  }
}

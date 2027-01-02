import {getStore} from '@netlify/blobs'
import {createNetlifyHandler} from '../../netlify-adapter.mjs'

export const config = {path: ['/oauth/callback', '/owner/drive/*']}
export default createNetlifyHandler({getStore})

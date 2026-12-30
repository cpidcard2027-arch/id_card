import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {existsSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {setTimeout as wait} from 'node:timers/promises'

const port=Number(process.env.RAJESHID_PORT || 4836)
const url='http://127.0.0.1:'+port+'/'
const pins=join(import.meta.dirname,'Local_staff_codes.txt')
const interactive=process.platform==='win32' && process.env.RAJESHID_NO_OPEN!=='1'

async function running(){
  try{
    const res=await fetch(url+'api/health',{redirect:'error',signal:AbortSignal.timeout(1800)})
    if(!res.ok)return false
    const health=await res.json()
    return health.app==='RajeshID' && health.environment==='local' ? health : false
  }catch{return false}
}

async function startServer(){
  if(await running())return false
  process.env.RAJESHID_PORT=String(port)
  process.env.RAJESHID_TEST='0'
  const {server}=await import('./api/server.ts')
  try{
    if(!server.listening)await once(server,'listening')
  }catch(error){
    if(error.code!=='EADDRINUSE')throw error
    // A second double-click can race the first server during startup.
    if(await running()){
      process.exitCode=0
      return false
    }
    throw Error('Another program is using port '+port+'. Close that program or choose a free RAJESHID_PORT.')
  }
  if(!await running()){
    server.close()
    throw Error('The local server did not respond at '+url)
  }
  return true
}

// A browser process can exit after forwarding the URL to an existing window.
// Check that the app script was requested before closing a second launcher.
async function openWindow(exe,args,before,shell=false){
  const child=spawn(exe,args,{stdio:'ignore',windowsHide:shell,windowsVerbatimArguments:shell})
  await once(child,'spawn')
  child.unref()
  const until=Date.now()+(before===undefined?2000:10000)
  do{
    await wait(250)
    if(child.exitCode!==null && child.exitCode!==0)return child.exitCode
    if(before!==undefined && (await running()).pageLoads>before)return 'loaded'
  }while(Date.now()<until)
  // The previous server version can stay running without resetting its PINs.
  return before===undefined?'sent':'unconfirmed'
}

async function openBrowser(){
  const before=(await running()).pageLoads
  const locations=[process.env.ProgramFiles,process.env['ProgramFiles(x86)'],process.env.LOCALAPPDATA].filter(Boolean)
  const apps=['Google/Chrome/Application/chrome.exe','Microsoft/Edge/Application/msedge.exe']
  const candidates=apps.flatMap(app=>locations.map(root=>join(root,app)))
  for(const exe of new Set(candidates)){
    if(!existsSync(exe))continue
    try{
      let result=await openWindow(exe,['--new-window',url],before)
      if(result===21){
        console.log('The regular browser profile is unavailable. Trying a separate local profile.')
        const folder=join(tmpdir(),'RajeshID-Browser',exe.endsWith('chrome.exe')?'Chrome':'Edge')
        result=await openWindow(exe,['--user-data-dir='+folder,'--no-first-run','--no-default-browser-check','--disable-gpu','--new-window',url],before)
      }
      if(typeof result==='string')return result
    }catch{ /* Try the next installed browser. */ }
  }
  const cmd=join(process.env.SystemRoot,'System32','cmd.exe')
  return openWindow(cmd,['/d','/c','start','""',url],before,true)
}

async function launch(){
  if(!Number.isInteger(port)||port<1024||port>65535)throw Error('Choose a local port between 1024 and 65535.')
  const started=await startServer()
  if(!started)console.log('RajeshID is already running. Your existing PINs are unchanged.')
  console.log('\n  RajeshID is ready at '+url)
  console.log('  If no window appears, copy this link into Chrome or Edge.')
  if(started)console.log('  Keep this window open while using RajeshID.')
  if(!existsSync(pins))console.log('  Use Local_staff_codes.txt in the folder of the running copy.')
  if(!interactive)return
  try{
    const result=await openBrowser()
    if(result==='loaded')console.log('  The browser requested the RajeshID page.')
    else if(result==='sent'){
      console.log('  The running server cannot confirm browser startup. You can open '+url+' directly.')
      if(!started&&process.stdin.isTTY){
        console.log('  Press Enter to close only this second launcher window.')
        await once(process.stdin,'data')
        process.stdin.pause()
      }
      return
    }
    else throw Error('Could not confirm that the browser opened.')
  }catch(error){
    console.error(error.message,'Open '+url+' manually.')
    if(!started)process.exitCode=1
    return
  }
  if(!started&&process.stdout.isTTY){
    console.log('  This second launcher window closes automatically in 10 seconds.')
    await wait(10000)
  }
}

launch().catch(error=>{
  console.error('RajeshID could not start.',error.message)
  process.exitCode=1
})

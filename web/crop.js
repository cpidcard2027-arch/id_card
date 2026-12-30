// Only the final 600 x 800 JPEG leaves the page. Source files live in memory.
export function samplePhoto(){
  const canvas=document.createElement('canvas')
  canvas.width=600;canvas.height=800
  const c=canvas.getContext('2d')
  function shape(d,color){c.fillStyle=color;c.fill(new Path2D(d))}
  function circle(x,y,r,col){c.fillStyle=col;c.beginPath();c.arc(x,y,r,0,Math.PI*2);c.fill()}
  function line(d,color,w){c.strokeStyle=color;c.lineWidth=w;c.lineCap='round';c.stroke(new Path2D(d))}
  c.fillStyle='#c7e8e3';c.fillRect(0,0,600,800)
  circle(410,343,360,'#d7f0ea')
  shape('M18 800 Q19 637 149 602 L261 565 H349 L472 608 Q579 647 590 800Z','#1e4b69')
  shape('M210 572 L303 797 L391 572Z','#f8fcff')
  shape('M247 456 V581 Q300 639 354 581 V463Z','#aa5f41')
  shape('M259 599 L308 668 L211 585 L240 552Z M345 599 L301 668 L393 585 L364 552Z','#fff')
  shape('M284 658 L322 658 L337 800 H269Z','#077366')
  shape('M272 652 L303 618 L335 652 L313 681 L290 681Z','#0d897b')
  circle(165,337,38,'#bb7350');circle(433,337,38,'#bb7350')
  shape('M153 283 C141 98 442 99 448 260 L440 379 C429 486 357 530 302 530 Q192 520 166 380Z','#d38a60')
  shape('M154 331 Q128 253 142 177 Q143 126 204 110 Q253 57 370 93 Q452 108 458 178 Q480 232 447 339 L412 240 L391 198 Q345 246 200 223 Q175 267 172 326Z','#162f40')
  shape('M178 194 Q181 135 254 138 Q220 136 207 155 Q270 81 365 119 Q290 127 256 162 Q212 161 178 194Z','#28495a')
  line('M201 293 Q236 274 264 293 M342 293 Q373 275 407 293','#382d28',11)
  circle(238,335,11,'#2a2627');circle(368,335,11,'#2a2627')
  circle(241,331,3,'#fff');circle(371,331,3,'#fff')
  line('M303 340 L294 384 L310 385','#a96249',6)
  shape('M254 423 Q302 443 350 423 Q309 482 254 423Z','#873b32')
  line('M267 430 Q306 442 339 430','#fff',7)
  shape('M197 569 L138 619 L212 665 L177 677 L279 792Z M395 569 L463 613 L394 658 L431 682 L327 792Z','#326485')
  return canvas.toDataURL('image/jpeg',.91)
}
export function cropper(root,onApply,notice,initial){
  const canvas=root.querySelector('canvas')
  const slider=root.querySelector('[type=range]')
  const file=root.querySelector('[type=file]')
  const context=canvas.getContext('2d',{alpha:false})
  let bitmap,x=0,y=0,zoom=1,drag=null,sequence=0
  const clamp=(v,min,max)=>Math.max(min,Math.min(max,v))
  function paint(){
    if(!bitmap)return
    const factor=Math.max(600/bitmap.width,800/bitmap.height)*zoom
    const w=bitmap.width*factor,h=bitmap.height*factor
    x=clamp(x,(600-w)/2,(w-600)/2)
    y=clamp(y,(800-h)/2,(h-800)/2)
    context.fillStyle='white';context.fillRect(0,0,600,800)
    context.imageSmoothingQuality='high'
    context.drawImage(bitmap,(600-w)/2+x,(800-h)/2+y,w,h)
    root.querySelector('[data-level]').textContent=Math.round(zoom*100)+'%'
    root.querySelector('[data-weak]').hidden=factor<=1.01
  }
  function reset(){x=0;y=0;slider.value=1;zoom=1;paint()}
  async function load(source){
    const run=++sequence
    try{
      if(typeof source!=='string'&&(!['image/jpeg','image/png','image/webp'].includes(source.type)||source.size>15*1024*1024))throw Error('Choose a JPEG, PNG or WebP under 15 MB.')
      const blob=typeof source==='string'?await (await fetch(source)).blob():source
      const pic=await createImageBitmap(blob,{imageOrientation:'from-image'})
      if(run!==sequence||!root.isConnected){pic.close();return}
      if(pic.width*pic.height>50e6){pic.close();throw Error('Choose an image under 50 megapixels.')}
      bitmap?.close();bitmap=pic
      root.querySelector('[data-editor]').hidden=false
      root.querySelector('[data-upload]').hidden=true
      reset()
    }catch(e){notice(e.message.startsWith('Choose')?e.message:'This image could not be opened. Try a JPEG or PNG.')}
  }
  for(const b of root.querySelectorAll('[data-pick]'))b.onclick=()=>file.click()
  file.onchange=()=>{if(file.files[0])load(file.files[0]);file.value=''}
  root.querySelector('[data-sample-photo]').onclick=()=>loadData(samplePhoto())
  function loadData(data){
    const bytes=Uint8Array.from(atob(data.split(',')[1]),s=>s.charCodeAt(0))
    return load(new Blob([bytes],{type:'image/jpeg'}))
  }
  slider.oninput=()=>{
    const next=Number(slider.value)
    x*=next/zoom;y*=next/zoom;zoom=next;paint()
  }
  canvas.onpointerdown=e=>{canvas.setPointerCapture(e.pointerId);drag=[e.clientX,e.clientY,x,y]}
  canvas.onpointermove=e=>{
    if(!drag)return
    const scale=600/canvas.clientWidth
    x=drag[2]+(e.clientX-drag[0])*scale;y=drag[3]+(e.clientY-drag[1])*scale;paint()
  }
  canvas.onpointerup=canvas.onpointercancel=canvas.onlostpointercapture=()=>{drag=null}
  canvas.onkeydown=e=>{
    const d={ArrowLeft:[-12,0],ArrowRight:[12,0],ArrowUp:[0,-12],ArrowDown:[0,12]}[e.key]
    if(d){e.preventDefault();x+=d[0];y+=d[1];paint()}
  }
  root.querySelector('[data-reset]').onclick=reset
  root.querySelector('[data-apply]').onclick=()=>{
    if(!bitmap)return
    for(let q=.94;q>.45;q-=.05){
      const data=canvas.toDataURL('image/jpeg',q)
      if(data.length<399990){bitmap.close();onApply(data);return}
    }
    notice('Photo too large. Try a simpler background.')
  }
  if(initial?.startsWith('data:'))loadData(initial)
  else if(initial)load(initial)
}

import JSZip from '../vendor/jszip/jszip.cjs'
import { fields } from '../shared/fields.js'

type Row = { id:number,schoolId:string,school:string,fullName:string,photo?:Uint8Array,[k:string]:unknown }
const xml=(v:unknown)=>String(v??'').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g,'').replace(/_x([a-fA-F0-9]{4})_/g,'_x005F_x$1_').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
const safe=(v:string)=>{
  let s=Array.from(v.normalize('NFC').replace(/[<>:"/\\|?*\x00-\x1f]/gu,'_').trim()).slice(0,85).join('').replace(/[. ]+$/g,'')||'Student'
  if(/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(s))s='_'+s
  return s
}
export const workbookName='RajeshID_Approved_Students.xlsx'
export function manifest(rows:Row[]){
  const used=new Set<string>()
  return rows.map(r=>{
    const base='Photos/'+safe(r.schoolId)+'/'+safe(r.fullName)
    let path=base+'.jpg',suffix=2
    while(used.has(path.toLowerCase())) path=base+' ('+(suffix++)+').jpg'
    used.add(path.toLowerCase())
    return {...r,path}
  })
}
const ns='http://schemas.openxmlformats.org'
const rel=ns+'/officeDocument/2006/relationships'
const main=ns+'/spreadsheetml/2006/main'
const doc='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
async function workbook(rows:ReturnType<typeof manifest>){
  const zip=new JSZip()
  const headers={school:'School',schoolId:'School ID',...fields,path:'Photo path'}
  const letter=(i:number)=>String.fromCharCode(65+i)
  const grid=[Object.values(headers), ...rows.map(r=>Object.keys(headers).map(k=>r[k]))]
  const cells=grid.map((row,n)=>'<row r="'+(n+1)+'"'+(!n?' ht="25" customHeight="1"':'')+'>'+row.map((v,i)=>
    '<c r="'+letter(i)+(n+1)+'" s="'+(n?0:1)+'" t="inlineStr"><is><t xml:space="preserve">'+xml(v)+'</t></is></c>').join('')+'</row>').join('')
  const cols=Object.keys(headers).map((k,i)=>{
    const w=({school:32,fullName:34,admission:26,grade:22,degree:24,father:29,mother:29,guardian:29,address:45,path:64})[k]??20
    return '<col min="'+(i+1)+'" max="'+(i+1)+'" width="'+w+'" customWidth="1"/>'
  }).join('')
  const last=letter(grid[0].length-1)+grid.length
  zip.file('[Content_Types].xml',doc+'<Types xmlns="'+ns+'/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'+['workbook','styles','worksheets/sheet1'].map((path,i)=>'<Override PartName="/xl/'+path+'.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.'+['sheet.main','styles','worksheet'][i]+'+xml"/>').join('')+'</Types>')
  function relations(entries:string[][]){
    return doc+'<Relationships xmlns="'+ns+'/package/2006/relationships">'+entries.map(([type,target],i)=>'<Relationship Id="rId'+(i+1)+'" Type="'+rel+'/'+type+'" Target="'+target+'"/>').join('')+'</Relationships>'
  }
  zip.file('_rels/.rels',relations([['officeDocument','xl/workbook.xml']]))
  zip.file('xl/_rels/workbook.xml.rels',relations([['worksheet','worksheets/sheet1.xml'],['styles','styles.xml']]))
  zip.file('xl/workbook.xml',doc+'<workbook xmlns="'+main+'" xmlns:r="'+rel+'"><sheets><sheet name="RajeshID Approved" sheetId="1" r:id="rId1"/></sheets></workbook>')
  zip.file('xl/styles.xml',doc+'<styleSheet xmlns="'+main+'"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><color rgb="FFFFFFFF"/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF075D5C"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" applyFill="1" applyFont="1" xfId="0"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>')
  zip.file('xl/worksheets/sheet1.xml',doc+'<worksheet xmlns="'+main+'"><dimension ref="A1:'+last+'"/><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>'+cols+'</cols><sheetData>'+cells+'</sheetData><autoFilter ref="A1:'+last+'"/></worksheet>')
  return zip.generateAsync({type:'nodebuffer',compression:'DEFLATE'})
}
export async function printFile(records:Row[],includePhotos:boolean){
  const rows=manifest(records)
  const xlsx=await workbook(rows)
  if(!includePhotos)return {bytes:xlsx,filename:workbookName,type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}
  const zip=new JSZip()
  zip.file(workbookName,xlsx)
  for(const row of rows){
    if(!row.photo?.length)throw Error('Missing export photo')
    zip.file(row.path,row.photo)
  }
  return {bytes:await zip.generateAsync({type:'nodebuffer',compression:'STORE'}),filename:'RajeshID_Final_Export.zip',type:'application/zip'}
}

// The browser worker and the publishing CLI accept the same two files.
// No archive name is ever passed to a file API. Bound output while inflating,
// even if the central directory lies about the expanded size.
import {Inflate,zipSync} from 'fflate';
import {maxArchive,maxBytes} from '../../review/files.mjs';
import {manifestBytes,serializeManifest} from '../../review/manifest.mjs';

const layout='作品 ZIP 根目录应当只有 model.glb 和 manifest.json 两个文件。';
const invalid='作品 ZIP 损坏或格式不受支持，请重新导出。';
function ensure(ok,message=invalid){
  if(!ok)throw Object.assign(new Error(message),{code:'RESOURCE',path:'/'});
}
const table=Uint32Array.from({length:256},(_,i)=>{
  for(let n=8;n;n--)i=(i>>>1)^(i&1?0xedb88320:0);
  return i;
});
function crc32(bytes){
  let sum=-1;
  for(const b of bytes)sum=(sum>>>8)^table[(sum^b)&255];
  return (~sum)>>>0;
}
function expand(compressed,method,length){
  if(method===0){
    ensure(compressed.length===length);
    return new Uint8Array(compressed);
  }
  const output=new Uint8Array(length);
  let pos=0;
  const stream=new Inflate(chunk=>{
    ensure(pos+chunk.length<=length);
    output.set(chunk,pos);pos+=chunk.length;
  });
  for(let i=0;i<compressed.length;i+=4096)
    stream.push(compressed.subarray(i,i+4096),i+4096>=compressed.length);
  ensure(pos===length);
  return output;
}

export async function unpackArchive(archive){
  ensure(archive instanceof Uint8Array&&archive.length>0&&archive.length<=maxArchive,'作品 ZIP 最大 33 MiB。');
  try{
    const view=new DataView(archive.buffer,archive.byteOffset,archive.length);
    const u16=i=>view.getUint16(i,true),u32=i=>view.getUint32(i,true);
    let end=archive.length-22;
    const floor=Math.max(0,end-65535);
    while(end>=floor&&(u32(end)!==0x06054b50||end+22+u16(end+20)!==archive.length))end--;
    ensure(end>=floor&&u32(end+4)===0);
    ensure(u16(end+8)===2&&u16(end+10)===2,layout);
    const directory=u32(end+16),entries=new Map();
    let cursor=directory;
    ensure(directory+u32(end+12)===end);
    for(let i=0;i<2;i++){
      const c=cursor;
      ensure(u32(c)===0x02014b50&&u16(c+34)===0);
      const flags=u16(c+8),method=u16(c+10),length=u32(c+24),packed=u32(c+20);
      const type=u32(c+38)>>>28,local=u32(c+42),n=u16(c+28);
      ensure((type===0||type===8)&&!(u32(c+38)&16),'作品 ZIP 只支持普通文件。');
      ensure(!(flags&0x2041)&&(method===0||method===8),'请使用未加密的 ZIP，压缩方式选存储或 Deflate。');
      ensure(n===9||n===13,layout);
      const name=String.fromCharCode(...archive.subarray(c+46,c+46+n));
      ensure((name==='model.glb'||name==='manifest.json')&&!entries.has(name),layout);
      ensure(length>0&&length<=(name==='model.glb'?maxBytes:manifestBytes),'包内模型最大 32 MiB，清单最大 64 KiB，文件不能为空。');
      ensure(u32(local)===0x04034b50&&u16(local+6)===flags&&u16(local+8)===method&&u16(local+26)===n);
      ensure(archive.subarray(local+30,local+30+n).every((b,j)=>b===archive[c+46+j]));
      const start=local+30+n+u16(local+28),finish=start+packed;
      ensure(packed>0&&finish<=directory);
      for(const other of entries.values())ensure(finish<=other.local||local>=other.finish);
      if(!(flags&8))ensure(u32(local+14)===u32(c+16)&&u32(local+18)===packed&&u32(local+22)===length);
      entries.set(name,{local,start,finish,method,length,crc:u32(c+16)});
      cursor+=46+n+u16(c+30)+u16(c+32);
    }
    ensure(cursor===end);
    function read(name){
      const {start,finish,method,length,crc}=entries.get(name);
      const bytes=expand(archive.subarray(start,finish),method,length);
      ensure(crc32(bytes)===crc,'作品 ZIP 校验失败，文件可能已经损坏。');
      return bytes;
    }
    return {json:read('manifest.json'),bytes:read('model.glb')};
  }catch(error){
    if(error.code==='RESOURCE')throw error;
    ensure(false);
  }
}
export async function packArchive({work,bytes}){
  const zip=zipSync({'manifest.json':new TextEncoder().encode(serializeManifest(work)),'model.glb':bytes},
    {level:6,mtime:new Date(2000,0,1),os:3,attrs:0o100644<<16});
  ensure(zip.length<=maxArchive,'作品 ZIP 最大 33 MiB。');
  return zip;
}

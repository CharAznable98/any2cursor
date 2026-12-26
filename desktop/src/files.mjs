import {mkdir,open,rename,rm,stat} from 'node:fs/promises';
import {join,basename} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {Worker} from 'node:worker_threads';
import {serializeManifest,manifestBytes} from '../../review/manifest.mjs';
import {maxBytes,maxArchive,readWorkFiles} from '../../review/files.mjs';

export function fingerprint(bytes){return createHash('sha256').update(bytes).digest('hex');}
export async function boundedRead(path,limit){
  const info=await stat(path);
  if(!info.isFile()||info.size>limit)
    throw new Error(limit===maxArchive?'请选择不超过 33 MiB 的作品 ZIP。':'文件过大或类型不符。模型最大 32 MiB，清单最大 64 KiB。');
  const file=await open(path,'r');
  try{
    const {size}=await file.stat();
    if(size>limit||!size)throw new Error('文件为空或过大。');
    const bytes=new Uint8Array(size);
    for(let offset=0;offset<size;){
      const {bytesRead}=await file.read(bytes,offset,size-offset,offset);
      if(!bytesRead)throw new Error('文件读取中断。');
      offset+=bytesRead;
    }
    if((await file.stat()).size!==size)throw new Error('文件在读取期间发生了变化。');
    return bytes;
  }finally{await file.close();}
}
export function readSelection(paths){
  return readWorkFiles(paths.map(path=>({name:basename(path),read:limit=>boundedRead(path,limit)})));
}
export function checkPayload(data){
  const valid=(v,limit)=>v instanceof Uint8Array&&v.length>0&&v.length<=limit;
  const allowed=data?.archive!==undefined?
    valid(data.archive,maxArchive)&&Object.keys(data).length===1:
    valid(data?.bytes,maxBytes)&&(data.json===undefined||valid(data.json,manifestBytes))&&
    (data.title===undefined||typeof data.title==='string'&&data.title.length<=512)&&
    Object.keys(data).every(key=>['bytes','json','title'].includes(key));
  if(!allowed)throw new Error('作品文件类型或大小不受支持。');
}
export function verifyInWorker(workerFile,data,{pack=false}={}){
  checkPayload(data);
  return new Promise((resolve,reject)=>{
    const worker=new Worker(workerFile,{workerData:{data,pack},resourceLimits:{maxOldGenerationSizeMb:256,stackSizeMb:4}});
    let finished=false;
    function end(error,value){
      if(finished)return;
      finished=true;
      clearTimeout(timer);
      void worker.terminate();
      if(error)reject(new Error(error));
      else resolve(value);
    }
    const timer=setTimeout(()=>end('作品处理超时，请精简素材后再试。'),20000);
    worker.once('error',()=>end('无法运行作品校验。'));
    worker.once('exit',()=>end('作品校验中断。'));
    worker.once('message',msg=>end(msg.error,pack?msg.archive:{bytes:data.bytes,...msg.asset}));
  });
}

export async function atomicWrite(path,bytes){
  const temp=path+'.'+randomUUID()+'.tmp';
  try{
    const file=await open(temp,'wx',0o600);
    try{await file.writeFile(bytes);await file.sync();}
    finally{await file.close();}
    await rename(temp,path);
  }finally{await rm(temp,{force:true}).catch(()=>{});}
}

export function zipName(title){
  // Prefix project titles so that even Windows device names are harmless.
  const name=title.replace(/[<>:"/\\|?*\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/gu,'_');
  return 'Any2Cursor-'+Array.from(name).slice(0,48).join('')+'.zip';
}
export async function exportArchive(workerFile,path,asset){
  if(!/\.zip$/i.test(path))throw new Error('请使用 .zip 文件名保存作品。');
  const json=new TextEncoder().encode(serializeManifest(asset.work));
  const bytes=await verifyInWorker(workerFile,{bytes:asset.bytes,json},{pack:true});
  await atomicWrite(path,bytes);
}

export async function exportWork(parent,asset){
  // Always write a new folder. Never overwrite a creator's source files.
  for(let i=1;i<=1000;i++){
    const folder=join(parent,'Any2Cursor'+(i===1?'':'-'+i));
    try{await mkdir(folder);}
    catch(error){if(error.code==='EEXIST')continue;throw error;}
    await atomicWrite(join(folder,'model.glb'),asset.bytes);
    await atomicWrite(join(folder,'manifest.json'),serializeManifest(asset.work));
    return folder;
  }
  throw new Error('请选择其他导出目录。');
}

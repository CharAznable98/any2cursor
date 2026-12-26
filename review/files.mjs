import {manifestBytes} from './manifest.mjs';

export const maxBytes=32*1024*1024;
export const maxArchive=33*1024*1024;

// The browser supplies File objects. The desktop picker supplies only names
// and bounded readers, keeping the user's filesystem paths out of renderers.
export async function readWorkFiles(files,{zip=true}={}){
  const fail=(code,message)=>{throw Object.assign(new Error(message),{code,path:'/'});};
  async function read(file,limit,label){
    if(file.read)return file.read(limit);
    if(!file.size||file.size>limit)fail('LIMIT',label+' 为空或过大。');
    const bytes=await file.arrayBuffer();
    if(bytes.byteLength!==file.size)fail('RESOURCE','文件在读取期间发生了变化。');
    return new Uint8Array(bytes);
  }
  if(zip&&files.length===1&&/\.zip$/i.test(files[0].name))
    return {archive:await read(files[0],maxArchive,'作品 ZIP（最多 33 MiB）')};
  const model=files.find(f=>/\.glb$/i.test(f.name));
  const json=files.find(f=>/\.json$/i.test(f.name));
  if(!model||files.length!==(json?2:1))
    fail('RESOURCE',zip?'请选择一个作品 ZIP，或选择一个 GLB 和可选的 JSON 清单。':'请选择一个 GLB，可一并选一个 JSON 清单。');
  return {
    title:model.name.slice(0,-4).trim().slice(0,96)||'新作品',
    json:json?await read(json,manifestBytes,'清单（最多 64 KiB）'):undefined,
    bytes:await read(model,maxBytes,'模型（最多 32 MiB）')
  };
}

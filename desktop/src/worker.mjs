// One short-lived browser worker per import or export. The worker has no
// native bridge and receives only the selected file bytes.
import {validateAsset} from './asset.mjs';
import {packArchive,unpackArchive} from './archive.mjs';

self.onmessage=async({data:{data,pack}})=>{
  try{
    const file=data.archive?await unpackArchive(data.archive):data;
    const asset=await validateAsset(file);
    const bytes=pack?await packArchive({...asset,bytes:file.bytes}):file.bytes;
    self.postMessage({result:pack?bytes:{...asset,bytes}},[bytes.buffer]);
  }catch(e){
    self.postMessage({error:e.code&&typeof e.path==='string'?e.message:'请检查模型和清单文件。'});
  }
};

import {parentPort,workerData} from 'node:worker_threads';
import {validateAsset} from './asset.mjs';
import {unpackArchive,packArchive} from './archive.mjs';

async function run({data,pack}){
  const source=data.archive?await unpackArchive(data.archive):data;
  const asset=await validateAsset(source);
  if(pack){
    const archive=await packArchive({...asset,bytes:source.bytes});
    parentPort.postMessage({archive},[archive.buffer]);
  }else if(data.archive){
    parentPort.postMessage({asset:{...asset,bytes:source.bytes}},[source.bytes.buffer]);
  }else{
    // The owner still has its original GLB, so don't copy it a second time.
    parentPort.postMessage({asset});
  }
}
run(workerData).catch(error=>{
  parentPort.postMessage({error:error.code&&typeof error.path==='string'?
    error.message:'模型数据无法读取，请检查 GLB 和清单。'});
});

// The only ZIP entry point for the app, editor and publisher. Runs off the
// main thread. No entry name is ever passed to a filesystem API.
import {crc32} from 'node:zlib';
import {fromBufferPromise} from 'yauzl';
import {ZipFile} from 'yazl';
import {maxArchive,maxBytes} from '../../review/files.mjs';
import {manifestBytes,serializeManifest} from '../../review/manifest.mjs';

const layout='作品 ZIP 根目录应当只有 model.glb 和 manifest.json 两个文件。';
const invalid='作品 ZIP 损坏或格式不受支持，请重新导出。';
function ensure(ok,message=invalid){
  if(!ok)throw Object.assign(new Error(message),{code:'RESOURCE',path:'/'});
}
async function readEntry(zip,entry,limit){
  const type=entry.externalFileAttributes>>>28;
  ensure((type===0||type===8)&&!(entry.externalFileAttributes&0x10),'作品 ZIP 只支持普通文件。');
  ensure(!entry.isEncrypted()&&(entry.generalPurposeBitFlag&0x2040)===0&&[0,8].includes(entry.compressionMethod),
    '请使用未加密的 ZIP，压缩方式选存储或 Deflate。');
  const n=entry.uncompressedSize;
  ensure(Number.isSafeInteger(n)&&n>0&&n<=limit,'包内模型最大 32 MiB，清单最大 64 KiB，文件不能为空。');
  const local=await zip.readLocalFileHeaderPromise(entry);
  ensure(local.fileName.equals(entry.fileNameRaw)&&local.compressionMethod===entry.compressionMethod&&
    local.generalPurposeBitFlag===entry.generalPurposeBitFlag);
  const bytes=new Uint8Array(n);
  let offset=0;
  const stream=await zip.openReadStreamPromise(entry);
  for await(const chunk of stream){
    ensure(offset+chunk.length<=n);
    bytes.set(chunk,offset);
    offset+=chunk.length;
  }
  ensure(offset===n&&crc32(bytes)===entry.crc32,'作品 ZIP 校验失败，文件可能已经损坏。');
  return bytes;
}
export async function unpackArchive(archive){
  ensure(archive instanceof Uint8Array&&archive.length>0&&archive.length<=maxArchive,'作品 ZIP 最大 33 MiB。');
  let zip;
  try{
    zip=await fromBufferPromise(Buffer.from(archive.buffer,archive.byteOffset,archive.length),
      {strictFileNames:true,validateEntrySizes:true,autoClose:false});
    ensure(zip.entryCount===2,layout);
    const entries=new Map();
    for await(const entry of zip.eachEntry()){
      const name=entry.fileName;
      ensure((name==='manifest.json'||name==='model.glb')&&!entries.has(name)&&
        entry.fileNameRaw.equals(Buffer.from(name)),layout);
      entries.set(name,entry);
    }
    ensure(entries.size===2,layout);
    const json=await readEntry(zip,entries.get('manifest.json'),manifestBytes);
    const bytes=await readEntry(zip,entries.get('model.glb'),maxBytes);
    return {bytes,json};
  }catch(error){
    if(error.code==='RESOURCE')throw error;
    ensure(false);
  }finally{zip?.close();}
}

export async function packArchive({work,bytes}){
  const zip=new ZipFile();
  // DOS local time is fixed. Neither the source path nor the user's clock is published.
  const options={mtime:new Date(2000,0,1),forceDosTimestamp:true,mode:0o100644,compressionLevel:6};
  zip.addBuffer(Buffer.from(serializeManifest(work)),'manifest.json',options);
  zip.addBuffer(Buffer.from(bytes.buffer,bytes.byteOffset,bytes.length),'model.glb',options);
  zip.end();
  const chunks=[];
  for await(const chunk of zip.outputStream)chunks.push(chunk);
  const result=Buffer.concat(chunks);
  ensure(result.length<=maxArchive,'作品 ZIP 最大 33 MiB。');
  return new Uint8Array(result);
}

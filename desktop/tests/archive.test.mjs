import test from 'node:test';
import assert from 'node:assert/strict';
import {join,resolve} from 'node:path';
import {mkdtemp,readFile,writeFile,rm,readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {ZipFile} from 'yazl';
import {unpackArchive,packArchive} from '../src/archive.mjs';
import {readSelection,verifyInWorker,checkPayload,exportArchive,zipName} from '../src/files.mjs';
import {maxArchive,readWorkFiles} from '../../review/files.mjs';
import {sample,work} from './fixture.mjs';

const validator=resolve('out/app/validator.cjs');
const model=['model.glb',sample.bytes],manifest=['manifest.json',sample.json];
async function zip(...items){
  const z=new ZipFile();
  for(const [name,body,options] of items)z.addBuffer(Buffer.from(body),name,{compress:false,...options});
  z.end();
  const chunks=[];
  for await(const c of z.outputStream)chunks.push(c);
  return Buffer.concat(chunks);
}
const verify=archive=>verifyInWorker(validator,{archive});
const valid=await zip(model,manifest);
const central=valid.indexOf(Buffer.from('504b0102','hex'));
function change(offset,method,value){
  const bytes=Buffer.from(valid);
  bytes[method](value,offset);
  return bytes;
}

test('stored and deflated works round-trip without relying on entry order or source paths',async()=>{
  const built=await verifyInWorker(validator,sample,{pack:true});
  assert.deepEqual(built,await packArchive({...sample,work}));
  for(const archive of [valid,built,await zip(manifest,model)]){
    const result=await verify(archive);
    assert.deepEqual(result.work,work);
    assert.deepEqual(result.bytes,sample.bytes);
    assert.equal(result.bytes.buffer.byteLength,sample.bytes.length);
  }
});
test('chooser and drop share extension, count, case and size checks',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'a2c-archive-'));
  try{
    const path=join(dir,'测试.ZIP');
    await writeFile(path,valid);
    const dropped=await readWorkFiles([new File([valid],'测试.ZIP')]);
    assert.deepEqual(dropped,await readSelection([path]));
    await assert.rejects(readSelection([path,join(dir,'missing.glb')]),/ZIP/);
    await assert.rejects(readWorkFiles([new File([valid],'zip.zip')],{zip:false}),/GLB/);
    await assert.rejects(readWorkFiles([{name:'too-big.zip',size:maxArchive+1}]),/33 MiB/);
    await assert.rejects(readWorkFiles([new File([],'empty.glb')]),/为空/);
    const pair=await readWorkFiles([new File([sample.json],'a.JSON'),new File([sample.bytes],'b.GLB')]);
    assert.deepEqual(pair,{...sample,title:'b'});
    assert.throws(()=>checkPayload({...dropped,bytes:sample.bytes}));
    assert.throws(()=>checkPayload({archive:new Uint8Array(maxArchive+1)}));
    assert.throws(()=>checkPayload({archive:new ArrayBuffer(8)}));
    assert.throws(()=>checkPayload({...sample,path:'/tmp/other'}));
  }finally{await rm(dir,{recursive:true,force:true});}
});
test('only the two exact root names are accepted, including the local records',async()=>{
  const changedLocal=Buffer.from(valid);
  changedLocal.write('../bad.xx',30);
  for(const archive of [await zip(model),await zip(model,model),await zip(manifest,manifest),
    await zip(model,manifest,['code.js','other']),await zip(['folder/model.glb',sample.bytes],manifest),
    await zip(['Model.glb',sample.bytes],manifest),changedLocal,
    await zip(['model.glb',sample.bytes,{mode:0o120777}],manifest)]){
    await assert.rejects(unpackArchive(archive),/ZIP/);
  }
});
test('rejects damaged data, encryption, compression and size mismatches without extracting',async()=>{
  for(const invalid of [Buffer.from('bad'),valid.subarray(0,-4),change(central+16,'writeUInt32LE',0),
    change(central+8,'writeUInt16LE',1),change(central+10,'writeUInt16LE',99),
    change(central+24,'writeUInt32LE',200),change(central+38,'writeUInt32LE',0x10),
    await zip(model,['manifest.json',Buffer.alloc(65537),{compress:true}])]){
    await assert.rejects(unpackArchive(invalid),/ZIP|64 KiB/);
  }
  const compressed=Buffer.from(await packArchive({work,bytes:sample.bytes}));
  const header=compressed.indexOf(Buffer.from('504b0102','hex'));
  compressed.writeUInt32LE(3,header+24);
  await assert.rejects(verify(compressed),/ZIP/);
});
test('unpacked JSON and GLB go through the same worker checks as individual files',async()=>{
  await assert.rejects(verify(await zip(model,['manifest.json','{"title":1,"title":2}'])),/重复/);
  await assert.rejects(verify(await zip(['model.glb','broken'],manifest)),/GLB/);
  const bad={...work,events:{idle:'unknown'}};
  await assert.rejects(verify(await zip(model,['manifest.json',JSON.stringify(bad)])),/unknown/);
});
test('ZIP exports are reproducible and contain no host settings or other works',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'a2c-save-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const name=zipName('..\\CON/测试:?\u202edoc');
  assert.doesNotMatch(name,/[<>:"/\\|?*\u202e]/);
  const path=join(dir,name);
  const asset={...sample,work,prefs:{size:96,pointer:'amber'},id:'local-only'};
  await exportArchive(validator,path,asset);
  const saved=await readFile(path);
  const unpacked=await unpackArchive(saved);
  assert.deepEqual(JSON.parse(new TextDecoder().decode(unpacked.json)),work);
  assert.deepEqual(unpacked.bytes,sample.bytes);
  await exportArchive(validator,path,asset);
  assert.deepEqual(await readFile(path),saved);
  await assert.rejects(exportArchive(validator,path,{...asset,bytes:Buffer.from('bad')}));
  await assert.rejects(exportArchive(validator,join(dir,'model.glb'),asset),/zip/);
  assert.deepEqual(await readFile(path),saved);
  assert.deepEqual(await readdir(dir),[name]);
});
test('the production editor has an external script and no embedded works',async()=>{
  const files=await readdir('out/app',{recursive:true});
  assert.ok(!files.some(f=>/\.(glb|gltf|zip)$|manifest\.json$/i.test(f)));
  const page=await readFile('out/app/editor.html','utf8');
  assert.ok(page.includes("script-src 'self'")&&page.includes('id="sendDesktop"'));
  assert.doesNotMatch(page,/data-demo=|<script>|\{\{[a-z]+\}\}/i);
  for(const file of files.filter(f=>/\.(c?js|html)$/.test(f))){
    assert.doesNotMatch(await readFile(join('out/app',file),'utf8'),/Z2xURgIAAA|examples\/|data-demo="(?:miso|pepper|nunu-desktop)"/,file);
  }
});

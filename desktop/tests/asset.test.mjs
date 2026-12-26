import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdtemp,rm,readdir} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {preflight,validateAsset} from '../src/asset.mjs';
import {createStore} from '../src/store.mjs';
import {defaults,checkPreferences,cursorStyle} from '../src/preferences.mjs';
import {readSelection,verifyInWorker,checkPayload,fingerprint,exportWork,boundedRead} from '../src/files.mjs';
import {sample} from './fixture.mjs';

const worker=resolve('out/app/validator.cjs');
async function temporary(t){
  const dir=await mkdtemp(join(tmpdir(),'a2c-test-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  return dir;
}
function edit(change){
  const bytes=Buffer.from(sample.bytes);
  const g=preflight(bytes);
  change(g);
  const json=Buffer.from(JSON.stringify(g).padEnd(Math.ceil(Buffer.byteLength(JSON.stringify(g))/4)*4));
  const n=bytes.readUInt32LE(12),result=Buffer.concat([bytes.subarray(0,20),json,bytes.subarray(n+20)]);
  result.writeUInt32LE(result.length,8);result.writeUInt32LE(json.length,12);
  return result;
}

test('worker validates all eight fixture tracks including the run and recovery',async()=>{
  const data=await verifyInWorker(worker,sample);
  assert.equal(data.work.title,'测试三角形');
  assert.deepEqual(data.durations.map(([name])=>name),['idle','follow','pat','wave','lucky','dizzy','doze','fall']);
  const durations=new Map(data.durations);
  assert.ok(Math.abs(durations.get('fall')-2200)<.01);
  assert.ok(Math.abs(durations.get('follow')-14000/30)<.01);
  assert.ok(data.durations.every(([,ms])=>ms>0&&ms<=30000));
  assert.deepEqual(data.work.recognition.orbit,{degrees:720,withinMs:2400});
  assert.equal(data.bytes,sample.bytes);
});
test('a GLB without JSON needs only its own first clip',async()=>{
  const asset=await validateAsset({bytes:sample.bytes,title:'我的角色'});
  assert.equal(asset.work.title,'我的角色');
  assert.deepEqual(asset.work.events,{idle:'idle'});
  assert.deepEqual(asset.work.position,{mode:'follow',speed:480,distance:80});
});
test('oversized embedded PNG rejected before GPU upload',()=>{
  const bytes=Buffer.from(sample.bytes),g=preflight(bytes);
  const offset=28+bytes.readUInt32LE(12)+g.bufferViews[g.images[0].bufferView].byteOffset;
  bytes.writeUInt32BE(99999,offset+16);
  assert.throws(()=>preflight(bytes),/4096/);
});
test('overstated draw and channel budgets rejected independently of byte length',()=>{
  assert.throws(()=>preflight(edit(g=>g.meshes[0].primitives=Array(600).fill(g.meshes[0].primitives[0]))),/网格|绘制/);
  assert.throws(()=>preflight(edit(g=>g.animations[0].channels=Array(4097).fill(g.animations[0].channels[0]))),/动画通道/);
});
test('forbidden extensions and URIs cannot reach the renderer',async()=>{
  assert.throws(()=>preflight(edit(g=>g.materials[0].extensions={K:1})),/扩展/);
  await assert.rejects(verifyInWorker(worker,{...sample,bytes:edit(g=>g.images[0].uri='file:///tmp/not-read.png')}),/内嵌|嵌入/);
});
test('editor and imports reject mismatched data, duplicate fields and bogus clips',async()=>{
  assert.throws(()=>checkPayload({bytes:new ArrayBuffer(10)}),/类型/);
  assert.throws(()=>checkPayload({bytes:new Uint8Array(),json:new Uint8Array(65537)}));
  await assert.rejects(verifyInWorker(worker,{...sample,json:Buffer.from('{"x":1,"x":2}')}),/重复/);
  const work=JSON.parse(new TextDecoder().decode(sample.json));
  work.events.idle='absent';
  await assert.rejects(validateAsset({...sample,json:Buffer.from(JSON.stringify(work))}),/absent/);
});
test('store survives reboot, rejects traversal and preserves previous config on failure',async t=>{
  const path=await temporary(t),s=createStore(path);
  assert.equal(await s.load(),null);
  const item={id:fingerprint(sample.bytes),bytes:sample.bytes,work:JSON.parse(new TextDecoder().decode(sample.json))};
  await s.save(item,{...defaults,paused:true});
  await assert.rejects(s.save({...item,id:'../ignore'},defaults));
  await assert.rejects(s.save({...item,id:'0'.repeat(64)},defaults),/变化/);
  const read=await createStore(path).load();
  assert.ok(read.prefs.paused);
  assert.deepEqual(read.data.bytes,sample.bytes);
  assert.deepEqual(JSON.parse(new TextDecoder().decode(read.data.json)),item.work);
  assert.deepEqual(await readdir(join(path,'models')),[item.id+'.glb']);
  await writeFile(join(path,'models',item.id+'.glb'),'corrupt');
  await assert.rejects(s.load(),/不完整/);
  await writeFile(join(path,'desktop.json'),JSON.stringify({model:'../../user',json:'{}'}));
  await assert.rejects(s.load(),/索引/);
});
test('export never overwrites the source and can round-trip through a fresh worker',async t=>{
  const dir=await temporary(t);
  const asset=await validateAsset(sample);
  const first=await exportWork(dir,{...asset,bytes:sample.bytes});
  const second=await exportWork(dir,{...asset,bytes:sample.bytes});
  assert.notEqual(first,second);
  const copy=await verifyInWorker(worker,await readSelection([join(second,'manifest.json'),join(second,'model.glb')]));
  assert.deepEqual(copy.work,asset.work);
  assert.deepEqual(await readFile(join(first,'model.glb')),Buffer.from(sample.bytes));
  await assert.rejects(boundedRead(join(second,'manifest.json'),10));
  await assert.rejects(readSelection([join(second,'manifest.json')]));
});
test('settings are bounded and a work never owns the cursor without opt-in',()=>{
  for(const patch of [{fps:45},{size:10},{size:Infinity},{size:'136'},{screen:'name'},{command:'run'},
    {paused:0},{pointer:'unknown'},null])assert.throws(()=>checkPreferences(patch));
  assert.equal(cursorStyle(defaults,{cursor:'amber'}),'system');
  const prefs=checkPreferences({pointer:'work',screen:'-1234'});
  assert.equal(cursorStyle(prefs,{cursor:'crosshair'}),'crosshair');
  assert.equal(cursorStyle(prefs,{cursor:'future.style'}),'system');
});

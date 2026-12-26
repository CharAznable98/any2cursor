import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,rm,readdir,mkdir,rename} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createStore} from '../src/store.mjs';
import {defaults} from '../src/preferences.mjs';
import {fingerprint} from '../src/files.mjs';
import {serializeManifest,parseManifest} from '../../review/manifest.mjs';
import {sample,work,triangle} from './fixture.mjs';

const first={work,bytes:sample.bytes,id:fingerprint(sample.bytes)};
const other=triangle(2);
const second={work:{...work,title:'另一个作品'},bytes:other,id:fingerprint(other)};
const prefs={...defaults,paused:true,size:136,fps:30,pointer:'system'};
const edited={...first,work:{...work,events:{...work.events,leftClick:'wave'}}};
async function temp(t){
  const path=await mkdtemp(join(tmpdir(),'a2c-library-'));
  t.after(()=>rm(path,{recursive:true,force:true}));
  return path;
}
async function legacy(path,item=first){
  await mkdir(join(path,'models'));
  await writeFile(join(path,'models',item.id+'.glb'),item.bytes);
  const text=JSON.stringify({model:item.id,prefs,json:serializeManifest(item.work)});
  await writeFile(join(path,'desktop.json'),text);
  return text;
}
test('legacy saved settings, model and custom bindings remain untouched on read and survive migration',async t=>{
  const dir=await temp(t),db=createStore(dir);
  const prior=await legacy(dir,edited);
  const saved=await db.load();
  assert.deepEqual(saved.prefs,prefs);
  assert.deepEqual(saved.data.bytes,edited.bytes);
  assert.deepEqual(parseManifest(saved.data.json),edited.work);
  assert.equal(await readFile(join(dir,'desktop.json'),'utf8'),prior);
  const previous=db.active;
  await db.save(second,defaults,null);
  const next=createStore(dir);
  assert.deepEqual((await next.load()).data.bytes,second.bytes);
  assert.deepEqual(parseManifest((await next.read(previous)).json),edited.work);
  assert.equal(next.list().length,2);
});
test('an older work with an untouched default size is never silently replaced or resized',async t=>{
  const dir=await temp(t),db=createStore(dir);
  await legacy(dir);
  await db.load();
  await db.save(first,{...prefs,paused:false});
  const restarted=createStore(dir),saved=await restarted.load();
  assert.equal(saved.prefs.size,136);
  assert.deepEqual(saved.data.bytes,sample.bytes);
  assert.deepEqual(parseManifest(saved.data.json),work);
  assert.equal(restarted.list().length,1);
});
test('different bindings may share one model, and repeated import of the same pair is idempotent',async t=>{
  const dir=await temp(t),db=createStore(dir);
  await db.save(first,defaults,null);
  const a=db.active;
  await db.save(first,defaults,null);
  assert.equal(db.active,a);
  await db.save(edited,defaults,null);
  const b=db.active;
  assert.notEqual(b,a);
  assert.equal(db.list().length,2);
  assert.equal((await readdir(join(dir,'models'))).length,1);
  assert.equal((await readdir(join(dir,'manifests'))).length,2);
  await db.save(first,prefs,a);
  assert.equal(db.active,a);
  await db.remove(b);
  assert.deepEqual((await db.read(a)).bytes,first.bytes);
  assert.equal((await readdir(join(dir,'manifests'))).length,1);
  await db.remove(a);
  assert.equal(db.active,null);
  assert.deepEqual(db.list(),[]);
  assert.deepEqual(await readdir(join(dir,'models')),[]);
  assert.deepEqual(await readdir(join(dir,'manifests')),[]);
  const reopened=createStore(dir);
  assert.equal(await reopened.load(),null);
  assert.deepEqual(reopened.prefs,prefs);
});
test('apply edits in place and reimport original package as a separate unedited copy',async t=>{
  const dir=await temp(t),db=createStore(dir);
  await db.save(first,defaults,null);
  const a=db.active;
  await db.save(edited,prefs);
  assert.equal(db.active,a);
  await db.save(first,prefs,null);
  assert.notEqual(db.active,a);
  const reboot=createStore(dir);
  assert.deepEqual(parseManifest((await reboot.load()).data.json),work);
  assert.deepEqual(parseManifest((await reboot.read(a)).json),edited.work);
  assert.equal(reboot.list().length,2);
});
test('a broken current asset does not block the rest of the library or a repair import',async t=>{
  const dir=await temp(t),db=createStore(dir);
  await db.save(first,defaults,null);
  const good=db.active;
  await db.save(second,prefs,null);
  const broken=db.active;
  await writeFile(join(dir,'models',second.id+'.glb'),'damaged');
  const restored=createStore(dir);
  await assert.rejects(restored.load(),/不完整/);
  assert.deepEqual(restored.prefs,prefs);
  assert.deepEqual((await restored.read(good)).bytes,first.bytes);
  await restored.save(second,prefs,null);
  assert.equal(restored.active,broken);
  assert.deepEqual((await restored.read(broken)).bytes,other);
  const badManifest=fingerprint(serializeManifest(second.work));
  await writeFile(join(dir,'manifests',badManifest+'.json'),'{}');
  await assert.rejects(restored.read(broken),/清单不完整/);
  await restored.remove(broken);
  assert.deepEqual((await restored.read(good)).bytes,first.bytes);
});
test('damage to the index is preserved in a backup when a user imports a replacement',async t=>{
  const dir=await temp(t),db=createStore(dir);
  const prior='{"active":"../escape"';
  await writeFile(join(dir,'desktop.json'),prior);
  await assert.rejects(db.load());
  assert.equal(db.active,null);
  await db.save(first,prefs,null);
  const backup=(await readdir(dir)).find(file=>file.startsWith('desktop-backup-'));
  assert.equal(await readFile(join(dir,backup),'utf8'),prior);
  assert.equal((await createStore(dir).load()).prefs.size,136);
});
test('tampered keys and digests cannot select arbitrary paths or remove a work',async t=>{
  const dir=await temp(t),db=createStore(dir);
  await db.save(first,prefs);
  const file=join(dir,'desktop.json'),original=JSON.parse(await readFile(file));
  await assert.rejects(db.read('../out'));
  await assert.rejects(db.remove('../out'));
  for(const field of ['manifest','model','key']){
    const bad=structuredClone(original);
    bad.entries[0][field]='../../out';
    await writeFile(file,JSON.stringify(bad));
    await assert.rejects(createStore(dir).load(),/无效/);
  }
  assert.equal(db.list().length,1);
});
test('a failed metadata commit leaves both the previous selection and files usable',async t=>{
  const dir=await temp(t),db=createStore(dir);
  await db.save(first,defaults,null);
  const a=db.active;
  const file=join(dir,'desktop.json'),before=join(dir,'before.json');
  await rename(file,before);
  await mkdir(file);
  await assert.rejects(db.save(second,prefs,null));
  assert.equal(db.active,a);
  assert.deepEqual(db.prefs,defaults);
  assert.deepEqual((await db.read(a)).bytes,sample.bytes);
  await rm(file,{recursive:true});
  await rename(before,file);
  const reboot=createStore(dir);
  assert.deepEqual(parseManifest((await reboot.load()).data.json),work);
  assert.equal(reboot.active,a);
});

import assert from 'node:assert/strict';
import {open,readFile,readlink,readdir,stat} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {join,resolve,relative} from 'node:path';
import {createHash} from 'node:crypto';
import {crc32} from 'node:zlib';
import {openPromise} from 'yauzl';
import {extractFile,listPackage,getRawHeader} from '@electron/asar';
import {getCurrentFuseWire,FuseState,FuseV1Options as fuse} from '@electron/fuses';
import plist from 'plist';
import {targets,root,appZip} from './targets.mjs';
import {buildVersion} from './version.mjs';
import {macIntegrity} from './integrity.mjs';

process.chdir(root);
const {version,platformVersion}=buildVersion(JSON.parse(await readFile('package.json')));
const pageHash=(data,algorithm='sha256')=>createHash(algorithm).update(data).digest();
async function hashFile(path){
  const hash=createHash('sha256');
  for await(const chunk of createReadStream(path))hash.update(chunk);
  return hash.digest('hex');
}
async function first(path){
  const file=await open(path,'r');
  const b=Buffer.alloc(1024);
  try{await file.read(b,0,b.length,0);return b;}
  finally{await file.close();}
}

async function* walk(root){
  for(const entry of await readdir(root,{withFileTypes:true})){
    const name=join(root,entry.name);
    if(entry.isFile())yield name;
    else if(entry.isDirectory())yield* walk(name);
  }
}
async function verifyPE(path,arch){
  const b=await first(path);
  assert.equal(b.toString('ascii',0,2),'MZ');
  const offset=b.readUInt32LE(60);
  assert.equal(b.readUInt32LE(offset),0x4550);
  assert.equal(b.readUInt16LE(offset+4),arch==='x64'?0x8664:0xaa64,path);
  assert.equal(b.readUInt16LE(offset+24),0x20b);
}

// Verify the actual CodeDirectory page hashes. An ad-hoc signature has no
// publisher CMS certificate. This check does not establish publisher trust.
async function machO(file,arch){
  const data=await readFile(file);
  const u=i=>data.readUInt32LE(i);
  assert.equal(u(0),0xfeedfacf,file);
  assert.equal(u(4),arch==='x64'?0x01000007:0x0100000c,file);
  let pos=32,sig;
  for(let i=0;i<u(16);i++){
    if(u(pos)===0x1d)sig=u(pos+8);
    if(u(pos)===0x32)assert.ok((u(pos+12)>>>16)<=13,'macOS minimum version '+file);
    pos+=u(pos+4);
  }
  assert.ok(sig,'missing code signature '+file);
  const be=i=>data.readUInt32BE(i);
  assert.equal(be(sig),0xfade0cc0,file);
  let directories=0;
  for(let i=0;i<be(sig+8);i++){
    const cd=sig+be(sig+16+8*i);
    if(be(cd)!==0xfade0c02)continue;
    directories++;
    const slot=cd+be(cd+16),count=be(cd+28),limit=be(cd+32);
    const width=data[cd+36],algorithm={1:'sha1',2:'sha256',3:'sha256',4:'sha384'}[data[cd+37]];
    const chunk=2**data[cd+39];
    assert.ok(algorithm&&width>0&&limit===sig,file);
    assert.equal(count,Math.ceil(limit/chunk),file);
    for(let page=0;page<count;page++){
      const part=data.subarray(page*chunk,Math.min(limit,(page+1)*chunk));
      const expected=data.subarray(slot+width*page,slot+width*(page+1));
      assert.ok(expected.equals(pageHash(part,algorithm).subarray(0,width)),file+' #'+page);
    }
  }
  assert.ok(directories>0,file);
}
async function verifyMac(app,arch){
  await macIntegrity(app);
  const base=join(app,'Contents');
  const plistData=plist.parse(await readFile(join(base,'Info.plist'),'utf8'));
  assert.equal(plistData.CFBundleIdentifier,'studio.any2cursor.desktop');
  assert.equal(plistData.CFBundleExecutable,'Any2Cursor');
  assert.equal(plistData.CFBundleShortVersionString,platformVersion);
  assert.equal(plistData.CFBundleVersion,platformVersion);
  assert.ok((await stat(join(base,'Resources',plistData.CFBundleIconFile))).size>0);
  const seals=plist.parse(await readFile(join(base,'_CodeSignature/CodeResources'),'utf8')).files2;
  for(const resource of ['Resources/A2CMouse.node','Resources/app.asar']){
    assert.ok(seals[resource].hash2.equals(pageHash(await readFile(join(base,resource)))),resource);
  }
  let signed=0;
  for await(const file of walk(base)){
    if((await first(file)).readUInt32LE(0)===0xfeedfacf){
      await machO(file,arch);signed++;
    }
  }
  assert.ok(signed>=10);
  const native=await readFile(join(base,'Resources/A2CMouse.node'));
  assert.ok(native.includes('_napi_register_module_v1')&&native.includes('addGlobalMonitorForEventsMatchingMask'));
  console.log('Verified',signed,'signed Mach-O files including Node-API input bridge');
}

async function verifyArchive(appDir,mac){
  const folder=mac?join(appDir,'Contents/Resources'):join(appDir,'resources');
  const path=join(folder,'app.asar');
  const files=listPackage(path).map(name=>name.replaceAll('\\','/'));
  for(const f of ['main.cjs','panel.js','overlay.js','validator.cjs','editor.js','editor.html','panel.html',
    'editor-preload.cjs','panel-preload.cjs','overlay-preload.cjs','THIRD-PARTY-NOTICES.txt']){
    assert.ok(files.includes('/'+f),f);
  }
  const metadata=JSON.parse(extractFile(path,'package.json'));
  assert.equal(metadata.main,'main.cjs');
  assert.equal(metadata.version,version);
  assert.equal(metadata.license,'SEE LICENSE IN LICENSE');
  assert.deepEqual(extractFile(path,'LICENSE'),await readFile('../LICENSE'));
  assert.ok(!extractFile(path,'main.cjs').includes('x11-input.py'));
  assert.ok(!files.some(x=>/node_modules|test-runs|\/tests\/|\/examples\/|\.(glb|gltf|zip)$|\/manifest\.json$/i.test(x)));
  const editor=extractFile(path,'editor.html').toString();
  assert.ok(editor.includes("script-src 'self'")&&editor.includes('<script src="editor.js"></script>'));
  assert.ok(editor.includes('id="sendDesktop"')&&!editor.includes('data-demo=')&&!editor.includes('<script>'));
  const {header}=getRawHeader(path);
  function check(node,prefix){
    for(const [name,file] of Object.entries(node.files)){
      if(file.files)check(file,prefix+name+'/');
      else{
        const data=extractFile(path,prefix+name);
        // GLB 2 magic at the beginning of a raw buffer or base64 payload.
        assert.ok(!data.includes(Buffer.from([103,108,84,70,2,0,0,0]))&&!data.includes('Z2xURgIAAA'),
          'Embedded model found in '+prefix+name);
        assert.equal(file.integrity.algorithm,'SHA256');
        assert.equal(pageHash(data).toString('hex'),file.integrity.hash,prefix+name);
      }
    }
  }
  check(header,'');
  return hashFile(path);
}

async function verifyZip(path,base){
  const archive=await openPromise(path);
  const seen=new Set();
  let bytes=0,links=0;
  for await(const entry of archive.eachEntry()){
    const name=entry.fileName;
    assert.ok(!seen.has(name)&&!name.split('/').includes('..')&&!name.startsWith('/'),name);
    assert.ok(!/\.(glb|gltf|zip)$|(^|\/)manifest\.json$/i.test(name),'Unexpected work outside ASAR '+name);
    seen.add(name);
    if(name.endsWith('/'))continue;
    const stream=await archive.openReadStreamPromise(entry);
    let crc=0;
    const hash=createHash('sha256');
    for await(const chunk of stream){crc=crc32(chunk,crc);hash.update(chunk);bytes+=chunk.length;}
    assert.equal(crc,entry.crc32,name);
    const mode=entry.externalFileAttributes>>>16;
    const where=join(base,name);
    if((mode&0o170000)===0o120000){
      links++;
      const target=await readlink(where);
      assert.equal(hash.digest('hex'),pageHash(target).toString('hex'));
      await stat(where);
    }else{
      assert.equal(hash.digest('hex'),await hashFile(where),name);
      if(name.includes('Contents/MacOS/'))assert.ok(mode&0o111,'Missing executable bit '+name);
    }
  }
  for await(const file of walk(base))assert.ok(seen.has(relative(base,file).replaceAll('\\','/')),file);
  if(base.includes('darwin'))assert.ok(links>0);
  assert.ok(seen.has('开始使用.txt'));
  for(const name of ['LICENSE','Any2Cursor-LICENSE.txt','THIRD-PARTY-NOTICES.txt'])assert.ok(seen.has(name),name);
  assert.deepEqual(await readFile(join(base,'Any2Cursor-LICENSE.txt')),await readFile('../LICENSE'));
  assert.deepEqual(await readFile(join(base,'THIRD-PARTY-NOTICES.txt')),await readFile('out/app/THIRD-PARTY-NOTICES.txt'));
  console.log('Verified ZIP contents,',seen.size,'entries,',links,'links,',Math.round(bytes/1048576),'MiB extracted');
}

const sums=await readFile('release/SHA256SUMS.txt','utf8');
let common;
for(const target of targets()){
  const [platform,arch]=target.split('-'),mac=platform==='darwin';
  const dir=resolve('out/bundles/Any2Cursor-'+target);
  const file=appZip(target);
  const archive=join('release',file);
  const binary=join(dir,'Any2Cursor'+(mac?'.app':'.exe'));
  console.log('Checking',file);
  assert.ok(sums.split('\n').includes(await hashFile(archive)+'  '+file),'Checksum mismatch');
  const wire=await getCurrentFuseWire(binary);
  for(const bit of [fuse.RunAsNode,fuse.EnableNodeOptionsEnvironmentVariable,fuse.EnableNodeCliInspectArguments])
    assert.equal(wire[bit],FuseState.DISABLE);
  for(const bit of [fuse.OnlyLoadAppFromAsar,fuse.EnableEmbeddedAsarIntegrityValidation])
    assert.equal(wire[bit],FuseState.ENABLE);
  if(mac)await verifyMac(binary,arch);
  else {
    await verifyPE(binary,arch);
    await verifyPE(join(dir,'resources/A2CMouse.exe'),arch);
  }
  const hash=await verifyArchive(mac?binary:dir,mac);
  if(common)assert.equal(hash,common,'All targets must share the same ASAR');
  common=hash;
  await verifyZip(archive,dir);
}
console.log('Verified application bundle SHA256',common);

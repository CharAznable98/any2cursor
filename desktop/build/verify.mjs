import assert from 'node:assert/strict';
import {open,readFile,readdir,stat} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {join,resolve,relative} from 'node:path';
import {createHash} from 'node:crypto';
import {crc32} from 'node:zlib';
import {openPromise} from 'yauzl';
import plist from 'plist';
import {targets,root,appZip} from './targets.mjs';
import {buildVersion} from './version.mjs';
import {enforceBudget,macImages,webFiles} from './budget.mjs';
import {resources} from './integrity.mjs';
import {loaderHashes} from './webview2.mjs';

process.chdir(root);
const version=buildVersion(JSON.parse(await readFile('package.json')));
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
  const base=join(app,'Contents');
  const plistData=plist.parse(await readFile(join(base,'Info.plist'),'utf8'));
  assert.equal(plistData.CFBundleIdentifier,'studio.any2cursor.desktop');
  assert.equal(plistData.CFBundleExecutable,'Any2Cursor');
  assert.equal(plistData.CFBundleShortVersionString,version);
  assert.equal(plistData.CFBundleVersion,version);
  assert.ok((await stat(join(base,'Resources',plistData.CFBundleIconFile))).size>0);
  const seals=plist.parse(await readFile(join(base,'_CodeSignature/CodeResources'),'utf8')).files2;
  for await(const file of walk(join(base,'Resources'))){
    const resource=relative(base,file).replaceAll('\\','/');
    assert.ok(seals[resource]?.hash2.equals(pageHash(await readFile(file))),'Missing resource seal '+resource);
  }
  const binary=join(base,'MacOS','Any2Cursor');
  await machO(binary,arch);
  const data=await readFile(binary);
  for(const imported of ['AppKit.framework','WebKit.framework','addGlobalMonitorForEventsMatchingMask','setIgnoresMouseEvents:'])
    assert.ok(data.includes(imported),imported);
}
async function verifyUI(dir,mac){
  const ui=join(dir,mac?'Any2Cursor.app/Contents/Resources/ui':'ui');
  const all=await readdir(ui,{recursive:true});
  const allowed=[...webFiles,'images',...(mac?macImages.map(name=>'images/'+name):[])];
  assert.deepEqual(all.map(x=>x.replaceAll('\\','/')).sort(),allowed.sort());
  for(const name of webFiles){
    const bytes=await readFile(join(ui,name));
    assert.deepEqual(bytes,await readFile(join('out/app',name)));
    assert.ok(!bytes.includes('Z2xURgIAAA')&&!bytes.includes('dataset.frame=')&&!bytes.includes('require("electron")'),name);
  }
  for(const page of ['panel','overlay']){
    const html=await readFile(join(ui,page+'.html'),'utf8');
    for(const [,path] of html.matchAll(/(?:src|href)="([^"]+)"/g))
      assert.ok(path.startsWith('#')||webFiles.includes(path),'Unpackaged UI asset '+path);
    assert.ok(html.includes("default-src 'none'")&&html.includes("script-src 'self'")&&
      html.includes('<script src="app.js"></script>'),page);
  }
}

async function verifyZip(path,base){
  const archive=await openPromise(path);
  const seen=new Set();
  let bytes=0;
  for await(const entry of archive.eachEntry()){
    const name=entry.fileName;
    assert.ok(!seen.has(name)&&!name.split('/').includes('..')&&!name.startsWith('/'),name);
    assert.ok(!/\.(glb|gltf|zip)$|(^|\/)manifest\.json$/i.test(name),'Unexpected embedded work '+name);
    seen.add(name);
    if(name.endsWith('/'))continue;
    const stream=await archive.openReadStreamPromise(entry);
    let crc=0;
    const hash=createHash('sha256');
    for await(const chunk of stream){crc=crc32(chunk,crc);hash.update(chunk);bytes+=chunk.length;}
    assert.equal(crc,entry.crc32,name);
    const mode=entry.externalFileAttributes>>>16;
    const where=join(base,name);
    assert.equal(mode&0o170000,0o100000,name);
    assert.equal(hash.digest('hex'),await hashFile(where),name);
    if(name.includes('Contents/MacOS/'))assert.ok(mode&0o111,'Missing executable bit '+name);
  }
  for await(const file of walk(base))assert.ok(seen.has(relative(base,file).replaceAll('\\','/')),file);
  for(const name of ['开始使用.txt','Any2Cursor-LICENSE.txt','THIRD-PARTY-NOTICES.txt'])assert.ok(seen.has(name),name);
  assert.deepEqual(await readFile(join(base,'Any2Cursor-LICENSE.txt')),await readFile('../LICENSE'));
  assert.deepEqual(await readFile(join(base,'THIRD-PARTY-NOTICES.txt')),await readFile('out/app/THIRD-PARTY-NOTICES.txt'));
  const size=(await stat(path)).size;
  enforceBudget(path,size);enforceBudget(path,bytes);
  console.log('Verified',seen.size,'ZIP entries,',size,'bytes,',bytes,'bytes extracted');
}

const sums=await readFile('release/SHA256SUMS.txt','utf8');
for(const target of targets()){
  const [platform,arch]=target.split('-'),mac=platform==='darwin';
  const dir=resolve('out/bundles/Any2Cursor-'+target);
  const file=appZip(target);
  const archive=join('release',file);
  const binary=join(dir,'Any2Cursor'+(mac?'.app':'.exe'));
  console.log('Checking',file);
  assert.ok(sums.split('\n').includes(await hashFile(archive)+'  '+file),'Checksum mismatch');
  if(mac)await verifyMac(binary,arch);
  else{
    await verifyPE(binary,arch);
    await verifyPE(join(dir,'A2CMouse.exe'),arch);
    await verifyPE(join(dir,'WebView2Loader.dll'),arch);
    assert.equal(await hashFile(join(dir,'WebView2Loader.dll')),loaderHashes[arch]);
    assert.ok((await stat(join(dir,'WebView2-LICENSE.txt'))).size>0);
    const exe=await readFile(binary);
    for(const path of resources)assert.ok(exe.includes(pageHash(await readFile(join(dir,path)))),'Missing resource digest '+path);
    assert.ok(exe.includes('CreateCoreWebView2EnvironmentWithOptions')&&exe.includes(Buffer.from(version,'utf16le')));
    assert.equal(exe.readUInt16LE(exe.readUInt32LE(60)+24+68),2,'Windows GUI subsystem');
  }
  await verifyUI(dir,mac);
  await verifyZip(archive,dir);
}

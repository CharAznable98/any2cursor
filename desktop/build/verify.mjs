import assert from 'node:assert/strict';
import {open,readFile,readdir,stat} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {join,resolve,relative} from 'node:path';
import {createHash} from 'node:crypto';
import {crc32} from 'node:zlib';
import {openPromise} from 'yauzl';
import plist from 'plist';
import {targets,root,appFile} from './targets.mjs';
import {buildVersion} from './version.mjs';
import {enforceBudget,isApplicationPath,macImages} from './budget.mjs';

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
  for(const imported of ['AppKit.framework','Metal.framework','QuartzCore.framework','addGlobalMonitorForEventsMatchingMask','setIgnoresMouseEvents:'])
    assert.ok(data.includes(imported),imported);
}
async function verifyNative(dir,mac){
  const binary=mac?'Any2Cursor.app/Contents/MacOS/Any2Cursor':'Any2Cursor.exe';
  const bytes=await readFile(join(dir,binary));
  for(const forbidden of ['CreateCoreWebView2EnvironmentWithOptions','WebKit.framework','WKWebView','electron.asar',
    'raw.githubusercontent.com','NSURLSession','Starter.zip'])
    assert.ok(!bytes.includes(forbidden),forbidden);
  for await(const path of walk(dir))
    assert.ok(!/\.(?:js|mjs|html?|wasm|dll|css|asar)$/i.test(path),'Unexpected dependency '+path);
  if(mac){
    const images=join(dir,'Any2Cursor.app/Contents/Resources/images');
    assert.deepEqual((await readdir(images)).sort(),[...macImages].sort());
    for(const file of macImages)assert.deepEqual(await readFile(join(images,file)),await readFile(join('out/app/images',file)));
  }else{
    assert.ok(!bytes.toString('latin1').toLowerCase().includes('winhttp.dll'));
    for(const lib of ['D3D11','DComp','D3DCOMPILER_47'])
      assert.ok(bytes.toString('latin1').toLowerCase().includes(lib.toLowerCase()+'.dll'),lib);
  }
}

async function verifyZip(path,base){
  const archive=await openPromise(path);
  const seen=new Set();
  let bytes=0;
  for await(const entry of archive.eachEntry()){
    const name=entry.fileName;
    assert.ok(!seen.has(name)&&!name.split('/').includes('..')&&!name.startsWith('/'),name);
    assert.ok(isApplicationPath(name),'Unexpected work in app '+name);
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
  const resources=join(base,'Any2Cursor.app/Contents/Resources');
  assert.deepEqual(await readFile(join(resources,'Any2Cursor-LICENSE.txt')),await readFile('../LICENSE'));
  assert.deepEqual(await readFile(join(resources,'THIRD-PARTY-NOTICES.txt')),await readFile('out/app/THIRD-PARTY-NOTICES.txt'));
  assert.deepEqual(await readdir(base),['Any2Cursor.app']);
  const size=(await stat(path)).size;
  enforceBudget(path,size);enforceBudget(path,bytes);
  console.log('Verified',seen.size,'ZIP entries,',size,'bytes,',bytes,'bytes extracted');
}

const sums=await readFile('release/SHA256SUMS.txt','utf8');
for(const target of targets()){
  const [platform,arch]=target.split('-'),mac=platform==='darwin';
  const dir=resolve('out/bundles/Any2Cursor-'+target);
  const file=appFile(target);
  const archive=join('release',file);
  const binary=join(dir,'Any2Cursor'+(mac?'.app':'.exe'));
  console.log('Checking',file);
  assert.ok(sums.split('\n').includes(await hashFile(archive)+'  '+file),'Checksum mismatch');
  if(mac){
    await verifyMac(binary,arch);
    await verifyZip(archive,dir);
  }else{
    await verifyPE(archive,arch);
    assert.deepEqual(await readdir(dir),['Any2Cursor.exe']);
    const exe=await readFile(archive);
    enforceBudget(file,exe.length);
    assert.deepEqual(exe,await readFile(binary));
    assert.ok(exe.includes('--mouse-worker'));
    assert.ok(!exe.includes(Buffer.from('A2CMouse.exe','utf16le')));
    for(const path of ['../LICENSE','out/app/THIRD-PARTY-NOTICES.txt'])
      assert.ok(exe.includes(await readFile(path)),'Missing embedded notice '+path);
    console.log('Verified standalone EXE,',exe.length,'bytes');
    assert.ok(exe.includes(Buffer.from(version,'utf16le')));
    assert.equal(exe.readUInt16LE(exe.readUInt32LE(60)+24+68),2,'Windows GUI subsystem');
  }
  await verifyNative(dir,mac);
}

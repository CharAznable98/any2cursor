import {readFile,open} from 'node:fs/promises';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import plist from 'plist';
import {getRawHeader} from '@electron/asar';

// Electron 41+ v1 format. Packager only installs this on Darwin because its
// local signing tool needs codesign. Our cross-build re-signs with rcodesign.
// See @electron/packager dist/mac.js, MacApp.setIntegrityDigest().
export async function macIntegrity(app,install=false){
  const dir=join(app,'Contents');
  const {ElectronAsarIntegrity:table}=plist.parse(await readFile(join(dir,'Info.plist'),'utf8'));
  const key='Resources/app.asar';
  const archive=join(dir,key);
  const expected=createHash('sha256').update(getRawHeader(archive).headerString).digest('hex');
  if(table?.[key]?.hash!==expected||table[key].algorithm!=='SHA256')
    throw new Error('ASAR does not match Info.plist');
  const hash=createHash('sha256');
  for(const name of Object.keys(table).sort()){
    hash.update(name).update(table[name].algorithm).update(table[name].hash);
  }
  const payload=Buffer.concat([Buffer.from([1,1]),hash.digest()]);
  const framework=join(dir,'Frameworks/Electron Framework.framework/Electron Framework');
  const marker=Buffer.from('AGbevlPCksUGKNL8TSn7wGmJEuJsXb2A');
  const bytes=await readFile(framework);
  const at=bytes.indexOf(marker);
  if(at<0||bytes.indexOf(marker,at+1)!==-1)throw new Error('Expected one Electron integrity slot in this thin binary');
  const offset=at+marker.length;
  const original=bytes.subarray(offset,offset+payload.length);
  if(original.equals(payload))return;
  if(!install||!original.equals(Buffer.alloc(payload.length)))throw new Error('Invalid ASAR integrity slot');
  const file=await open(framework,'r+');
  try{
    const {bytesWritten}=await file.write(payload,0,payload.length,offset);
    if(bytesWritten!==payload.length)throw new Error('Incomplete integrity write');
    await file.sync();
  }finally{await file.close();}
}

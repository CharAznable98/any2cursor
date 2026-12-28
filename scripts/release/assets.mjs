import {enforceBudget} from '../../desktop/build/budget.mjs';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {lstat,readdir,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {all,appFile,root} from '../../desktop/build/targets.mjs';

export const staging=join(root,'release/publish');
export const apps=all.map(appFile);
export const works={
  'Kotone-Nunu-Cursor.zip':'nunu-desktop',
  'Miso-Cursor.zip':'miso',
  'Pepper-Cursor.zip':'pepper'
};
export const sums='SHA256SUMS.txt';
const files=[...apps,...Object.keys(works)].sort();

async function describe(dir,name){
  const path=join(dir,name);
  const stats=await lstat(path);
  assert.ok(stats.isFile()&&stats.size>0,'需要非空文件 '+name);
  const hash=createHash('sha256');
  if(apps.includes(name)){
    enforceBudget(name,stats.size);
    // The full bundle and signature checks run before staging. Recheck the
    // container when receiving the build artifact in the publish job.
    const data=await readFile(path);
    if(name.endsWith('.dmg'))assert.equal(data.subarray(-512,-508).toString(),'koly','Expected a UDIF disk image: '+name);
    else assert.equal(data.subarray(0,2).toString(),'MZ','Expected a standalone executable: '+name);
    hash.update(data);
  }else{
    for await(const chunk of createReadStream(path))hash.update(chunk);
  }
  return {name,size:stats.size,digest:'sha256:'+hash.digest('hex')};
}

export function checksums(assets){
  return assets.map(({name,digest})=>digest.slice(7)+'  '+name+'\n').join('');
}

export function describeFiles(dir){
  return Promise.all(files.map(name=>describe(dir,name)));
}

export async function verifyAssets(dir){
  assert.deepEqual((await readdir(dir)).sort(),[...files,sums].sort(),'发布目录中有多余文件或缺少附件');
  const assets=await describeFiles(dir);
  const manifest=await describe(dir,sums);
  assert.equal(await readFile(join(dir,sums),'utf8'),checksums(assets),'SHA256SUMS.txt 校验失败');
  return [...assets,manifest];
}

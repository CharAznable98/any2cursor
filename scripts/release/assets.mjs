import {enforceBudget} from '../../desktop/build/budget.mjs';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {lstat,readdir,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {all,appZip,root} from '../../desktop/build/targets.mjs';

export const staging=join(root,'release/publish');
export const apps=all.map(appZip);
export const works={
  'Kotone-Nunu-Cursor.zip':'nunu-desktop',
  'Miso-Cursor.zip':'miso',
  'Pepper-Cursor.zip':'pepper'
};
export const sums='SHA256SUMS.txt';
const archives=[...apps,...Object.keys(works)].sort();

async function describe(dir,name){
  const path=join(dir,name);
  const stats=await lstat(path);
  assert.ok(stats.isFile()&&stats.size>0,'需要非空文件 '+name);
  if(apps.includes(name))enforceBudget(name,stats.size);
  const hash=createHash('sha256');
  for await(const chunk of createReadStream(path))hash.update(chunk);
  return {name,size:stats.size,digest:'sha256:'+hash.digest('hex')};
}

export function checksums(assets){
  return assets.map(({name,digest})=>digest.slice(7)+'  '+name+'\n').join('');
}

export function describeArchives(dir){
  return Promise.all(archives.map(name=>describe(dir,name)));
}

export async function verifyAssets(dir){
  assert.deepEqual((await readdir(dir)).sort(),[...archives,sums].sort(),'发布目录中有多余文件或缺少附件');
  const assets=await describeArchives(dir);
  const manifest=await describe(dir,sums);
  assert.equal(await readFile(join(dir,sums),'utf8'),checksums(assets),'SHA256SUMS.txt 校验失败');
  return [...assets,manifest];
}

// Creator CLI. Only builds the shared schema validator. No app, native
// toolchain, example directory or platform-specific files are required.
import {mkdir,stat} from 'node:fs/promises';
import {dirname,join,resolve} from 'node:path';
import {root,run} from './targets.mjs';
import {readSelection,verifyInWorker,exportArchive,fingerprint,boundedRead} from '../src/files.mjs';
import {maxArchive} from '../../review/files.mjs';

async function main([action,path,output,...extra]){
  if((action!=='pack'&&action!=='check')||!path||Boolean(output)!==(action==='pack')||extra.length)
    throw new Error('用法  npm run work -- pack <作品目录> <输出.zip>  或  npm run work -- check <作品目录或 ZIP>');
  const source=resolve(path),target=output&&resolve(output);
  const directory=(await stat(source)).isDirectory();
  if((target&&!directory)||(!directory&&!/\.zip$/i.test(source)))
    throw new Error('打包时请提供作品目录，检查时可使用目录或 ZIP。');
  run(process.execPath,['build.mjs','--validator'],{cwd:join(root,'../review')});
  const worker=new URL('../src/validator.mjs',import.meta.url);
  const files=directory?['model.glb','manifest.json'].map(file=>join(source,file)):[source];
  const work=await verifyInWorker(worker,await readSelection(files));
  console.log(work.work.title,'·',work.durations.length,'段动画 ·',work.work.rules?.length??0,'条规则');
  if(target){
    await mkdir(dirname(target),{recursive:true});
    await exportArchive(worker,target,work);
    const copy=await verifyInWorker(worker,await readSelection([target]));
    if(fingerprint(copy.bytes)!==fingerprint(work.bytes)||JSON.stringify(copy.work)!==JSON.stringify(work.work))
      throw new Error('作品包回读不一致。');
  }
  if(target||!directory)console.log(fingerprint(await boundedRead(target??source,maxArchive)),target??source);
}
main(process.argv.slice(2)).catch(error=>{console.error(error.message);process.exitCode=1;});

import {copyFile,mkdtemp,rename,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {root,run} from '../../desktop/build/targets.mjs';
import {releaseVersion} from '../../desktop/build/version.mjs';
import {apps,works,sums,staging,describeFiles,checksums,packCreator} from './assets.mjs';

const tag=releaseVersion(process.argv[2]);
process.env.A2C_RELEASE_TAG=tag;
run(process.execPath,['build/package.mjs','--all']);
run(process.execPath,['build/verify.mjs','--all']);

// Collect only this build's outputs. Keep any other local releases separate.
const temp=await mkdtemp(staging+'-');
try{
  for(const name of apps)await copyFile(join(root,'release',name),join(temp,name));
  for(const [name,dir] of Object.entries(works)){
    run(process.execPath,['build/work.mjs','pack','../examples/'+dir,join(temp,name)]);
  }
  packCreator(temp);
  await writeFile(join(temp,sums),checksums(await describeFiles(temp)));
  await rm(staging,{recursive:true,force:true});
  await rename(temp,staging);
  console.log(tag,staging);
}finally{
  await rm(temp,{force:true,recursive:true});
}

// Source distribution for the app. Use an allow-list, never the workspace
// tree or previous release output. It can rebuild itself without the art repo.
import {mkdir,readFile,readdir,rename,rm} from 'node:fs/promises';
import {createWriteStream} from 'node:fs';
import {pipeline} from 'node:stream/promises';
import {join,resolve} from 'node:path';
import {ZipFile} from 'yazl';
import {root} from './targets.mjs';
import {randomUUID} from 'node:crypto';

const project=resolve(root,'..');
const files=['LICENSE','BUILD.md','spec/manifest.schema.json','spec/ports.ts','desktop/package.json','desktop/package-lock.json',
  'desktop/.gitignore','desktop/README.md','review/package-lock.json','review/.gitignore'];
for(const sub of ['assets','build','native','src','ui','tests']){
  for(const file of (await readdir(join(root,sub))).sort()){
    if(/\.(?:c|cpp|m|h|mjs|cjs|py|svg|txt|html|css|md)$/.test(file))files.push('desktop/'+sub+'/'+file);
  }
}
for(const name of ['animation','author','behavior','build','contract','desktop','events','example','files','manifest',
  'orbit','region','rules','schema','script','sdk','software','studio','ui','work','write-schema',
  'animation.test','rules.test','software.test','validation.test'])files.push('review/'+name+'.mjs');
files.push('review/host-example.mts','review/index.html','review/studio.css');
for(const name of (await readdir(join(project,'docs'))).sort()){
  if(/^\d+-[\w-]+\.md$/.test(name)||name==='welcome.png')files.push('docs/'+name);
}
const output=join(root,'release/Any2Cursor-Core-Source.zip');
await mkdir(join(root,'release'),{recursive:true});
const temp=output+'.'+randomUUID()+'.tmp';
const zip=new ZipFile();
const options={mtime:new Date(2000,0,1),forceDosTimestamp:true,mode:0o100644,compressionLevel:6};
function add(path,bytes){zip.addBuffer(bytes,'Any2Cursor/'+path,options);}
for(const file of files)add(file,await readFile(join(project,file)));
// Keep the exact dependency versions. Demo HTML and sample generators are
// available separately in the full development checkout.
const pkg=JSON.parse(await readFile(join(project,'review/package.json')));
pkg.scripts={build:'node build.mjs --desktop --engine',test:pkg.scripts.test,schema:pkg.scripts.schema};
add('review/package.json',Buffer.from(JSON.stringify(pkg,null,2)+'\n'));
add('README.md',await readFile(join(root,'build/source-readme.md')));
try{
  const done=pipeline(zip.outputStream,createWriteStream(temp,{flags:'wx'}));
  zip.end();
  await done;
  await rename(temp,output);
}finally{await rm(temp,{force:true});}
console.log(output);

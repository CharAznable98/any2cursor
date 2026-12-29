// Source distribution for the app. Use an allow-list, never the workspace
// tree or previous release output. It can rebuild itself without the art repo.
import {mkdir,readFile,readdir,rename,rm} from 'node:fs/promises';
import {createWriteStream,existsSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {pipeline} from 'node:stream/promises';
import {join,posix,resolve} from 'node:path';
import {ZipFile} from 'yazl';
import {root} from './targets.mjs';
import {randomUUID} from 'node:crypto';

const project=resolve(root,'..');
const files=['LICENSE','BUILD.md','spec/manifest.schema.json','spec/ports.ts',
  'desktop/package-lock.json','desktop/Cargo.toml','desktop/Cargo.lock','desktop/.gitignore','desktop/README.md',
  'desktop/src/media.rs','desktop/src/schedule.rs','desktop/src/prop.rs',
  'desktop/examples/support/inspect.rs','desktop/examples/support/trace.rs',
  'desktop/tests/import.rs','desktop/tests/configuration.rs','desktop/tests/shell.c','desktop/tests/build.test.mjs','desktop/tests/windows-cursor.c'];
// In a checkout exclude untracked experiments even when they look like source.
// An extracted source bundle remains buildable without Git.
const tracked=existsSync(join(project,'.git'))?
  new Set(execFileSync('git',['ls-files','-z'],{cwd:project,encoding:'utf8'}).split('\0')):null;
for(const sub of ['assets','build','native','src','examples']){
  const entries=await readdir(join(root,sub),{withFileTypes:true});
  for(const entry of entries.sort((a,b)=>a.name.localeCompare(b.name,'en'))){
    const file='desktop/'+sub+'/'+entry.name;
    if(files.includes(file)||!entry.isFile()||entry.name.startsWith('.')||(tracked&&!tracked.has(file)))continue;
    if(/\.(?:c|cpp|m|h|mjs|svg|png|txt|md|rs|metal|hlsl|inc)$/.test(file))files.push(file);
  }
}
const output=join(root,'release/Any2Cursor-Core-Source.zip');
await mkdir(join(root,'release'),{recursive:true});
const temp=output+'.'+randomUUID()+'.tmp';
const zip=new ZipFile();
const options={mtime:new Date(2000,0,1),forceDosTimestamp:true,mode:0o100644,compressionLevel:6};
function add(path,bytes){zip.addBuffer(bytes,'Any2Cursor/'+path,options);}
// Keep links to the standalone sources local. The SDK and examples are only
// shipped in the complete repository, so point readers at their upstream paths.
const bundled=new Set([...files,'desktop/package.json','README.md']);
for(const file of files){
  const contents=await readFile(join(project,file));
  if(!file.endsWith('.md')){add(file,contents);continue;}
  const markdown=contents.toString('utf8').replace(/\]\((\.\.\/[^#)\s]+)(#[^)]*)?\)/g,(match,path,anchor='')=>{
    const target=posix.join(posix.dirname(file),path);
    if(bundled.has(target)||target.startsWith('../'))return match;
    return '](https://github.com/CharAznable98/any2cursor/blob/main/'+target+anchor+')';
  });
  add(file,Buffer.from(markdown));
}
// The comparison replays use the separate web SDK and demo models.
const pkg=JSON.parse(await readFile(join(root,'package.json')));
delete pkg.scripts.integration;
add('desktop/package.json',Buffer.from(JSON.stringify(pkg,null,2)+'\n'));
add('README.md',await readFile(join(root,'build/source-readme.md')));
try{
  const done=pipeline(zip.outputStream,createWriteStream(temp,{flags:'wx'}));
  zip.end();
  await done;
  await rename(temp,output);
}finally{await rm(temp,{force:true});}
console.log(output);

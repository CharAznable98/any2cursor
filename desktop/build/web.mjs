import {mkdir,readFile,writeFile,copyFile,rm} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {build} from 'esbuild';
import {root,run} from './targets.mjs';
import {icons} from './icons.mjs';
import {buildVersion} from './version.mjs';

process.chdir(root);
const test=process.argv.includes('--x11-test');
const here='out/app',review=resolve('../review');
const pkg=JSON.parse(await readFile('package.json','utf8'));
const {productName:name,description,author}=pkg;
const {version}=buildVersion(pkg);
run(process.execPath,['build.mjs','--desktop'],{cwd:review});
await rm(here,{force:true,recursive:true});
await mkdir(here,{recursive:true});
await writeFile(here+'/package.json',JSON.stringify({name:'any2cursor',productName:name,author,description,version,
  main:'main.cjs',license:'SEE LICENSE IN LICENSE'}));
await copyFile('../LICENSE',here+'/LICENSE');
icons();

for(const part of ['overlay','panel','editor']){
  const preload=part+'-preload.cjs';
  await copyFile('src/'+preload,here+'/'+preload);
}
for(const path of ['panel.html','panel.css','overlay.html'])await copyFile('ui/'+path,here+'/'+path);
const common={bundle:true,minify:true,legalComments:'inline',outdir:here};
await build({...common,entryPoints:['src/main.mjs','src/validator.mjs'],platform:'node',format:'cjs',
  target:'node22',external:['electron'],define:{__A2C_X11_TEST__:String(test)},outExtension:{'.js':'.cjs'}});
await build({...common,entryPoints:['ui/panel.mjs','ui/overlay.mjs'],platform:'browser',format:'iife',
  nodePaths:[join(review,'node_modules')],target:'es2022',define:{__A2C_X11_TEST__:String(test)}});

for(const path of ['editor.html','editor.js'])
  await copyFile(join(review,'dist/desktop',path),here+'/'+path);
const licenses=[];
for(const name of ['node-api-headers','yauzl','pend','yazl','buffer-crc32'])
  licenses.push(name+'/LICENSE\n'+await readFile('node_modules/'+name+'/LICENSE','utf8'));
for(const path of ['acorn/LICENSE','three/LICENSE','ajv/LICENSE','gltf-validator/LICENSE','gltf-validator/NOTICES']){
  licenses.push(path+'\n'+await readFile(join(review,'node_modules',path),'utf8'));
}
await writeFile(here+'/THIRD-PARTY-NOTICES.txt',licenses.join('\n\n'));
console.log('Desktop app ready',test?'(isolated X11 fixture)':'');

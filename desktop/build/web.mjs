import {mkdir,readFile,writeFile,copyFile,rm} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {build} from 'esbuild';
import {root,run} from './targets.mjs';
import {icons} from './icons.mjs';

process.chdir(root);
const integration=process.argv.includes('--integration');
const here=integration?'out/integration':'out/app',review=resolve('../review');
run(process.execPath,['build.mjs','--desktop'],{cwd:review});
await rm(here,{force:true,recursive:true});
await mkdir(here,{recursive:true});
icons(here);

for(const path of ['panel.html','panel.css','overlay.html'])await copyFile('ui/'+path,here+'/'+path);
const common={absWorkingDir:root,bundle:true,minify:true,legalComments:'inline',outdir:here};
const browser={...common,platform:'browser',format:'iife',nodePaths:[join(review,'node_modules')],target:['safari16','chrome105']};
const {outputFiles}=await build({...browser,entryPoints:['src/worker.mjs'],write:false});
const editor=(await readFile(join(review,'dist/desktop/editor.html'),'utf8')).replace('src="editor.js"','src="app.js"');
await writeFile(here+'/editor.html',editor);
await build({...browser,entryPoints:['ui/app.mjs'],
  define:{__A2C_TEST__:String(integration),__A2C_DESKTOP__:'true',
    __WORKER_SOURCE__:JSON.stringify(outputFiles[0].text),__EDITOR_HTML__:JSON.stringify(editor)}});
// Offline command-line checks use the Node adapter. It is never shipped.
await build({...common,entryPoints:['src/validator.mjs'],platform:'node',format:'cjs',
  target:'node22',outExtension:{'.js':'.cjs'}});
const licenses=['fflate/LICENSE\n'+await readFile('node_modules/fflate/LICENSE','utf8')];
for(const path of ['acorn/LICENSE','three/LICENSE','ajv/LICENSE','gltf-validator/LICENSE','gltf-validator/NOTICES']){
  licenses.push(path+'\n'+await readFile(join(review,'node_modules',path),'utf8'));
}
await writeFile(here+'/THIRD-PARTY-NOTICES.txt',licenses.join('\n\n'));
console.log('Desktop WebView assets ready');

import {build} from '../../review/node_modules/esbuild/lib/main.js';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {inspect,checkWork} from '../../review/contract.mjs';
import {schema} from '../../review/schema.mjs';
import Ajv from '../../review/node_modules/ajv/dist/2020.js';

process.chdir(fileURLToPath(new URL('.',import.meta.url)));
await mkdir('build',{recursive:true});
const pkg='../../examples/nunu/';
const glb=await readFile(pkg+'model.glb'),manifest=await readFile(pkg+'manifest.json','utf8');
const report=await inspect(glb);
checkWork(JSON.parse(manifest),report.names,new Ajv().compile(schema));
console.log(report.names,report.issues);
const deps='../../review/node_modules/';
const film=process.argv.includes('--film');
const {outputFiles}=await build({entryPoints:['viewer.mjs'],bundle:true,write:false,
  nodePaths:[fileURLToPath(new URL(deps,import.meta.url))],
  minify:true,platform:'browser',format:'iife',target:'es2022',legalComments:'inline',
  define:{configuration:JSON.stringify(manifest),exportFrames:String(film)}});
const license=(await Promise.all(['../../LICENSE',deps+'three/LICENSE',deps+'acorn/LICENSE']
  .map(path=>readFile(path,'utf8')))).join('\n');
const doc=(await readFile('viewer.html','utf8'))
  .replace('/* style */',await readFile('viewer.css','utf8'))
  .replace('<!-- license -->',()=>'\n<!--\n'+license+'\n-->\n')
  .replace('<!-- viewer -->',()=>'<script>'+outputFiles[0].text.replaceAll(/<\/script/gi,'<\\/script')+'</script>')
  .replace('<!-- glb -->',()=>glb.toString('base64'));
await writeFile(film?'build/film.html':'build/Kotone-Nunu.html',doc);
console.log(film?'Frame capture':'Viewer',doc.length,'characters');

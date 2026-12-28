import {build} from 'esbuild';
import {copyFile, mkdir, readFile, writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import Ajv from 'ajv/dist/2020.js';
import standalone from 'ajv/dist/standalone/index.js';

process.chdir(fileURLToPath(new URL('.',import.meta.url)));
const ajv=new Ajv({code:{source:true}});
const schema=ajv.compile(JSON.parse(await readFile('../spec/manifest.schema.json','utf8')));
await mkdir('dist',{recursive:true});
await writeFile('dist/validate.cjs',standalone(ajv,schema));
if(process.argv.includes('--validator'))process.exit(0);

// The standalone engine shares its schema and behavior with the test suite.
await mkdir('dist/engine',{recursive:true});
await copyFile('../LICENSE','dist/engine/LICENSE');
await build({absWorkingDir:process.cwd(),entryPoints:['sdk.mjs'],bundle:true,outfile:'dist/engine/any2cursor.mjs',
  minify:true,platform:'neutral',mainFields:['module','main'],format:'esm',target:'es2022',legalComments:'inline'});
await writeFile('dist/engine/any2cursor.d.mts',await readFile('../spec/ports.ts'));
let runtimeLicenses='';
for(const f of ['acorn/LICENSE','ajv/LICENSE']){
  runtimeLicenses+=f+'\n'+await readFile('node_modules/'+f,'utf8')+'\n';
}
await writeFile('dist/engine/LICENSES.txt',runtimeLicenses);
await writeFile('dist/engine/example.mjs',await readFile('example.mjs'));

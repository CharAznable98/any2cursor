import {build} from 'esbuild';
import {copyFile, mkdir, readFile, writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import Ajv from 'ajv/dist/2020.js';
import standalone from 'ajv/dist/standalone/index.js';

process.chdir(fileURLToPath(new URL('.',import.meta.url)));
const desktop=process.argv.includes('--desktop');
const ajv=new Ajv({code:{source:true}});
const schema=ajv.compile(JSON.parse(await readFile('../spec/manifest.schema.json','utf8')));
await mkdir('dist',{recursive:true});
await writeFile('dist/validate.cjs',standalone(ajv,schema));
if(process.argv.includes('--validator'))process.exit(0);

const {outputFiles}=await build({absWorkingDir:process.cwd(),entryPoints:['ui.mjs'],bundle:true,write:false,
  define:{__A2C_DESKTOP__:String(desktop)},
  minify:true,platform:'browser',format:'iife',target:'es2022',legalComments:'inline'});
let license='';
for(const f of ['../LICENSE','node_modules/acorn/LICENSE','node_modules/three/LICENSE','node_modules/ajv/LICENSE',
                'node_modules/gltf-validator/LICENSE','node_modules/gltf-validator/NOTICES']){
  const text=await readFile(f,'utf8');
  const label=f==='../LICENSE'?'Any2Cursor · EESPL 2.0':f.slice('node_modules/'.length);
  license+='<details><summary>'+label+'</summary><pre>'+text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')+'</pre></details>';
}
const slots={license,styles:await readFile('studio.css','utf8')};
let output;
if(desktop){
  await mkdir('dist/desktop',{recursive:true});
  await writeFile('dist/desktop/editor.js',outputFiles[0].contents);
  output='dist/desktop/editor.html';
  Object.assign(slots,{
    scriptPolicy:"'self'",filePicker:'',examples:'',edition:'桌面编辑器',
    saveActions:'<button id="save">导出配置</button><button id="sendDesktop" class="primary">应用到桌面</button>',
    saveHint:'编辑完成后，点「应用到桌面」保存并启用。',
    fileHint:'可直接导入作品 ZIP，或选择一个 GLB 和配套的 manifest.json。',
    exportHint:'点「应用到桌面」保存，再到控制面板导出完整作品 ZIP。光标样式由面板的「跟随作品」选项授权。',
    bundle:'<script src="editor.js"></script>'
  });
}else{
  const nunu=process.argv.includes('--nunu');
  const {examples}=await import('./web-samples.mjs');
  const {header,choices}=await examples(schema,nunu);
  output=nunu?'dist/Any2Cursor-Kotone-Nunu.html':'dist/Any2Cursor.html';
  Object.assign(slots,{
    scriptPolicy:"'unsafe-inline'",filePicker:'<input type="file" accept=".glb,.json" id="files" hidden multiple>',examples:choices,edition:'设计预览',
    saveActions:'<button id="save" class="primary">导出配置</button>',
    saveHint:'所有设置都跟着作品保存。',
    fileHint:'导入时选择可信的本地 GLB，可同时选择与它配套的 manifest.json。',
    exportHint:'导出配置后，将 manifest.json 和 model.glb 放在同一目录即可。编辑只保存在当前页面，切换示例或重新导入前请先导出。页面不会上传文件或接管系统光标。',
    bundle:'<script>'+(header+outputFiles[0].text).replaceAll(/<\/script/gi,'<\\/script')+'</script>'
  });
}
const used=new Set();
const html=(await readFile('index.html','utf8')).replace(/\{\{(\w+)\}\}/g,(_,key)=>{
  if(!Object.hasOwn(slots,key))throw new Error('未知编辑器模板字段 '+key);
  used.add(key);
  return slots[key];
});
for(const key of Object.keys(slots))if(!used.has(key))throw new Error('编辑器模板缺少 '+key);
await writeFile(output,html);
if(desktop&&!process.argv.includes('--engine'))process.exit(0);

// Standalone runtime for JS/TS hosts. Bundle the same rules and schema, excluding the 3D editor.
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

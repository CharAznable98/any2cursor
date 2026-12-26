import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {webFiles,enforceBudget} from './budget.mjs';

// Bind the exact local UI, helper and redistributable loader to the launcher.
// macOS uses the bundle's signed CodeResources file for this purpose.
export const resources=['WebView2Loader.dll','A2CMouse.exe',...webFiles.map(path=>'ui/'+path)];
export function resourceTable(dir){
  const rows=resources.map(name=>{
    const data=readFileSync(name.startsWith('ui/')?join('out/app',name.slice(3)):join(dir,name));
    enforceBudget(name,data.length);
    const hash=createHash('sha256').update(data).digest();
    return '{L'+JSON.stringify(name.replaceAll('/','\\'))+','+data.length+',{'+hash.join(',')+'}},';
  });
  writeFileSync(join(dir,'resources.inc'),rows.join('\n')+'\n');
}

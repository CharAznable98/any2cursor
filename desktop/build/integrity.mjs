import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {enforceBudget} from './budget.mjs';

// Bind the exact input helper to the launcher.
// macOS uses the bundle's signed CodeResources file for this purpose.
export const resources=['A2CMouse.exe'];
export function resourceTable(dir){
  const rows=resources.map(name=>{
    const data=readFileSync(join(dir,name));
    enforceBudget(name,data.length);
    const hash=createHash('sha256').update(data).digest();
    return '{L'+JSON.stringify(name.replaceAll('/','\\'))+','+data.length+',{'+hash.join(',')+'}},';
  });
  writeFileSync(join(dir,'resources.inc'),rows.join('\n')+'\n');
}

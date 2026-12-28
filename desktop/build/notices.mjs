// Include the actual licenses shipped in the locked Cargo packages, including
// transitive dependencies. Fail if a new crate needs manual review.
import {execFileSync} from 'node:child_process';
import {readdir,readFile,writeFile} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {root} from './targets.mjs';

export async function notices(){
  const cargo=process.env.CARGO||'cargo';
  const meta=JSON.parse(execFileSync(cargo,['metadata','--locked','--format-version','1'],{cwd:root}));
  const groups=new Map();
  function add(name,text){
    const key=text.replaceAll('\r\n','\n').trim();
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key).push(name);
  }
  add('Rust standard library · https://www.rust-lang.org/policies/licenses',
    await readFile(join(root,'build/rust-mit.txt'),'utf8'));
  for(const pkg of meta.packages){
    if(meta.workspace_members.includes(pkg.id))continue;
    const dir=dirname(pkg.manifest_path);
    const files=await readdir(dir);
    const pattern=pkg.license==='Zlib'?/^LICENSE$/:/^LICENSE-MIT(\.md)?$/;
    const name=files.find(n=>pattern.test(n))??(pkg.license==='MIT'&&files.find(n=>/^LICENSE(\.md)?$/.test(n)));
    if(!name||pkg.license.includes(' AND ')&&pkg.name!=='unicode-ident')
      throw new Error('Review the license of '+pkg.name+' '+pkg.version);
    for(const file of [name,...(pkg.name==='unicode-ident'?['LICENSE-UNICODE']:[])]){
      add(pkg.name+' '+pkg.version+' · https://crates.io/crates/'+pkg.name+'/'+pkg.version,await readFile(join(dir,file),'utf8'));
    }
  }
  const sections=['Any2Cursor · Rust libraries and build dependencies'];
  for(const [license,names] of groups)sections.push(names.join('\n')+'\n\n'+license);
  await writeFile('out/app/THIRD-PARTY-NOTICES.txt',sections.join('\n\n----------------------------------------\n\n')+'\n');
}

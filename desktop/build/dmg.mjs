import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {lstat,readFile,readdir} from 'node:fs/promises';
import {basename,dirname,join,resolve} from 'node:path';
import {appLimit,enforceBudget,isApplicationPath} from './budget.mjs';

const tool=process.env.DMGR||'dmgr';
const dmgr=tool.includes('/')||tool.includes('\\')?resolve(tool):tool;
const inspect=(...args)=>execFileSync(dmgr,args,{maxBuffer:appLimit});

// Supply only the signed .app. Never include siblings from earlier builds.
export async function createDmg(app,file){
  const name=basename(app),dir=dirname(resolve(app));
  // dmgr derives the volume ID from the source path, so keep the target
  // directory (architecture) but exclude the absolute build path.
  // Keep Finder settings in .DS_Store. FinderInfo on the .app would
  // invalidate codesign --strict even if all file contents were identical.
  execFileSync(dmgr,['create','--output',resolve(file),'--volname','Any2Cursor','--format','UDRO','--layout','gpt',
    '--applications-link','--open-folder','--window-size','520,260','--icon-size','104',
    '--position',name+'=130,105','--position','Applications=390,105',
    '--no-xattrs','--owner','99:99','--reproducible',join(basename(dir),name)],{cwd:dirname(dir)});
  enforceBudget(file,(await lstat(file)).size);
}

export async function verifyDmg(app,file){
  const size=(await lstat(file)).size;
  enforceBudget(file,size);
  inspect('verify',file);
  assert.match(inspect('info',file).toString(),/^Container:\s+UDIF \(UDRO\)\s*$/m,'Expected an uncompressed read-only DMG');
  const expected=['.DS_Store','Applications -> /Applications'];
  let bytes=0;
  async function check(path,name){
    const entry=await lstat(path);
    assert.ok(isApplicationPath(name),'Unexpected work in app '+name);
    if(entry.isDirectory()){
      expected.push(name+'/');
      for(const child of await readdir(path))await check(join(path,child),name+'/'+child);
    }else{
      assert.ok(entry.isFile(),'Unexpected resource '+name);
      expected.push(name);
      bytes+=entry.size;
      enforceBudget(app,bytes);
      // Compare with the original bundle without unpacking untrusted paths.
      assert.ok(inspect('cat',file,'/'+name).equals(await readFile(path)),'DMG content mismatch '+name);
    }
  }
  await check(app,basename(app));
  const entries=inspect('ls','-R',file).toString().trimEnd().split(/\r?\n/);
  assert.deepEqual(entries.sort(),expected.sort(),'Unexpected DMG contents');
  const mode=inspect('ls','-l',file,'/Any2Cursor.app/Contents/MacOS').toString();
  assert.match(mode,/^-r.x.{6}\s+.* Any2Cursor\s*$/,'Missing executable bit');
  console.log('Verified UDRO DMG,',size,'bytes, signed app',bytes,'bytes');
}

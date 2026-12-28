import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {enforceBudget,isApplicationPath} from '../build/budget.mjs';
import {targets,all,appFile} from '../build/targets.mjs';

test('applications exclude works from the root and nested bundles',()=>{
  for(const name of ['model.glb','example.GLTF','demo.vrm','manifest.json','sample.ZIP']){
    for(const prefix of ['', 'Any2Cursor.app/Contents/Resources/'])
      assert.equal(isApplicationPath(prefix+name),false);
  }
  assert.ok(isApplicationPath('Any2Cursor.app/Contents/Resources/icon.icns'));
  assert.ok(isApplicationPath('Any2Cursor.exe'));
});

test('each platform is subject to the same 5 MB download and installed size limits',()=>{
  assert.deepEqual(targets(['--all']),all);
  assert.deepEqual(all.map(appFile), [
    'Any2Cursor-Windows-x64.exe','Any2Cursor-Windows-arm64.exe',
    'Any2Cursor-macOS-arm64.dmg','Any2Cursor-macOS-x64.dmg'
  ]);
  assert.throws(()=>targets(['unknown']));
  enforceBudget('archive',5_000_000);
  for(const n of [0,-1,5_000_001,Infinity,NaN])assert.throws(()=>enforceBudget('package',n));
});

test('pause, foreground, cursor, timer and screen lifecycle',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'a2c-shell-'));
  try{
    const bin=join(dir,process.platform==='win32'?'probe.exe':'probe');
    const zig=process.env.ZIG;
    execFileSync(zig||process.env.CC||(process.platform==='win32'?'zig':'cc'),
      [...(zig||process.platform==='win32'&&!process.env.CC?['cc']:[]),'-std=c11','-Wall','-Wextra','-Werror',
        'tests/shell.c','native/shell.c','-o',bin]);
    execFileSync(bin,[]);
  }finally{await rm(dir,{force:true,recursive:true});}
});

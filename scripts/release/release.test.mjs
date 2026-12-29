import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile,readFile,symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {nextVersion} from './next-version.mjs';
import {createHash} from 'node:crypto';
import {releaseVersion} from '../../desktop/build/version.mjs';
import {apps,works,creator,packCreator,checksums,describeFiles,verifyAssets,sums} from './assets.mjs';
import {github,publish} from './publish.mjs';

test('application versions and release tags are identical plain numeric triples',()=>{
  assert.equal(releaseVersion('1.0.0'),'1.0.0');
  assert.equal(releaseVersion('2.3.65535'),'2.3.65535');
  for(const bad of [undefined,'v1.2.3','1.2','01.2.3','65536.1.2','1.2.3-','1.2.3-preview.1',
    '1.2.3+dev','1.2.3/path','1.2.3-$(echo)','1.2.3\n']){
    assert.throws(()=>releaseVersion(bad),/版本号/);
  }
});

test('Git history starts at 1.0.0, increments numerically, and pins retries to the same version',async t=>{
  const cwd=await mkdtemp(join(tmpdir(),'a2c-tags-'));
  t.after(()=>rm(cwd,{recursive:true,force:true}));
  const git=(...args)=>execFileSync('git',['-c','user.name=Fixture','-c','user.email=test@example.com',
    '-c','commit.gpgSign=false','-c','tag.gpgSign=false',...args],{cwd,stdio:'pipe'});
  let change=0;
  const advance=()=>git('commit','--allow-empty','-m','Merged change '+(++change));
  git('init','-b','main');
  advance();
  git('tag','v1.0.0-preview.1');
  git('tag','0.9.0');
  git('tag','other');
  assert.equal(nextVersion(cwd),'1.0.0');
  git('tag','1.0.0');
  assert.equal(nextVersion(cwd),'1.0.0');
  advance();
  assert.equal(nextVersion(cwd),'1.0.1');
  git('tag','-a','1.0.1','-m','annotated');
  assert.equal(nextVersion(cwd),'1.0.1');
  advance();
  assert.equal(nextVersion(cwd),'1.0.2');
  git('tag','1.0.9');
  advance();
  assert.equal(nextVersion(cwd),'1.0.10');
  git('tag','1.0.10');
  advance();
  assert.equal(nextVersion(cwd),'1.0.11');
  git('switch','--detach','1.0.0');
  assert.equal(nextVersion(cwd),'1.0.0');
  advance();
  assert.throws(()=>nextVersion(cwd),/不包含最新版本/);
});

const repo='example/any2cursor',commit='a'.repeat(40);
const names=[...apps,...Object.keys(works),creator,sums].sort();

async function files(t){
  const dir=await mkdtemp(join(tmpdir(),'a2c-release-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  for(const name of names){
    if(name===creator||name===sums)continue;
    let bytes=Buffer.from('bytes of '+name);
    if(name.endsWith('.dmg'))bytes=Buffer.concat([bytes,Buffer.from('koly'),Buffer.alloc(508)]);
    if(name.endsWith('.exe'))bytes=Buffer.concat([Buffer.from('MZ'),bytes]);
    await writeFile(join(dir,name),bytes);
  }
  packCreator(dir);
  await writeFile(join(dir,sums),checksums(await describeFiles(dir)));
  return dir;
}

test('the staging directory must contain exactly the intended, unmodified files',async t=>{
  const dir=await files(t);
  assert.deepEqual(works,{'Kotone-Nunu-Cursor.zip':'nunu-desktop','Midnight-Cursor.zip':'midnight'});
  assert.equal((await verifyAssets(dir)).length,names.length);
  await writeFile(join(dir,'leftover.zip'),'old');
  await assert.rejects(verifyAssets(dir),/多余文件/);
  await rm(join(dir,'leftover.zip'));
  await writeFile(join(dir,apps[1]),'MZchanged');
  await assert.rejects(verifyAssets(dir),/校验失败/);
  await rm(join(dir,apps[1]));
  await assert.rejects(verifyAssets(dir),/缺少附件/);
  if(process.platform!=='win32'){
    await symlink(apps[0],join(dir,apps[1]));
    await assert.rejects(verifyAssets(dir),/需要非空文件/);
  }
});

test('the Skill is reproducible and an unrelated ZIP cannot replace it',async t=>{
  const dir=await files(t);
  const path=join(dir,creator);
  const first=await readFile(path);
  assert.ok((await readFile(join(dir,sums),'utf8')).includes('  '+creator+'\n'));
  await rm(path);
  packCreator(dir);
  assert.deepEqual(await readFile(path),first);
  await rm(path);
  execFileSync(process.platform==='win32'?'python':'python3',
    ['-I','-m','zipfile','-c',path,'manifest.json','model.glb'],
    {cwd:join(import.meta.dirname,'../../examples/midnight')});
  await assert.rejects(describeFiles(dir),/Unexpected or missing Skill files/);
});

test('desktop applications must be direct EXEs and DMGs, even if a ZIP is renamed',async t=>{
  const dir=await files(t);
  for(const name of apps){
    const path=join(dir,name);
    const original=await readFile(path);
    await writeFile(path,Buffer.from('PK\x03\x04'));
    await assert.rejects(describeFiles(dir),/UDIF disk image|standalone executable/);
    await writeFile(path,original);
  }
  const readme=await readFile(new URL('../../README.md',import.meta.url),'utf8');
  const links=[...readme.matchAll(/\/releases\/latest\/download\/([\w.-]+)/g)].map(match=>match[1]);
  assert.deepEqual(links.sort(),names);
});

// Exercise the real HTTP request construction without using a network or credentials.
async function fixture(t,{tag='1.2.3',existing,annotated=false}={}){
  const dir=await files(t);
  const state={release:existing,writes:[],uploads:[],sha:commit};
  const request=github(repo,'fixture');
  state.run=(createTag=false)=>publish({repo,commit,dir,tag,createTag},request);
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    const {method,body}=options;
    assert.equal(options.headers.Authorization,'Bearer fixture');
    assert.equal(options.redirect,'error');
    const file=body instanceof Blob;
    const base='https://'+(file?'uploads':'api')+'.github.com/repos/'+repo;
    assert.ok(url.startsWith(base+'/'));
    const path=url.slice(base.length);
    const payload=body&&!file?JSON.parse(body):null;
    if(method!=='GET')state.writes.push(method+' '+path);
    const object={type:'commit',sha:state.sha};
    if(path==='/git/matching-refs/tags/'+tag){
      const ref='refs/tags/'+tag;
      return Response.json([{ref:ref+'-other'},...(state.sha?[{ref,object}]:[])]);
    }
    if(path==='/git/refs'&&method==='POST'){
      assert.deepEqual(payload,{ref:'refs/tags/'+tag,sha:commit});
      assert.ok(!state.sha);
      state.sha=payload.sha;
      return Response.json(payload,{status:201});
    }
    if(path==='/git/ref/tags/'+tag)return Response.json({object:annotated?{type:'tag',sha:'xyz'}:object});
    if(path==='/git/tags/xyz')return Response.json({object});
    if(path==='/releases?per_page=100&page=1')return Response.json(Array(100).fill({tag_name:'v0.0.1'}));
    if(path==='/releases?per_page=100&page=2')return Response.json(existing?[existing]:[]);
    if(path==='/releases'&&method==='POST'){
      assert.equal(payload.draft,true);
      state.release={id:42,assets:[],...payload};
      return Response.json(state.release);
    }
    const release=state.release;
    if(path==='/releases/42'&&method==='GET')return Response.json(release);
    if(file&&path.startsWith('/releases/42/assets?name=')&&method==='POST'){
      const name=new URL(url).searchParams.get('name');
      assert.equal(release.draft,true);
      assert.ok(!release.assets.some(a=>a.name===name));
      if(state.fail===name)return new Response('try again',{status:502});
      const bytes=Buffer.from(await body.arrayBuffer());
      assert.deepEqual(bytes,await readFile(join(dir,name)));
      const digest='sha256:'+createHash('sha256').update(bytes).digest('hex');
      const asset={id:100+state.uploads.length,name,digest,size:bytes.length,state:'uploaded'};
      release.assets.push(asset);
      state.uploads.push(name);
      if(state.uploads.length===names.length)state.onLastUpload?.(release);
      return Response.json(asset);
    }
    if(path.startsWith('/releases/assets/')&&method==='DELETE'){
      release.assets=release.assets.filter(a=>path!=='/releases/assets/'+a.id);
      return new Response(null,{status:204});
    }
    if(path==='/releases/42'&&method==='PATCH'){
      assert.deepEqual(release.assets.map(a=>a.name).sort(),names);
      return Response.json(Object.assign(release,payload));
    }
    assert.fail('Unexpected request '+method+' '+path);
  });
  return state;
}

test('stable tags start as drafts and publish only after every upload',async t=>{
  const state=await fixture(t);
  const release=await state.run();
  assert.equal(release.draft,false);
  assert.equal(release.prerelease,false);
  assert.equal(release.target_commitish,commit);
  assert.equal(release.name,'Any2Cursor 1.2.3');
  assert.match(release.body,/签名提示/);
  assert.doesNotMatch(release.body.replaceAll(creator,''),/测试|离线版|「体验|{{|Any2Cursor-[^/\s)]+\.zip|Mac 解压/);
  for(const name of names)assert.ok(release.body.includes(repo+'/releases/download/1.2.3/'+name));
  assert.equal(state.writes.at(-1),'PATCH /releases/42');
});

const tag='1.0.0';
function draft(){
  return {tag_name:tag,id:42,draft:true,target_commitish:'old',name:'标题',body:'自定义说明',assets:[]};
}

test('a manual release creates a missing tag at the build commit only once',async t=>{
  const existing=draft();
  const state=await fixture(t,{tag,existing});
  state.sha=null;
  state.fail=apps[0];
  await assert.rejects(state.run(true),/HTTP 502/);
  assert.equal(state.writes[0],'POST /git/refs');
  assert.equal(state.sha,commit);
  state.fail=undefined;
  assert.equal((await state.run(true)).prerelease,false);
  assert.equal(state.writes.filter(w=>w==='POST /git/refs').length,1);
});

test('never move a tag or recreate one for an already published release',async t=>{
  const existing=draft();
  const state=await fixture(t,{tag,existing});
  state.sha='other-commit';
  await assert.rejects(state.run(true),/标签与打包提交不符/);
  existing.draft=false;
  state.sha=null;
  await state.run(true);
  assert.deepEqual(state.writes,[]);
});

test('annotated tags reuse a hand-written draft and resume interrupted uploads',async t=>{
  const existing=draft();
  existing.assets.push({id:1,name:apps[0],state:'starter'});
  const state=await fixture(t,{tag,existing,annotated:true});
  state.fail='Midnight-Cursor.zip';
  await assert.rejects(state.run(),/HTTP 502/);
  assert.equal(existing.draft,true);
  assert.ok(existing.assets.length>0);
  state.fail=undefined;
  const release=await state.run();
  assert.equal(release.prerelease,false);
  assert.equal(release.make_latest,'legacy');
  assert.equal(release.name,'标题');
  assert.equal(release.body,'自定义说明');
  assert.equal(release.target_commitish,commit);
  assert.deepEqual(state.uploads.sort(),names);
  assert.equal(state.writes.filter(w=>w.startsWith('DELETE')).length,1);
  state.writes=[];
  await state.run();
  assert.deepEqual(state.writes,[]);
});

test('preserve draft text edited while uploading',async t=>{
  const state=await fixture(t,{tag,existing:draft()});
  state.onLastUpload=release=>{release.body='更新的发布说明';};
  assert.equal((await state.run()).body,'更新的发布说明');
});

test('do not overwrite unknown draft assets or upload against a moved tag',async t=>{
  const existing=draft();
  existing.assets.push({id:1,name:'creator.zip'});
  const state=await fixture(t,{tag,existing});
  await assert.rejects(state.run(),/未知或重复附件/);
  state.sha='moved';
  await assert.rejects(state.run(),/标签与打包提交不符/);
  assert.deepEqual(state.writes,[]);
});

for(const problem of ['moved','damaged','published']){
  test('stop before publishing if remote state changed: '+problem,async t=>{
    const state=await fixture(t);
    state.onLastUpload=release=>{
      if(problem==='moved')state.sha='moved';
      if(problem==='damaged')release.assets[0].digest='broken';
      if(problem==='published')release.draft=false;
    };
    await assert.rejects(state.run(),/标签与打包提交不符|远端附件校验失败|草稿已发布/);
    assert.ok(!state.writes.some(w=>w.startsWith('PATCH')));
  });
}

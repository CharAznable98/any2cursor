import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {openAsBlob} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {releaseVersion} from '../../desktop/build/version.mjs';
import {staging,verifyAssets} from './assets.mjs';

export function github(repo,token){
  assert.ok(token,'缺少 GITHUB_TOKEN');
  assert.match(repo,/^[\w.-]+\/[\w.-]+$/);
  return async function request(method,path,data,file){
    const host=file?'uploads.github.com':'api.github.com';
    const response=await fetch('https://'+host+'/repos/'+repo+path,{
      method,redirect:'error',
      headers:{
        Authorization:'Bearer '+token,Accept:'application/vnd.github+json',
        'User-Agent':'Any2Cursor-release','X-GitHub-Api-Version':'2022-11-28',
        'Content-Type':file?'application/octet-stream':'application/json'
      },
      body:file?await openAsBlob(file):JSON.stringify(data)
    });
    if(!response.ok)throw new Error(method+' '+path+' HTTP '+response.status+' '+(await response.text()).slice(0,400));
    if(response.status!==204)return response.json();
  };
}

async function checkTag(request,tag,commit){
  let {object}=await request('GET','/git/ref/tags/'+tag);
  // Annotated tags point to a tag object, lightweight tags directly to a commit.
  for(let i=0;i<10&&object.type==='tag';i++){
    ({object}=await request('GET','/git/tags/'+object.sha));
  }
  assert.ok(object.type==='commit'&&object.sha===commit,'标签与打包提交不符，停止发布');
}

async function findRelease(request,tag){
  // The "get release by tag" endpoint excludes drafts.
  const matches=[];
  for(let page=1;;page++){
    const list=await request('GET','/releases?per_page=100&page='+page);
    matches.push(...list.filter(item=>item.tag_name===tag));
    if(list.length<100)break;
  }
  assert.ok(matches.length<=1,'同一标签下有多个版本，请检查草稿');
  return matches[0];
}

function matches(asset,expected){
  return asset?.state==='uploaded'&&asset.size===expected.size&&asset.digest===expected.digest;
}

export async function publish({repo,tag,commit,dir=staging,createTag=false},request){
  const {version,prerelease}=releaseVersion(tag);
  const assets=await verifyAssets(dir);
  const existing=await findRelease(request,tag);
  if(existing&&!existing.draft){
    console.log(tag,'已发布，跳过');
    return existing;
  }
  // Only an explicit release from the default branch may create a tag.
  // Never move an existing tag, even if another maintainer wins the race.
  if(createTag){
    const ref='refs/tags/'+tag;
    const refs=await request('GET','/git/matching-refs/tags/'+tag);
    if(!refs.some(item=>item.ref===ref))await request('POST','/git/refs',{ref,sha:commit});
  }
  await checkTag(request,tag,commit);
  const template=await readFile(new URL('notes.md',import.meta.url),'utf8');
  const fields={
    tag_name:tag,target_commitish:commit,prerelease,
    name:existing?.name||'Any2Cursor '+version,
    body:existing?.body||template.replaceAll('{{repository}}',repo).replaceAll('{{tag}}',tag)
  };
  const draft=existing??await request('POST','/releases',{...fields,draft:true});
  const path='/releases/'+draft.id;
  async function current(){
    const release=await request('GET',path);
    assert.ok(release.draft&&release.tag_name===tag,'草稿已发布或已更换标签');
    const found=new Map(release.assets.map(item=>[item.name,item]));
    assert.ok(found.size===release.assets.length&&[...found.keys()].every(name=>assets.some(a=>a.name===name)),
      '草稿含未知或重复附件，请检查后重试');
    return {release,found};
  }
  for(const asset of assets){
    // Another maintainer can change or publish the draft between large uploads.
    const {found}=await current();
    const old=found.get(asset.name);
    if(matches(old,asset))continue;
    if(old)await request('DELETE','/releases/assets/'+old.id);
    const result=await request('POST',path+'/assets?name='+encodeURIComponent(asset.name),undefined,join(dir,asset.name));
    assert.ok(matches(result,asset),'上传校验失败 '+asset.name);
  }
  const {release:latest,found}=await current();
  for(const asset of assets)assert.ok(matches(found.get(asset.name),asset),'远端附件校验失败 '+asset.name);
  await checkTag(request,tag,commit);
  const release=await request('PATCH',path,{
    ...fields,name:latest.name||fields.name,body:latest.body||fields.body,
    draft:false,make_latest:prerelease?'false':'legacy'
  });
  assert.ok(!release.draft&&release.prerelease===prerelease&&release.tag_name===tag,'发布状态异常');
  return release;
}

if(process.argv[1]===fileURLToPath(import.meta.url)){
  const {GITHUB_REPOSITORY:repo,GITHUB_TOKEN:token,GITHUB_REF:ref,GITHUB_EVENT_NAME:event,
    DEFAULT_BRANCH:branch,RELEASE_TAG:tag}=process.env;
  const createTag=event==='workflow_dispatch'&&Boolean(branch)&&ref==='refs/heads/'+branch;
  assert.ok(createTag||ref==='refs/tags/'+tag,'只能从默认分支或对应标签发布');
  const commit=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
  const result=await publish({repo,tag,commit,createTag},github(repo,token));
  console.log(result.html_url);
}

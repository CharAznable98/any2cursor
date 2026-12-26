import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {isVersion,releaseVersion} from '../../desktop/build/version.mjs';

// Run against a full checkout, after the previous release has left the queue.
export function nextVersion(cwd=process.cwd()){
  const tags=(...args)=>execFileSync('git',['tag','--list','--sort=-version:refname',...args],
    {cwd,encoding:'utf8'}).trim().split('\n').filter(tag=>isVersion(tag)&&!tag.startsWith('0.'));

  // A retry must use the tag already created for this exact commit.
  const [current]=tags('--points-at','HEAD');
  if(current)return current;
  const [last]=tags();
  if(!last)return '1.0.0';
  if(!tags('--merged','HEAD',last).length)throw new Error('当前提交不包含最新版本 '+last+'，停止发布。');
  const [major,minor,patch]=last.split('.');
  return releaseVersion([major,minor,Number(patch)+1].join('.'));
}

if(process.argv[1]===fileURLToPath(import.meta.url))console.log(nextVersion());

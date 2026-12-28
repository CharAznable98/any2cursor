import {resolve} from 'node:path';
import {execFileSync} from 'node:child_process';

export const root=resolve(import.meta.dirname,'..');
export const all=['win32-x64','win32-arm64','darwin-arm64','darwin-x64'];
export function appFile(target){
  const [platform,arch]=target.split('-');
  return platform==='darwin'?'Any2Cursor-macOS-'+arch+'.dmg':'Any2Cursor-Windows-'+arch+'.exe';
}
export function targets(args=process.argv.slice(2)){
  const list=args.includes('--all')?all:args.length?args:[process.platform+'-'+process.arch];
  if(list.some(v=>!all.includes(v)))throw new Error('支持的目标为 '+all.join(', ')+' 或 --all');
  return [...new Set(list)];
}
export function run(program,args,options={}){
  execFileSync(program,args,{cwd:root,stdio:'inherit',...options});
}
export function nativeFile(target){
  return 'out/native/'+target+(target.startsWith('win32')?'/Any2Cursor.exe':'/Any2Cursor');
}

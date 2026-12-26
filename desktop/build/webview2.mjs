// Microsoft's redistributable loader only. Never download or embed a browser.
import {createHash} from 'node:crypto';
import {readFile,mkdir,writeFile,rm} from 'node:fs/promises';
import {dirname,join,resolve} from 'node:path';
import {fromBufferPromise} from 'yauzl';
import {root,run} from './targets.mjs';

const version='1.0.3537.50';
const digest='5ea526bbd728adda0da4d31219267e96460494a427e4894c4e09d9f320f4b9aa';
export const loaderHashes={
  x64:'2f965e10aed3b356a408978a0e6d74eb86e3e722dd008fa9ad39f68884479e85',
  arm64:'0f753606aaa25e21b6c6f4c270ab4a9831029e75c1741d9f27a434961ee6b657'
};
const wanted=new Map([
  ['build/native/include/WebView2.h','387a0524c1a4498db32756a6d3b1f4d43a90ac80cb921527f15d3dbf4a857459'],
  ['LICENSE.txt','0af8f1b807512aae39c2ac1aa4d0cae65cabecb6fd554b8439a5162a0d6eca55'],
  ...Object.entries(loaderHashes).map(([key,hash])=>['build/native/'+key+'/WebView2Loader.dll',hash])
]);
function verified(bytes,hash){
  if(createHash('sha256').update(bytes).digest('hex')!==hash)throw new Error('WebView2 SDK 校验失败。');
}
export async function webview2(){
  const dir=resolve(process.env.WEBVIEW2_SDK||join(root,'out','webview2-'+version));
  async function check(){
    for(const [name,hash] of wanted)verified(await readFile(join(dir,name)),hash);
  }
  try{await check();return dir;}
  catch(error){if(process.env.WEBVIEW2_SDK||error.code!=='ENOENT')throw error;}
  await mkdir(dir,{recursive:true});
  const file=join(dir,'sdk.nupkg');
  const url='https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/'+version+'/microsoft.web.webview2.'+version+'.nupkg';
  run(process.platform==='win32'?'curl.exe':'curl',['-fsSL','--retry','3',url,'-o',file]);
  const bytes=await readFile(file);
  verified(bytes,digest);
  const archive=await fromBufferPromise(bytes,{strictFileNames:true,autoClose:false});
  try{
    for await(const item of archive.eachEntry()){
      if(!wanted.has(item.fileName))continue;
      const path=join(dir,item.fileName);
      const data=[];
      for await(const part of await archive.openReadStreamPromise(item))data.push(part);
      const payload=Buffer.concat(data);
      verified(payload,wanted.get(item.fileName));
      await mkdir(dirname(path),{recursive:true});
      await writeFile(path,payload);
    }
  }finally{archive.close();await rm(file,{force:true});}
  await check();return dir;
}

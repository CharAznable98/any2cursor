import {mkdirSync} from 'node:fs';
import {dirname} from 'node:path';
import {run,targets,nativeFile,root} from './targets.mjs';

process.chdir(root);
for(const target of targets()){
  const [platform,arch]=target.split('-');
  const output=nativeFile(target);
  mkdirSync(dirname(output),{recursive:true});
  const cpu=arch==='x64'?'x86_64':'aarch64';
  const mac=platform==='darwin';
  const flags=['-O2','-Wall','-Wextra','-Werror'];
  const addon=['-fblocks','-fno-objc-arc','-DNAPI_VERSION=8','-I','node_modules/node-api-headers/include',
    '-Wl,-undefined,dynamic_lookup','native/macos.m','-o',output];
  console.log('Building',target,output);
  if(mac && process.platform==='darwin' && !process.env.ZIG){
    run('xcrun',['clang','-arch',arch==='x64'?'x86_64':'arm64','-mmacosx-version-min=13.0','-bundle','-framework','AppKit',
      '-framework','CoreGraphics',...flags,...addon]);
  }else{
    const compiler=process.env.ZIG||'zig';
    run(compiler,['cc',...flags,'-target',cpu+(mac?'-macos-none':'-windows-gnu'),...(
      mac?['-shared','-Wl,-headerpad,0x400','-DA2C_CROSS',...addon]:
        ['-s','native/windows.c','-luser32','-lgdi32','-o',output])]);
  }
}

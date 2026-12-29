import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join,dirname,resolve} from 'node:path';
import {run,targets,nativeFile,root} from './targets.mjs';
import {buildVersion} from './version.mjs';
import {icons} from './icons.mjs';
import {notices} from './notices.mjs';
import {shaders} from './shaders.mjs';
import {appleStubs} from './apple.mjs';

process.chdir(root);
const list=targets();
const zig=process.env.ZIG||'zig';
const version=buildVersion(JSON.parse(readFileSync('package.json')));
icons();
await notices();
function resources(dir){
  const numbers=version.replaceAll('.',',')+',0';
  const rc=join(dir,'application.rc');
  const licenses=join(dir,'licenses.txt');
  writeFileSync(licenses,Buffer.concat([readFileSync('../LICENSE'),Buffer.from('\n\n'),
    readFileSync('out/app/THIRD-PARTY-NOTICES.txt'),Buffer.from([0])]));
  writeFileSync(rc,[
    '1 ICON "'+resolve('out/icon.ico').replaceAll('\\','/')+'"',
    '101 RCDATA "'+resolve(licenses).replaceAll('\\','/')+'"',
    '1 VERSIONINFO','FILEVERSION '+numbers,'PRODUCTVERSION '+numbers,
    'FILEOS 0x40004','FILETYPE 1','BEGIN','BLOCK "StringFileInfo"','BEGIN','BLOCK "040904b0"','BEGIN',
    ...Object.entries({FileDescription:'Any2Cursor',ProductName:'Any2Cursor',
      FileVersion:version,ProductVersion:version,OriginalFilename:'Any2Cursor.exe'}).map(([k,v])=>'VALUE "'+k+'", "'+v+'\\0"'),
    'END','END','BLOCK "VarFileInfo"','BEGIN','VALUE "Translation", 0x0409, 1200','END','END',''
  ].join('\n'));
  const res=join(dir,'application.res');
  run(zig,['rc','/x','--',rc,res]);
  return res;
}
for(const target of list){
  const [platform,arch]=target.split('-');
  const output=nativeFile(target),dir=dirname(output);
  mkdirSync(dir,{recursive:true});
  const cpu=arch==='x64'?'x86_64':'aarch64';
  const flags=['-Os','-Wall','-Wextra','-Werror'];
  console.log('Building',target);
  const triple=cpu+(platform==='darwin'?'-apple-darwin':arch==='x64'?'-pc-windows-gnu':'-pc-windows-gnullvm');
  const targetDir=resolve(process.env.CARGO_TARGET_DIR||'target');
  run(process.env.CARGO||'cargo',['build','--lib','--features','native','--release','--locked','--target',triple,'--target-dir',targetDir]);
  const lib=join(targetDir,triple,'release','libany2cursor.a');
  shaders(dir,platform);
  if(platform==='darwin'){
    const apple=[...flags,'-fblocks','-fno-objc-arc','-Wno-deprecated-declarations','-I',dir,
      'native/shell.c','native/macos.m','native/mac-app.m','native/mac-panel.m','native/mac-gpu.m',
      lib,'-Wl,-dead_strip','-o',output];
    if(process.platform==='darwin'&&!process.env.ZIG){
      run('xcrun',['clang','-arch',arch==='x64'?'x86_64':'arm64','-mmacosx-version-min=13.0',
        ...['AppKit','Foundation','CoreGraphics','CoreAudio','Carbon','ServiceManagement','QuartzCore','Metal']
          .flatMap(v=>['-framework',v]),...apple]);
    }else{
      run(zig,['cc','-target',cpu+'-macos.13.0-none','-DA2C_CROSS','-Wl,-headerpad,0x1000',
        ...apple,...appleStubs('out/apple-stubs')]);
    }
  }else{
    const windows=['cc',...flags,'-target',cpu+'-windows-gnu','-s'];
    run(zig,[...windows,'-fno-exceptions','-fno-rtti','-nostdlib++','-I',dir,
      'native/shell.c','native/windows.c','native/win-app.cpp','native/win-panel.cpp','native/win-gpu.cpp',
      'native/win-input.cpp','native/win-files.cpp',resources(dir),lib,
      '-luser32','-lgdi32','-lgdiplus','-lole32','-luuid','-ldcomp','-ld3d11','-ld3dcompiler_47','-ldxgi',
      '-lshell32','-lshcore','-lcomdlg32','-lwtsapi32','-lwinmm','-lbcrypt',
      '-lkernel32','-lntdll','-luserenv','-lws2_32','-ldbghelp','-lapi-ms-win-core-synch-l1-2-0','-lunwind',
      '-Wl,--subsystem,windows','-o',output]);
  }
}

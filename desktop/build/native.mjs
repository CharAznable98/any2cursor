import {mkdirSync,readFileSync,writeFileSync,copyFileSync} from 'node:fs';
import {join,dirname,resolve} from 'node:path';
import {run,targets,nativeFile,root} from './targets.mjs';
import {buildVersion} from './version.mjs';
import {icons} from './icons.mjs';
import {resourceTable} from './integrity.mjs';
import {webview2} from './webview2.mjs';
import {appleStubs} from './apple.mjs';

process.chdir(root);
const list=targets();
const zig=process.env.ZIG||'zig';
const sdk=list.some(t=>t.startsWith('win32'))?await webview2():null;
const version=buildVersion(JSON.parse(readFileSync('package.json')));
icons();
function resources(dir){
  const numbers=version.replaceAll('.',',')+',0';
  const rc=join(dir,'application.rc');
  writeFileSync(rc,[
    '1 ICON "'+resolve('out/icon.ico').replaceAll('\\','/')+'"',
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
  if(platform==='darwin'){
    const apple=[...flags,'-fblocks','-fno-objc-arc','-Wno-deprecated-declarations',
      'native/shell.c','native/storage-posix.c','native/macos.m','native/mac-app.m','-o',output];
    if(process.platform==='darwin'&&!process.env.ZIG){
      run('xcrun',['clang','-arch',arch==='x64'?'x86_64':'arm64','-mmacosx-version-min=13.0',
        '-framework','AppKit','-framework','WebKit','-framework','CoreGraphics',...apple]);
    }else{
      run(zig,['cc','-target',cpu+'-macos.13.0-none','-DA2C_CROSS','-Wl,-headerpad,0x1000',
        ...apple,...appleStubs('out/apple-stubs')]);
    }
  }else{
    const base=join(sdk,'build/native');
    const windows=['cc',...flags,'-target',cpu+'-windows-gnu','-s'];
    run(zig,[...windows,'native/windows.c','-luser32','-lgdi32','-o',join(dir,'A2CMouse.exe')]);
    copyFileSync(join(base,arch,'WebView2Loader.dll'),join(dir,'WebView2Loader.dll'));
    copyFileSync(join(sdk,'LICENSE.txt'),join(dir,'WebView2-LICENSE.txt'));
    resourceTable(dir);
    run(zig,[...windows,'-fno-exceptions','-fno-rtti','-nostdlib++','-I','native','-I',dir,'-isystem',join(base,'include'),
      'native/shell.c','native/win-view.cpp','native/win-app.cpp','native/win-input.cpp','native/win-files.cpp',resources(dir),
      '-luser32','-lgdi32','-lole32','-luuid','-ldcomp','-lshell32','-lshcore','-lcomdlg32','-lwtsapi32',
      '-lwinmm','-lbcrypt','-Wl,--subsystem,windows','-o',output]);
  }
}

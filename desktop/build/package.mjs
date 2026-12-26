import {packager} from '@electron/packager';
import {createPackage} from '@electron/asar';
import {flipFuses,FuseVersion,FuseV1Options as fuse} from '@electron/fuses';
import {createReadStream,createWriteStream} from 'node:fs';
import {readFile,readdir,lstat,readlink,writeFile,mkdir,rm,copyFile} from 'node:fs/promises';
import {pipeline} from 'node:stream/promises';
import {createHash} from 'node:crypto';
import {basename,join,resolve} from 'node:path';
import {ZipFile} from 'yazl';
import {targets,root,run,nativeFile,appZip} from './targets.mjs';
import {buildVersion} from './version.mjs';
import {macIntegrity} from './integrity.mjs';

process.chdir(root);
const pkg=JSON.parse(await readFile('package.json'));
const {platformVersion}=buildVersion(pkg);
const list=targets(),name=pkg.productName;
const out=resolve('out/bundles');
const destination=resolve('release');
await mkdir(destination,{recursive:true});

async function zip(dir,file){
  const archive=new ZipFile();
  const done=pipeline(archive.outputStream,createWriteStream(file));
  async function add(path){
    const full=join(dir,path),s=await lstat(full);
    if(s.isSymbolicLink()){
      archive.addBuffer(Buffer.from(await readlink(full)),path,{mode:0o120777,compress:false});
    }else if(s.isDirectory()){
      if(path)archive.addEmptyDirectory(path+'/',{mode:0o40755});
      for(const child of (await readdir(full)).sort())await add((path?path+'/':'')+child);
    }else if(s.isFile()){
      const exec=s.mode&0o111||path.endsWith('.exe');
      archive.addFile(full,path,{mode:exec?0o100755:0o100644,compressionLevel:6});
    }else throw new Error('Unexpected resource '+path);
  }
  await add('');
  archive.end();
  await done;
}
async function digest(file){
  const hash=createHash('sha256');
  for await(const bytes of createReadStream(file))hash.update(bytes);
  return hash.digest('hex');
}
function sign(bundle){
  if(process.platform==='darwin'&&!process.env.RCODESIGN){
    run('codesign',['--force','--deep','--sign','-','--timestamp=none',bundle]);
    run('codesign',['--verify','--deep','--strict',bundle]);
  }else{
    // A local ad-hoc signature only. No identity, timestamp service or upload.
    run(process.env.RCODESIGN||'rcodesign',['sign','--timestamp-url','none',bundle]);
  }
}
run(process.execPath,['build/web.mjs']);
run(process.execPath,['build/native.mjs',...list]);
// Packager otherwise rewrites package.json to the numeric native version,
// discarding the prerelease suffix. All platforms use this same sealed ASAR.
const prebuiltAsar=resolve('out/app.asar');
await createPackage(resolve('out/app'),prebuiltAsar);
const sums=[];
for(const target of list){
  const [platform,arch]=target.split('-'),mac=platform==='darwin';
  const filename=appZip(target);
  console.log('Packaging',filename);
  const [dir]=await packager({
    dir:resolve('out/app'),name,executableName:name,arch,platform,out,overwrite:true,
    electronVersion:pkg.devDependencies.electron,electronZipDir:process.env.ELECTRON_ZIP_DIR,
    appBundleId:'studio.any2cursor.desktop',appCategoryType:'public.app-category.utilities',
    appVersion:platformVersion,buildVersion:platformVersion,prebuiltAsar,asar:false,
    asarIntegrityDigest:process.platform==='darwin',
    extraResource:resolve(nativeFile(target)),icon:resolve(mac?'out/icon.icns':'out/icon.ico'),
    win32metadata:{CompanyName:name,FileDescription:name,ProductName:name},
    osxSign:false,download:{}
  });
  const app=join(dir,name+(mac?'.app':'.exe'));
  await flipFuses(app,{
    version:FuseVersion.V1,[fuse.RunAsNode]:false,
    [fuse.EnableNodeOptionsEnvironmentVariable]:false,[fuse.EnableNodeCliInspectArguments]:false,
    [fuse.OnlyLoadAppFromAsar]:true,[fuse.EnableEmbeddedAsarIntegrityValidation]:true,
    resetAdHocDarwinSignature:false
  });
  if(mac){
    await macIntegrity(app,process.platform!=='darwin');
    sign(app);
    await macIntegrity(app);
  }
  // Electron supplies LICENSE at the root of each platform bundle.
  await copyFile('../LICENSE',join(dir,'Any2Cursor-LICENSE.txt'));
  await copyFile('out/app/THIRD-PARTY-NOTICES.txt',join(dir,'THIRD-PARTY-NOTICES.txt'));
  const text=await readFile('build/quickstart.txt','utf8');
  const intro=mac?'macOS 13 或更新系统 · '+(arch==='arm64'?'Apple 芯片':'Intel 处理器')+
    '\n解压后将 Any2Cursor.app 拖入「应用程序」。此构建只有本地临时签名，未经 Apple 公证，Gatekeeper 可能阻止运行。':
    'Windows 10/11 · '+(arch==='arm64'?'ARM64':'x64')+
    '\n请先完整解压，再打开文件夹里的 Any2Cursor.exe。请保留旁边的 DLL、resources 和 locales。此构建没有发布者签名，SmartScreen 可能显示提示。';
  await writeFile(join(dir,'开始使用.txt'),'\ufeff'+[intro,text].join('\n\n').replaceAll('\n','\r\n'));
  const file=join(destination,filename);
  await rm(file,{force:true});
  await zip(dir,file);
  sums.push(await digest(file)+'  '+basename(file));
  console.log('Saved',sums.at(-1));
}
await writeFile(join(destination,'SHA256SUMS.txt'),sums.join('\n')+'\n');

import {createReadStream,createWriteStream} from 'node:fs';
import {readFile,readdir,lstat,stat,writeFile,mkdir,rm,copyFile,chmod} from 'node:fs/promises';
import {pipeline} from 'node:stream/promises';
import {createHash} from 'node:crypto';
import {basename,join,resolve} from 'node:path';
import {ZipFile} from 'yazl';
import {targets,root,run,nativeFile,appZip} from './targets.mjs';
import {buildVersion} from './version.mjs';
import {enforceBudget,webFiles,macImages} from './budget.mjs';
import plist from 'plist';

process.chdir(root);
const pkg=JSON.parse(await readFile('package.json'));
const version=buildVersion(pkg);
const list=targets(),name=pkg.productName;
const out=resolve('out/bundles');
const destination=resolve('release');
await mkdir(destination,{recursive:true});

async function zip(dir,file){
  const archive=new ZipFile();
  const done=pipeline(archive.outputStream,createWriteStream(file));
  let total=0;
  async function add(path){
    const full=join(dir,path),s=await lstat(full);
    if(s.isDirectory()){
      if(path)archive.addEmptyDirectory(path+'/',{mode:0o40755});
      for(const child of (await readdir(full)).sort())await add((path?path+'/':'')+child);
    }else if(s.isFile()){
      total+=s.size;
      const exec=s.mode&0o111||path.endsWith('.exe');
      archive.addFile(full,path,{mode:exec?0o100755:0o100644,compressionLevel:9});
    }else throw new Error('Unexpected resource '+path);
  }
  await add('');
  archive.end();
  await done;
  const bytes=(await stat(file)).size;
  enforceBudget(file,total);enforceBudget(file,bytes);
  console.log('ZIP',bytes,'extracted',total);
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
const sums=[];
for(const target of list){
  const [platform,arch]=target.split('-'),mac=platform==='darwin';
  const filename=appZip(target);
  console.log('Packaging',filename);
  const dir=join(out,name+'-'+target);
  await rm(dir,{force:true,recursive:true});
  const app=join(dir,name+'.app'),base=mac?join(app,'Contents','Resources'):dir;
  const ui=join(base,'ui');
  await mkdir(join(ui,'images'),{recursive:true});
  for(const file of webFiles)await copyFile(join('out/app',file),join(ui,file));
  if(mac){
    const executable=join(app,'Contents','MacOS',name);
    await mkdir(join(app,'Contents','MacOS'),{recursive:true});
    await copyFile(nativeFile(target),executable);await chmod(executable,0o755);
    for(const image of macImages)await copyFile(join('out/app/images',image),join(ui,'images',image));
    await copyFile('out/icon.icns',join(base,'icon.icns'));
    await writeFile(join(app,'Contents','Info.plist'),plist.build({
      CFBundleIdentifier:'studio.any2cursor.desktop',CFBundleName:name,CFBundleExecutable:name,CFBundlePackageType:'APPL',
      CFBundleDisplayName:name,CFBundleShortVersionString:version,CFBundleVersion:version,CFBundleIconFile:'icon.icns',
      CFBundleInfoDictionaryVersion:'6.0',LSMinimumSystemVersion:'13.0',NSHighResolutionCapable:true,
      NSPrincipalClass:'NSApplication',LSApplicationCategoryType:'public.app-category.utilities',
      LSMultipleInstancesProhibited:true,CFBundleDevelopmentRegion:'zh_CN'
    }));
    sign(app);
  }else{
    for(const file of [name+'.exe','WebView2Loader.dll','A2CMouse.exe','WebView2-LICENSE.txt'])
      await copyFile(join('out/native',target,file),join(dir,file));
  }
  await copyFile('../LICENSE',join(dir,'Any2Cursor-LICENSE.txt'));
  await copyFile('out/app/THIRD-PARTY-NOTICES.txt',join(dir,'THIRD-PARTY-NOTICES.txt'));
  const text=await readFile('build/quickstart.txt','utf8');
  const intro=mac?'macOS 13 或更新系统 · '+(arch==='arm64'?'Apple 芯片':'Intel 处理器')+
    '\n解压后将 Any2Cursor.app 拖入「应用程序」。此构建只有本地临时签名，未经 Apple 公证，Gatekeeper 可能阻止运行。':
    'Windows 10/11 · '+(arch==='arm64'?'ARM64':'x64')+
    '\n请完整解压，保留所有同目录文件，再打开 Any2Cursor.exe。需要 Microsoft Edge WebView2 运行时，多数电脑已预装。此构建没有发布者签名，SmartScreen 可能显示提示。';
  await writeFile(join(dir,'开始使用.txt'),'\ufeff'+[intro,text].join('\n\n').replaceAll('\n','\r\n'));
  const file=join(destination,filename);
  await rm(file,{force:true});
  await zip(dir,file);
  sums.push(await digest(file)+'  '+basename(file));
  console.log('Saved',sums.at(-1));
}
await writeFile(join(destination,'SHA256SUMS.txt'),sums.join('\n')+'\n');

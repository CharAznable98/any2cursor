import {join} from 'node:path';
import {all,root,run} from './targets.mjs';

const target=process.platform+'-'+process.arch;
if(!all.includes(target))throw new Error('桌面窗口需要 Windows 或 macOS。Linux 可运行 npm run integration。');
run(process.execPath,['build/package.mjs','--bundle-only',target]);
const path=join(root,'out','bundles','Any2Cursor-'+target);
if(process.platform==='darwin')run('open',[join(path,'Any2Cursor.app')]);
else run(join(path,'Any2Cursor.exe'),[]);

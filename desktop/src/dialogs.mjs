import {dialog} from 'electron';
import {extname} from 'node:path';
import {serializeManifest} from '../../review/manifest.mjs';
import {readSelection,exportArchive,exportWork,zipName,atomicWrite,verifyInWorker} from './files.mjs';

const properties=['showOverwriteConfirmation','createDirectory'];

export function createDialogs(getActor,validator){
  // Native dialogs can take focus away from all BrowserWindows. Suppress
  // presentation explicitly so a click-through actor cannot cover the fields.
  // All dialogs run on the same serial queue as work changes.
  async function modal(show){
    const actor=getActor();
    actor?.hide();actor?.freeze(true);
    try{return await show();}
    finally{actor?.freeze(false);}
  }
  return {
    async select(owner){
      const {canceled,filePaths}=await modal(()=>dialog.showOpenDialog(owner,{
        title:'选择一个作品 ZIP 或 GLB，可为 GLB 同时选择 JSON 清单',
        properties:['openFile','multiSelections'],filters:[{name:'角色作品',extensions:['zip','glb','json']}]
      }));
      if(!canceled)return readSelection(filePaths);
    },
    async archive(owner,asset){
      const {canceled,filePath}=await modal(()=>dialog.showSaveDialog(owner,{
        title:'保存可直接导入的作品包',defaultPath:zipName(asset.work.title),
        filters:[{name:'Any2Cursor 作品',extensions:['zip']}],properties
      }));
      if(canceled)return;
      await exportArchive(validator,filePath,asset);
      return {message:'作品包已导出，可直接分享 ZIP。'};
    },
    async folder(owner,asset){
      const {canceled,filePaths}=await modal(()=>dialog.showOpenDialog(owner,{
        title:'选择导出位置，将新建作品文件夹',properties:['openDirectory','createDirectory']
      }));
      if(canceled)return;
      const folder=await exportWork(filePaths[0],asset);
      return {message:'作品已导出到 '+folder};
    },
    async draft(owner,bytes,json){
      const manifest=json!==undefined;
      const data=await verifyInWorker(validator,{bytes,json});
      const extension=manifest?'json':'glb';
      const {canceled,filePath}=await modal(()=>dialog.showSaveDialog(owner,{
        title:manifest?'保存草稿配置':'保存模型',defaultPath:manifest?'manifest.json':'model.glb',
        filters:[{name:manifest?'互动清单':'3D 模型',extensions:[extension]}],properties
      }));
      if(canceled)return {canceled};
      if(extname(filePath).toLowerCase()!=='.'+extension)throw new Error('请使用 .'+extension+' 扩展名。');
      await atomicWrite(filePath,manifest?serializeManifest(data.work):data.bytes);
      return {canceled:false};
    },
    async confirmRemoval(owner,title){
      const {response}=await modal(()=>dialog.showMessageBox(owner,{
        type:'question',buttons:['取消','移除'],defaultId:0,cancelId:0,noLink:true,
        message:'从作品库移除「'+title+'」？',
        detail:'本地修改会一并移除，原始文件会保留。如需备份，请先导出作品。'
      }));
      return response===1;
    }
  };
}

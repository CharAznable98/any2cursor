import {app,Menu,Tray,nativeImage,dialog,ipcMain,powerMonitor,screen} from 'electron';
import {join} from 'node:path';
import {bindWork} from '../../review/sdk.mjs';
import {createHost} from './host.mjs';
import {makeWindow,modelPayload,secureSession,trusted,createOverlay,registerOverlay} from './windows.mjs';
import {createStore} from './store.mjs';
import {checkPreferences,defaults} from './preferences.mjs';
import {fingerprint,verifyInWorker} from './files.mjs';
import {createDialogs} from './dialogs.mjs';

const validator=join(__dirname,'validator.cjs');
const mac=process.platform==='darwin';
app.setName('Any2Cursor');
if(process.platform==='win32')app.setAppUserModelId('studio.any2cursor.desktop');
let panel,editor,tray,asset,actor,store,host,quitting=false,exiting=false;
let initializing=true,warning='',prefs={...defaults},revision=0,editorRevision;
let tail=Promise.resolve();
const suspended=new Set();
const dialogs=createDialogs(()=>actor,validator);
const bound=(action)=>{void serial(action).catch(e=>{warning=userError(e);showPanel();notify();});};
function serial(action){
  const result=tail.then(()=>{if(!quitting)return action();});
  tail=result.catch(()=>{});
  return result;
}
function userError(e){
  if(e?.code==='ENOENT')return '找不到文件，请重新导入作品。';
  if(e?.syscall||e?.code&&typeof e.path!=='string')return '操作失败，请检查文件权限和可用空间。';
  return e?.message||'操作没有完成，请重新尝试。';
}
function snapshot(){
  return {
    work:asset?.work??null,id:asset?.id,names:asset?.durations.map(([k])=>k)??[],
    prefs,platform:process.platform,warning,canHide:!!tray,
    library:store.list(),current:asset?store.active:null,
    phase:!asset?(initializing?'loading':'empty'):suspended.size?'sleep':prefs.paused?'paused':actor?.valid?'active':'loading',
    ...host?.status(),
    screens:screen.getAllDisplays().map((d,i)=>({id:String(d.id),title:d.label||'显示器 '+(i+1)}))
  };
}
function notify(){
  if(!app.isReady()||quitting)return;
  if(panel&&!panel.isDestroyed()&&!panel.webContents.isLoadingMainFrame())
    panel.webContents.send('panel:update',snapshot());
}
function menuItems(){
  return [
    {label:'打开控制面板',click:showPanel},
    {label:'编辑互动…',enabled:!!asset,click:showEditor},
    {type:'separator'},
    {label:prefs.paused?'继续显示角色':'暂停桌面角色',enabled:!!asset,click:()=>bound(togglePause)},
    {label:'恢复系统光标',enabled:!!asset&&prefs.pointer!=='system',click:()=>bound(()=>saveSettings({pointer:'system'}))},
    {type:'separator'},
    {label:'退出 Any2Cursor',accelerator:mac?'Command+Q':undefined,click:()=>app.quit()}
  ];
}
function refreshMenus(){
  if(quitting)return;
  if(tray){
    tray.setContextMenu(Menu.buildFromTemplate(menuItems()));
    tray.setToolTip('Any2Cursor'+(asset?' · '+asset.work.title:'')+(prefs.paused?' · 已暂停':''));
  }
  if(mac)Menu.setApplicationMenu(Menu.buildFromTemplate([
    {label:'Any2Cursor',submenu:menuItems()},
    {label:'编辑',submenu:[{role:'undo'},{role:'redo'},{type:'separator'},{role:'cut'},{role:'copy'},
      {role:'paste'},{role:'selectAll'}]},
    {label:'窗口',submenu:[{role:'minimize'},{role:'close'}]}
  ]));
}
function setupTray(){
  try{
    const img=nativeImage.createFromPath(join(__dirname,'images',mac?'trayTemplate.png':'tray.png'));
    if(img.isEmpty())throw new Error();
    if(mac)img.setTemplateImage(true);
    tray=new Tray(img);
    if(!mac)tray.on('click',showPanel);
  }catch{warning='未能创建托盘图标。关闭控制面板会直接退出。';}
  refreshMenus();
}

function showPanel(){
  if(quitting||!app.isReady())return;
  if(panel&&!panel.isDestroyed()){
    if(panel.isMinimized())panel.restore();
    panel.show();panel.focus();return;
  }
  const win=panel=makeWindow('panel',{
    title:'Any2Cursor',width:968,height:704,minWidth:810,minHeight:610,useContentSize:true
  });
  win.once('ready-to-show',()=>{if(!quitting)win.show();});
  // Close the preview renderer and release its second copy of the GLB.
  // The tray and currently running overlay have independent lifetimes.
  win.on('close',()=>{if(!quitting&&!tray)app.quit();});
  win.on('closed',()=>{if(panel===win)panel=null;});
  win.webContents.on('render-process-gone',()=>{
    if(quitting)return;
    win.destroy();
    if(!tray)app.quit();
  });
  win.loadFile(join(__dirname,'panel.html')).catch(()=>{if(!quitting)app.quit();});
}
function showEditor(){
  if(quitting||!asset)return;
  if(editor&&!editor.isDestroyed()){
    if(editor.isMinimized())editor.restore();
    editor.show();editor.focus();return;
  }
  editorRevision=revision;
  const win=editor=makeWindow('editor',{
    title:'Any2Cursor · 作品编辑器',width:1220,height:900,minWidth:780,minHeight:600,useContentSize:true
  });
  win.on('closed',()=>{if(editor===win)editor=null;});
  win.once('ready-to-show',()=>{if(!quitting)win.show();});
  win.loadFile(join(__dirname,'editor.html')).catch(()=>{win.destroy();});
}

function fail(message){
  if(quitting)return;
  warning=message;prefs={...prefs,paused:true};
  void host.stop();
  actor?.close();actor=null;
  refreshMenus();notify();showPanel();
}
async function sync(reset=true){
  if(quitting||!asset||suspended.size||prefs.paused)await host.stop();
  else await host.configure(asset,prefs,actor,reset);
  if(prefs.paused){actor?.close();actor=null;}
  refreshMenus();notify();
}
async function inspect(data){
  const checked=await verifyInWorker(validator,data);
  return {...checked,id:fingerprint(checked.bytes)};
}

async function install(candidate,nextPrefs,{save=true,key=store.active}={}){
  async function commit(){
    const previous=store.active;
    if(save)await store.save(candidate,nextPrefs,key);
    if(quitting)return false;
    if(previous!==store.active||asset?.id!==candidate.id||JSON.stringify(asset?.work)!==JSON.stringify(candidate.work))
      revision++;
    asset=candidate;prefs=nextPrefs;
    if(save)warning='';
    return true;
  }
  if(nextPrefs.paused){
    if(await commit())await sync();
    return;
  }
  const replaced=candidate.id!==asset?.id||!actor?.valid;
  let fresh=actor;
  function preparing(busy){
    if(!replaced)return;
    actor?.freeze(busy);
    if(panel&&!panel.isDestroyed())panel.webContents.send('panel:busy',busy);
  }
  preparing(true);
  try{
    if(replaced)fresh=await createOverlay(candidate,nextPrefs,(broken,error)=>{
      if(actor===broken)fail(error.message);
    });
    if(quitting)return;
    if(!fresh?.valid)throw new Error('桌面角色无法显示。');
    if(!await commit())return;
    const old=actor;
    actor=fresh;
    if(old&&old!==fresh)old.close();
    if(!fresh.valid){
      fail('角色窗口在保存时意外关闭，请点击「继续显示」重试。');
      return;
    }
    await sync();
  }finally{
    if(actor!==fresh&&replaced)fresh?.close();
    preparing(false);
  }
}
async function saveSettings(patch){
  const next=checkPreferences(patch,prefs);
  if(!next.paused&&!actor?.valid)return install(asset,next);
  const reset=next.size!==prefs.size||next.screen!==prefs.screen||next.paused!==prefs.paused;
  await store.save(asset,next);
  prefs=next;warning='';
  await sync(reset);
}
async function togglePause(){
  if(asset)await saveSettings({paused:!prefs.paused});
}
async function setPosition(position){
  const work=bindWork({...asset.work,position},asset.durations.map(([k])=>k));
  await install({...asset,work},prefs);
}
async function importWork(data){
  const candidate=await inspect(data);
  await install(candidate,prefs,{key:null});
  if(!data.json&&!data.archive){
    showEditor();
    return {message:editorRevision===revision?'已载入模型，可以在编辑器里选择事件动画。':
      '已载入模型。请保存并关闭旧草稿，再次打开编辑器。'};
  }
  return {message:prefs.paused?'作品已载入，点「继续显示」启用。':'作品已载入。'};
}
async function chooseImport(){
  const data=await dialogs.select(panel);
  if(data)return importWork(data);
}
async function removeWork(key){
  const item=store.list().find(e=>e.key===key);
  if(!item)throw new Error('找不到该作品。');
  if(!await dialogs.confirmRemoval(panel,item.title))return;
  const wasCurrent=store.active===key;
  await store.remove(key);
  if(wasCurrent){
    await host.stop();
    actor?.close();actor=null;asset=null;revision++;warning='';
  }
  refreshMenus();notify();
  return {message:'已从作品库移除。'};
}

function registerIPC(){
  registerOverlay();
  const handle=(name,action)=>ipcMain.handle(name,async(e,...args)=>{
    if(!trusted(e,name.startsWith('panel:')?panel:editor)||quitting)return {error:'窗口已关闭。'};
    try{return await action(...args)??{};}
    catch(error){return {error:userError(error)};}
  });
  // Capture the editor session before queueing. A closing window's pending
  // submission must not inherit the permission of a newly opened editor.
  const fromEditor=action=>{
    const owner=editor,base=editorRevision;
    return serial(()=>{
      if(!owner||owner!==editor||owner.isDestroyed())throw new Error('编辑器已关闭。');
      return action(owner,base);
    });
  };
  handle('panel:snapshot',snapshot);
  handle('panel:model',()=>asset?modelPayload(asset):null);
  handle('panel:perform',(action,value)=>{
    if(action==='quit'){app.quit();return;}
    if(action==='hide'&&tray){panel.hide();return;}
    if(action==='editor'){
      showEditor();
      if(editor&&editorRevision!==revision)return {message:'请先保存草稿并关闭旧编辑器，再编辑当前作品。'};
      return;
    }
    const selected=store.active;
    return serial(async()=>{
      if(action==='import')return chooseImport();
      if(action==='drop')return importWork(value);
      if(action==='remove')return removeWork(value);
      if(action==='switch'){
        const candidate=await inspect(await store.read(value));
        await install(candidate,prefs,{key:value});
        return {message:'已切换到「'+candidate.work.title+'」。'};
      }
      if(!asset)throw new Error('请先导入作品。');
      if(selected!==store.active&&['export','folder','position'].includes(action))
        throw new Error('当前作品已切换，请重新操作。');
      if(action==='export')return dialogs.archive(panel,asset);
      if(action==='folder')return dialogs.folder(panel,asset);
      if(action==='pause')return togglePause();
      if(action==='settings')return saveSettings(value);
      if(action==='position')return setPosition(value);
      throw new Error('不支持这项操作。');
    });
  });
  handle('editor:load',()=>{
    if(!asset||editorRevision!==revision)throw new Error('请重新打开编辑器。');
    return {bytes:asset.bytes,work:asset.work};
  });
  handle('editor:open',()=>fromEditor(async owner=>{
    const data=await dialogs.select(owner);
    if(!data)return {canceled:true};
    const {bytes,work}=await inspect(data);
    return {bytes,work};
  }));
  // Saving an old draft is allowed even after the panel switched works.
  // Applying that draft to a different active work is guarded below.
  handle('editor:save',(bytes,json)=>fromEditor(owner=>dialogs.draft(owner,bytes,json)));
  handle('editor:apply',(bytes,json,imported)=>fromEditor(async(owner,base)=>{
    if(!asset||revision!==base)throw new Error('桌面作品已变更。请先导出当前编辑，再重新打开编辑器。');
    if(!(json instanceof Uint8Array))throw new Error('请提供作品清单。');
    const candidate=await inspect({bytes,json});
    if(owner!==editor||owner.isDestroyed())throw new Error('编辑器已关闭。');
    const newWork=imported===true||candidate.id!==asset.id;
    await install(candidate,prefs,{key:newWork?null:store.active});
    if(owner===editor)editorRevision=revision;
    return {paused:prefs.paused};
  }));
}

function lifecycle(){
  for(const [suspend,resume] of [['lock-screen','unlock-screen'],['suspend','resume'],
    ['user-did-resign-active','user-did-become-active']]){
    powerMonitor.on(suspend,()=>{
      suspended.add(suspend);
      void host.stop();notify();
    });
    powerMonitor.on(resume,()=>{
      suspended.delete(suspend);
      if(!suspended.size&&asset)bound(()=>sync());
    });
  }
  powerMonitor.on('shutdown',()=>{void host.stop();});
  let refresh;
  for(const event of ['display-added','display-removed','display-metrics-changed'])
    screen.on(event,()=>{
      clearTimeout(refresh);
      refresh=setTimeout(()=>{if(asset)bound(()=>sync());},150);
    });
  app.on('activate',showPanel);
  app.on('window-all-closed',()=>{if(!tray&&!quitting)app.quit();});
  app.on('before-quit',e=>{
    if(exiting)return;
    e.preventDefault();
    if(quitting)return;
    quitting=true;
    const stopped=host.stop();
    actor?.close();tray?.destroy();
    stopped.finally(()=>{exiting=true;app.quit();});
  });
}

async function start(){
  secureSession();
  store=createStore(join(app.getPath('userData'),'works'));
  host=createHost({notify,fail});
  registerIPC();lifecycle();
  if(!mac)Menu.setApplicationMenu(null);
  setupTray();showPanel();
  await serial(async()=>{
    try{
      const saved=await store.load();
      prefs=store.prefs;
      if(!saved)return;
      const candidate=await inspect(saved.data);
      try{await install(candidate,saved.prefs,{save:false});}
      catch(error){asset=candidate;fail(userError(error));}
    }catch{
      prefs=store.prefs;
      warning='上次作品无法加载，请重新导入或从作品库选择其他作品。';
    }finally{initializing=false;notify();}
  });
}

if(!app.requestSingleInstanceLock())app.quit();
else{
  app.on('second-instance',showPanel);
  app.whenReady().then(start).catch(e=>{
    dialog.showErrorBox('Any2Cursor 无法启动',userError(e));
    app.quit();
  });
}

import {app,BrowserWindow,ipcMain,session} from 'electron';
import {join,relative,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import {overlayBox} from './runtime.mjs';

const actors=new Map();
export function secureSession(){
  session.defaultSession.setPermissionRequestHandler((_wc,_name,reply)=>reply(false));
  session.defaultSession.setPermissionCheckHandler(()=>false);
  session.defaultSession.webRequest.onBeforeRequest((request,reply)=>{
    let allow=false;
    try{
      const url=new URL(request.url);
      if(url.protocol==='file:'&&!url.host){
        const path=relative(__dirname,fileURLToPath(url));
        allow=!path.startsWith('..')&&!isAbsolute(path);
      }else allow=['blob:','data:','devtools:'].includes(url.protocol);
    }catch{}
    reply({cancel:!allow});
  });
  app.on('web-contents-created',(_event,wc)=>{
    wc.setWindowOpenHandler(()=>({action:'deny'}));
    wc.on('will-navigate',e=>e.preventDefault());
    wc.on('will-attach-webview',e=>e.preventDefault());
  });
}

export function makeWindow(kind,options){
  const window=new BrowserWindow({
    show:false,backgroundColor:'#fbfbf8',icon:join(__dirname,'images/icon.png'),
    autoHideMenuBar:true,...options,
    webPreferences:{
      preload:join(__dirname,kind+'-preload.cjs'),sandbox:true,nodeIntegration:false,
      contextIsolation:true,webSecurity:true,spellcheck:false,webviewTag:false,
      devTools:!app.isPackaged,backgroundThrottling:kind!=='overlay'
    }
  });
  if(process.platform!=='darwin')window.setMenu(null);
  return window;
}

export function modelPayload(asset){
  return {id:asset.id,bytes:asset.bytes,names:asset.durations.map(([key])=>key),idle:asset.work.events.idle};
}

export function trusted(event,window){
  return window&&!window.isDestroyed()&&event.sender===window.webContents&&
    event.senderFrame===window.webContents.mainFrame;
}

function actorFor(e){
  const item=actors.get(e.sender.id);
  if(!item||!trusted(e,item.window))throw new Error('无效的角色窗口。');
  return item;
}
export function registerOverlay(){
  ipcMain.handle('overlay:load',e=>actorFor(e).model());
  ipcMain.on('overlay:ready',e=>{if(actors.has(e.sender.id))actorFor(e).ready();});
  ipcMain.on('overlay:failed',e=>{if(actors.has(e.sender.id))actorFor(e).failed();});
}

export async function createOverlay(asset,prefs,onFailure){
  const side=Math.ceil(prefs.size*1.64/2)*2;
  const window=makeWindow('overlay',{
    width:side,height:side,transparent:true,backgroundColor:'#00000000',
    // X11 only manages stacking for focusable windows. Both release hosts
    // use native non-focusable windows. All hosts use showInactive.
    frame:false,focusable:__A2C_X11_TEST__&&process.platform==='linux',resizable:false,skipTaskbar:true,hasShadow:false,
    alwaysOnTop:true,fullscreenable:false,minimizable:false,maximizable:false,
    roundedCorners:false,enableLargerThanScreen:true,acceptFirstMouse:false
  });
  const id=window.webContents.id;
  let alive=true,loaded=false,shown=false,frozen=false;
  let lastBox,offset,previous,previousFps,previousYaw,previousMirror;
  function send(data){if(alive&&!window.isDestroyed())window.webContents.send('overlay:update',data);}
  function hide(){
    if(!alive||window.isDestroyed())return;
    window.hide();shown=false;previous=null;
    send({visible:false});
  }
  function close(){
    alive=false;actors.delete(id);
    if(!window.isDestroyed())window.destroy();
  }
  const actor={
    hide,close,
    freeze(value){frozen=value;send({visible:shown&&!value});},
    get valid(){return alive&&!window.isDestroyed();},
    present(frame,displays,settings,now){
      if(!this.valid||frozen)return;
      const box=overlayBox(frame,displays,settings.size);
      if(!box)return;
      // Leave the application's own controls unobstructed. The session still
      // advances and the actor reappears on focus change or leaving the panel.
      const own=BrowserWindow.getFocusedWindow();
      if(own&&own!==window&&own.isVisible()){
        const b=own.getBounds();
        const x=box.x+box.dx+box.width/2,y=box.y+box.dy+box.height/2,r=settings.size/2;
        if(x+r>b.x&&x-r<b.x+b.width&&y+r>b.y&&y-r<b.y+b.height){
          if(shown)hide();
          return;
        }
      }
      const update={};
      if(!lastBox||lastBox.width!==box.width||lastBox.x!==box.x||lastBox.y!==box.y){
        const {x,y,width,height}=box;
        if(!lastBox||lastBox.width!==width)window.setBounds({x,y,width,height},false);
        else window.setPosition(x,y,false);
        // AppKit may constrain a borderless window at the menu bar.
        const actual=process.platform==='darwin'?window.getBounds():box;
        offset=[x-actual.x,y-actual.y];
      }
      const dx=box.dx+offset[0],dy=box.dy+offset[1];
      if(!lastBox||lastBox.dx!==dx||lastBox.dy!==dy)update.position=[dx,dy];
      lastBox={...box,dx,dy};
      const play=frame.playback;
      if(frame.yaw!==previousYaw||previousMirror!==!!play.mirrorX){
        previousYaw=frame.yaw;previousMirror=!!play.mirrorX;
        update.orientation=[previousYaw,previousMirror];
      }
      if(!previous||previous.startedMs!==play.startedMs||previous.clip!==play.clip||previous.loop!==play.loop){
        previous=play;
        update.play={clip:play.clip,loop:play.loop,elapsed:Math.max(0,now-play.startedMs)};
      }
      if(previousFps!==settings.fps){update.fps=settings.fps;previousFps=settings.fps;}
      if(!shown)update.visible=true;
      if(Object.keys(update).length)send(update);
      if(!shown){
        window.showInactive();
        window.moveTop();
        shown=true;
      }
    }
  };
  try{
    window.setIgnoreMouseEvents(true);
    window.setAlwaysOnTop(true,'screen-saver');
    if(process.platform==='darwin')window.setVisibleOnAllWorkspaces(true,
      {visibleOnFullScreen:true,skipTransformProcessType:true});
    await new Promise((resolve,reject)=>{
      function failed(reason){
        if(!alive)return;
        const error=new Error(reason==='timeout'?'角色渲染超时，请关闭其他 3D 程序后重试。':
          '角色渲染中断，请确认显卡支持 WebGL 2 或更换模型。');
        clearTimeout(timer);close();
        if(!loaded)reject(error);else onFailure(actor,error);
      }
      const timer=setTimeout(()=>failed('timeout'),35000);
      actors.set(id,{window,model:()=>({...modelPayload(asset),fps:prefs.fps}),
        failed,ready:()=>{clearTimeout(timer);loaded=true;resolve();}});
      window.webContents.once('render-process-gone',failed);
      window.once('closed',failed);
      window.loadFile(join(__dirname,'overlay.html')).catch(failed);
    });
    hide();
    return actor;
  }catch(e){close();throw e;}
}

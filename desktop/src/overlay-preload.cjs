const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('a2cOverlay',{
  load:()=>ipcRenderer.invoke('overlay:load'),
  ready:()=>ipcRenderer.send('overlay:ready'),
  failed:()=>ipcRenderer.send('overlay:failed'),
  subscribe:fn=>ipcRenderer.on('overlay:update',(_event,change)=>fn(change))
});

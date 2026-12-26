const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('a2cEditor',{
  load:()=>ipcRenderer.invoke('editor:load'),
  open:()=>ipcRenderer.invoke('editor:open'),
  save:(bytes,json)=>ipcRenderer.invoke('editor:save',bytes,json),
  apply:(bytes,json,imported)=>ipcRenderer.invoke('editor:apply',bytes,json,imported)
});

const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('a2cPanel',{
  snapshot:()=>ipcRenderer.invoke('panel:snapshot'),
  model:()=>ipcRenderer.invoke('panel:model'),
  perform:(action,value)=>ipcRenderer.invoke('panel:perform',action,value),
  busy:fn=>ipcRenderer.on('panel:busy',(_event,value)=>fn(value)),
  subscribe:fn=>ipcRenderer.on('panel:update',(_event,state)=>fn(state))
});

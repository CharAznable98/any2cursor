// One local script shares Three, the GLB loader and the rules engine across
// all three views. Lazy entries initialize only their own document. This
// also avoids cross-file ES module fetches under file:// origin policies.
if(window!==window.top){
  window.a2cEditor=Object.fromEntries(['load','apply','open','save'].map(key=>[key,
    async(...args)=>structuredClone(await parent.a2cEditor[key](...args))]));
  void import('../../review/ui.mjs');
}else if(document.getElementById('workspace')){
  void import('./panel.mjs');
}else{
  void import('./overlay.mjs');
}

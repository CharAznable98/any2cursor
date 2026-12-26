import {readWorkFiles} from '../../review/files.mjs';

export function chooseWork(){
  // Start the file picker in the original user gesture. Both system views
  // supply bounded File readers, never paths or a general filesystem handle.
  return new Promise((resolve,reject)=>{
    const input=document.createElement('input');
    input.type='file';input.multiple=true;input.accept='.glb,.json,.zip';input.hidden=true;
    function done(){
      const files=Array.from(input.files);
      input.remove();
      if(files.length)readWorkFiles(files).then(resolve,reject);
      else resolve(null);
    }
    input.onchange=input.oncancel=done;
    document.body.append(input);input.click();
  });
}
export function confirmRemoval(title){
  const dialog=document.getElementById('confirm');
  document.getElementById('question').textContent='从作品库移除「'+title+'」及本地修改？原始文件会保留。';
  return new Promise(resolve=>{
    dialog.returnValue='cancel';
    dialog.onclose=()=>resolve(dialog.returnValue==='yes');
    dialog.showModal();
  });
}
export function validate(data,pack=false){
  return new Promise((resolve,reject)=>{
    // A blob URL also works in a file:// WebView, where cross-file Worker
    // requests may be denied by the system origin policy.
    const url=URL.createObjectURL(new Blob([__WORKER_SOURCE__],{type:'text/javascript'}));
    const worker=new Worker(url);
    function done({error,result}){
      clearTimeout(timer);
      worker.terminate();URL.revokeObjectURL(url);
      if(error)reject(new Error(error));else resolve(result);
    }
    const timer=setTimeout(()=>done({error:'作品处理超时，请精简素材后再试。'}),20000);
    worker.onerror=e=>{console.error("Worker",e.message,e.lineno,e.colno);done({error:'无法运行作品校验。'});};
    worker.onmessage=event=>done(event.data);
    worker.postMessage({data,pack});
  });
}

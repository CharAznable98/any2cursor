// Only bundled top-level documents have a native message channel. Values
// travel as data, never as JavaScript supplied by a work.
export function connect(receive){
  const edge=window.chrome?.webview;
  if(edge){
    edge.addEventListener('message',event=>receive(event.data));
    return text=>edge.postMessage(text);
  }
  const apple=window.webkit?.messageHandlers?.a2c;
  if(!apple)throw new Error('请通过 Any2Cursor 打开。');
  window.a2cReceive=receive;
  return text=>apple.postMessage(text);
}

const encoder=new TextEncoder();
export const binary=value=>typeof value==='string'?encoder.encode(value):value;
export function sendBytes(send,prefix,bytes){
  for(let i=0;i<bytes.length;i+=98304){
    const chunk=bytes.subarray(i,i+98304);
    let text='';
    for(let n=0;n<chunk.length;n+=8192)text+=String.fromCharCode(...chunk.subarray(n,n+8192));
    send(prefix+btoa(text));
  }
}
export function decode(text){
  const str=atob(text);
  const bytes=new Uint8Array(str.length);
  for(let i=0;i<bytes.length;i++)bytes[i]=str.charCodeAt(i);
  return bytes;
}
export async function fingerprint(value){
  const hash=await crypto.subtle.digest('SHA-256',binary(value));
  return Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('');
}

export function filePort(send){
  let ticket=0;
  const calls=new Map();
  function request(command,file,limit=0){
    return new Promise((resolve,reject)=>{
      const id=++ticket;
      calls.set(id,{resolve,reject,limit,parts:[],total:0});
      send(command+' '+id+' '+file);
    });
  }
  function receive(message){
    const [_,id,status,payload]=message.split(' ');
    const call=calls.get(+id);
    if(!call)return;
    if(status==='part'){
      const chunk=decode(payload);
      call.total+=chunk.length;
      if(call.total<=call.limit){call.parts.push(chunk);return;}
    }
    calls.delete(+id);
    if(status==='missing')call.reject(Object.assign(new Error('找不到本地文件。'),{code:'ENOENT'}));
    else if(status==='cancel')call.resolve({canceled:true});
    else if(status!=='ok')call.reject(new Error('文件操作失败，请检查文件大小、访问权限和可用空间。'));
    else if(call.limit){
      const bytes=new Uint8Array(call.total);
      let at=0;
      for(const chunk of call.parts){bytes.set(chunk,at);at+=chunk.length;}
      call.resolve(bytes);
    }else call.resolve({canceled:false});
  }
  function upload(command,file,data,extra){
    send('begin');
    sendBytes(send,'append ',binary(data));
    if(extra)sendBytes(send,'append ',extra);
    return request(command,file);
  }
  return {
    receive,
    exportFile:(kind,data,extra)=>upload('export',kind,data,extra),
    storage:{
      fingerprint,randomUUID:()=>crypto.randomUUID(),
      boundedRead:(file,limit)=>request('read',file,limit),
      backup:(_,copy)=>request('backup',copy),
      atomicWrite:(file,data)=>upload('write',file,data),
      removeFile:file=>request('delete',file)
    }
  };
}

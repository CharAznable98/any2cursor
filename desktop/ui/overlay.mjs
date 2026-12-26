import {createFigure} from './figure.mjs';
import {connect,decode} from '../src/bridge.mjs';
import {createHost} from '../src/host.mjs';

const stage=document.querySelector('main');
const send=connect(message=>{
  try{receive(message);}
  catch{fail();}
});
const host=createHost({send,stage});
let pending,live;

function discard(){
  pending?.figure?.destroy();pending?.canvas?.remove();pending=null;
}
function fail(){
  discard();host.stop();live?.remove();live=null;
  send('fault');
}
async function prepare(config){
  const item=pending;
  if(!item||item.id!==config.id||item.at!==item.bytes.length)throw new Error('模型传输中断。');
  try{
    const canvas=item.canvas=document.createElement('canvas');
    canvas.style.visibility='hidden';stage.append(canvas);
    item.figure=createFigure(canvas,{fail,externalClock:true});
    await item.figure.load({...config,bytes:item.bytes});
    if(item===pending)send('prepared '+item.id);
  }catch{
    if(item===pending){discard();send('rejected '+item.id);}
  }
}
function receive(message){
  const pos=message.indexOf(' '),op=pos<0?message:message.slice(0,pos),data=message.slice(pos+1);
  switch(op){
    case 'screens':host.screens(data);break;
    case 'begin':{
      discard();
      const [id,n]=data.split(' ').map(Number);
      if(!Number.isInteger(n)||n<=0||n>32*1024*1024)throw new Error();
      pending={id,at:0,bytes:new Uint8Array(n)};break;
    }
    case 'part':{
      const bytes=decode(data);
      pending.bytes.set(bytes,pending.at);pending.at+=bytes.length;break;
    }
    case 'prepare':void prepare(JSON.parse(data)).catch(fail);break;
    case 'discard':if(+data===pending?.id)discard();break;
    case 'use':{
      const model=JSON.parse(data);
      if(model.id!==null){
        if(pending?.id!==model.id||!pending.figure)throw new Error();
        host.use(pending.figure,model);
        live?.remove();live=pending.canvas;live.style.visibility='';pending=null;
      }else host.use(null,model);
      break;
    }
    case 'prefs':host.prefs(JSON.parse(data));break;
    case 'tick':host.tick(data,performance.now());send('drawn');break;
    case 'rebase':host.rebase();break;
    case 'stop':discard();host.stop();live?.remove();live=null;break;
  }
}
send('ready');

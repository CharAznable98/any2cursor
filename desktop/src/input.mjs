import {spawn,spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {StringDecoder} from 'node:string_decoder';

const types=new Set(['motion','leftDown','leftUp','rightDown','rightUp','middleDown','middleUp','wheel']);
const macEvents={1:'leftDown',2:'leftUp',3:'rightDown',4:'rightUp',5:'motion',6:'motion',7:'motion',
  22:'wheel',25:'middleDown',26:'middleUp',27:'motion'};
const commands={amber:'A',crosshair:'X',system:'S'};

function checked(type,x,y,buttons,wheelY,stamp){
  if(!types.has(type)||!Number.isFinite(x)||!Number.isFinite(y)||!Number.isFinite(wheelY)||
    !Number.isFinite(stamp)||!Number.isInteger(buttons)||buttons<0||buttons>7)return null;
  return {type,x,y,buttons,wheelY,stamp};
}
export function decodeLine(line){
  if(['ready','reset','blocked','styled','system'].includes(line))return {type:line};
  const fields=line.split(' ');
  return fields.length===6?checked(fields[0],...fields.slice(1).map(Number)):null;
}
export function decodeMac(buffer,send){
  if(buffer.length%48||buffer.length>512*48){send({type:'reset'});return;}
  for(let i=0;i<buffer.length;i+=48){
    const type=buffer.readDoubleLE(i);
    if(!type){send({type:'reset'});continue;}
    const event=checked(macEvents[type],buffer.readDoubleLE(i+8),buffer.readDoubleLE(i+16),
      buffer.readDoubleLE(i+24),buffer.readDoubleLE(i+32),buffer.readDoubleLE(i+40));
    if(event)send(event);
  }
}

function windows(file,send,childCommand){
  const child=childCommand?spawn(childCommand[0],childCommand.slice(1),{stdio:['pipe','pipe','inherit']}):
    spawn(file,[],{stdio:['pipe','pipe','ignore'],windowsHide:true});
  let closed=false,ready=false,requested='system',mayHaveCursor=false;
  const heartbeat=setInterval(()=>write('P'),600);
  const startup=setTimeout(()=>{if(!ready)send({type:'limited'});},3500);
  function write(cmd){
    if(!closed&&child.stdin.writable&&!child.stdin.writableNeedDrain)child.stdin.write(cmd);
  }
  function style(name){
    requested=name;
    if(name!=='system')mayHaveCursor=true;
    if(ready)write(commands[name]);
  }
  function onFail(){
    clearInterval(heartbeat);clearTimeout(startup);
    if(closed)return;
    closed=true;
    // A normal exit restores the saved handles itself. Recover the configured
    // scheme if the helper crashed while owning standard system cursor slots.
    if(!childCommand&&mayHaveCursor&&child.exitCode!==0)
      spawnSync(file,['--restore'],{windowsHide:true,timeout:2500,stdio:'ignore'});
    send({type:'limited'});
  }
  child.once('error',onFail);
  child.once('exit',onFail);
  child.stdin.on('error',()=>{}); // The helper checks EOF and missed heartbeats.
  const decoder=new StringDecoder('ascii');
  let pending='';
  child.stdout.on('data',chunk=>{
    if(closed)return;
    const lines=(pending+decoder.write(chunk)).split('\n');
    pending=lines.pop();
    if(pending.length>200)pending='';
    for(const line of lines){
      const event=decodeLine(line);
      if(!event)continue;
      if(event.type==='ready'){ready=true;clearTimeout(startup);style(requested);}
      if(event.type==='system'||event.type==='blocked')mayHaveCursor=false;
      send(event);
    }
  });
  return {
    style,drain(){},
    stop(){
      clearInterval(heartbeat);clearTimeout(startup);
      if(!closed&&child.stdin.writable)child.stdin.end('Q');
      closed=true;
      return new Promise(resolve=>{
        if(child.exitCode!==null||child.signalCode||!child.pid){resolve();return;}
        const timer=setTimeout(resolve,1200);
        child.once('exit',()=>{clearTimeout(timer);resolve();});
      });
    }
  };
}

function apple(file,folder,send){
  const addon=require(file);
  if(!addon.start())throw new Error('NSEvent monitor unavailable');
  let active=false;
  send({type:'ready'});
  return {
    style(name){
      if(name==='system'){
        addon.style();active=false;send({type:'system'});return;
      }
      const bitmap=readFileSync(join(folder,name+'.png'));
      active=addon.style(bitmap);
      send({type:active?'styled':'blocked'});
    },
    drain(){
      decodeMac(addon.drain(),send);
      if(active&&!addon.hidden()){active=false;send({type:'blocked'});}
    },
    stop(){addon.stop();}
  };
}

export function openInput(folder,images,send,testCommand){
  if(process.platform==='win32')return windows(join(folder,'A2CMouse.exe'),send);
  if(process.platform==='darwin')return apple(join(folder,'A2CMouse.node'),images,send);
  if(process.platform==='linux'&&testCommand)return windows(null,send,testCommand);
  throw new Error('Unsupported global input platform');
}

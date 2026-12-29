// Platform-neutral bridge. The native host owns event collection, overlay windows
// and cursor ownership. This module only converts coordinates and selects frames.
import {followDistance} from './behavior.mjs';
import {requireRule} from './work.mjs';
const finite=Number.isFinite;
const validPoint=p=>finite(p?.x)&&finite(p?.y);
function validDisplay(d){
  return typeof d?.id==='string'&&d.id.length>0&&finite(d.width)&&finite(d.height)&&d.width>0&&d.height>0;
}
const same=(a,b)=>a?.id===b.id&&a.width===b.width&&a.height===b.height;
const point=p=>({x:p.x,y:p.y});
export function initialPoint(position,home,pointer,radius){
  if(position.mode!=='follow')return point(pointer);
  const dir=pointer.x>home.width/2?-1:1;
  const inside=(v,side)=>side<2*radius?side/2:Math.max(radius,Math.min(side-radius,v));
  return {x:inside(pointer.x+followDistance(position,2*radius)*dir,home.width),y:inside(pointer.y,home.height)};
}
const display=d=>({id:d.id,width:d.width,height:d.height});
const assertInput=(ok,path)=>requireRule(ok,'INPUT',path,'请检查输入坐标、屏幕、时间或事件顺序。');
export function windowsPoint(p,origin,scale){
  assertInput(validPoint(p)&&validPoint(origin)&&finite(scale)&&scale>0,'/scale');
  return {x:(p.x-origin.x)/scale,y:(p.y-origin.y)/scale};
}
export function macPoint(p,minX,maxY){
  assertInput(validPoint(p)&&finite(minX)&&finite(maxY),'/screen');
  return {x:p.x-minX,y:maxY-p.y};
}
const system=new Set(['busy','volume','volumeInit','typing']);
const rawTypes=new Set([...system,'wheelX','motion','wheel','leftDown','leftUp','rightDown','rightUp','middleDown','middleUp','cancel']);

export function makeSession(player,position,home,radius,startMs,origin){
  assertInput(validDisplay(home),'/display');
  assertInput(finite(radius)&&radius>0,'/radius');
  let screen=display(home),pointerScreen=null,pointer=null;
  let seq=-1,clock=startMs,lastFrame=startMs,yaw=player.initialYaw;
  const initial=()=>position.mode==='fixed'
    ?{x:screen.width*position.x,y:screen.height*position.y}
    :{x:screen.width/2,y:screen.height/2};
  assertInput(origin===undefined||validPoint(origin),'/origin');
  let center=origin&&position.mode!=='fixed'?point(origin):initial();
  const time=at=>assertInput(finite(at)&&at>=clock,'/atMs');
  let anchors;
  const target=()=>position.mode!=='attach'&&same(pointerScreen,screen)?{center,radius,anchors}:null;
  function reset(at){
    time(at);
    player.input('cancel',at);
    yaw=player.initialYaw;
    anchors=undefined;pointer=pointerScreen=null;
    lastFrame=clock=at;
  }
  function accept(e){
    time(e?.atMs);
    assertInput(Number.isSafeInteger(e.seq)&&e.seq>seq,'/seq');
    assertInput(rawTypes.has(e.type),'/type');
    if(system.has(e.type)){
      assertInput(e.type==='typing'||finite(e.value),'/value');
      seq=e.seq;clock=e.atMs;
      player.input(e.type,clock,{value:e.value});
      return;
    }
    assertInput(validDisplay(e.display),'/display');
    assertInput(validPoint(e.point),'/point');
    assertInput(e.type!=='wheelX'||finite(e.wheelX),'/wheelX');
    assertInput(e.type!=='wheel'||finite(e.wheelY),'/wheelY');
    assertInput(e.buttons===undefined||Number.isSafeInteger(e.buttons)&&e.buttons>=0,'/buttons');
    seq=e.seq;
    if(e.type==='cancel'){reset(e.atMs);return;}
    const crossed=pointerScreen&&!same(pointerScreen,e.display);
    if(crossed){player.rebase(e.atMs);anchors=undefined;}
    pointerScreen=display(e.display);
    pointer=point(e.point);
    if(position.mode!=='fixed'&&!same(screen,pointerScreen)){
      screen=pointerScreen;
      center=position.clearance&&player.trailYaw===undefined?initialPoint(position,screen,pointer,radius):point(pointer);
      lastFrame=e.atMs;yaw=player.initialYaw;
    }else if(position.mode==='fixed'&&screen.id===pointerScreen.id&&!same(screen,pointerScreen)){
      screen=pointerScreen;center=initial();
    }
    clock=e.atMs;
    player.input(e.type,clock,{point:pointer,buttons:e.buttons,wheelX:e.wheelX,wheelY:e.wheelY,target:target()});
  }
  function frame(at,nodes,prop=null){
    time(at);
    if(nodes!==undefined)anchors=structuredClone(nodes);
    const elapsed=at-lastFrame;
    if(pointer)center=player.travel(at,center,pointer,screen,elapsed,2*radius);
    lastFrame=clock=at;
    const playback=player.tick(at,{point:pointer??undefined,target:target(),prop});
    yaw=player.turn(yaw,playback,center,same(pointerScreen,screen)?pointer:null,elapsed);
    return {display:display(screen),center:point(center),playback:{...playback},yaw};
  }
  function relocate(d,at){
    time(at);assertInput(validDisplay(d),'/display');
    player.rebase(at);
    screen=display(d);center=initial();yaw=player.initialYaw;
    anchors=undefined;pointer=pointerScreen=null;
    lastFrame=clock=at;
  }
  return {accept,frame,inspect:player.inspect,reset,relocate};
}

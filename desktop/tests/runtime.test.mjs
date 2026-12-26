import {test} from 'node:test';
import assert from 'node:assert/strict';
import {work} from './fixture.mjs';
import {createRuntime,overlayBox,initialPoint} from '../src/runtime.mjs';
import {decodeLine} from '../src/input.mjs';

import {displayAdapter} from '../src/displays.mjs';

const screen=displayAdapter([
  {id:8,x:0,y:0,width:1280,height:960,scale:1},
  {id:9,x:-1920,y:-200,width:1920,height:1280,scale:2}
]);
screen.setCursor({x:640,y:480});
const screens=screen.getAllDisplays();
const prefs={size:136,screen:'auto'};
function runtime(position=work.position,p=prefs,adapter=screen){
  const animations=[...Object.values(work.events),...work.rules.map(rule=>rule.clip)];
  return createRuntime(adapter,{work:{...work,position},durations:animations.map(clip=>[clip,clip==='fall'?2200:650])},p,1000);
}
function send(host,stamp,type='motion',x=640,y=480,buttons=0){
  host.push({type,x,y,buttons,wheelY:0,stamp});
  return host.frame(stamp);
}

test('initial placement respects authored distance and screen edges',()=>{
  assert.deepEqual(initialPoint(work.position,{width:800,height:600},{x:780,y:0},68),{x:718,y:68});
  assert.deepEqual(runtime().frame(1000).center,{x:702,y:480});
});
test('only trailing whole-pixel motion can be sampled again at presentation time',()=>{
  let x=640;
  const r=runtime(work.position,prefs,{...screen,getCursorScreenPoint:()=>({x,y:480})});
  const motion={type:'motion',stamp:17,x:639,y:480,buttons:0};
  r.push(motion);
  x=635;r.poll(1017,false);
  assert.equal(r.frame(1017).center.x,697);
  assert.equal(motion.x,639);
  r.push({...motion,stamp:29,x:632.5});
  x=632;r.poll(1031,false);
  assert.equal(r.frame(1031).center.x,694.5);
  r.push({...motion,type:'rightDown',stamp:43,x:630,buttons:2});
  x=610;r.poll(1048,false);
  const f=r.frame(1048);
  assert.equal(f.center.x,692);
  assert.equal(f.playback.clip,'wave');
  assert.equal(r.inspect().metrics.x,630);
  r.poll(1056,false);
  assert.equal(r.frame(1056).center.x,692);
  r.poll(1110,true);
  assert.equal(r.frame(1110).center.x,672);
});
test('negative-origin mixed DPI display and attachment stay on exact cursor hotspot',()=>{
  const r=runtime({mode:'attach'});
  const f=send(r,1015,'motion',-1880,-180);
  assert.deepEqual(f.center,{x:20,y:10});
  assert.equal(f.display.id,'9');
  const b=overlayBox(f,screens,136);
  assert.deepEqual(b,{x:-1920,y:-200,width:224,height:224,dx:-92,dy:-102});
  const [x,y,w,h]=screen.physicalBox('9',b);
  assert.equal(x+2*b.dx+w/2,-1880);
  assert.equal(y+2*b.dy+h/2,-180);
  assert.equal(overlayBox(f,[screens[0]],136),null);
});
test('high DPI motion advances one device pixel at a time without rounding away fine steps',()=>{
  for(const scale of [1,1.25,1.5,1.75,2]){
    const d=displayAdapter([{id:9,x:-1920,y:-200,width:1920,height:1280,scale}]);
    d.setCursor({x:-990,y:540});
    const r=runtime({mode:'attach'},prefs,d);
    for(let i=0;i<60;i++){
      const f=send(r,1100+i,'motion',-990+i,540-i);
      const b=overlayBox(f,d.getAllDisplays(),136);
      const [x,y,w,h]=d.physicalBox('9',b);
      assert.equal(Math.round(x+b.dx*scale+w/2),-990+i);
      assert.equal(Math.round(y+b.dy*scale+h/2),540-i);
    }
  }
});
test('fractional stationary coordinates never synthesize extra motion in fallback mode',()=>{
  const d=displayAdapter([{id:9,x:0,y:0,width:1600,height:900,scale:1}]);
  d.setCursor({x:500.5,y:400.5});
  const r=runtime(work.position,prefs,d);
  r.poll(1420,true);r.frame(1420);
  assert.equal(r.inspect().metrics.idleMs,420);
});
test('fixed mode can pin to a second screen and fall back if unplugged',()=>{
  const fixed={mode:'fixed',x:.25,y:.5};
  const r=runtime(fixed,{...prefs,screen:'9'});
  assert.equal(r.frame(1005).display.id,'9');
  assert.deepEqual(send(r,1015,'motion',837,127).center,{x:240,y:320});
  assert.equal(runtime(fixed,{...prefs,screen:'404'}).frame(1005).display.id,'8');
});
test('high rate motion is bounded without losing mouse button edges',()=>{
  const r=runtime();
  for(let i=0;i<1200;i++)r.push({type:'motion',stamp:i/20,x:650+i/20,y:490,buttons:0});
  r.push({type:'leftDown',stamp:60,x:710,y:490,buttons:1});
  r.push({type:'leftUp',stamp:80,x:710,y:490,buttons:0});
  r.frame(1100);
  assert.equal(r.frame(1410).playback.clip,'pat');
});
test('both click gestures and right down trigger the configured actions',()=>{
  const r=runtime();
  send(r,1100,'leftDown',640,480,1);
  send(r,1140,'leftUp');
  send(r,1190,'leftDown',640,480,1);
  assert.equal(send(r,1210,'leftUp').playback.clip,'lucky');
  assert.equal(send(r,2010,'rightDown',640,480,2).playback.clip,'wave');
});
test('cancelled input cannot finish an old press',()=>{
  const r=runtime();
  send(r,1100,'leftDown',640,480,1);
  r.push({type:'reset'});send(r,1130,'leftUp');
  assert.equal(r.frame(1480).playback.clip,'idle');
});
test('default 720-degree gesture stays tied to visible character in follow mode',()=>{
  const r=runtime();
  const initial=r.frame(1000).center;
  let clip;
  for(let i=0;i<=127;i++){
    const a=i*Math.PI/30;
    const frame=send(r,1300+i*12,'motion',initial.x+60*Math.cos(a),initial.y+60*Math.sin(a));
    assert.deepEqual(frame.center,initial);
    clip=frame.playback.clip;
    if(i<=112)assert.notEqual(clip,'dizzy');
  }
  assert.equal(clip,'dizzy');
});
test('protocol checks reject garbage and preserve horizontal scroll',()=>{
  assert.deepEqual(decodeLine('wheel -127 228 4 0 88'),{type:'wheel',x:-127,y:228,buttons:4,wheelY:0,stamp:88});
  for(const line of ['motion -1 1 8 0 5','motion NaN 20 0 0 30','key 0 1 0 0 5','bogus','motion 1 2'])
    assert.equal(decodeLine(line),null);
  assert.deepEqual(decodeLine('ready'),{type:'ready'});
});
test('AppKit batch preserves fractional points and maps only monitored events',()=>{
  const samples=['5 -44.5 125.5 0 0 892.5','22 11 13 1 -0.3 893','25 12 15 5 0 895','10 0 0 0 0 900']
    .map(decodeLine).filter(Boolean);
  assert.equal(samples.length,3);
  assert.equal(samples[0].x,-44.5);
  assert.equal(samples[1].wheelY,-.3);
  assert.equal(samples[2].type,'middleDown');
  assert.deepEqual(decodeLine('reset'),{type:'reset'});
});

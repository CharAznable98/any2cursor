import test from 'node:test';
import assert from 'node:assert/strict';
import {createPlayer,step} from './behavior.mjs';
import {createOrbitTracker} from './orbit.mjs';
import {readFileSync} from 'node:fs';
import Ajv from 'ajv/dist/2020.js';
import {checkWork} from './contract.mjs';

const tau=2*Math.PI, center={x:360,y:210},target={center,radius:80};
const bindings={idle:'rest',move:'walk',stop:'halt',fastOrbit:'dizzy',leftDown:'jump'};
const orbitWindowMs=1200;
const player=(overrides={})=>createPlayer({events:{...bindings,...overrides},recognition:{orbit:{degrees:360,withinMs:orbitWindowMs}}},
  new Map([['rest',500],['walk',400],['halt',320],['dizzy',2100],['jump',200],['dance',650]]));
const point=(turn,r=80,c=center)=>({x:c.x+r*Math.cos(tau*turn),y:c.y+r*Math.sin(tau*turn)});
function path(p,{start=0,duration=900,steps=48,turns=1,at=f=>point(turns*f),targetAt=()=>target,buttons=0}={}){
  for(let i=0;i<=steps;i++){
    const f=i/steps;
    p.input('motion',start+f*duration,{point:at(f),target:targetAt(f),buttons});
  }
}
for(const direction of [-1,1])test('one net revolution crosses the angle seam, direction '+direction,()=>{
  const p=player();
  path(p,{at:f=>point(.47+direction*f)});
  assert.deepEqual(p.tick(900),{event:'fastOrbit',clip:'dizzy',loop:false,startedMs:900});
  assert.equal(p.tick(1020).event,'fastOrbit');
  assert.equal(p.tick(3000).event,'idle');
});
test('the time window includes exactly 1200 ms, excludes a slower revolution',()=>{
  for(const duration of [orbitWindowMs,orbitWindowMs+1]){
    const p=player();
    path(p,{duration});
    assert.equal(p.tick(duration).event,duration===1200?'fastOrbit':'move');
  }
});
test('a hand-drawn oval with modest noise and reversals still qualifies',()=>{
  const p=player();
  path(p,{steps:120,at:f=>({x:360+98*Math.cos(tau*f)+2*Math.sin(29*tau*f),
    y:210+61*Math.sin(tau*f)+1.5*Math.sin(29*tau*f)})});
  assert.equal(p.tick(900).event,'fastOrbit');
});
test('multiple sampling rates and a short lead-in give the same result',()=>{
  for(const steps of [8,30,60,144,1000,8000]){
    const p=player();
    path(p,{duration:300,turns:-.2,steps:10});
    path(p,{start:350,duration:1100,steps});
    assert.equal(p.tick(1450).event,'fastOrbit',String(steps));
  }
});
for(const [name,config] of [
  ['incomplete turn',{turns:.99}],
  ['repeated half-turn reversals',{turns:0,at:f=>point(.25*Math.sin(tau*f*3))}],
  ['straight passes through the model',{at:f=>({x:360+120*Math.cos(5*tau*f),y:210})}],
  ['tiny jitter',{at:f=>point(5*f,5)}],
  ['distant circle',{at:f=>point(f,184)}],
  ['off-center circle',{at:f=>point(f,32,{x:450,y:210})}],
  ['implausible jumps',{steps:3}],
  ['missing model on this screen',{targetAt:()=>undefined}],
  ['attached center coincides with pointer',{targetAt:f=>({center:point(f),radius:80})}],
  ['button held before entering the preview',{buttons:1}],
  ['static pointer and moving model',{at:()=>center,targetAt:f=>({center:point(f),radius:80})}]
])test('reject '+name,()=>{
  const p=player();path(p,config);
  assert.equal(p.tick(900).event,'move');
});
test('a gesture cannot combine partial turns across pauses, clicks, viewport changes or cancellation',()=>{
  for(const interruption of ['pause','cancel','leftDown','middleDown','rightDown','wheel','resize','crossCenter']){
    const p=player();
    path(p,{duration:360,turns:.55});
    let start=430;
    if(interruption==='pause')start=610;
    else if(interruption==='resize')p.clearOrbit();
    else if(interruption==='crossCenter')p.input('motion',400,{point:center,target});
    else {
      p.input(interruption,400);
      if(interruption.endsWith('Down'))p.input(interruption.replace('Down','Up'),410);
    }
    path(p,{start,duration:430,at:f=>point(.55+f*.6)});
    assert.equal(p.tick(start+430).event,'move',interruption);
  }
});
test('dragging never counts even if leftUp and drag are not bound',()=>{
  const p=player();p.input('leftDown',0);
  path(p);p.input('leftUp',901);
  assert.equal(p.tick(902).event,'move');
});
test('the follow anchor may drift, and the display scale does not affect the decision',()=>{
  for(const factor of [.5,1,2]){
    const p=player();
    let c=center;
    for(let i=0;i<=60;i++){
      const pt=point(i/60,95*factor);
      p.input('motion',15*i,{point:pt,target:{center:c,radius:80*factor}});
      c=step({mode:'follow',distance:84*factor,speed:520*factor},c,pt,{},15);
    }
    assert.notDeepEqual(c,center);
    assert.equal(p.tick(900).event,'fastOrbit');
  }
});
test('continuous turns trigger once, a pause permits a fresh gesture after playback',()=>{
  const p=player();
  path(p,{turns:1,duration:900});
  const first=p.tick(900);
  path(p,{start:900,turns:1,duration:900});
  assert.equal(p.tick(1800),first);
  path(p,{start:1800,turns:3,duration:2700,steps:144});
  assert.equal(p.tick(4500).event,'move');
  path(p,{start:4900});
  assert.equal(p.tick(5800).startedMs,5800);
  assert.equal(p.tick(5800).event,'fastOrbit');
});
test('cancel releases the latch and explicit buttons can interrupt a reaction',()=>{
  const p=player();
  path(p);p.input('leftDown',930);
  assert.equal(p.tick(930).event,'leftDown');
  p.input('cancel',940);path(p,{start:950});
  assert.equal(p.tick(1850).event,'fastOrbit');
});
test('the clip is chosen by the creator, missing mapping costs no tracking',()=>{
  const p=player({fastOrbit:'dance'});path(p);
  assert.equal(p.tick(900).clip,'dance');
  const q=player({fastOrbit:undefined});path(q);
  assert.equal(q.tick(900).event,'move');
  assert.equal(q.orbitProgress(900),0);
});
test('invalid target data interrupts partial angular history',()=>{
  const g=createOrbitTracker();
  for(let i=0;i<=8;i++)g.move(30*i,point(i/16),target);
  assert.ok(Math.abs(g.progress(240)-.5)<.001);
  g.move(250,point(.6),{center,radius:NaN});
  assert.equal(g.progress(250),0);
  for(let i=9;i<=16;i++)assert.equal(g.move(30*i,point(i/16),target),false);
  assert.equal(g.progress(900),0);
});
test('fastOrbit validates a clip in this model, legacy works reject this new key',()=>{
  const read=path=>JSON.parse(readFileSync(new URL('../'+path,import.meta.url)));
  const validate=new Ajv().compile(read('spec/manifest.schema.json'));
  const work=read('examples/pepper/manifest.json');
  assert.equal(work.events.fastOrbit,'dizzy');
  assert.ok(validate(work));
  for(const spec of ['a2c/0.2','a2c/0.3'])assert.ok(!validate({...work,spec}));
  assert.throws(()=>checkWork(work,Object.values(work.events).filter(c=>c!=='dizzy'),validate),
    {code:'CLIP',path:'/events/fastOrbit'});
});

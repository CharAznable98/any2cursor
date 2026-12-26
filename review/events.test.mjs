import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import Ajv from 'ajv/dist/2020.js';
import {checkWork} from './contract.mjs';
import {events,loops,groups} from './events.mjs';
import {createPlayer} from './behavior.mjs';

const read=path=>JSON.parse(readFileSync(new URL('../'+path,import.meta.url)));
const schema=read('spec/manifest.schema.json'),validate=new Ajv().compile(schema);
const original=read('examples/miso/manifest.json');
const names=Object.values(original.events);
const at=(x=0,y=0)=>({point:{x,y}});
const bindings=keys=>Object.fromEntries(['idle',...keys].map(key=>[key,key]));
const player=(...keys)=>createPlayer(bindings(keys),new Map(events.map(key=>[key,200])));
function tap(p,t,x=0,y=0){
  p.input('leftDown',t,at(x,y));
  p.input('leftUp',t+10,at(x,y));
}

test('all event keys in the editor match the strict schema, and only idle is mandatory',()=>{
  assert.equal(events.length,21);
  assert.deepEqual(events,Object.keys(schema.properties.events.properties));
  assert.deepEqual(events,groups.flatMap(g=>Object.keys(g.items)));
  assert.deepEqual(schema.properties.events.required,['idle']);
  assert.deepEqual([...loops],['idle','move','inactive','drag']);
  assert.ok(validate({...original,events:bindings(events)}));
  assert.ok(!validate({...original,spec:'a2c/0.4',events:bindings(events)}));
  assert.throws(()=>checkWork({...original,events:{idle:'breathe',drag:'Oops'}},names,validate),
    {code:'CLIP',path:'/events/drag'});
});
test('0.2 loads without mutating it or opting into new event names',()=>{
  const legacy={...original,spec:'a2c/0.2'};
  const migrated=checkWork(legacy,names,validate);
  assert.equal(legacy.spec,'a2c/0.2');
  assert.deepEqual(migrated,original);
  assert.throws(()=>checkWork({...legacy,events:{...legacy.events,leftUp:'swat'}},names,validate),{code:'SCHEMA'});
  const p=createPlayer(migrated.events,new Map(names.map(name=>[name,200])));
  tap(p,0);
  assert.equal(p.tick(10).startedMs,0);
  p.input('middleDown',20);p.input('middleUp',30);
  assert.equal(p.tick(199).event,'leftDown');
  assert.equal(p.tick(200).event,'idle');
  assert.equal(p.tick(6500).event,'inactive');
});
for(const key of ['left','right','middle'])test(key+' down and up act independently, unmatched up is ignored',()=>{
  const p=player(key+'Down',key+'Up');
  p.input(key+'Up',0);
  assert.equal(p.tick(0).event,'idle');
  p.input(key+'Down',10);
  assert.equal(p.tick(10).event,key+'Down');
  p.input(key+'Up',30);
  assert.equal(p.tick(30).event,key+'Up');
  p.input(key+'Up',31);
  assert.equal(p.tick(31).startedMs,30);
});
test('a plain click fires on release without waiting when double click is unbound',()=>{
  const p=player('leftClick','leftDown','leftUp');
  p.input('leftDown',0,at());
  assert.equal(p.tick(0).event,'leftDown');
  p.input('leftUp',499,at(2,3));
  assert.deepEqual(p.tick(499),{event:'leftClick',clip:'leftClick',loop:false,startedMs:499});
});
test('double binding delays single to 300 ms after first release, without extra up',()=>{
  const p=player('leftClick','leftDoubleClick','leftUp');
  tap(p,0);
  assert.equal(p.tick(309).event,'idle');
  assert.equal(p.tick(310).event,'leftClick');
  assert.equal(p.tick(510).event,'idle');
});
test('double click replaces two singles, including a 299 ms gap and small jitter',()=>{
  const p=player('leftClick','leftDoubleClick');
  tap(p,0);
  tap(p,299,3,4);
  assert.equal(p.tick(309).event,'leftDoubleClick');
  assert.equal(p.tick(610).event,'idle');
});
test('a gap of exactly 300 ms and a displacement of 6 DIP both separate clicks',()=>{
  const p=player('leftClick','leftDoubleClick');
  tap(p,0);tap(p,300);
  assert.equal(p.tick(310).event,'leftClick');
  assert.equal(p.tick(610).startedMs,610);
  tap(p,900);tap(p,940,6);
  assert.equal(p.tick(950).event,'leftClick');
  assert.equal(p.tick(1250).event,'leftClick');
});
test('long press plays only once at 500 ms and never turns into a short click',()=>{
  const p=player('leftClick','leftLongPress','inactive');
  p.input('leftDown',0);
  assert.equal(p.tick(499).event,'idle');
  assert.equal(p.tick(500).event,'leftLongPress');
  assert.equal(p.tick(6800).event,'idle');
  p.input('leftUp',6801);
  assert.equal(p.tick(6802).event,'idle');
});
test('movement threshold uses displacement from press, drag loops through pauses and ends once',()=>{
  const p=player('dragStart','drag','dragEnd','stop','move','leftClick','leftLongPress','inactive');
  p.input('leftDown',0,at(2,3));
  p.input('motion',10,at(5,7));
  assert.equal(p.tick(10).event,'move');
  p.input('motion',20,at(8,3));
  assert.equal(p.tick(20).event,'dragStart');
  const loop=p.tick(220);
  assert.ok(loop.loop);
  assert.equal(loop.event,'drag');
  p.input('motion',230,at(2,3));
  assert.equal(p.tick(7300),loop);
  p.input('leftUp',7301,at(2,3));
  assert.equal(p.tick(7301).event,'dragEnd');
  assert.equal(p.tick(7501).event,'idle');
});
test('quick drag ends before dragStart clip finishes, including coalesced input',()=>{
  const p=player('dragStart','drag','dragEnd','leftClick','leftUp');
  p.input('leftDown',0,at());
  p.input('leftUp',9,at(6));
  assert.equal(p.tick(10).event,'dragEnd');
});
test('no click is emitted after leaving the threshold or holding without a matching clip',()=>{
  const p=player('leftClick','move');
  p.input('leftDown',0,at());
  p.input('motion',10,at(50));
  p.input('leftUp',15,at());
  assert.equal(p.tick(15).event,'move');
  p.input('leftDown',150);
  p.input('leftUp',650);
  assert.equal(p.tick(650).event,'idle');
});
test('a long press can transition to dragging, no drag bindings are mandatory',()=>{
  const p=player('drag','leftLongPress');
  p.input('leftDown',0,at());
  assert.equal(p.tick(550).event,'leftLongPress');
  p.input('motion',570,at(0,6));
  assert.equal(p.tick(570).event,'drag');
  p.input('leftUp',600);
  assert.equal(p.tick(600).event,'idle');
});
test('wheel direction outranks generic wheel, with an immediate reversal and fallback',()=>{
  const p=player('wheel','wheelUp','wheelDown');
  p.input('wheel',1,{wheelY:-2});
  p.input('wheel',149,{wheelY:-80});
  assert.deepEqual(p.tick(149),{event:'wheelUp',clip:'wheelUp',loop:false,startedMs:1});
  p.input('wheel',150,{wheelY:1});
  assert.equal(p.tick(150).event,'wheelDown');
  p.input('wheel',151,{wheelY:0});
  assert.equal(p.tick(151).event,'wheel');
  const q=player('wheel','wheelDown');
  q.input('wheel',0,{wheelY:-2});
  assert.equal(q.tick(1).event,'wheel');
});
test('cancellation clears pending clicks, held buttons and drag without fake releases',()=>{
  const p=player(...events);
  tap(p,0);
  p.input('cancel',30);
  assert.equal(p.tick(320).event,'idle');
  p.input('leftDown',330,at());
  p.input('motion',340,at(-20));
  p.input('cancel',345);
  p.input('leftUp',360);
  assert.equal(p.tick(360).event,'idle');
  assert.equal(p.tick(900).event,'idle');
});
test('sparse and dense frame schedules agree on exact trigger deadlines',()=>{
  for(const interval of [1,16,33,500,5000]){
    const p=player('stop','leftClick','leftDoubleClick','leftLongPress');
    tap(p,0);
    p.input('motion',30,at(3));
    p.input('leftDown',100,at(3));
    for(let t=100;t<650;t+=interval)p.tick(t);
    assert.deepEqual(p.tick(650),{event:'leftLongPress',clip:'leftLongPress',loop:false,startedMs:600});
  }
});
test('a previous single waiting on double click cannot interrupt a new drag',()=>{
  const p=player('leftClick','leftDoubleClick','dragStart','drag','dragEnd');
  tap(p,0);
  p.input('leftDown',40,at());
  p.input('motion',50,at(25));
  assert.equal(p.tick(50).event,'dragStart');
  const loop=p.tick(250);
  assert.equal(loop.event,'drag');
  assert.equal(p.tick(310),loop);
  p.input('leftUp',380,at(25));
  assert.equal(p.tick(380).event,'dragEnd');
});
test('unmapped wheel input does not reset the throttle timer of a mapped direction',()=>{
  const p=player('wheelUp');
  p.input('wheel',0,{wheelY:-2});
  p.input('wheel',10,{wheelY:3});
  p.input('wheel',20,{wheelY:-4});
  assert.equal(p.tick(20).startedMs,0);
});

const traces=read('spec/event-traces.json');
const sample=read('examples/'+traces.example+'/manifest.json');
const glb=readFileSync(new URL('../examples/'+traces.example+'/model.glb',import.meta.url));
const json=JSON.parse(glb.subarray(20,20+glb.readUInt32LE(12)));
const durations=new Map(json.animations.map(a=>[a.name,
  1000*Math.max(...a.samplers.map(s=>json.accessors[s.input].max[0]))]));
for(const scenario of traces.cases)test('portable playback / '+scenario.name,()=>{
  const p=createPlayer(sample,durations);
  let point;
  for(const step of scenario.steps){
    if(step.point)point=step.point;
    if(step.type)p.input(step.type,step.atMs,{point,wheelY:step.wheelY,target:scenario.target});
    if(step.expect){
      const playback=p.tick(step.atMs);
      assert.equal(playback.event,step.expect);
      const rule=sample.rules.find(r=>r.id===step.expect);
      assert.equal(playback.clip,rule?.clip??sample.events[step.expect]);
      assert.equal(playback.loop,rule?rule.play==='loop':loops.has(step.expect));
      if(step.state)assert.equal(p.inspect().state,step.state);
    }
  }
});
test('published manifest examples and event table match the fixtures and catalog',()=>{
  const markdown=readFileSync(new URL('../docs/03-packages.md',import.meta.url),'utf8');
  const works=[...markdown.matchAll(/\x60{3}json\n([\s\S]*?)\n\x60{3}/g)].map(m=>JSON.parse(m[1]));
  assert.ok(validate(works[0]));
  assert.deepEqual(works.slice(1),[original,sample]);
  const table=[...markdown.matchAll(/^\| (?:状态|按键|手势|滚轮) \| (\w+) \|/gm)].map(m=>m[1]);
  assert.deepEqual(table,events);
});

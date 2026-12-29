import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import Ajv from 'ajv/dist/2020.js';
import works from '../examples/works.json' with {type:'json'};
import {checkLayers,checkModel,checkWork,inspect,maxBytes} from './contract.mjs';
import {createPlayer,events,step} from './behavior.mjs';

const read=path=>readFileSync(new URL('../'+path,import.meta.url));
const schema=new Ajv().compile(JSON.parse(read('spec/manifest.schema.json')));
const {baseline:work,example}=JSON.parse(read('spec/event-traces.json'));
const model=read('examples/'+example+'/model.glb');
const gltf=JSON.parse(model.subarray(20,20+model.readUInt32LE(12)));
const names=checkModel(gltf);
const durations=new Map(names.map(name=>[name,300]));
const player=()=>createPlayer(work.events,durations);
for(const id of Object.values(works)){
  test(id+' / self-contained model and event names',async()=>{
    const m=JSON.parse(read('examples/'+id+'/manifest.json'));
    const {names,issues,bones,nodes,nodeRoots}=await inspect(read('examples/'+id+'/model.glb'));
    assert.equal(issues.numErrors,0);
    assert.equal(issues.truncated,false);
    assert.equal(names.length,id==='midnight'?22:17);
    assert.equal(m.rules.length,id==='midnight'?12:11);
    checkLayers(m,bones,nodes,nodeRoots);
    assert.ok(Object.keys(m.events).every(id=>events.includes(id)));
    assert.ok(!Object.hasOwn(m,'spec'));
    assert.equal(Object.keys(m.events).length,id==='midnight'?8:7);
    assert.equal(checkWork(m,names,schema),m);
    assert.ok(!m.cursor);
  });
}
test('a single named clip and an attached model suffice',()=>{
  const m={...work,position:{mode:'attach'},events:{idle:'任意片段名'}};
  checkWork(m,['任意片段名'],schema);
  const p=createPlayer(m.events,new Map([['任意片段名',1100]]));
  p.input('motion',10);p.input('leftDown',12);
  for(const t of [12,130,7000])assert.equal(p.tick(t).event,'idle');
});
for (const [code,delta] of [
  ['SPEC',{spec:'a2c/0.1'}],['SCHEMA',{title:'  '}],['SCHEMA',{model:'../model.glb'}],
  ['SCHEMA',{script:'run'}],['SCHEMA',{events:{move:'run'}}],
  ['SCHEMA',{events:{idle:'idle',unknown:'leftPaw'}}],['CLIP',{events:{idle:'missing'}}],
  ['SCHEMA',{position:{mode:'attach',speed:100}}],['SCHEMA',{position:{mode:'fixed',x:1.1,y:0}}],
  ['SCHEMA',{position:{mode:'follow',speed:0,distance:140}}],['SCHEMA',{cursor:'https://example.org'}]
])test(code+' '+JSON.stringify(delta),()=>assert.throws(()=>checkWork({...work,...delta},names,schema),{code}));
for(const [code,mutate] of [
  ['RESOURCE',g=>g.buffers[0].uri='external.bin'],
  ['RESOURCE',g=>g.images=[{uri:'https://example.invalid/x'}]],
  ['RESOURCE',g=>g.extensionsUsed=['not-supported']],
  ['CLIP',g=>g.animations=[]],
  ['CLIP',g=>g.animations[0].channels[0].target.node=g.nodes.length],
  ['LIMIT',g=>g.accessors[0].count=500001]
])test(code+' '+String(mutate),()=>{
  const data=structuredClone(gltf);
  mutate(data);assert.throws(()=>checkModel(data),{code});
});
test('bad length or excess bytes fail before the decoder',async()=>{
  await assert.rejects(inspect(model.subarray(0,100)),{code:'GLTF'});
  await assert.rejects(inspect({byteLength:maxBytes+1}),{code:'LIMIT'});
});
test('zero-weight joint warnings cannot hide an invalid animation sample',async()=>{
  const broken=Buffer.from(model);
  const output=gltf.animations.at(-1).samplers.at(-1).output;
  const accessor=gltf.accessors[output],view=gltf.bufferViews[accessor.bufferView];
  const bin=28+broken.readUInt32LE(12);
  broken.writeFloatLE(NaN,bin+(view.byteOffset??0)+(accessor.byteOffset??0));
  await assert.rejects(inspect(broken),{code:'GLTF'});
});
test('stop fires once 120 ms after the last movement',()=>{
  const p=player();
  assert.equal(p.tick(0).event,'idle');
  p.input('motion',1);
  const move=p.tick(2);
  p.input('motion',65);
  assert.equal(move.event,'move');
  assert.equal(p.tick(184),move);
  assert.deepEqual(p.tick(185),{event:'stop',clip:'meow',loop:false,startedMs:185});
  assert.equal(p.tick(485).event,'idle');
  assert.equal(p.tick(490).event,'idle');
});
test('moving again cancels braking',()=>{
  const p=player();p.input('motion',10);
  assert.equal(p.tick(130).event,'stop');
  p.input('motion',132);assert.equal(p.tick(133).event,'move');
});
test('button impulses win over wheel, stop and wake, then recompute state',()=>{
  const p=player();
  p.input('motion',1);
  p.input('leftDown',10);
  p.input('wheel',20);
  assert.equal(p.tick(125).event,'leftDown');
  p.input('rightDown',130);
  assert.equal(p.tick(130).clip,'rightPaw');
  assert.equal(p.tick(430).event,'idle');
  assert.equal(p.tick(7000).event,'idle'); // Held buttons inhibit sleep even without an up binding.
  p.input('leftUp',7001);p.input('rightUp',7002);
  assert.equal(p.tick(13502).event,'inactive');
  p.input('leftDown',13503);
  assert.equal(p.tick(13503).event,'leftDown');
});
test('wake once after 6.5 s inactivity, even when sampling is sparse',()=>{
  const p=player();
  assert.equal(p.tick(6499).event,'idle');
  assert.equal(p.tick(6500).event,'inactive');
  p.input('motion',6501);p.input('motion',6502);
  assert.equal(p.tick(6502).startedMs,6501);
  assert.equal(p.tick(6630).event,'wake');
  assert.equal(p.tick(6801).event,'idle');
  p.input('motion',14000);assert.equal(p.tick(14000).event,'wake');
});
test('wheel bursts are coalesced and input timestamps must be monotonic',()=>{
  const p=player();p.input('wheel',0);p.input('wheel',149);
  assert.equal(p.tick(149).startedMs,0);
  p.input('wheel',150);assert.equal(p.tick(150).startedMs,150);
  assert.throws(()=>p.tick(10),RangeError);
});
test('the same named animation can be a loop and a one-shot',()=>{
  const p=createPlayer({idle:'anything',leftDown:'anything'},new Map([['anything',150]]));
  assert.ok(p.tick(0).loop);
  p.input('leftDown',2);assert.equal(p.tick(3).loop,false);
  assert.equal(p.tick(152).loop,true);
});
const view={width:1000,height:500}, a={x:0,y:200}, b={x:800,y:200};
test('attach follows the hotspot exactly, fixed ignores the pointer',()=>{
  assert.deepEqual(step({mode:'attach'},a,b,view,0),b);
  assert.deepEqual(step({mode:'fixed',x:.25,y:.5},a,b,view,16),{x:250,y:250});
});
test('follow stops at the chosen distance, never pushes away, caps long frame gaps',()=>{
  for(const hz of [30,60,120]){
    let point=a;
    for(let i=0;i<hz;i++)point=step(work.position,point,b,view,1000/hz);
    assert.ok(Math.abs(point.x-520)<1e-6);
  }
  assert.equal(step(work.position,a,b,view,9000).x,26);
  assert.equal(step(work.position,{x:715,y:200},b,view,16).x,716);
  assert.deepEqual(step(work.position,b,b,view,16),b);
});

test('unnamed, duplicate and reserved names produce unique index references',()=>{
  const g=structuredClone(gltf);
  delete g.animations[0].name;
  g.animations[1].name=g.animations[2].name;
  g.animations[3].name='@0';
  assert.deepEqual(checkModel(g).slice(0,4),['@0','@1','@2','@3']);
});
test('a missing index cannot silently resolve to another named clip',()=>{
  assert.throws(()=>checkWork({...work,events:{idle:'@0'}},names,schema),{code:'CLIP'});
});

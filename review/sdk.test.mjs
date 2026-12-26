import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {bindWork,createPlayer,createSession,step,parseManifest,serializeManifest,metricNames,
  eventNames,signalNames,macPoint,windowsPoint} from './dist/engine/any2cursor.mjs';
import {events,metrics,signals} from './events.mjs';

const read=path=>readFileSync(new URL('../'+path,import.meta.url));
const traces=JSON.parse(read('spec/event-traces.json'));
function clipDurations(folder){
  const glb=read('examples/'+folder+'/model.glb');
  const gltf=JSON.parse(glb.subarray(20,20+glb.readUInt32LE(12)));
  return new Map(gltf.animations.map(a=>[a.name,
    Math.max(...a.samplers.map(s=>gltf.accessors[s.input].max[0]))*1000]));
}
const clips=clipDurations('pepper');
const pepper=bindWork(parseManifest(read('examples/pepper/manifest.json')),[...clips.keys()]);
const home=Object.freeze({id:'A',width:200,height:200});
const side=Object.freeze({id:'B',width:1600,height:900});
const input=(seq,atMs,type,display=home,x=120,y=120)=>({seq,atMs,type,point:{x,y},display});
const basic={title:'x',model:'model.glb',position:{mode:'attach'},events:{idle:'breathe'}};
test('runtime is an importable module with the same vocabulary and work files',()=>{
  assert.deepEqual(eventNames,events);
  assert.deepEqual(metricNames,Object.keys(metrics));
  assert.deepEqual(signalNames,Object.keys(signals));
  assert.deepEqual(parseManifest(Buffer.from(serializeManifest(pepper))),pepper);
  assert.deepEqual(step(basic.position,null,{x:7,y:4},home,20),{x:7,y:4});
});
for(const scenario of traces.cases)test('distributed engine and normalized session agree / '+scenario.name,()=>{
  const session=createSession(pepper,clips,home,80),p=createPlayer(pepper,clips);
  let point={x:10,y:10},seq=0;
  for(const step of scenario.steps){
    if(step.point)point=step.point;
    if(step.type){
      p.input(step.type,step.atMs,{point,wheelY:step.wheelY,target:scenario.target});
      session.accept({type:step.type,atMs:step.atMs,seq:++seq,display:home,point,wheelY:step.wheelY});
    }
    if(step.expect){
      const {playback,center}=session.frame(step.atMs);
      assert.equal(playback.event,step.expect);
      assert.deepEqual(center,{x:100,y:100});
      assert.deepEqual(playback,p.tick(step.atMs));
      assert.deepEqual(session.inspect().log,p.inspect().log);
      if(step.state)assert.equal(session.inspect().state,step.state);
    }
  }
});
test('runtime validates the real animation durations and isolates its active work from caller mutations',()=>{
  const work=structuredClone(pepper),d=new Map(clips);
  const p=createPlayer(work,d,0);
  work.events.idle='shake';d.clear();
  assert.equal(p.tick(0).clip,'breathe');
  p.input('middleDown',500);
  assert.equal(p.tick(1050).clip,'breathe');
  assert.throws(()=>createPlayer(basic,new Map([['breathe',0]])),{code:'CLIP'});
  assert.throws(()=>createPlayer(basic,new Map([['breathe',Infinity]])),{code:'CLIP'});
  assert.throws(()=>createPlayer(basic,new Map([['missing',250]])),{code:'CLIP'});
  assert.throws(()=>createPlayer(basic,clips,NaN),{code:'INPUT'});
});
test('mixed-scale negative-origin coordinates normalize to the same display-local points',()=>{
  const win=windowsPoint({x:-1300,y:200},{x:-1600,y:-100},1.5);
  const mac=macPoint({x:-1000,y:600},-1200,800);
  assert.deepEqual(win,{x:200,y:200});
  assert.deepEqual(mac,win);
  assert.throws(()=>windowsPoint(win,mac,0),{code:'INPUT'});
  assert.throws(()=>macPoint(win,NaN,0),{code:'INPUT'});
});
test('fixed works keep the selected monitor; distance and orbit become unavailable off screen',()=>{
  const s=createSession(pepper,clips,home,80);
  s.accept(input(1,0,'motion',home,101,102));
  s.accept(input(2,10,'motion',side,105,110));
  s.accept(input(3,10,'leftDown',side,105,110));
  const f=s.frame(11);
  assert.equal(f.display.id,'A');
  assert.equal(f.playback.event,'idle');
  assert.equal(s.inspect().metrics.distance,undefined);
  assert.equal(s.inspect().metrics.speed,0);
  s.relocate(side,20);
  assert.deepEqual(s.frame(21).center,{x:800,y:450});
});
test('attachment is exact and follow changes display without crossing a virtual gap',()=>{
  for(const position of [basic.position,{mode:'follow',speed:600,distance:20}]){
    const s=createSession({...basic,position},clips,home,50);
    s.accept(input(1,0,'motion',home,145,145));
    s.frame(16);
    s.accept(input(2,30,'motion',side,1144,845));
    assert.deepEqual(s.frame(31).center,{x:1144,y:845});
    assert.equal(s.inspect().metrics.speed,0);
    assert.equal(s.inspect().metrics.distance,position.mode==='attach'?undefined:0);
  }
});
test('changing displays preserves work state and cooldown but suspending starts clean',()=>{
  const s=createSession({...basic,initialState:'静',rules:[{id:'change',when:{event:'leftDown'},setState:'忙',cooldownMs:1000}]},clips,home,40);
  s.accept(input(1,0,'leftDown'));
  s.accept(input(2,100,'motion',side));
  s.accept(input(3,110,'leftDown',side));
  assert.equal(s.inspect().state,'忙');
  assert.equal(s.inspect().log.length,1);
  s.reset(120);
  assert.equal(s.inspect().state,'静');
  assert.equal(s.inspect().log.length,0);
  s.accept(input(4,130,'leftDown'));
  assert.equal(s.inspect().state,'忙');
});
test('duplicate sequence numbers, reverse time and malformed samples do not modify the last valid frame',()=>{
  const s=createSession(basic,clips,home,50);
  s.accept(input(1,100,'motion'));
  const start=s.frame(110);
  for(const e of [input(1,110,'motion'),input(2,105,'leftDown'),input(2,120,'click'),
      input(2,130,'wheel'),input(2,140,'motion',side,NaN),input(2,150,'motion',{...side,width:0})])
    assert.throws(()=>s.accept(e),{code:'INPUT'});
  assert.deepEqual(s.frame(110),start);
  s.accept(input(2,110,'leftDown'));
  s.accept(input(3,110,'leftUp'));
  assert.throws(()=>s.frame(100),{code:'INPUT'});
});
function blocks(file){
  return [...read('docs/'+file+'.md').toString().matchAll(/\x60{3}json\n([\s\S]*?)\n\x60{3}/g)].map(m=>JSON.parse(m[1]));
}
test('published independent orbit example selects a different clip in each direction',()=>{
  const [minimal,extensions]=blocks('05-fast-orbit');
  const example={...minimal,...extensions};
  for(const [direction,turns,clip] of [[1,2,'dizzy'],[-1,1.5,'stretch']]){
    const p=createPlayer(example,clips);
    for(let i=0;i<=72;i++){
      const a=direction*turns*2*Math.PI*i/72;
      p.input('motion',20*i,{point:{x:80*Math.cos(a),y:80*Math.sin(a)},target:{center:{x:0,y:0},radius:80}});
    }
    assert.equal(p.tick(1440).clip,clip);
  }
});
const recipes=blocks('06-rules');
const recipe=id=>recipes.find(rule=>rule.id===id);
test('published Pepper recipes bind to real clips and play the advertised results',()=>{
  assert.deepEqual(recipes.map(r=>r.id).sort(),
    ['停留歪头','点黄衫抱币','向右加速','招呼','两次招手','平静恢复','水平甩动'].sort());
  const setup=(...ids)=>createSession({...pepper,events:{idle:'breathe'},rules:ids.map(recipe)},clips,home,80);
  const stay=setup('停留歪头');
  stay.accept(input(0,0,'motion'));
  assert.equal(stay.frame(2000).playback.clip,'tilt');
  const accel=setup('向右加速');
  accel.accept(input(0,0,'leftDown'));
  accel.accept(input(1,2,'motion'));
  accel.accept(input(2,12,'motion',home,135,120));
  assert.equal(accel.frame(12).playback.clip,'trot');
  const seq=setup('招呼');
  seq.accept(input(0,0,'leftDown',home,180));
  seq.accept(input(1,50,'leftUp',home,180));
  seq.accept(input(2,300,'rightDown',home,180));
  seq.accept(input(3,350,'rightUp',home,180));
  seq.accept(input(4,600,'motion'));
  assert.equal(seq.frame(1200).playback.clip,'stretch');
  const state=setup('两次招手','平静恢复');
  state.accept(input(0,0,'middleDown'));
  state.accept(input(1,50,'middleUp'));
  state.accept(input(2,160,'middleDown'));
  assert.equal(state.inspect().state,'兴奋');
  assert.equal(state.frame(3160).playback.clip,'tilt');
  assert.equal(state.inspect().state,'平静');
  const script=setup('水平甩动');
  script.accept(input(0,0,'motion',home,20));
  script.accept(input(1,20,'motion',home,57));
  assert.equal(script.frame(20).playback.clip,'swat');
});
test('published shirt region matches Kotone Nunu and only overrides left clicks',()=>{
  const work=parseManifest(read('examples/nunu-desktop/manifest.json'));
  const durations=clipDurations('nunu-desktop');
  const shirt=recipe('点黄衫抱币');
  assert.deepEqual(shirt,work.rules.find(r=>r.id===shirt.id));
  for(const size of [48,96,192]){
    const session=createSession(work,durations,side,size/2);
    let seq=0,at=0;
    function click(button,x,y,clip){
      const {center}=session.frame(at);
      const point=[side,center.x+size*x,center.y+size*y];
      session.accept(input(seq++,at,button+'Down',...point));
      session.accept(input(seq++,at+20,button+'Up',...point));
      const play=session.frame(at+20).playback;
      assert.equal(play.clip,clip);
      assert.equal(play.startedMs,button==='left'?at+20:at);
      at+=80;
    }
    click('left',0,.265,'lucky');
    click('middle',0,.265,'wave');
    click('right',0,.265,'punchRight');
    click('left',0,-.17,'pat');
    click('middle',0,-.17,'wave');
    click('left',.6,0,'punchLeft');
    click('left',.6,0,'punchLeft');
    click('middle',.6,0,'wave');
  }
});
test('the distributed command-line example runs exactly as printed in the integration guide',async()=>{
  const {execFileSync}=await import('node:child_process');
  const {fileURLToPath}=await import('node:url');
  const path=fileURLToPath(new URL('dist/engine/example.mjs',import.meta.url));
  const text=read('docs/02-architecture.md').toString().match(/\x60{3}js\n([\s\S]*?)\n\x60{3}/)[1];
  assert.equal(readFileSync(path,'utf8').trim(),text);
  const output=execFileSync(process.execPath,[path],{encoding:'utf8'});
  assert.deepEqual(output.trim().split(/\r?\n/),['Glow','Float']);
});

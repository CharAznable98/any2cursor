import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {bindWork,createPlayer,createSession,signalNames} from './dist/engine/any2cursor.mjs';
import {inspect,checkLayers} from './contract.mjs';

const sample=()=>({
  title:'动态',model:'model.glb',position:{mode:'follow',speed:700,distance:32},
  events:{idle:'idle',leftDown:'jump'},
  motion:{follow:{target:'trail',leash:.12,turnRate:7,restAfterMs:180,damping:.85,response:32},
    clips:{jump:{clock:'step',holdAtMs:160,entryYaw:45},idle:{clock:'time'}}}
});
const clipTimes=new Map([['idle',1200],['jump',650]]);
const bind=w=>bindWork(w,[...clipTimes.keys()]);

test('dynamic controls require valid references, masks and durations',()=>{
  const w=sample();
  assert.deepEqual(bind(w),w);
  const spring={nodes:['branch'],response:25,damping:.8};
  for (const invalid of [
    {follow:{target:'ellipse'}},{follow:{turnRate:0}},{view:{center:[0,0]}},
    {drivers:[{nodes:['branch'],source:'turn'}]},
    {drivers:[{nodes:['branch'],source:'turn',rotate:[0,9,0],clips:['absent']}]},
    {springs:[spring,spring]},{springs:[spring,{...spring,clips:['jump']}]},
    {clips:{idle:{strideSync:{nodes:['branch'],periodMs:500}}}},
    {gait:{rule:'missing',minHz:2,maxHz:4,runMinHz:3,runMaxHz:5}}
  ])assert.throws(()=>bind({...w,motion:invalid}),e=>['SCHEMA','RULE','CLIP'].includes(e.code));
  w.motion.springs=[{...spring,clips:['idle']},{...spring,clips:['jump']},{...spring,channels:['scale']}];
  assert.doesNotThrow(()=>bind(w));
  w.motion.clips.jump.holdAtMs=650;
  assert.throws(()=>createPlayer(w,clipTimes),{code:'CLIP'});
});

test('author checks include non-joint scene nodes and selected stride channels',async()=>{
  const read=name=>readFileSync(new URL('../examples/nunu-desktop/'+name,import.meta.url));
  const {names,nodes,bones}=await inspect(read('model.glb'));
  const work=bindWork(JSON.parse(read('manifest.json')),names);
  assert.doesNotThrow(()=>checkLayers(work,bones,nodes));
  work.motion.drivers[0].nodes=['absent'];
  assert.throws(()=>checkLayers(work,bones,nodes),{code:'CLIP'});
});

test('shake intensity and sustained scrolling are separately bindable signals',()=>{
  for(const key of ['gentleShake','strongShake','scrolling'])assert.ok(signalNames.includes(key));
  for(const [dx,clip] of [[22,'short'],[85,'long']]){
    const w=sample();
    w.recognition={shake:{count:3,axis:'y',distance:10,fastSpeed:700,cooldownMs:720},wheelGapMs:170};
    w.rules=[
      {id:'light',when:{event:'gentleShake'},clip:'short',priority:25},
      {id:'heavy',when:{event:'strongShake'},clip:'long',priority:25},
      {id:'spin',when:{event:'scrolling'},clip:'scroll',play:'loop',priority:8}
    ];
    const durations=new Map([...clipTimes,['short',320],['long',400],['scroll',1000]]);
    const display={id:'0',width:1200,height:900};
    const s=createSession(w,durations,display,50,0,{x:200,y:200});
    let seq=1;
    for(let i=0;i<=4;++i){
      s.accept({seq:seq++,type:'motion',display,atMs:i*40,point:{x:200,y:200+(i%2)*dx}});
      const {playback}=s.frame(i*40);
      if(i===4)assert.equal(playback.clip,clip);
    }
    s.accept({seq:seq++,type:'wheel',display,atMs:600,point:{x:200,y:200},wheelY:1});
    assert.equal(s.frame(600).playback.clip,'scroll');
    assert.equal(s.frame(760).playback.clip,'scroll');
    assert.notEqual(s.frame(771).playback.clip,'scroll');
  }
});
test('a batched press sets the heading once and a throttled clock remains in real time',()=>{
  const player=createPlayer(sample(),clipTimes);
  assert.equal(player.tick(80).elapsedMs,80);
  player.input('leftDown',95,{point:{x:201,y:220},buttons:1});
  assert.equal(player.tick(100).clip,'jump');
  assert.ok(Math.abs(Math.abs(player.trailYaw)-Math.PI/4)<1e-8);
  assert.equal(player.tick(310).elapsedMs,160);
});

test('a step across the hold marker stays at the authored pose until release',()=>{
  for(const hz of [30,60,120]){
    const p=createPlayer(sample(),clipTimes);
    const time=i=>i*1000/hz;
    p.tick(time(19));
    p.input('leftDown',time(20),{point:{x:20,y:40},buttons:1});
    let last=0;
    for(let i=20;i<120;i++){
      const {elapsedMs}=p.tick(time(i));
      assert.ok(elapsedMs>=last&&elapsedMs<=160);
      if(time(i)-time(20)>=160)assert.equal(elapsedMs,160);
      last=elapsedMs;
    }
    p.input('leftUp',time(120),{point:{x:20,y:40},buttons:0});
    assert.ok(p.tick(time(121)).elapsedMs>160);
    assert.equal(p.tick(time(120)+650).clip,'idle');
  }
});

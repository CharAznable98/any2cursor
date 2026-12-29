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

test('the first sample resolves concurrent entries by policy and later input uses activePriority',()=>{
  for(const frame of [true,false])for(const reversed of [true,false]){
    const w=sample();
    w.recognition={entryPriorityUntil:frame?'frame':'event'};
    Object.assign(w.events,{volumeChanged:'voice',rightDown:'other'});
    w.eventOptions={leftDown:{priority:40,activePriority:20},
      rightDown:{priority:40,activePriority:20,order:-1},volumeChanged:{priority:30,activePriority:20}};
    const p=createPlayer(w,new Map([...clipTimes,['voice',700],['other',500]]));
    const inputs=['leftDown','rightDown','volume'];
    if(reversed)inputs.reverse();
    inputs.forEach((kind,i)=>p.input(kind,10+i,{buttons:3,value:.3}));
    assert.equal(p.tick(16).clip,frame||reversed?'jump':'voice');
    p.input('volume',20,{value:.9});
    assert.equal(p.tick(32).clip,'voice');
  }
});
test('a scroll pulse can promote a continuing clip without resurrecting a missed entry',()=>{
  const w=sample();
  w.recognition={wheelGapMs:200};
  w.rules=[{id:'spin',clip:'roll',when:{any:[{event:'scrollFrame'},
    {all:[{event:'scrolling'},{playing:'roll'}]}]},play:'loop',priority:7}];
  const p=createPlayer(w,new Map([...clipTimes,['roll',500]]));
  p.input('leftDown',1,{buttons:1});p.input('leftUp',20,{buttons:0});
  p.input('wheel',600,{wheelY:-2});
  assert.equal(p.tick(618).clip,'jump');
  assert.equal(p.tick(700).clip,'idle');
  p.input('wheel',760,{wheelY:2});
  assert.equal(p.tick(770).clip,'roll');
  assert.equal(p.tick(959).clip,'roll');
  assert.equal(p.tick(960).clip,'idle');
});
test('impulse references, scale ranges and channels are checked by the author contract',()=>{
  const w=sample();
  const spring={nodes:['item'],channels:['scale'],response:8,damping:1,scaleRange:[.5,1.5]};
  w.motion.springs=[spring];
  spring.impulses=[{from:['idle'],to:['jump'],scale:[1,-1,1]}];
  assert.doesNotThrow(()=>bind(w));
  for(const change of [{to:['missing'],scale:[0,1,0]},{translate:[0,1,0]},{}]){
    spring.impulses=[change];
    assert.throws(()=>bind(w));
  }
  delete spring.impulses;
  spring.scaleRange=[1.5,.5];
  assert.throws(()=>bind(w),{code:'RULE'});
});

test('a sampled idle clock and protected buttons are independent of quiet time',()=>{
  for(const [blocked,want] of [[[],'rest'],[['right'],'idle'],[['middle'],'rest']]){
    const w=sample();
    w.events={idle:'idle',inactive:'rest'};
    w.motion={follow:{target:'trail',leash:{length:12,referenceSize:185}}};
    w.recognition={idleClock:'frame',idleResetOn:['press'],inactiveAfterMs:250,inactiveBlockedBy:blocked};
    const times=new Map([['idle',600],['rest',900]]);
    assert.deepEqual(bindWork(w,[...times.keys()]),w);
    const p=createPlayer(w,times);
    p.input('rightDown',100,{buttons:2});
    assert.equal(p.tick(150).clip,'idle');
    p.input('typing',180);
    assert.equal(p.tick(350).clip,'idle');
    assert.equal(p.inspect().metrics.idleMs,250);
    assert.ok(Math.abs(p.inspect().metrics.quietMs-170)<1e-9);
    assert.equal(p.tick(360).clip,want);
    p.input('rightUp',370,{buttons:0});
    assert.equal(p.tick(370).clip,'rest');
    p.input('cancel',410);
    assert.equal(p.tick(500).clip,'idle');
    assert.equal(p.inspect().metrics.idleMs,90);
  }
});

test('a frame-sampled drag never starts on a release between frames',()=>{
  for(const held of [false,true]){
    const w=sample();
    delete w.motion;
    w.recognition={dragClock:'frame',dragMode:'always',entryPriorityUntil:'frame'};
    Object.assign(w.events,{drag:'pull',leftClick:'click'});
    w.eventOptions={drag:{priority:35},leftDown:{priority:40,activePriority:20,cancelOn:[]}};
    const p=createPlayer(w,new Map([...clipTimes,['pull',500],['click',300]]));
    p.input('leftDown',1,{point:{x:0,y:0},buttons:1});
    assert.equal(p.tick(1).clip,'jump');
    const after={point:{x:20,y:0},buttons:Number(held)};
    p.input('motion',16,after);
    if(!held)p.input('leftUp',16,after);
    assert.equal(p.tick(16).clip,held?'pull':'jump');
  }
});

test('radius sampling uses the last visible pose, clears after suspension and honours fractional motion',()=>{
  const origin={x:0,y:0},point={x:30,y:0};
  for(const [clock,t,locked] of [['frame',16,true],['input',16,false],['frame',900,false]]){
    const w=sample();
    w.position.distance=0;
    w.motion={follow:{target:'radius',lockRadiusClock:clock},clips:{jump:{clock:'frame',lockRadius:60}}};
    w.events.rightDown='other';
    const p=createPlayer(w,new Map([...clipTimes,['other',400]]));
    p.input('leftDown',1,{point:origin,buttons:1});
    assert.equal(p.tick(1).clip,'jump');
    p.input('motion',t,{point,buttons:1});
    if(t<100)p.input('rightDown',t,{point,buttons:3});
    const next=p.travel(t,origin,point,undefined,t-1,100);
    assert.equal(next.x===0,locked);
    assert.equal(p.tick(t).clip,t<100?'other':'idle');
    assert.ok(p.travel(t+16,next,point,undefined,16,100).x>0);
  }
  for(const [snapDistance,arrived] of [[0,false],[.03,true]]){
    const w=sample();
    w.position.distance=0;
    w.motion={follow:{target:'radius',snapDistance}};
    const p=createPlayer(w,clipTimes);
    const {x}=p.travel(16,origin,{x:.02,y:0},undefined,16,100);
    assert.ok(x>0);
    assert.equal(Math.abs(x-.02)<1e-9,arrived);
  }
});

test('frame rules see the original distance and resulting chase on the same step',()=>{
  const w=sample();
  delete w.motion;
  w.position.distance=0;
  w.rules=[{id:'resume',when:{all:[{event:'frame'},{playing:'jump'},{event:'chasing'},
    {metric:'beforeMoveDistance',op:'>=',value:60},{metric:'beforeMoveRadiusRatio',op:'==',value:1.2},
    {metric:'distance',op:'<',value:60}]},cancelClips:['jump'],setState:'walking'}];
  const p=createPlayer(w,clipTimes),start={x:100,y:100},point={x:160,y:100};
  const target={center:start,radius:50};
  p.input('leftDown',1,{point:start,buttons:1,target});
  assert.equal(p.tick(1).clip,'jump');
  p.input('motion',15,{point,buttons:1,target});
  assert.equal(p.inspect().metrics.beforeMoveDistance,undefined);
  const center=p.travel(16,start,point,{width:800,height:600},15,100);
  assert.equal(p.tick(16,{point,target:{center,radius:50}}).clip,'idle');
  assert.equal(p.inspect().state,'walking');
  assert.equal(p.inspect().metrics.beforeMoveDistance,60);
  p.input('typing',17);
  assert.equal(p.inspect().metrics.beforeMoveRadiusRatio,undefined);
});

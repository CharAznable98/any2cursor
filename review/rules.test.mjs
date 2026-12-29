import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import Ajv from 'ajv/dist/2020.js';
import {checkWork} from './contract.mjs';
import {createPlayer} from './behavior.mjs';
import {schema} from './schema.mjs';
import {compileProgram} from './rules.mjs';
import {orbitDefaults} from './orbit.mjs';

const read=path=>JSON.parse(readFileSync(new URL('../'+path,import.meta.url)));
const validate=new Ajv().compile(schema);
const durations=new Map([['rest',400],['a',100],['b',200],['long',1100]]);
const names=[...durations.keys()];
const base={title:'样例',model:'model.glb',position:{mode:'fixed',x:.5,y:.5},events:{idle:'rest'}};
const bind=(id,when,options={})=>({id,when,clip:'a',...options});
function player(rules=[],settings={}){
  const work={...base,rules,...settings};
  return createPlayer(checkWork(work,names,validate),durations);
}
const event=event=>({event});
const compare=(metric,value,op='>=')=>({metric,op,value});
const point=(x,y=0,radius=50)=>({point:{x,y},target:{center:{x:0,y:0},radius}});
function tap(p,button,at,sample){
  p.input(button+'Down',at,sample);
  p.input(button+'Up',at+1,sample);
}
function trace(p,{from=0,to=720,at=0,duration=1800,r=50,n=72}={}){
  for(let i=0;i<=n;i++){
    const angle=(from+(to-from)*i/n)*Math.PI/180;
    p.input('motion',at+i*duration/n,point(r*Math.cos(angle),r*Math.sin(angle)));
  }
}
test('published schema has no drift and minimal work has no extra defaults',()=>{
  assert.deepEqual(read('spec/manifest.schema.json'),schema);
  assert.deepEqual(checkWork(structuredClone(base),names,validate),base);
  assert.deepEqual([...compileProgram(base).needs],['idle']);
});
test('two turns in 2400 ms are inclusive, one is insufficient and 2401 is late',()=>{
  assert.equal(orbitDefaults.degrees,720);
  assert.equal(orbitDefaults.withinMs,2400);
  const work={events:{idle:'rest',fastOrbit:'b'}};
  const p=player([],work);
  trace(p,{to:360,duration:1200});
  assert.equal(p.tick(1200).event,'idle');
  assert.ok(Math.abs(p.orbitProgress(1200)-1)<1e-6);
  trace(p,{from:360,at:1200,duration:1200});
  assert.equal(p.tick(2400).event,'fastOrbit');
  const q=player([],work);
  trace(q,{duration:2401});
  assert.equal(q.tick(2401).event,'idle');
});
test('a work sets the window, rotation direction, physical distance and angles independently',()=>{
  const orbit={degrees:540,withinMs:1000,unit:'dip',minRadius:35,maxRadius:45,direction:'ccw'};
  for(const [to,r,ok] of [[540,40,false],[-540,33,false],[-540,48,false],[-539,40,false],[-540,40,true]]){
    const p=player([],{events:{idle:'rest',fastOrbit:'a'},recognition:{orbit}});
    trace(p,{to,r,duration:900});
    assert.equal(p.tick(900).event,ok?'fastOrbit':'idle');
  }
});
test('independent orbit rules can coexist with presets and share identical trackers',()=>{
  const orbit={degrees:270,withinMs:850,direction:'cw'};
  const p=player([bind('quarter',{orbit}),bind('same',{orbit:{...orbit}},{priority:5}),
    bind('backward',{orbit:{degrees:180,direction:'ccw'}})],{events:{idle:'rest',fastOrbit:'b'}});
  assert.equal(p.orbitOptions().length,2);
  trace(p,{to:270,duration:600});
  assert.equal(p.tick(600).event,'quarter');
  trace(p,{to:-180,at:1100,duration:500});
  assert.equal(p.tick(1600).event,'backward');
  trace(p,{at:2100});
  assert.equal(p.tick(3900).event,'fastOrbit');
});
test('gesture rearm and playback cooldown are separate',()=>{
  const p=player([],{events:{idle:'rest',fastOrbit:'a'},
    recognition:{orbit:{degrees:180,rearmMs:300},orbitCooldownMs:1050}});
  for(const [at,expected] of [[0,'fastOrbit'],[650,'idle'],[1300,'fastOrbit']]){
    trace(p,{at,to:180,duration:300});
    assert.equal(p.tick(at+300).event,expected);
  }
});
test('an imported tagged work preserves its original angle and leaves the input untouched',()=>{
  const old={...base,spec:'a2c/0.4',events:{idle:'rest',fastOrbit:'b'}};
  const w=checkWork(old,names,validate);
  assert.ok(!Object.hasOwn(w,'spec'));
  assert.equal(old.spec,'a2c/0.4');
  assert.deepEqual(w.recognition.orbit,{degrees:360,withinMs:1200});
  const p=createPlayer(w,durations);
  trace(p,{to:360,duration:900});
  assert.equal(p.tick(900).event,'fastOrbit');
});
test('left press near a model wins over the preset, distant press falls back',()=>{
  const rule=bind('pat',{all:[event('leftDown'),compare('distance',50,'<=')]},{clip:'b'});
  const p=player([rule],{events:{idle:'rest',leftDown:'a'}});
  tap(p,'left',0,point(51));
  assert.equal(p.tick(1).event,'leftDown');
  tap(p,'left',150,point(40,30));
  assert.equal(p.tick(151).event,'pat');
  assert.equal(p.inspect().metrics.radiusRatio,1);
  assert.equal(p.inspect().metrics.offsetY,30);
});
test('distance comparisons are false without a target, even for !=',()=>{
  const p=player([bind('distance?',compare('distance',50,'!='))]);
  p.input('motion',0,{point:{x:100,y:0},target:null});
  assert.equal(p.tick(1000).event,'idle');
});
test('hold observes the exact deadline, breaks on leaving and ignores frame rate',()=>{
  for(const delta of [1,33,10000]){
    const p=player([bind('linger',{hold:{ms:2000,when:compare('distance',50,'<=')}})]);
    p.input('motion',0,point(35));
    p.input('motion',1999,point(51));
    p.input('motion',2001,point(40));
    for(let i=2001;i<4001;i+=delta)assert.equal(p.tick(i).event,'idle');
    assert.equal(p.tick(4018).startedMs,4001);
    assert.equal(p.tick(4110).event,'idle');
    assert.equal(p.inspect().log.length,1);
  }
});
test('hold works on button levels and ignores an unrelated simultaneous event',()=>{
  const p=player([bind('holding',{hold:{ms:500,when:{any:[{pressed:'middle'},event('scroll')]}}})]);
  p.input('middleDown',120);
  p.input('wheel',300,{wheelY:1});
  assert.equal(p.tick(619).event,'idle');
  assert.equal(p.tick(620).event,'holding');
  assert.equal(p.inspect().metrics.middleMs,500);
  p.input('middleUp',621);
  p.tick(622);
  assert.equal(p.inspect().metrics.middleMs,0);
});
test('all, any, not and state checks can gate a sequence at its last step',()=>{
  const p=player([bind('choice',{all:[
    {not:{pressed:'middle'}},{state:'ready'},
    {sequence:{withinMs:500,steps:[event('leftDown'),{any:[event('rightDown'),event('wheelUp')]}]}}
  ]})],{initialState:'ready'});
  tap(p,'left',0);
  p.input('middleDown',20);
  tap(p,'right',30);
  assert.equal(p.tick(31).event,'idle');
  p.input('middleUp',40);
  tap(p,'left',80);
  p.input('wheel',580,{wheelY:-20});
  assert.equal(p.tick(580).event,'choice');
});
test('count uses a sliding inclusive window, consumes matches and re-arms',()=>{
  const p=player([bind('triple',{count:{times:3,withinMs:400,when:event('middleDown')}})]);
  for(const t of [0,220,410])tap(p,'middle',t);
  assert.equal(p.tick(411).event,'idle');
  tap(p,'middle',620);
  assert.equal(p.tick(621).event,'triple');
  tap(p,'middle',690);
  assert.equal(p.tick(740).event,'idle');
  for(const t of [780,820])tap(p,'middle',t);
  assert.equal(p.tick(821).startedMs,820);
});
test('count on a sustained condition counts entries, not frames',()=>{
  const p=player([bind('twice',{count:{times:2,withinMs:500,when:compare('distance',20,'<=')}})]);
  for(let t=0;t<100;t++)p.tick(t,point(10));
  assert.equal(p.inspect().log.length,0);
  p.tick(101,point(21));
  assert.equal(p.tick(102,point(10)).event,'twice');
});
test('sequence can match a recent overlapping prefix, one input cannot fill two steps',()=>{
  const left=event('leftDown'),right=event('rightDown');
  const p=player([bind('LLR',{sequence:{steps:[left,left,right],withinMs:200}})]);
  tap(p,'left',0);tap(p,'right',30);
  assert.equal(p.tick(31).event,'idle');
  tap(p,'left',190);tap(p,'left',240);
  tap(p,'right',390);
  assert.equal(p.tick(391).event,'LLR');
  tap(p,'left',500);tap(p,'left',550);
  tap(p,'right',701);
  assert.equal(p.tick(702).event,'idle');
});
test('sequence can include its own hold and count steps and is cleared on cancel',()=>{
  const p=player([bind('combo',{sequence:{withinMs:600,steps:[
    {hold:{ms:150,when:{pressed:'right'}}},{count:{times:2,withinMs:100,when:event('middleDown')}}
  ]}})]);
  p.input('rightDown',0);
  p.input('cancel',200);
  tap(p,'middle',240);tap(p,'middle',290);
  assert.equal(p.tick(291).event,'idle');
  p.input('rightDown',320);p.input('rightUp',480);
  tap(p,'middle',500);tap(p,'middle',560);
  assert.equal(p.tick(561).event,'combo');
});
test('pure state updates gate other rules and cancel restores the initial state and history',()=>{
  const p=player([
    {id:'excite',when:event('leftDown'),setState:'兴奋'},
    bind('back',{all:[{state:'兴奋'},compare('stateMs',3000)]},{setState:'平静'})
  ],{initialState:'平静'});
  p.input('leftDown',5);
  assert.equal(p.tick(3004).event,'idle');
  assert.equal(p.inspect().state,'兴奋');
  assert.equal(p.tick(3005).event,'back');
  assert.equal(p.inspect().state,'平静');
  assert.deepEqual(p.inspect().log.map(x=>x.id),['back','excite']);
  p.input('leftDown',3200);
  p.input('cancel',3210);
  assert.equal(p.inspect().state,'平静');
  assert.deepEqual(p.inspect().log,[]);
});
test('a level still true after higher priority playback can recover, missed impulses never replay',()=>{
  const p=player([
    bind('busy',event('leftDown'),{priority:80,clip:'long',setState:'忙'}),
    bind('settle',{all:[{state:'忙'},compare('stateMs',500)]},{priority:60,setState:'静'}),
    bind('discarded',event('rightDown'))
  ],{initialState:'静'});
  tap(p,'left',0);
  tap(p,'right',300);
  for(const t of [500,540,600,1050,1099])assert.equal(p.tick(t).event,'busy');
  assert.equal(p.tick(1100).event,'settle');
  assert.equal(p.inspect().state,'静');
  assert.equal(p.tick(1201).event,'idle');
  assert.deepEqual(p.inspect().log.map(x=>x.id),['settle','busy']);
});
test('new signals do not take over rule IDs from existing works',()=>{
  for(const id of ['rightClick','frame','typing','animationEnd','propHeld']){
    const p=player([bind(id,event('leftDown'))]);
    p.input('leftDown',0,point(0));
    assert.equal(p.tick(10).event,id);
  }
  for(const id of ['rightClick','typing','scroll','idle']){
    assert.throws(()=>player([bind(id,event('leftDown'))],
      {events:{idle:'rest',rightClick:'a',typing:'b'}}),{code:'RULE',path:'/rules/0/id'});
  }
});
test('cancelOn observes the drag threshold without requiring a drag animation',()=>{
  for(const dragClock of ['frame','input'])for(const preset of [true,false]){
    const opts={cancelOn:['dragStart']};
    const rules=preset?[]:[bind('lift',event('middleDown'),opts)];
    const p=player(rules,{recognition:{dragClock,dragButton:'middle',dragDistance:6},
      ...preset&&{events:{idle:'rest',middleDown:'a'},eventOptions:{middleDown:opts}}});
    p.input('middleDown',0,point(0));
    p.input('motion',10,point(5));
    assert.equal(p.tick(10).event,preset?'middleDown':'lift');
    p.input('motion',20,point(6));
    assert.equal(p.tick(20).event,'idle');
  }
});
test('a blocked level that ends while busy is discarded, custom priority survives preset drag',()=>{
  const p=player([
    bind('busy',event('rightDown'),{priority:80,clip:'long'}),
    bind('low',{pressed:'left'},{priority:60})
  ],{events:{idle:'rest',dragStart:'b',drag:'a',dragEnd:'b'}});
  tap(p,'right',0);
  p.input('leftDown',250,point(10));
  p.input('motion',260,point(50));
  assert.equal(p.tick(500).event,'busy');
  p.input('leftUp',600);
  assert.equal(p.tick(1100).event,'idle');
  assert.equal(p.inspect().log.length,1);
});
test('loop yields to higher priority until the one-shot ends, and resumes only if still true',()=>{
  const p=player([
    bind('watch',compare('distance',80,'<='),{play:'loop',clip:'b'}),
    bind('jump',event('leftDown'),{priority:70})
  ]);
  const loop=p.tick(0,point(30));
  assert.equal(loop.event,'watch');
  assert.equal(p.tick(50),loop);
  tap(p,'left',80,point(20));
  assert.equal(p.tick(90).event,'jump');
  assert.equal(p.tick(180).event,'watch');
  assert.equal(p.tick(180).startedMs,180);
  assert.equal(p.tick(200,point(140)).event,'idle');
  tap(p,'left',210,point(140));
  assert.equal(p.tick(310).event,'idle');
});
test('stable ties favor the first enabled rule, then presets; cooldown is inclusive',()=>{
  const p=player([
    bind('disabled',event('leftDown'),{priority:90,enabled:false}),
    bind('first',event('leftDown'),{priority:40,cooldownMs:300}),
    bind('second',event('leftDown'),{priority:40,cooldownMs:300})
  ],{events:{idle:'rest',leftDown:'b'}});
  for(const [at,id] of [[0,'first'],[120,'second'],[230,'leftDown'],[300,'first']]){
    tap(p,'left',at);
    assert.equal(p.tick(at+1).event,id);
  }
});
test('motion velocity, acceleration, clockwise direction, offsets and stop reset',()=>{
  const p=player([bind('east',{all:[event('motion'),compare('speed',300),compare('direction',0,'==')]})]);
  p.input('motion',0,point(5,6));
  p.input('motion',50,point(25,6));
  assert.equal(p.tick(50).event,'east');
  let m=p.inspect().metrics;
  assert.deepEqual([m.speed,m.velocityX,m.velocityY,m.acceleration,m.dx,m.direction,m.offsetX],[400,400,0,8000,20,0,25]);
  p.input('motion',100,point(25,11));
  p.tick(100);m=p.inspect().metrics;
  assert.deepEqual([m.speed,m.dy,m.direction,m.acceleration,m.movingMs],[100,5,90,-6000,100]);
  p.tick(250);m=p.inspect().metrics;
  assert.deepEqual([m.speed,m.direction,m.stillMs,m.idleMs],[0,undefined,150,150]);
});
test('follow progress and distance can change on a render tick without new input',()=>{
  const p=player([bind('tired',{all:[event('chasing'),compare('chasingMs',800)]})],
    {position:{mode:'follow',distance:50,speed:100}});
  p.input('motion',0,point(200));
  const at=x=>({point:{x:200,y:0},target:{center:{x,y:0},radius:100}});
  assert.equal(p.tick(799,at(79)).event,'idle');
  assert.equal(p.tick(800,at(80)).event,'tired');
  p.tick(1600,at(150));
  assert.equal(p.inspect().metrics.distance,50);
  assert.equal(p.inspect().metrics.chasingMs,0);
});
test('each work controls long press, double tap, drag distance, stop, sleep and wheel gap',()=>{
  const work={events:{idle:'rest',leftLongPress:'a',leftDoubleClick:'a',leftClick:'b',
    move:'a',drag:'a',dragStart:'b',stop:'a',inactive:'a',wheelDown:'a'},
    recognition:{longPressMs:180,doubleClickMs:80,dragDistance:14,stopAfterMs:50,inactiveAfterMs:810,wheelGapMs:45}};
  const p=player([],work);
  p.input('leftDown',0,point(0));p.input('motion',10,point(12));
  assert.equal(p.tick(59).event,'move');
  assert.equal(p.tick(60).event,'stop');
  assert.equal(p.tick(180).event,'leftLongPress');
  p.input('motion',190,point(14));
  assert.equal(p.tick(190).event,'dragStart');
  p.input('leftUp',191);
  tap(p,'left',300);tap(p,'left',379);
  assert.equal(p.tick(380).event,'leftDoubleClick');
  p.input('wheel',500,{wheelY:2});p.input('wheel',544,{wheelY:2});
  assert.equal(p.tick(544).startedMs,500);
  p.input('wheel',545,{wheelY:2});
  assert.equal(p.tick(545).startedMs,545);
  assert.equal(p.tick(1354).event,'idle');
  assert.equal(p.tick(1355).event,'inactive');
});
test('disabled gestures do not add pending double-click latency or a new tracker',()=>{
  const p=player([
    bind('disabled',{any:[event('leftDoubleClick'),{orbit:{}}]},{enabled:false})
  ],{events:{idle:'rest',leftClick:'a'}});
  tap(p,'left',0);
  assert.equal(p.tick(1).event,'leftClick');
  assert.equal(p.usesOrbit(),false);
  assert.deepEqual(p.orbitOptions(),[]);
});
test('diagnostics keep six records and return isolated copies',()=>{
  const p=player([bind('now',event('scroll'))]);
  for(let i=0;i<18;i++)p.input('wheel',i,{wheelY:i});
  const data=p.inspect();
  assert.equal(data.log.length,6);
  assert.equal(data.lastRule.atMs,17);
  data.log[0].id='changed';data.metrics.x=-999;
  assert.equal(p.inspect().log[0].id,'now');
  assert.notEqual(p.inspect().metrics.x,-999);
});
test('read-only progress for timing, count, order, cooldown and waiting never consumes input',()=>{
  const p=player([
    bind('timer',{hold:{ms:1200,when:{pressed:'right'}}},{cooldownMs:3000}),
    bind('taps',{count:{withinMs:300,times:3,when:event('middleDown')}}),
    bind('order',{sequence:{withinMs:400,steps:[event('rightDown'),event('middleDown'),event('leftDown')]}})
  ]);
  p.input('rightDown',0);
  tap(p,'middle',75);
  p.tick(140);
  const get=()=>p.inspect().rules;
  assert.deepEqual(get().map(r=>r.progress[0].value),[140,1,2]);
  get()[0].progress[0].value=900;
  assert.equal(get()[0].progress[0].value,140);
  p.tick(401);
  assert.deepEqual(get().map(r=>r.progress[0].value),[401,0,0]);
  assert.equal(p.tick(1200).event,'timer');
  p.tick(1800);
  assert.equal(get()[0].cooldownLeftMs,2400);
});
test('spatial metrics never leak a stale pointer or trigger a fake attached target',()=>{
  const p=player([bind('edge',compare('x',0,'<=')),bind('near',compare('distance',100,'<='))],
    {position:{mode:'attach'}});
  assert.equal(p.tick(0).event,'idle');
  assert.equal(p.tick(1,point(22)).event,'idle');
  p.input('cancel',10);
  p.tick(20);
  assert.equal(p.inspect().metrics.x,undefined);
  assert.equal(p.inspect().metrics.distance,undefined);
});

test('regions use the local reference square, scale uniformly and include their boundary',()=>{
  const patch={region:{shape:'rect',x:.5,y:.75,width:.2,height:.25}};
  const make=()=>player([bind('patch',{all:[event('leftClick'),patch]},{priority:40,clip:'b'})],
    {events:{idle:'rest',leftClick:'a'}});
  for(const radius of [18,48,74.5,123]){
    const p=make();
    assert.ok(p.usesRegions());
    for(const [i,[x,y,expected]] of [[.5,.75,'b'],[.4,.625,'b'],[.6,.875,'b'],[.399,.7,'a'],[.5,.876,'a'],[.5,.5,'a']].entries()){
      const cx=517.25,cy=289.5;
      const at=i*10;
      tap(p,'left',at,{point:{x:cx+(x-.5)*2*radius,y:cy+(y-.5)*2*radius},target:{center:{x:cx,y:cy},radius}});
      assert.equal(p.tick(at+1).clip,expected);
    }
  }
  const preview=make(),sample=point(0,25,200);
  sample.target.size=100;
  tap(preview,'left',1,sample);
  assert.equal(preview.tick(2).clip,'b','preview scale and orbit radius are independent');
});
test('ellipses miss corners and unavailable, attached or disabled regions cannot fire',()=>{
  const spot={region:{shape:'ellipse',x:.5,y:.5,width:.6,height:.8}};
  const rule=bind('circle',spot,{play:'loop'});
  const p=player([rule]);
  assert.equal(p.tick(0).clip,'rest');
  assert.equal(p.tick(5,point(0,0)).clip,'a');
  assert.equal(p.tick(9,point(30,0)).clip,'a');
  assert.equal(p.tick(10,point(29,39)).clip,'rest');
  assert.equal(p.tick(12,point(0,-40)).clip,'a');
  assert.equal(p.tick(17,{target:null}).clip,'rest');
  assert.equal(p.tick(19,point(0,0,0)).clip,'rest');
  const attached=player([rule],{position:{mode:'attach'}});
  assert.equal(attached.tick(5,point(0,0)).clip,'rest');
  const off=player([{...rule,enabled:false}]);
  assert.equal(off.usesRegions(),false);
  assert.equal(off.tick(2,point(0,0)).clip,'rest');
});
test('a smaller priority-tied zone wins in authored order without delaying single or repeated clicks',()=>{
  const first=bind('inset',{all:[event('leftClick'),{region:{shape:'rect',x:.5,y:.7,width:.16,height:.2}}]},{priority:40,clip:'b'});
  const second=bind('outline',{all:[event('leftClick'),{region:{shape:'ellipse',x:.5,y:.5,width:.8,height:1}}]},{priority:40,clip:'long'});
  const p=player([first,second],{events:{idle:'rest',leftClick:'a'}});
  for(const [at,x,y,clip] of [[0,0,20,'b'],[50,0,0,'long'],[100,61,0,'a'],[145,61,0,'a'],[167,0,20,'b']]){
    tap(p,'left',at,point(x,y));
    const play=p.tick(at+1);
    assert.equal(play.clip,clip);assert.equal(play.startedMs,at+1);
  }
  assert.deepEqual(p.inspect().log.map(x=>x.id),['inset','leftClick','leftClick','outline','inset']);
});
test('regions combine with hold timers, leave/re-entry and cancel',()=>{
  const when={hold:{ms:100,when:{region:{shape:'ellipse',x:.5,y:.5,width:.4,height:.4}}}};
  const p=player([bind('pause',when)]);
  p.input('motion',0,point(0,0));
  p.input('motion',90,point(31,31));
  p.input('motion',93,point(0,0));
  assert.equal(p.tick(192).event,'idle');
  assert.equal(p.tick(193).event,'pause');
  p.input('cancel',201);
  assert.equal(p.tick(399).event,'idle');
});

test('a loop that lost its first frame chooses and commits once on first actual entry',()=>{
  for(const retry of ['active','whileTrue','drop'])for(const delayed of [true,false]){
    const p=player([bind('waiting',{pressed:delayed?'right':'left'},{
      priority:5,retry,play:'loop',clip:'b',choices:['long'],setState:'shown'
    })],{initialState:'start',events:{idle:'rest',leftDown:'a'}});
    p.input('leftDown',0,point(0));
    if(delayed)p.input('rightDown',20,point(0));
    assert.equal(p.tick(33).clip,'a');
    assert.equal(p.inspect().state,'start');
    assert.equal(p.tick(111).event,retry==='drop'?'idle':'waiting');
    assert.equal(p.inspect().state,retry==='drop'?'start':'shown');
    p.tick(140);
    assert.equal(p.inspect().log.filter(t=>t.id==='waiting').length,retry==='drop'?0:1);
  }
});

test('a blocked timer skips missed windows without queuing another window',()=>{
  const schedule={clock:'timeMs',blockedBy:['systemBusy'],afterMs:[100,100],durationMs:[80,80],repeatMs:[40,40]};
  for(const [start,resume,next] of [[70,145,220],[70,800,840],[120,800,840]]){
    const p=player([bind('occasion',{schedule},{play:'loop'})]);
    assert.equal(p.tick(0).clip,'rest');
    if(start>100)assert.equal(p.tick(100).clip,'a');
    p.input('busy',start,{value:1});
    for(const t of [start,(start+resume)/2,resume-1])assert.equal(p.tick(t).clip,'rest');
    p.input('busy',resume,{value:0});
    assert.equal(p.tick(resume).clip,resume<180?'a':'rest');
    if(resume<180)assert.equal(p.tick(180).clip,'rest');
    assert.equal(p.tick(next-1).clip,'rest');
    assert.equal(p.tick(next).clip,'a');
  }
  for(const blockedBy of [['leftClick'],['frame'],['move','move']])
    assert.throws(()=>player([bind('timer',{schedule:{...schedule,blockedBy}})]),{code:'SCHEMA'});
});

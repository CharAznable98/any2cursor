import {test} from 'node:test';
import assert from 'node:assert/strict';
import {work as sample,clips} from './fixture.mjs';
import {createSession,bindWork} from '../../review/sdk.mjs';
import {defaults} from '../src/preferences.mjs';

const display={id:'main',width:2400,height:1000};
const origin={x:1200,y:500};

function fixture(work=sample,animations=clips){
  const session=createSession(work,animations,display,defaults.size/2,0,origin);
  let seq=0,now=0;
  function input(x,type='motion',buttons=0){
    session.accept({type,display,atMs:now,seq:++seq,point:{x,y:origin.y},buttons});
    return session.frame(now);
  }
  function to(at){
    let frame;
    while(now<at){
      now=Math.min(at,now+10);
      frame=session.frame(now);
    }
    return frame;
  }
  return {input,to,session};
}
test('slow steps are visible, remaining inside the stopping distance does not run in place',()=>{
  const {to,input}=fixture();
  assert.equal(input(1220).playback.clip,'idle');
  to(10);input(1265);
  const end=to(20);
  assert.equal(end.playback.clip,'follow');
  assert.equal(end.center.x,1203);
  assert.equal(to(30).playback.startedMs,end.playback.startedMs);
  assert.equal(to(132).playback.clip,'idle');
  to(300);assert.equal(input(1203).playback.clip,'idle');
});
test('keeps running after mouse stops and settles 62 DIP away, with no fall on short trips',()=>{
  const {input,to}=fixture();
  input(1620);
  const run=to(380);
  assert.equal(run.playback.clip,'follow');
  assert.equal(run.center.x,1428);
  assert.ok(run.yaw>.8);
  assert.equal(to(555).playback.clip,'follow');
  const stop=to(630);
  assert.equal(stop.center.x,1558);
  assert.equal(stop.playback.clip,'idle');
  assert.equal(to(1300).yaw,0);
  assert.equal(to(6550).playback.clip,'doze');
});
test('integer mouse steps preserve a single gait through sparse and irregular frames',()=>{
  for(const fps of [30,60,120,144])for(const speed of [10,23,40,355]){
    const {session,input}=fixture();
    input(1262);
    let start,lastX=1262,lastStep=0,previousYaw=0;
    for(let i=1;i<=3*fps;i++){
      const t=i*1000/fps+(i%3)*.5,x=1262+Math.round(t*speed/1000);
      if(x!==lastX){
        session.accept({type:'motion',atMs:t,seq:i+1,display,point:{x,y:500}});
        lastX=x;lastStep=t;
      }
      const frame=session.frame(t);
      if(x===1262)continue;
      start??=frame.playback.startedMs;
      assert.equal(frame.playback.clip,'follow');
      assert.equal(frame.playback.startedMs,start);
      assert.ok(frame.yaw>=previousYaw);
      previousYaw=frame.yaw;
    }
    const stop=session.frame(lastStep+130);
    assert.equal(stop.playback.clip,'idle');
    assert.equal(stop.center.x,lastX-62);
    assert.equal(session.inspect().log.filter(e=>e.clip==='follow').length,1);
  }
});
test('a bridged step never advances the trip timer or hides an interrupt',()=>{
  const {input,to,session}=fixture();
  input(1264);
  for(let i=1;i<=9;i++){
    to(50*i);input(1264+i);
    assert.equal(to(50*i+20).playback.clip,'follow');
  }
  input(2270);
  assert.equal(to(520).playback.clip,'follow');
  assert.equal(to(989).playback.clip,'follow');
  assert.equal(to(990).playback.clip,'fall');
  session.reset(990);
  assert.equal(to(1000).playback.clip,'idle');
  const q=fixture();
  q.input(1265);q.to(30);
  assert.equal(q.input(1265,'rightDown',2).playback.clip,'wave');
});
test('without a stride gap the last physical step ends the chase as before',()=>{
  const work=structuredClone(sample);
  delete work.recognition.chaseGapMs;
  const {input,to}=fixture(work);
  input(1265);
  assert.equal(to(10).playback.clip,'follow');
  assert.equal(to(20).playback.clip,'idle');
});
test('facing options keep forward and legacy mirrored one-shots distinct',()=>{
  const vertical=fixture().session;
  vertical.accept({type:'motion',display,seq:1,atMs:0,point:{x:1200,y:990}});
  vertical.frame(0);
  const fall=vertical.frame(520);
  assert.equal(fall.playback.clip,'fall');
  assert.equal(fall.yaw,0);
  assert.equal(fall.playback.mirrorX,undefined);
  const work=structuredClone(sample);
  work.rules[1].facing='mirror';
  const {input,to}=fixture(work);
  input(120);
  assert.equal(to(520).playback.mirrorX,true);
  input(2300);
  assert.equal(to(1200).playback.mirrorX,true);
});
test('trip checks remaining distance at the deadline, including exactly 320 DIP',()=>{
  // 510 ms of displayed motion at 600 DIP/s moves the actor 306 DIP.
  for(const gap of [319.99,320]){
    const {input,to}=fixture();
    input(origin.x+306+gap);
    assert.equal(to(510).center.x,origin.x+306);
    assert.equal(to(520).playback.clip,gap<320?'follow':'fall');
  }
});
test('wheel input cancels a near-complete trip until another unpressed move',()=>{
  const {session,input,to}=fixture();
  input(2370);to(480);
  session.accept({type:'wheel',display,seq:2,atMs:480,point:{x:2370,y:500},buttons:0,wheelY:120});
  assert.equal(to(560).playback.clip,'follow');
  session.accept({type:'motion',display,seq:3,atMs:560,point:{x:2360,y:500},buttons:0});
  assert.equal(to(1079).playback.clip,'follow');
  assert.equal(to(1080).playback.clip,'fall');
});
test('normal desktop frame rates show one complete trip before stopping',()=>{
  for(const fps of [20,30,60,120]){
    const {input,session}=fixture();
    input(2250);
    const clips=[];
    let landing,end;
    for(let i=1;i<=fps*5;i++){
      end=session.frame(1000*i/fps);
      if(end.playback.clip!==clips.at(-1))clips.push(end.playback.clip);
      if(end.playback.clip==='fall'){
        landing??=end.center;
        assert.deepEqual(end.center,landing);
        assert.equal(end.playback.startedMs,520);
      }
    }
    assert.deepEqual(clips,['follow','fall','follow','idle']);
    assert.equal(end.center.x,2250-62);
  }
});
for(const sign of [1,-1])test('long chase, held fall and recovery in direction '+sign,()=>{
  const {input,to,session}=fixture();
  const target=1200+1000*sign;
  input(target);
  const run=to(519);
  assert.equal(run.playback.clip,'follow');
  assert.ok(sign*run.yaw>.8);
  const trip=to(520);
  assert.equal(trip.playback.clip,'fall');
  assert.equal(trip.playback.loop,false);
  assert.equal(trip.playback.holdPosition,true);
  assert.equal(trip.playback.mirrorX,undefined);
  assert.equal(trip.playback.keepHeading,true);
  assert.equal(trip.yaw,run.yaw);
  assert.deepEqual(trip.center,run.center);
  to(1150);input(1200-1000*sign);
  const onFloor=to(1700);
  assert.deepEqual(onFloor.playback,trip.playback);
  assert.deepEqual(onFloor.center,trip.center);
  assert.equal(onFloor.yaw,run.yaw);
  assert.deepEqual(to(2710).center,trip.center);
  const restart=to(2730);
  assert.equal(restart.playback.clip,'follow');
  assert.ok(Math.abs(restart.center.x-trip.center.x)<=12);
  const reverse=to(3400);
  assert.ok(-sign*reverse.yaw>.8);
  assert.equal(reverse.playback.clip,'follow');
  assert.equal(session.inspect().log.filter(x=>x.clip==='fall').length,1);
  assert.equal(to(6000).playback.clip,'idle');
  to(19000);input(target);assert.equal(to(19520).playback.clip,'fall');
});
test('a click can interrupt a fall, releasing the position immediately',()=>{
  const {input,to}=fixture();
  input(2130);
  const tripped=to(650);
  assert.equal(tripped.playback.clip,'fall');
  input(2130,'rightDown',2);
  const reaction=to(710);
  assert.equal(reaction.playback.clip,'wave');
  assert.ok(reaction.center.x>tripped.center.x);
});
test('dragging, fixed mode and attached mode do not trigger a fall',()=>{
  const drag=fixture();
  drag.input(1220,'leftDown',1);
  drag.to(50);drag.input(2300,'motion',1);
  assert.equal(drag.to(790).playback.clip,'follow');
  drag.input(2300,'leftUp');
  assert.equal(drag.to(830).playback.clip,'follow');
  assert.equal(drag.to(2150).playback.clip,'idle');
  assert.ok(!drag.session.inspect().log.some(x=>x.clip==='fall'));
  for(const position of [{mode:'fixed',x:.5,y:.5},{mode:'attach'}]){
    const {input,to}=fixture({...sample,position});
    input(2100);
    const state=to(700);
    assert.equal(state.playback.clip,'idle');
    assert.equal(state.center.x,position.mode==='fixed'?1200:2100);
  }
});
test('changing the work changes both the trigger and the selected clip',()=>{
  const work=structuredClone(sample),trip=work.rules.find(r=>r.holdPosition);
  trip.when.all[0].hold.ms=200;trip.when.all[1].value=100;
  trip.id='自选反应';trip.clip='wave';
  const {input,to}=fixture(work);
  input(1520);
  assert.equal(to(190).playback.clip,'follow');
  assert.equal(to(200).playback.clip,'wave');
  assert.equal(to(220).playback.event,trip.id);
  trip.play='loop';
  assert.throws(()=>bindWork(work,[...clips.keys()]),{code:'RULE'});
  delete trip.play;delete trip.clip;trip.setState='跳';
  assert.throws(()=>bindWork(work,[...clips.keys()]),{code:'RULE'});
});
test('reset cancels the held pose and removes left-facing orientation',()=>{
  const {input,to,session}=fixture();
  input(200);assert.equal(to(820).playback.clip,'fall');
  session.reset(820);
  const restored=to(840);
  assert.equal(restored.playback.clip,'idle');
  assert.equal(restored.yaw,0);
  assert.equal(restored.playback.mirrorX,undefined);
});

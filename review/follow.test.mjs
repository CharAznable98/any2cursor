// Exercise the shipped rules with clip lengths read from the actual desktop
// GLB. The core-only distribution uses the synthetic fixtures in desktop/.
import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {createSession,followDistance,parseManifest} from './dist/engine/any2cursor.mjs';

const read=path=>readFileSync(new URL('../examples/'+path,import.meta.url));
const work=parseManifest(read('nunu-desktop/manifest.json'));
// Compare the same rig and rules with and without the optional spring.
const classic=structuredClone(work);
delete classic.motion;
const glb=read('nunu-desktop/model.glb');
const model=JSON.parse(glb.subarray(20,20+glb.readUInt32LE(12)));
const clips=new Map(model.animations.map(clip=>[clip.name,
  Math.max(...clip.samplers.map(s=>model.accessors[s.input].max[0]))*1000]));
const home={id:'test',width:8192,height:2160};
const center={x:home.width/2,y:home.height/2};
const gap=size=>followDistance(work.position,size);

function trace(size,hz,seconds,path,source=work){
  const frames=[],session=createSession(source,clips,home,size/2);
  let seq=0,last;
  const d=followDistance(source.position,size);
  for(let i=-Math.floor(hz/2);i<=Math.round(seconds*hz);i++){
    const t=i/hz,atMs=500+1000*t;
    const [x,y,edge]=t>=0?path(t,d):[d,0];
    const p={x:center.x+Math.round(x),y:center.y+Math.round(y)};
    if(last?.x!==p.x||last?.y!==p.y)
      session.accept({type:'motion',display:home,point:p,atMs,seq:++seq});
    if(edge)session.accept({type:edge,display:home,point:p,atMs,seq:++seq});
    last=p;
    const frame=session.frame(atMs);
    if(i>=0)frames.push({...frame,t,x:frame.center.x-center.x,gap:p.x-frame.center.x});
  }
  return frames;
}
const starts=(frames,clip)=>frames.filter((f,i)=>f.playback.clip===clip&&
  frames[i-1]?.playback.startedMs!==f.playback.startedMs);
const line=speed=>(t,d)=>[d+speed*t,0];

test('Kotone Nunu uses a single authored manifest, with a distance floor and responsive spacing',()=>{
  assert.deepEqual(Object.keys(work.clipLabels).sort(),[...clips.keys()].sort());
  assert.deepEqual([72,96,144,192,260].map(gap),[62,62,84,110,147]);
  for(let size=72;size<=260;size+=2){
    const d=gap(size);
    assert.equal(d,Math.max(62,Math.ceil(.54*size+6)));
    const session=createSession(work,clips,home,size/2);
    let seq=0,at=0;
    function tap(x,y,clip){
      const point={x:center.x+x,y:center.y+y};
      session.accept({type:'leftDown',seq:++seq,display:home,atMs:at,point});
      session.accept({type:'leftUp',seq:++seq,display:home,atMs:at+10,point});
      const f=session.frame(at+10);
      assert.equal(f.playback.clip,clip,'size '+size+' at '+[x,y]);
      at+=30;
    }
    // Exact rest points cannot be swallowed by the head or clothing regions.
    for(let degrees=0;degrees<360;degrees++){
      const angle=degrees*Math.PI/180;
      tap(d*Math.cos(angle),d*Math.sin(angle),'punchLeft');
    }
    tap(0,-.16*size,'pat');
    tap(0,.265*size,'lucky');
  }
});
test('isolated micro-steps do not twitch, and sustained 8 DIP/s motion has one running clock',()=>{
  for(const hz of [30,60,120,144]){
    for(const v of [2,4]){
      const micro=trace(96,hz,2,line(v));
      assert.equal(trace(96,hz,2,line(v),classic).at(-1).x,v*2);
      assert.ok(Math.abs(micro.at(-1).x-v*2)<.01);
      assert.ok(micro.every(f=>!f.yaw&&f.playback.clip==='idle'));
    }
    for(const v of [8,10,30,120,300,600]){
      const frames=trace(96,hz,2,line(v));
      const clip=v<150?'walk':'follow';
      assert.equal(starts(frames,clip).length,1,'speed '+v+' at '+hz+' Hz');
      assert.equal(frames.at(-1).playback.clip,clip);
      // A damped spring follows a moving goal with a speed-dependent
      // lag. Check the steady-state lag, then the actual stopping radius.
      const {response,damping}=work.motion.follow;
      const lag=v*(2*damping/response-.5/hz);
      assert.ok(Math.abs(frames.at(-1).gap-62-lag)<1);
      assert.ok(frames.every(f=>f.gap>=62-1e-5));
      const settled=trace(96,hz,2.35,(t,d)=>[d+Math.min(t,2)*v,0]);
      assert.equal(settled.at(-1).gap,62);
      const direct=trace(96,hz,2,line(v),classic);
      assert.ok(direct.at(-1).gap>=62-1e-5&&direct.at(-1).gap<63);
    }
  }
});
test('a reversal turns inside the stopping circle before the next physical step',()=>{
  for(const size of [96,144,192,260]){
    const frames=trace(size,60,2.3,(t,d)=>[d+300*(1-Math.abs(t-1)),0]);
    const left=frames.find(f=>f.t>1&&f.yaw<0);
    const [first,back]=frames.filter((f,i)=>f.playback.phase!==undefined&&frames[i-1]?.playback.phase===undefined);
    assert.ok(first.t<.04&&back.t>left.t);
    assert.equal(starts(frames,'turn').length,1);
    assert.ok(['turn','idle'].includes(left.playback.clip));
    const direct=trace(size,60,2.3,(t,d)=>[d+300*(1-Math.abs(t-1)),0],classic);
    const old=direct.find(f=>f.t>1&&f.yaw<0);
    assert.equal(old.x,300);
    if(size===96)assert.ok(old.t>=1.25&&old.t<=1.28);
    assert.ok(left.x<300&&left.x>290);
    assert.ok(Math.abs(left.t-old.t)<=2/60+1e-6);
    assert.ok(frames.every((f,i)=>!i||Math.abs(f.yaw-frames[i-1].yaw)<.4));
  }
});
test('speed and scale adjust the existing playhead while one-shots keep their original duration',()=>{
  for(const hz of [30,60,120]){
    const motion=trace(96,hz,3,(t,d)=>[d+Math.min(1,t)*120+Math.min(1,Math.max(t-1,0))*360+Math.max(t-2,0)*600,0]);
    assert.equal(starts(motion,'follow').length,1);
    assert.equal(starts(motion,'walk').length,1);
    assert.equal(motion[hz].playback.clip,'walk');
    assert.equal(motion[hz].playback.rate,1.91);
    assert.ok(Math.abs(motion[2*hz].playback.rate-1.3)<=.01);
    assert.ok(Math.abs(motion[3*hz].playback.rate-1.67)<=.01);
    for(let i=1;i<motion.length;i++){
      const prev=motion[i-1].playback,cur=motion[i].playback;
      if(prev.phase===undefined)continue;
      assert.ok(cur.phase>=0&&cur.phase<1);
      const cycles=cur.elapsedMs/clips.get(cur.clip)-prev.elapsedMs/clips.get(prev.clip);
      assert.ok(cycles>=0&&cycles<.17,'no phase reset, including the switching frame');
      const stride=work.rules.find(rule=>rule.clip==='follow').stride;
      const running=cur.clip==='follow'?1-cur.partnerWeight:cur.partnerWeight;
      const length=stride.walk.length*(1-running)+stride.length*running;
      assert.ok(Math.abs(cycles-(motion[i].x-motion[i-1].x)/(length*96))<1e-7);
    }
    assert.ok(trace(192,hz,1,line(600)).at(-1).playback.rate<motion[3*hz].playback.rate);
  }
});
test('the same 126 pursuit paths preserve forward-fall timing across size changes',()=>{
  const original=structuredClone(work);
  delete original.position.clearance;
  original.rules.find(r=>r.clip==='fall').when.all[1]={metric:'distance',op:'>=',value:320};
  for(const hz of [30,60,120])for(const v of [600,660,720,840,900,1050,1500]){
    const expected=starts(trace(96,hz,2,line(v),original),'fall').map(f=>f.t);
    for(const size of [72,96,120,144,192,260]){
      const actual=starts(trace(size,hz,2,line(v)),'fall').map(f=>f.t);
      assert.deepEqual(actual,expected,'size '+size+' speed '+v+' at '+hz+' Hz');
    }
  }
  for(const size of [96,192,260]){
    const frames=trace(size,60,4.7,(t,d)=>[d+1500*Math.min(t,.7),0]);
    const held=frames.filter(f=>f.playback.clip==='fall');
    assert.equal(held.length,132);
    assert.equal(held[0].t,.55);
    assert.ok(held.every(f=>f.x===held[0].x&&f.yaw===held[0].yaw&&f.playback.rate===undefined));
    assert.ok(frames.every((f,i)=>!i||Math.abs(f.x-frames[i-1].x)<=10.00001));
    assert.equal(frames.at(-1).gap,gap(size));
  }
});
test('two turns still trigger dizziness both ways, one turn never does',()=>{
  for(const size of [72,96,144,192,260])for(const hz of [30,60,120])for(const turns of [-2,-1,1,2]){
    const r=size*.4;
    const frames=trace(size,hz,2,t=>[r*Math.cos(turns*Math.PI*t),r*Math.sin(turns*Math.PI*t)]);
    assert.equal(starts(frames,'dizzy').length,Math.abs(turns)===2?1:0);
  }
});

test('all 165 steady pursuits retain their contact clock and scale with the work',()=>{
  for(const size of [72,96,144,192,260])for(const hz of [30,60,120]){
    const rates=[];
    for(const v of [30,60,120,180,240,300,360,420,480,540,600]){
      const f=trace(size,hz,2,line(v)).slice(hz+1);
      const first=f[0].playback;
      assert.ok(first.phase!==undefined);
      assert.ok(f.every(row=>row.playback.startedMs===first.startedMs&&row.playback.clip===first.clip));
      const count=f.at(-1).playback.elapsedMs/clips.get(first.clip)-first.elapsedMs/clips.get(first.clip);
      assert.ok(count>0);
      const mean=f.reduce((sum,r)=>sum+r.playback.rate,0)/hz;
      assert.ok(Math.abs(count*hz/(hz-1)-mean*1000/clips.get(first.clip))<.06);
      rates.push(mean*1000/clips.get(first.clip));
    }
    assert.ok(rates.every((n,i)=>!i||n>rates[i-1]),'cadence '+size+' '+hz+' '+rates);
  }
});

test('petting is held at the head, interruptible precisely when leaving the stopping circle',()=>{
  const pat=(t,x)=>[x,-15,t===.05?'leftDown':t===8/60?'leftUp':null];
  for(const moving of [true,false]){
    const f=trace(96,60,2.3,t=>pat(t,moving?360*Math.max(0,t-.2):0));
    const held=f.filter(a=>a.playback.clip==='pat');
    assert.equal(held[0].t,8/60);
    assert.ok(held.every(a=>a.x===0));
    if(moving){
      assert.equal(held.at(-1).t,22/60);
      assert.equal(starts(trace(96,60,2.3,t=>pat(t,360*Math.max(0,t-.2)),classic),'follow')[0].t,23/60);
      assert.ok(f[23].x>0&&f[23].playback.clip!=='pat');
      assert.ok(starts(f,'follow')[0].t<=25/60);
    }else assert.equal(held.length,114);
  }
});
test('a moving wave and a punch keep the legs on the uninterrupted chase',()=>{
  const clean=trace(96,60,3,line(360));
  const reacting=trace(96,60,3,(t,d)=>[d+t*360,0,
    t===.5?'middleDown':t===.55?'middleUp':t===1.5?'rightDown':t===1.55?'rightUp':null]);
  assert.equal(reacting[37].playback.clip,'wave');
  assert.equal(reacting[97].playback.clip,'punchRight');
  for(const [i,f] of reacting.entries()){
    if(f.playback.underlay)assert.deepEqual(f.playback.bones,['Coat']);
    assert.deepEqual(f.playback.underlay??f.playback,clean[i].playback);
    assert.equal(f.yaw,clean[i].yaw);
  }
});
test('a stop settles once, a renewed pursuit releases the brake',()=>{
  const f=trace(96,60,1.5,(t,d)=>[d+360*(Math.min(.5,t)+Math.max(0,t-.8)),0]);
  assert.equal(starts(f,'brake').length,1);
  assert.equal(f[45].playback.clip,'brake');
  assert.equal(trace(96,60,1.5,(t,d)=>[d+360*(Math.min(.5,t)+Math.max(0,t-.8)),0],classic)[49].playback.clip,'follow');
  assert.ok(f[49].x>f[48].x&&f[49].playback.clip!=='brake');
  assert.equal(f[51].playback.clip,'follow');
});
test('the coin comes out on idle, goes away on approach, and a new input wakes Nunu',()=>{
  const rests=trace(96,30,28,(t,d)=>[t>=27?d-5:d,0]);
  // The setup establishes the previous input 500 ms before the trace.
  for(const [t,clip] of [[5,'idle'],[6,'polish'],[11,'idle'],[15,'stretch'],[26,'doze'],[27,'wake']])
    assert.equal(rests[30*t].playback.clip,clip);
  const near=trace(96,30,9,(t,d)=>[t<7?d:42,0]);
  assert.equal(near[7*30].playback.clip,'stash');
  assert.equal(starts(near,'stash').length,1);
  assert.equal(near.at(-1).playback.clip,'idle');
});

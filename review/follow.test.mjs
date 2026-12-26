// Exercise the shipped rules with clip lengths read from the actual desktop
// GLB. The core-only distribution uses the synthetic fixtures in desktop/.
import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {createSession,followDistance,parseManifest} from './dist/engine/any2cursor.mjs';

const read=path=>readFileSync(new URL('../examples/'+path,import.meta.url));
const work=parseManifest(read('nunu-desktop/manifest.json'));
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
    const [x,y]=t>=0?path(t,d):[d,0];
    const p={x:center.x+Math.round(x),y:center.y+Math.round(y)};
    if(last?.x!==p.x||last?.y!==p.y)
      session.accept({type:'motion',display:home,point:p,atMs,seq:++seq});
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
  assert.deepEqual(parseManifest(read('nunu/manifest.json')),work);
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
      assert.equal(micro.at(-1).x,v*2);
      assert.ok(micro.every(f=>!f.yaw&&f.playback.clip==='idle'));
    }
    for(const v of [8,10,30,120,300,600]){
      const frames=trace(96,hz,2,line(v));
      assert.equal(starts(frames,'follow').length,1,'speed '+v+' at '+hz+' Hz');
      assert.equal(frames.at(-1).playback.clip,'follow');
      // Integer sampling at the speed cap can leave a sub-DIP remainder.
      assert.ok(frames.at(-1).gap>=62-1e-5&&frames.at(-1).gap<63);
    }
  }
});
test('a reversal turns inside the stopping circle before the next physical step',()=>{
  for(const size of [96,144,192,260]){
    const frames=trace(size,60,2.3,(t,d)=>[d+300*(1-Math.abs(t-1)),0]);
    const left=frames.find(f=>f.t>1&&f.yaw<0);
    const [first,back]=starts(frames,'follow');
    assert.ok(first.t<.04&&back.t>left.t);
    assert.equal(left.playback.clip,'idle');
    assert.equal(left.x,300);
    if(size===96)assert.ok(left.t>=1.25&&left.t<=1.28);
    assert.ok(frames.every((f,i)=>!i||Math.abs(f.yaw-frames[i-1].yaw)<.4));
  }
});
test('speed and scale adjust the existing playhead while one-shots keep their original duration',()=>{
  for(const hz of [30,60,120]){
    const motion=trace(96,hz,3,(t,d)=>[d+Math.min(1,t)*120+Math.min(1,Math.max(t-1,0))*360+Math.max(t-2,0)*600,0]);
    assert.equal(starts(motion,'follow').length,1);
    assert.equal(motion[hz].playback.rate,.75);
    assert.equal(motion[2*hz].playback.rate,1);
    assert.equal(motion[3*hz].playback.rate,1.35);
    for(let i=1;i<motion.length;i++){
      const prev=motion[i-1].playback,cur=motion[i].playback;
      if(prev.clip!=='follow')continue;
      assert.ok(Math.abs(cur.elapsedMs-prev.elapsedMs-prev.rate*1000/hz)<1e-6);
    }
    assert.equal(trace(192,hz,1,line(600)).at(-1).playback.rate,.83);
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

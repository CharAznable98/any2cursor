import {test} from 'node:test';
import assert from 'node:assert/strict';
import {AnimationClip,NumberKeyframeTrack,Object3D} from 'three';
import {createAnimator} from './animation.mjs';
import {createPlayer} from './behavior.mjs';

function rig(){
  const root=new Object3D();
  const data={rest:[0,0,0],stride:[0,10,0],reach:[-4,-4,-4]};
  const clips=Object.entries(data).map(([name,keys])=>new AnimationClip(name,1,[
    new NumberKeyframeTrack('.position[x]',[0,.5,1],keys)
  ]));
  const player=createAnimator(root,clips,Object.keys(data));
  return {...player,x:()=>root.position.x};
}
function near(x,expected){assert.ok(Math.abs(x-expected)<1e-5,x+' vs '+expected);}

test('reversing a partial crossfade retains the visible pose and the running phase',()=>{
  const a=rig();
  a.play('stride',true,200);
  near(a.x(),4);
  a.play('rest',true,0,.1);
  a.update(.05);
  near(a.x(),2.5);
  a.play('stride',true,0,.1);
  near(a.x(),2.5);
  a.update(.1);
  near(a.x(),7);
});
test('a third action can interrupt a blend without a jump or leftover weight',()=>{
  const a=rig();
  a.play('rest');
  a.play('stride',true,200,.1);
  a.update(.05);
  near(a.x(),2.5);
  a.play('reach',false);
  near(a.x(),2.5);
  a.update(1.3);
  near(a.x(),-4);
  a.play('stride',true,2350,0);
  near(a.x(),7);
  a.update(.15);
  near(a.x(),10);
  a.play('rest');
  a.update(.04);
  a.play('stride',true,50,0);
  near(a.x(),1); // reshow after occlusion must seek, even mid-fade
  a.stop();
  near(a.x(),0);
});
test('switching the winning loop without changing its clip keeps the same clock',()=>{
  const p=createPlayer({events:{idle:'rest',move:'rest'}},new Map([['rest',1000]]));
  const first=p.tick(10);
  p.input('motion',45,{point:{x:3,y:0}});
  assert.equal(p.tick(45).event,'move');
  assert.equal(p.tick(50).startedMs,first.startedMs);
  assert.deepEqual(p.tick(300),first);
});

test('repeated one-shots begin at the displayed pose, then finish on the new clock',()=>{
  const a=rig();
  a.play('stride',false);
  for(let i=0;i<20;i++){
    a.update(.2);
    near(a.x(),4);
    a.play('stride',false);
    near(a.x(),4);
  }
  a.update(.5);near(a.x(),10);
  a.update(.6);near(a.x(),0);
  a.play('stride',false,250,0);near(a.x(),5);
  a.play('stride',false,100,0);near(a.x(),2);
  a.stop();near(a.x(),0);
});
test('a second one-shot can interrupt the first fade-in or a partial return to idle',()=>{
  const a=rig();
  a.play('rest');
  a.play('stride',false,200,.1);
  a.update(.05);
  near(a.x(),2.5);
  a.play('stride',false);near(a.x(),2.5);
  a.update(.1);near(a.x(),2);
  a.play('rest',true,0,.1);
  a.update(.05);near(a.x(),1.5);
  a.play('stride',false);near(a.x(),1.5);
  a.update(.15);near(a.x(),3);
});

test('live rate changes preserve pose and never speed up a reused one-shot',()=>{
  const a=rig();
  a.play('stride',true,100);near(a.x(),2);
  a.setRate(.75);near(a.x(),2);
  a.update(.2);near(a.x(),5);
  a.setRate(1.35);near(a.x(),5);
  a.update(.1);near(a.x(),7.7);
  a.play('stride',false,0,0);a.setRate(2);
  a.update(.2);near(a.x(),4);
  a.play('stride',true,0,0);
  a.update(.2);near(a.x(),4);
});

test('independent node layers fade morph targets and restore the unmasked channels',()=>{
  const root=new Object3D(),face=new Object3D();
  root.add(face);face.name='face';face.morphTargetInfluences=[0,0.2];
  const clips=[new AnimationClip('base',1,[]),new AnimationClip('blink',1,[
    new NumberKeyframeTrack('face.morphTargetInfluences',[0,1],[0,0,1,1])
  ])];
  const a=createAnimator(root,clips,['base','blink'],{clips:{blink:{overlayMs:200}}});
  a.play('base');
  const layer={clip:'blink',nodes:['face'],startedMs:0,elapsedMs:1000};
  a.apply({clip:'base',loop:true,layers:[layer]},100);
  near(face.morphTargetInfluences[0],.5);near(face.morphTargetInfluences[1],.6);
  a.apply({clip:'base',loop:true,layers:[layer]},200);
  near(face.morphTargetInfluences[0],1);
  a.apply({clip:'base',loop:true},220);
  a.apply({clip:'base',loop:true},420);
  near(face.morphTargetInfluences[0],0);near(face.morphTargetInfluences[1],.2);
  a.stop();
});

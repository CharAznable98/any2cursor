// Run the desktop GLB through the real glTF binding and animation mixer.
// Drop only the materials in this headless test. No image decoder is needed.
import {readFileSync} from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {createAnimator} from './animation.mjs';

const bytes=readFileSync(new URL('../examples/nunu-desktop/model.glb',import.meta.url));
const work=JSON.parse(readFileSync(new URL('../examples/nunu-desktop/manifest.json',import.meta.url)));
const end=20+bytes.readUInt32LE(12);
const model=JSON.parse(bytes.subarray(20,end));
const names=model.animations.map(a=>a.name);
for(const mesh of model.meshes)for(const p of mesh.primitives)delete p.material;
for(const key of ['images','textures','samplers','materials'])delete model[key];
const json=Buffer.from(JSON.stringify(model));
const size=Math.ceil(json.length/4)*4;
const file=Buffer.concat([bytes.subarray(0,20),json,Buffer.alloc(size-json.length,32),bytes.subarray(end)]);
file.writeUInt32LE(file.length,8);file.writeUInt32LE(size,12);
async function rig(){
  const {scene,animations}=await new GLTFLoader().parseAsync(file.buffer.slice(file.byteOffset,file.byteOffset+file.length),'');
  const joints=new Map();
  scene.traverse(n=>{if(n.isBone)joints.set(n.userData.name??n.name,n);});
  assert.equal(joints.size,24);
  return {joints,...createAnimator(scene,animations,names)};
}
function compare(a,b,name){
  const x=a.joints.get(name),y=b.joints.get(name);
  assert.ok(x.position.distanceTo(y.position)<1e-6,name+' translation');
  assert.ok(x.scale.distanceTo(y.scale)<1e-6,name+' scale');
  assert.ok(x.quaternion.angleTo(y.quaternion)<.001,name+' rotation');
}

for(const clip of ['wave','punchLeft','punchRight','lucky','dizzy'])
test('Nunu keeps running while the upper body plays '+clip,async()=>{
  const [combined,legs,arm]=await Promise.all([rig(),rig(),rig()]);
  const body={clip:'follow',loop:true,startedMs:0};
  const gesture={clip,loop:false,startedMs:0,bones:work.clipOptions[clip].bones,underlay:body};
  assert.deepEqual(gesture.bones,['Coat']);
  for(const a of [combined,legs])a.play('follow');
  const frames=Math.floor(arm.play(clip,false)*.03*.75);
  for(let i=0;i<=frames;i++){
    for(const a of [combined,legs,arm])a.update(i?1/30:0);
    combined.apply(gesture,i*1000/30);
    for(const joint of ['Foot.L','Foot.R','Root'])compare(combined,legs,joint);
    if(i>=4)for(const joint of ['Mitt.L','Mitt.R','Sleeve.L','Sleeve.R','Head','Coat'])compare(combined,arm,joint);
  }
  for(let i=0;i<=7;i++){
    combined.update(1/30);legs.update(1/30);
    combined.apply(body,(frames+i+1)*1000/30);
    if(i>=4)for(const name of legs.joints.keys())compare(combined,legs,name);
  }
  combined.stop();legs.stop();
  for(const name of legs.joints.keys())compare(combined,legs,name);
});

test('the rendered feet use the same continuous weight and phase as the travel clock',async()=>{
  const [player,walk,run]=await Promise.all([rig(),rig(),rig()]);
  player.play('walk');walk.play('walk');run.play('follow');
  let prior='walk';
  for(let i=0;i<=160;i++){
    const mix=1-Math.abs(i/80-1),phase=i*.051%1;
    const clip=mix>=.27?'follow':'walk';
    if(prior!==clip)player.play(clip,true);
    prior=clip;
    for(const a of [player,walk,run])a.update(.017);
    walk.apply({clip:'walk',phase},i*17);
    run.apply({clip:'follow',phase},i*17);
    player.apply({clip,phase,partner:clip==='walk'?'follow':'walk',partnerWeight:clip==='walk'?mix:1-mix},i*17);
    for(const foot of ['Foot.L','Foot.R']){
      const expected=walk.joints.get(foot).position.clone().lerp(run.joints.get(foot).position,mix);
      assert.ok(player.joints.get(foot).position.distanceTo(expected)<1e-6,'step '+i+' '+foot);
    }
  }
});

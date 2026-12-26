// Exercise the deliverable itself rather than only the authoring meshes.
import {readFile} from 'node:fs/promises';
import {strict as assert} from 'node:assert';
import Ajv from '../../review/node_modules/ajv/dist/2020.js';
import {schema} from '../../review/schema.mjs';
import {inspect,checkWork} from '../../review/contract.mjs';
import {Matrix4,Vector3,Quaternion} from '../../review/node_modules/three/build/three.module.js';
import {createPlayer} from '../../review/behavior.mjs';
import {createOrbitTracker} from '../../review/orbit.mjs';
import {fileURLToPath} from 'node:url';
process.chdir(fileURLToPath(new URL('.',import.meta.url)));

const folder=process.argv.includes('--compact')?'../../examples/nunu-desktop':'../../examples/nunu';
const data=await readFile(folder+'/model.glb');
const {names,issues}=await inspect(data);
assert.equal(issues.numWarnings,0);
assert.deepEqual(names,['idle','follow','pat','wave','lucky','dizzy','doze','fall','punchLeft','punchRight']);
const work=checkWork(JSON.parse(await readFile(folder+'/manifest.json','utf8')),names,new Ajv().compile(schema));
assert.deepEqual(new Set([...Object.values(work.events),...work.rules.map(rule=>rule.clip)]),new Set(names));
const g=JSON.parse(data.subarray(20,20+data.readUInt32LE(12)));
assert.equal(g.skins.length,1);
assert.equal(g.scenes[g.scene].name,'Kotone Nunu');
assert.equal(work.title,'琴音努努');
assert.equal(g.skins[0].joints.length,24);
assert.deepEqual(Object.keys(work.clipLabels).sort(),[...names].sort());
assert.equal(work.events.leftDoubleClick,undefined);
assert.ok(g.images.every(i=>i.bufferView!=null&&!i.uri));
assert.equal(g.images.length,5);
const binary=28+data.readUInt32LE(12);
const components={SCALAR:1,VEC2:2,VEC3:3,VEC4:4,MAT4:16};
const typed={5126:Float32Array,5125:Uint32Array,5123:Uint16Array,5121:Uint8Array};
function unpack(i){
  const a=g.accessors[i],v=g.bufferViews[a.bufferView];
  const size=components[a.type];
  const start=data.byteOffset+binary+v.byteOffset+(a.byteOffset||0);
  return new (typed[a.componentType])(data.buffer,start,size*a.count);
}
const clipByName=new Map();
for(const a of g.animations){
  const state=new Map();
  for(const {sampler,target} of a.channels){
    const name=g.nodes[target.node].name+'.'+target.path;
    const {input,output}=a.samplers[sampler],keys=unpack(input),values=unpack(output);
    const d=components[g.accessors[output].type];
    assert(!state.has(name));state.set(name,{keys,values,d});
    assert.equal(keys[0],0);
    assert.equal(values.length,d*keys.length);
    for(let i=0;i<d;i++)assert(Math.abs(values[i]-values[values.length-d+i])<.00005,name+' is not seamless in '+a.name);
    for(let i=1;i<keys.length;i++)assert(keys[i]>keys[i-1]);
    if(target.path==='scale')assert(values.every(f=>f>0));
  }
  assert.equal(state.size,g.skins[0].joints.length*3);
  clipByName.set(a.name,state);
}
const max=(a,n,i)=>{
  const {values,d}=clipByName.get(a).get(n);
  return Math.max(...values.filter((v,j)=>j%d===i));
};
for(const clip of names){
  assert.equal(max(clip,'Coin.scale',0)>.8,clip==='lucky');
  assert.equal(max(clip,'Gleam.L.scale',0)>.8,clip==='lucky');
}
const m=clipByName.get('idle');
for(const [name,clip] of [['Swirl','dizzy'],['Happy','pat'],['Rest','doze'],['Rest','fall']]){
  const key=name+'.translation';
  assert(max(clip,key,2)-m.get(key).values[2]>.0022);
}
// Verify the exported motion on both meshes, down to the shoe and eye tracks.
const keyAt=(clip,name,frame,axis)=>{
  const {keys,values,d}=clipByName.get(clip).get(name);
  assert(Math.abs(keys[frame]-frame/30)<1e-6,name+' lost a key');
  return values[frame*d+axis];
};
for(const [frame,lead,back] of [[3,'L','R'],[10,'R','L']]){
  const z=name=>keyAt('follow',name+'.translation',frame,2);
  assert(z('Foot.'+lead)-z('Foot.'+back)>.019);
  assert(z('Sleeve.'+back)-z('Sleeve.'+lead)>.005);
}
assert.equal(clipByName.get('follow').get('Root.translation').keys.length,15);
assert.equal(clipByName.get('fall').get('Root.rotation').keys.length,67);
const pitch=(frame,joint='Root')=>2*Math.asin(keyAt('fall',joint+'.rotation',frame,0))*180/Math.PI;
assert.equal(work.rules.find(r=>r.clip==='fall').facing,'heading');
assert(pitch(15)>84 && pitch(18)<76 && pitch(22)>77);
assert(pitch(15)+pitch(15,'Head')>87);
assert(pitch(41)+pitch(41,'Head')<30);
assert(Math.abs(pitch(66))<.001);
for(let frame=0;frame<=66;frame++){
  for(const axis of [1,2])assert.equal(Math.abs(keyAt('fall','Root.rotation',frame,axis)),0);
  assert.equal(Math.abs(keyAt('fall','Root.translation',frame,0)),0);
}
assert(keyAt('fall','Root.translation',15,2)<-.07);
assert(keyAt('fall','Head.scale',15,2)<.88);
for(const side of ['L','R']){
  assert(keyAt('fall','Sleeve.'+side+'.translation',13,2)>.012);
  const blink=frame=>keyAt('fall','Eyes.'+side+'.scale',frame,1);
  assert(blink(16)<.08 && blink(37)>.95 && blink(66)>.95);
}
// Traverse the exported rig in world space: identify the hand, not a
// mirrored screenshot or just the label. Forward is +Z and left is +X.
function pose(clip,frame){
  const joints={};
  function visit(i,parent){
    const node=g.nodes[i];
    const read=path=>{
      const {keys,values,d}=clipByName.get(clip).get(node.name+'.'+path);
      const start=(keys.length===2?0:frame)*d;
      return values.slice(start,start+d);
    };
    const m=new Matrix4().compose(new Vector3(...read('translation')),
      new Quaternion(...read('rotation')),new Vector3(...read('scale'))).premultiply(parent);
    joints[node.name]=new Vector3().setFromMatrixPosition(m);
    for(const child of node.children??[])visit(child,m);
  }
  visit(g.skins[0].skeleton,new Matrix4());
  return joints;
}
for(const [name,hand,other,sign] of [['punchLeft','Mitt.L','Mitt.R',1],['punchRight','Mitt.R','Mitt.L',-1]]){
  assert.equal(clipByName.get(name).get(hand+'.translation').keys.length,19);
  const first=pose(name,0),contact=pose(name,6),last=pose(name,18);
  assert(sign*contact[hand].x>.04 && sign*contact[other].x<0);
  assert(contact[hand].z-first[hand].z>.028);
  assert(contact[hand].z-contact[other].z>.012);
  assert(first[hand].distanceTo(last[hand])<.00001);
  assert(first[other].distanceTo(last[other])<.00001);
  for(let f=0;f<=18;f++){
    const opposite=pose(sign===1?'punchRight':'punchLeft',f)[other];
    opposite.x*=-1;
    assert(pose(name,f)[hand].distanceTo(opposite)<.00001);
  }
}
// Exercise this exact work in the shared player at small and large scales.
const durations=new Map(g.animations.map(a=>[a.name,g.accessors[a.samplers[0].input].max[0]*1000]));
for(const size of [48,96,192]){
  const p=createPlayer(work,durations);
  const sample=(x,y)=>({point:{x:x*size,y:y*size},target:{center:{x:size/2,y:size/2},radius:size/2}});
  let t=0;
  function click(button,x,y,clip){
    const s=sample(x,y);
    p.input(button+'Down',t,s);
    p.input(button+'Up',t+20,s);
    const play=p.tick(t+20,s);
    assert.equal(play.clip,clip);
    assert.equal(play.startedMs,button==='left'?t+20:t);
    t+=100;
  }
  click('left',.5,.12,'pat');
  click('left',.5,.5,'pat');
  click('left',.5,.765,'lucky');
  click('left',.5,.92,'pat');
  click('left',.05,.08,'punchLeft');
  click('left',.05,.08,'punchLeft');
  click('right',.5,.765,'punchRight');
  click('right',1.5,.5,'punchRight');
  click('middle',.5,.5,'wave');
  click('middle',1.8,.5,'wave');
  p.input('cancel',t);
  p.input('leftDown',t+1,sample(.5,.5));
  p.input('motion',t+30,sample(.95,.5));
  p.input('leftUp',t+40,sample(.95,.5));
  assert.deepEqual(p.inspect().log.map(play=>play.clip),.45*size>work.position.distance?['follow']:[],
    'a drag may start a chase but must never count as a click');
}
for(const sign of [-1,1]){
  const orbit=createOrbitTracker(work.recognition.orbit);
  const events=[];
  for(let i=0;i<=150;i++){
    const t=sign*i*Math.PI/36;
    if(orbit.move(i*12,{x:82*Math.cos(t),y:82*Math.sin(t)},{center:{x:0,y:0},radius:85})){
      events.push(i);
    }
  }
  assert.deepEqual(events,[144]);
}
const prims=g.meshes.flatMap(m=>m.primitives);
const triangles=prims.reduce((n,m)=>n+g.accessors[m.indices].count/3,0);
const vertices=prims.reduce((n,m)=>n+g.accessors[m.attributes.POSITION].count,0);
console.log({vertices,triangles,bytes:data.length,actions:names.length,bones:g.skins[0].joints.length});
console.log('All ten clips close cleanly. Both fists and region clicks passed. Event bindings, expression switches and both 720° gestures passed.');

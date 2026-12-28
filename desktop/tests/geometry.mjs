// Differential test against the standalone authoring SDK. No third-party
// model or JavaScript library is included in the native app or source archive.
import works from '../../examples/works.json' with {type:'json'};
import {readFileSync} from 'node:fs';
import {resolve,basename} from 'node:path';
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {AnimationMixer, Vector3} from '../../review/node_modules/three/build/three.module.js';
import {GLTFLoader} from '../../review/node_modules/three/examples/jsm/loaders/GLTFLoader.js';
import {root,run} from '../build/targets.mjs';

const paths=process.argv.slice(2).map(p=>resolve(p));
process.chdir(root);
if(!paths.length){
  for(const example of Object.values(works))paths.push(resolve('../examples',example,'model.glb'));
}
run(process.env.CARGO||'cargo',['build','--locked','--example','poses']);
const bin=resolve(process.env.CARGO_TARGET_DIR||'target','debug/examples/poses'+(process.platform==='win32'?'.exe':''));

// Remove material references from the copy sent to the JS evaluator. It
// needs positions, joints and animation, and has no DOM-based image decoder.
async function reference(file){
  const data=readFileSync(file),end=20+data.readUInt32LE(12);
  const doc=JSON.parse(data.subarray(20,end));
  for(const mesh of doc.meshes)for(const p of mesh.primitives)delete p.material;
  for(const field of ['images','textures','samplers','materials'])delete doc[field];
  const head=Buffer.from(JSON.stringify(doc));
  const length=4*Math.ceil(head.length/4);
  const glb=Buffer.concat([data.subarray(0,20),head,Buffer.alloc(length-head.length,32),data.subarray(end)]);
  glb.writeUInt32LE(glb.length,8);
  glb.writeUInt32LE(length,12);
  return new GLTFLoader().parseAsync(glb.buffer.slice(glb.byteOffset,glb.byteOffset+glb.length),'');
}
async function compare(file){
  const result=execFileSync(bin,[file,'--surface'],{maxBuffer:128*1024*1024});
  let cursor=result.indexOf(10)+1;
  const {meshes,clips,frames,durations,size}=JSON.parse(result.subarray(0,cursor));
  const {scene,animations,parser}=await reference(file);
  const instances=new Map();
  scene.traverse(mesh=>{
    if(!mesh.isMesh)return;
    let node;
    for(let p=mesh;p&&node===undefined;p=p.parent)node=parser.associations.get(p)?.nodes;
    const group=instances.get(node)||[];
    group.push(mesh);
    instances.set(node,group);
  });
  // GLTFLoader and the Rust importer keep document order within a node.
  // Pair each primitive once, including repeated instances of a mesh.
  const geometry=meshes.map(([node,count,stride])=>{
    const group=instances.get(node);
    const index=group?.findIndex(m=>m.geometry.attributes.position.count===count);
    assert.ok(index>=0,'Missing matching primitive on node '+node);
    return {mesh:group.splice(index,1)[0],count,stride};
  });
  assert.equal(clips.length,animations.length);
  let worst=0,where='',points=0;
  const mixer=new AnimationMixer(scene);
  const pos=new Vector3(),rust=new Vector3();
  for(const [id,clip] of animations.entries()){
    mixer.stopAllAction();
    mixer.clipAction(clip).reset().play();
    assert.ok(Math.abs(durations[id]-1000*clip.duration)<.01);
    for(let frame=0;frame<frames;frame++){
      mixer.setTime((frame+.375)/frames*clip.duration);
      scene.updateMatrixWorld(true);
      for(const {mesh,count,stride} of geometry){
        mesh.skeleton?.update();
        for(let i=0;i<count;i+=stride){
          mesh.getVertexPosition(i,pos).applyMatrix4(mesh.matrixWorld);
          rust.set(result.readFloatLE(cursor),result.readFloatLE(cursor+4),result.readFloatLE(cursor+8));
          cursor+=12;
          const error=pos.distanceTo(rust)/size;
          assert.ok(Number.isFinite(error));
          points++;
          if(error>worst){worst=error;where=clips[id]+' #'+frame+' v'+i;}
        }
      }
    }
  }
  assert.equal(cursor,result.length);
  const tag=basename(file)==='model.glb'?basename(resolve(file,'..')):basename(file);
  console.log(tag,clips.length,'clips,',points,'positions, max relative distance',worst,where);
  assert.ok(worst<1e-5,'Vertex mismatch '+tag+' '+where);
}
for(const file of paths)await compare(file);

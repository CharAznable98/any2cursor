import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {canvasRenderer} from './software.mjs';

// A small render target can exercise the actual CPU skinning path without
// requiring Chromium, a display server, or an installed GPU.
function surface(){
  let pixels;
  const ctx={
    createImageData(w,h){return {data:new Uint8ClampedArray(w*h*4)};},
    putImageData(image){pixels=image.data.slice();}
  };
  const renderer=canvasRenderer({getContext:()=>ctx},Infinity);
  renderer.setSize(100,100,false);
  return scene=>{
    renderer.render(scene,new T.OrthographicCamera(-1,1,1,-1,.01,10));
    return pixels;
  };
}
test('cached rigid transforms match Three skinning with mixed weights, motion and a non-identity bind',()=>{
  const scene=new T.Scene(),draw=surface();
  const geometry=new T.BufferGeometry();
  geometry.setAttribute('position',new T.Float32BufferAttribute([-.5,-.4,0,.6,-.4,0,0,.59,0],3));
  geometry.setAttribute('skinIndex',new T.Uint16BufferAttribute([0,1,0,0,1,0,0,0,0,1,0,0],4));
  geometry.setAttribute('skinWeight',new T.Float32BufferAttribute([1,0,0,0,1,0,0,0,.45,.55,0,0],4));
  const material=new T.MeshBasicMaterial({side:T.DoubleSide});
  const mesh=new T.SkinnedMesh(geometry,material);
  const hip=new T.Bone(),arm=new T.Bone();
  mesh.add(hip);hip.add(arm);scene.add(mesh);
  arm.position.x=.15;
  mesh.position.set(-.02,.05,-1);
  mesh.rotation.z=.16;
  mesh.updateMatrixWorld(true);
  mesh.bind(new T.Skeleton([hip,arm]));
  const simple=new T.Mesh(new T.BufferGeometry(),material);
  simple.matrixAutoUpdate=false;
  const other=new T.Scene();
  other.add(simple);
  for(const theta of [.02,-.5,.29]){
    hip.rotation.z=theta*.38;arm.rotation.z=theta;
    mesh.position.x=theta*.21;
    const actual=draw(scene);
    const points=[0,1,2].map(i=>mesh.getVertexPosition(i,new T.Vector3()));
    simple.geometry=new T.BufferGeometry().setFromPoints(points);
    simple.matrix.copy(mesh.matrixWorld);
    assert.ok(actual.some(v=>v));
    assert.deepEqual(actual,draw(other));
  }
});

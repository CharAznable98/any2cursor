import * as T from 'three';
import {referenceSize} from '../../review/region.mjs';
import {createAnimator} from '../../review/animation.mjs';
import {nextDeadline} from '../src/cadence.mjs';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {makeRenderer} from '../../review/software.mjs';

function dispose(object){
  const textures=new Set();
  const materials=new Set();
  object.traverse(item=>{
    item.geometry?.dispose();item.skeleton?.dispose();
    for(const mat of [item.material].flat())if(mat)materials.add(mat);
  });
  for(const mat of materials){
    for(const p of Object.values(mat))if(p?.isTexture)textures.add(p);
    mat.dispose();
  }
  for(const texture of textures){texture.image?.close?.();texture.dispose();}
}

// A unit-tall figure, including any skeleton, lives under separate framing
// nodes so animation tracks retain their author's coordinate system.
export function createFigure(canvas,{panel=false,fail,externalClock=false}){
  // The overlay is already paced by its display loop. A second independent
  // limit can discard a frame just because a monitor refresh came early.
  const renderer=makeRenderer(canvas,{avoidSoftwareGL:panel,maxCpuFps:panel?24:Infinity});
  renderer.setClearColor(0x000000,0);
  renderer.outputColorSpace=T.SRGBColorSpace;
  const gl=renderer.getContext?.();
  const debug=gl?.getExtension('WEBGL_debug_renderer_info');
  const software=renderer.cpu||debug&&/SwiftShader|llvmpipe/i.test(gl.getParameter(debug.UNMASKED_RENDERER_WEBGL));
  renderer.shadowMap.enabled=panel&&!software;
  renderer.shadowMap.type=T.PCFShadowMap;
  const scene=new T.Scene(),camera=new T.OrthographicCamera(-1,1,1,-1,.02,20);
  camera.position.set(0,.29,4);camera.lookAt(0,0,0);
  const light=(x,y,z,hex,power)=>{
    const key=new T.DirectionalLight(hex,power);
    key.position.set(x,y,z);scene.add(key);
    return key;
  };
  scene.add(new T.HemisphereLight(0xfffbf8,0xffe3dd,1.92));
  const sun=light(-2.1,2.8,2.7,0xfff2de,1.84);
  light(2,.6,2.25,0xe7f1ff,.85);
  light(1,2,-1.7,0xfff5dc,1.85);
  if(panel){
    sun.castShadow=true;
    Object.assign(sun.shadow.camera,{left:-.83,right:.83,top:.83,bottom:-.83,near:2,far:7});
    sun.shadow.camera.updateProjectionMatrix();
    sun.shadow.mapSize.set(768,768);sun.shadow.bias=-.00011;sun.shadow.normalBias=.0019;
    sun.shadow.radius=2.4;sun.shadow.intensity=.55;
  }
  let pivot,animator,due=-Infinity,poseTime=0,disposed=false,visible=true;
  let yaw=0,goal=0,mirrorX=false,fps=software?15:30,loopId,generation=0,ratio=0;
  function resize(){
    const width=canvas.clientWidth,height=canvas.clientHeight;
    if(!width||!height)return;
    ratio=Math.min(devicePixelRatio,panel?2:1.75);
    renderer.setPixelRatio(ratio);
    renderer.setSize(width,height,false);
    const half=panel?.617:.82,aspect=width/height;
    Object.assign(camera,{left:-half*aspect,right:half*aspect,top:half,bottom:-half});
    camera.updateProjectionMatrix();
  }
  const observer=new ResizeObserver(resize);
  observer.observe(canvas);
  resize();
  function play(clip,loop=true,elapsed=0,blend=.11){
    const now=performance.now();
    if(visible&&poseTime&&blend)animator.update((now-poseTime)/1000);
    poseTime=now;
    // An obscured actor has no visible outgoing pose. Seek directly to
    // the host's timestamp when it returns from behind the control panel.
    return animator.play(clip,loop,elapsed,visible?blend:0);
  }
  function paint(){
    if(!pivot||disposed)return;
    if(ratio!==Math.min(devicePixelRatio,panel?2:1.75))resize();
    pivot.rotation.y=yaw;
    pivot.scale.x=(mirrorX?-1:1)*pivot.scale.y;
    renderer.render(scene,camera);
  }
  function loop(now){
    if(disposed)return;
    if(visible&&pivot&&now>=due-1.4){
      // The host has already supplied the clip's elapsed offset on play.
      // Advance from that instant even if frame delivery is very uneven.
      const current=performance.now();
      if(panel&&goal!==yaw){
        yaw+=(goal-yaw)*(-Math.expm1(-(current-poseTime)/95));
        if(Math.abs(goal-yaw)<.002)yaw=goal;
      }
      animator.update((current-poseTime)/1000);
      poseTime=current;due=nextDeadline(due,now,fps);
      paint();
    }
    if(!externalClock&&visible)loopId=requestAnimationFrame(loop);
  }
  if(!externalClock)loopId=requestAnimationFrame(loop);
  function lost(e){e.preventDefault();fail('显卡渲染已中断。');}
  canvas.addEventListener('webglcontextlost',lost);
  return {
    cpu:!!renderer.cpu,
    async load({bytes,names,idle}){
      const version=++generation;
      const data=bytes.byteOffset===0&&bytes.byteLength===bytes.buffer.byteLength?bytes.buffer:bytes.slice().buffer;
      const loader=new GLTFLoader();
      const {scene:root,animations}=await loader.parseAsync(data,'');
      if(version!==generation||disposed){dispose(root);return false;}
      try{
        const bounds=new T.Box3().setFromObject(root,true),size=bounds.getSize(new T.Vector3());
        const scale=referenceSize(size);
        if(!Number.isFinite(scale)||scale<=0||names.length!==animations.length)
          throw new Error('模型没有可显示的尺寸或有效动画。');
        const group=new T.Group(),origin=new T.Group();
        origin.position.copy(bounds.getCenter(new T.Vector3())).negate();
        origin.add(root);group.add(origin);
        group.scale.setScalar(1/scale);
        root.traverse(item=>{
          if(!item.isMesh)return;
          item.frustumCulled=false;
          item.castShadow=panel&&!item.material?.transparent;item.receiveShadow=panel;
          for(const mat of [item.material].flat()){
            if(mat?.map)mat.map.anisotropy=2;
            if(mat?.normalMap)mat.normalMap.anisotropy=2;
          }
        });
        const player=createAnimator(root,animations,names);
        if(pivot){animator.stop();scene.remove(pivot);dispose(pivot);}
        pivot=group;animator=player;poseTime=0;
        scene.add(pivot);
        play(idle,true,0,0);resize();paint();
        due=performance.now()+1000/fps;
        return true;
      }catch(e){dispose(root);throw e;}
    },
    play,
    render:loop,
    setRate(rate){
      const now=performance.now();
      if(visible&&poseTime)animator.update((now-poseTime)/1000);
      poseTime=now;
      animator.setRate(rate);
    },
    get angle(){return yaw;},
    rotate(angle){goal=yaw=angle;paint();},
    turnTo(angle){goal=angle;},
    orient(angle,mirrored){yaw=angle;mirrorX=mirrored;},
    fps(value){fps=renderer.cpu?Math.min(30,value):software?Math.min(20,value):value;due=-Infinity;},
    setVisible(value){
      if(disposed||visible===value)return;
      visible=value;poseTime=performance.now();due=-Infinity;
      if(!externalClock){
        if(visible)loopId=requestAnimationFrame(loop);
        else cancelAnimationFrame(loopId);
      }
    },
    destroy(){
      canvas.removeEventListener('webglcontextlost',lost);
      disposed=true;generation++;observer.disconnect();cancelAnimationFrame(loopId);
      if(pivot){animator.stop();dispose(pivot);}
      renderer.dispose();
    }
  };
}

import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {createAnimator} from '../../review/animation.mjs';
import {createPlayer} from '../../review/behavior.mjs';
import {createOrbitTracker} from '../../review/orbit.mjs';

const el=id=>document.getElementById(id);
const modelSource=el('source').textContent;
function decode(data){
  if(Uint8Array.fromBase64)return Uint8Array.fromBase64(data);
  const bin=atob(data),bytes=new Uint8Array(bin.length);
  for(let i=0;i<bytes.length;i++)bytes[i]=bin.charCodeAt(i);
  return bytes;
}
const bytes=decode(modelSource);
const manifest=JSON.parse(configuration);
el('source').remove();
function file(name,data,mime){
  const url=URL.createObjectURL(new Blob([data],{type:mime}));
  const a=document.createElement('a');
  a.href=url;a.download=name;a.click();
  setTimeout(()=>URL.revokeObjectURL(url),4000);
}
function menu(show){
  el('save').setAttribute('aria-expanded',String(show));
  el('downloads').hidden=!show;
}
el('save').onclick=()=>menu(el('downloads').hidden);
el('glb').onclick=()=>file('model.glb',bytes,'model/gltf-binary');
el('json').onclick=()=>file('manifest.json',configuration,'application/json');
document.addEventListener('pointerdown',e=>{if(!e.target.closest('.tools'))menu(false)});
document.addEventListener('keydown',e=>{if(e.key==='Escape')menu(false)});
const canvas=el('doll'),camera=new T.OrthographicCamera(-1,1,1,-1,.01,5);
const small=matchMedia('(pointer: coarse)').matches;
const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
const clamp=T.MathUtils.clamp,lerp=T.MathUtils.lerp;
const labels=manifest.clipLabels;
const help=small?'滑动旋转　·　双指缩放　·　点头摸头　·　点黄衫抱币':el('hint').textContent;
el('hint').textContent=help;
const ease=t=>(3-2*t)*t*t;
const shortest=a=>Math.atan2(Math.sin(a),Math.cos(a));
const knots=createOrbitTracker(manifest.recognition.orbit);
function shadowTexture(){
  const side=128,pixels=new Uint8Array(side*side*4);
  for(let i=0;i<side;i++)for(let j=0;j<side;j++){
    const r=((i+.5)/side*2-1)**2+((j+.5)/side*2-1)**2;
    pixels.set([255,255,255,Math.round(255*Math.exp(-6*r)*clamp(1-r*r,0,1))],4*(i*side+j));
  }
  const map=new T.DataTexture(pixels,side,side);
  map.magFilter=T.LinearFilter;
  map.minFilter=T.LinearFilter;
  map.needsUpdate=true;
  return map;
}

async function show(){
  const renderer=new T.WebGLRenderer({canvas,alpha:true,antialias:true,powerPreference:'low-power'});
  renderer.setClearColor(0x000000,0);
  renderer.outputColorSpace=T.SRGBColorSpace;
  renderer.shadowMap.enabled=true;
  renderer.shadowMap.type=T.PCFShadowMap;
  const scene=new T.Scene();
  const {scene:figure,animations:clips}=await new GLTFLoader().parseAsync(bytes.buffer,'');
  const root=figure.getObjectByName('Root');
  const centre=new T.Vector3(0,.081,0);
  scene.add(figure);
  function light(x,y,z,hex,power){
    const key=new T.DirectionalLight(hex,power);
    key.position.set(x,y,z);
    key.target.position.copy(centre);
    scene.add(key,key.target);
    return key;
  }
  scene.add(new T.HemisphereLight(0xfffbf8,0xffe3dd,1.92));
  const sun=light(-.325,.516,.403,0xfff2de,1.84);
  light(.321,.176,.352,0xe7f1ff,.85);
  light(.155,.39,-.262,0xfff5dc,1.85);
  sun.castShadow=true;
  Object.assign(sun.shadow.camera,{left:-.125,right:.125,top:.125,bottom:-.125,near:.3,far:1.15});
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.mapSize.set(small?1024:1536,small?1024:1536);
  sun.shadow.bias=-.00011;
  sun.shadow.normalBias=.00027;
  sun.shadow.radius=3.3;
  sun.shadow.intensity=.63;
  const materials=new Set();
  figure.traverse(o=>{
    if(!o.isMesh)return;
    o.frustumCulled=false;
    o.castShadow=o.material.name!=='Nap';
    o.receiveShadow=true;
    materials.add(o.material);
  });
  for(const m of materials){
    if(m.map)m.map.anisotropy=2;
    if(m.normalMap)m.normalMap.anisotropy=2;
    if(['Velour','Fleece','Braid','Jersey'].includes(m.name)){
      // At grazing angles the light catches the tips of the short nap.
      m.onBeforeCompile=shader=>{
        shader.fragmentShader=shader.fragmentShader.replace('#include <opaque_fragment>',
          'float nap_rim = pow(1.0 - clamp(dot(normalize(vViewPosition),normal),0.0,1.0),3.4);\n'+
          'outgoingLight += nap_rim * mix(vec3(.085,.072,.054),diffuseColor.rgb*.145,.62);\n#include <opaque_fragment>');
      };
      m.customProgramCacheKey=()=>'nunu-sheen';
    }
  }
  const drop=shadowTexture();
  function shadow(w,h,x,y,alpha){
    const material=new T.MeshBasicMaterial({map:drop,color:0x65371d,transparent:true,opacity:alpha,depthWrite:false});
    const o=new T.Mesh(new T.PlaneGeometry(w,h),material);
    o.position.set(x,.00005,y);
    scene.add(o);
    return o;
  }
  const ambient=shadow(.18,.059,0,-.003,.172);
  const contact=shadow(.104,.018,0,-.001,.29);
  const mixer=exportFrames?new T.AnimationMixer(figure):null;
  const names=clips.map(c=>c.name),durations=new Map(clips.map(c=>[c.name,c.duration*1000]));
  const animator=exportFrames?null:createAnimator(figure,clips,names);
  const reactions=createPlayer({...manifest,position:{mode:'fixed',x:.5,y:.5}},durations);
  let remaining=Infinity;
  const buttons=new Map();
  let active='', action, paused=reduced, spin=false, selectedAt=0;
  const controls=[...document.querySelectorAll('[data-angle]')];
  const press=(e,b)=>e.setAttribute('aria-pressed',String(b));
  function pause(b){
    paused=b;
    const btn=el('pauseToggle');
    btn.querySelector('use').setAttribute('href',b?'#play':'#pause');
    btn.title=b?'播放动作':'暂停动作';
    btn.setAttribute('aria-label',btn.title);
  }
  function select(name,once=false,resume=true){
    if(!durations.has(name))return;
    for(const [key,btn] of buttons)press(btn,key===name);
    if(resume)pause(false);
    if(exportFrames){
      mixer.stopAllAction();
      action=mixer.clipAction(clips[names.indexOf(name)]);
      action.reset().setLoop(T.LoopRepeat,Infinity).play();
    }else animator.play(name,!once);
    remaining=once?durations.get(name)/1000:Infinity;
    active=name;selectedAt=performance.now();
    canvas.dataset.clip=name;
  }
  for(const [name,title] of Object.entries(labels)){
    const b=document.createElement('button');
    b.innerHTML='<svg aria-hidden="true"><use href="#'+name+'"/></svg>'+title;
    b.dataset.clip=name;
    b.title=title+(buttons.size<10?' · '+((buttons.size+1)%10):'');
    b.onclick=()=>select(name);
    el('motions').append(b);
    buttons.set(name,b);
  }
  pause(paused);select('idle',false,false);
  el('pauseToggle').onclick=()=>pause(!paused);

  let yaw=0,tilt=.065,panX=0,panY=0,zoom=1,width=1,height=1,dx=0,dy=0;
  let fly=null,prev=performance.now(),record=false,recentInput='',renderNeeded=true;
  const pressed=new Map();
  const useSpin=b=>{spin=b;press(el('spinToggle'),b);fly=null};
  function turn(deg,home=false){
    useSpin(false);
    fly={at:performance.now(),angle:shortest(deg*Math.PI/180-yaw),start:{yaw,tilt,panX,panY,zoom},home};
    renderNeeded=true;
  }
  function zoomTo(z,x=.5,y=.5){
    const next=clamp(z,.6,3.2);
    panX+=dx*(1/zoom-1/next)*(x-.5);
    panY+=dy*(1/zoom-1/next)*(.5-y);
    zoom=next;
    fly=null;
    renderNeeded=true;
  }
  function resize(){
    width=Math.max(1,canvas.clientWidth);
    height=Math.max(1,canvas.clientHeight);
    dy=Math.max(.184,.156*height/width);
    dx=dy*width/height;
    renderer.setPixelRatio(record?1:Math.min(devicePixelRatio,2));
    renderer.setSize(width,height,false);
    renderNeeded=true;
  }
  function position(){
    const limit=Math.max(0,.102-.075/zoom);
    panX=clamp(panX,-limit,limit);
    panY=clamp(panY,-limit,limit);
    const pitch=Math.abs(root.rotation.x),down=Math.sin(pitch);
    const profile=Math.abs(Math.sin(yaw));
    const framing=zoom/(1+.27*down*profile+.05*(active==='follow'?(action?.getEffectiveWeight()??1):0));
    camera.left=-dx/2/framing+panX;
    camera.right=dx/2/framing+panX;
    camera.bottom=-dy/2/framing+panY;
    camera.top=dy/2/framing+panY;
    camera.updateProjectionMatrix();
    camera.position.set(0,centre.y+.54*Math.sin(tilt),.54*Math.cos(tilt));
    camera.lookAt(centre);
    figure.rotation.y=yaw;
    const theta=Math.abs(shortest(yaw));
    for(const button of controls)press(button,!spin&&Math.abs(theta-Number(button.dataset.angle)*Math.PI/180)<.024);
    el('closer').disabled=zoom>=3.199;
    el('farther').disabled=zoom<=.601;
    const support=.020*down+.065*Math.max(0,pitch-1.20);
    const lift=clamp((root.position.y-support)/.006,0,1);
    // Soft contact fade follows the actual armature during every hop.
    for(const [o,a] of [[ambient,.14],[contact,.305]]){
      o.quaternion.copy(camera.quaternion);
      o.position.x=root.position.x*Math.cos(yaw)+.009*down*Math.sin(yaw);
      o.position.z=.009*down*Math.cos(yaw)-root.position.x*Math.sin(yaw)-(o===ambient?.003:.001);
      o.material.opacity=a*(1-.51*lift);
      o.scale.x=(.72+.28*Math.abs(Math.cos(yaw))+.79*down*profile)*(1+lift*.2);
      o.scale.y=1+1.75*Math.abs(Math.sin(tilt));
    }
  }
  el('spinToggle').onclick=()=>{useSpin(!spin);renderNeeded=true};
  el('home').onclick=()=>turn(0,true);
  el('closer').onclick=()=>zoomTo(zoom*1.34);
  el('farther').onclick=()=>zoomTo(zoom/1.34);
  for(const b of controls)b.onclick=()=>turn(Number(b.dataset.angle));
  canvas.onwheel=e=>{
    e.preventDefault();
    const r=canvas.getBoundingClientRect();
    zoomTo(zoom*Math.exp(-e.deltaY*(e.deltaMode===1?.04:.0015)),(e.clientX-r.left)/width,(e.clientY-r.top)/height);
  };
  let start=null;
  const pair=()=>{
    const [a,b]=pressed.values();
    return {x:(a.x+b.x)/2,y:(a.y+b.y)/2,d:Math.max(.5,Math.hypot(a.x-b.x,a.y-b.y))};
  };
  canvas.onpointerdown=e=>{
    if(e.button===1||e.button===2){
      e.preventDefault();knots.reset();useSpin(false);
      react(e,e.button===1?'middle':'right');return;
    }
    if(e.button!==0)return;
    canvas.setPointerCapture(e.pointerId);
    knots.reset();useSpin(false);
    pressed.set(e.pointerId,{x:e.clientX,y:e.clientY});
    start=pressed.size===1?{x:e.clientX,y:e.clientY,t:performance.now()}:null;
    renderNeeded=true;
  };
  function aimAt(x,y){
    const r=canvas.getBoundingClientRect();
    const scale=height/(camera.top-camera.bottom);
    return {x:x-r.left,y:y-r.top,center:{x:width*.5-panX*scale,y:height*.5+panY*scale},radius:.079*scale};
  }
  function react(e,button){
    const {x,y,center,radius}=aimAt(e.clientX,e.clientY);
    const sample={point:{x,y},target:{center,radius}};
    const now=performance.now();
    reactions.input(button+'Down',now,sample);
    reactions.input(button+'Up',now,sample);
    select(reactions.tick(now,sample).clip,true);
  }
  canvas.onpointermove=e=>{
    const p=pressed.get(e.pointerId);
    if(p){
      if(start&&Math.hypot(e.clientX-start.x,e.clientY-start.y)>5)start=null;
      if(pressed.size>1){
        const old=pair();p.x=e.clientX;p.y=e.clientY;const now=pair();
        const r=canvas.getBoundingClientRect();
        zoomTo(zoom*now.d/old.d,(now.x-r.left)/width,(now.y-r.top)/height);
        panX-=(now.x-old.x)/width*dx/zoom;
        panY+=(now.y-old.y)/height*dy/zoom;
      }else{
        if(e.shiftKey){
          panX-=(e.clientX-p.x)/width*dx/zoom;
          panY+=(e.clientY-p.y)/height*dy/zoom;
        }else{
          yaw+=(e.clientX-p.x)*Math.PI*1.8/Math.min(width,height);
          tilt=clamp(tilt+(e.clientY-p.y)*.006,-1.23,1.3);
        }
        p.x=e.clientX;p.y=e.clientY;
      }
      renderNeeded=true;
      return;
    }
    if(e.pointerType!=='mouse'||e.buttons||paused||spin)return;
    const {x,y,center,radius}=aimAt(e.clientX,e.clientY);
    const time=performance.now();
    if(knots.move(time,{x,y},{center,radius},active==='dizzy')){
      select(manifest.events.fastOrbit,true);
      recentInput='转了两圈，晕乎乎的…';
      el('hint').textContent=recentInput;
      canvas.dataset.trigger='orbit';
    }
  };
  canvas.onpointerup=e=>{
    if(!pressed.has(e.pointerId))return;
    pressed.delete(e.pointerId);
    const now=performance.now();
    if(start&&now-start.t<500&&e.button===0)react(e,'left');
    start=null;
  };
  canvas.onlostpointercapture=canvas.onpointercancel=e=>{pressed.delete(e.pointerId);start=null};
  canvas.oncontextmenu=canvas.onauxclick=e=>e.preventDefault();
  window.addEventListener('keydown',e=>{
    if(e.altKey||e.ctrlKey||e.metaKey)return;
    if(e.code==='Space'&&e.target.tagName!=='BUTTON'){pause(!paused);e.preventDefault()}
    if(e.code==='Home')turn(0,true);
    if(['ArrowLeft','ArrowRight'].includes(e.key)){turn(yaw*180/Math.PI+(e.key==='ArrowLeft'?-30:30));e.preventDefault()}
    if(e.key==='+'||e.key==='=')zoomTo(zoom*1.2);
    if(e.key==='-')zoomTo(zoom/1.2);
    const name=Object.keys(labels)[e.key==='0'?9:Number(e.key)-1];
    if(name)select(name);
  });
  resize();
  new ResizeObserver(resize).observe(canvas);
  function render(t){
    if(record)return;
    requestAnimationFrame(render);
    const dt=Math.min((t-prev)*.001,.094);
    prev=t;
    if(document.hidden)return;
    if(spin)yaw+=.478*dt;
    if(fly){
      const p=fly.start,f=ease(clamp((t-fly.at)/(reduced?1:480),0,1));
      yaw=p.yaw+f*fly.angle;
      tilt=lerp(p.tilt,.065,f);
      if(fly.home){
        zoom=lerp(p.zoom,1,f);
        panX=lerp(p.panX,0,f);panY=lerp(p.panY,0,f);
      }
      if(f>=1)fly=null;
      renderNeeded=true;
    }
    if(recentInput&&(active!=='dizzy'||t-selectedAt>2800)){
      recentInput='';el('hint').textContent=help;
    }
    if(!paused){
      animator.update(Math.max(0,dt));
      remaining-=dt;
      if(remaining<=0)select('idle');
    }
    else if(!renderNeeded&&!spin)return;
    position();renderer.render(scene,camera);
    renderNeeded=false;
  }
  position();
  await renderer.compileAsync(scene,camera);
  renderer.render(scene,camera);
  el('loading').hidden=true;
  canvas.dataset.ready='true';
  requestAnimationFrame(render);
  // Optional local turntable capture used by the proof renderer.
  if(exportFrames){
    record=true;document.body.classList.add('recording');resize();
    const screen=document.createElement('canvas');
    screen.width=width;screen.height=height;
    const ctx=screen.getContext('2d');
    const paper=ctx.createRadialGradient(width*.48,height*.32,0,width*.5,height*.33,height*.87);
    paper.addColorStop(0,'#fffef9');paper.addColorStop(.66,'#fbf1e5');paper.addColorStop(1,'#edddcc');
    ctx.fillStyle=paper;
    ctx.fillRect(0,0,width,height);
    scene.background=new T.CanvasTexture(screen);
    scene.background.colorSpace=T.SRGBColorSpace;
    window.drawPose=(clip,time,azimuth,elevation,scale=1,weight=1)=>{
      if(clip!==active)select(clip);
      action.setEffectiveWeight(weight);
      mixer.setTime(time);
      yaw=azimuth*Math.PI/180;tilt=elevation*Math.PI/180;
      panX=panY=0;zoom=scale;
      position();renderer.render(scene,camera);
      return canvas.toDataURL('image/png');
    };
  }
}
show().catch(e=>{
  console.error(e);
  el('loading').textContent='三维预览暂时无法打开。请使用支持 WebGL 2 的浏览器，也可以从右上角保存模型。';
});

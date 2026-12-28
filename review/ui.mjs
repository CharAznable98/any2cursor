import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {makeRenderer} from './software.mjs';
import validate from './dist/validate.cjs';
import {inspect,checkWork,checkLayers} from './contract.mjs';
import {createPlayer,nextYaw,followDistance} from './behavior.mjs';
import {createAnimator} from './animation.mjs';
import {referenceSize} from './region.mjs';
import {orbitConfig} from './orbit.mjs';
import {readWorkFiles} from './files.mjs';
import {newWork,positions as defaults,clipLabel} from './author.mjs';
import {parseManifest,serializeManifest} from './manifest.mjs';
import {setupStudio} from './studio.mjs';
import {groups,titles,loops} from './events.mjs';

const el=id=>document.getElementById(id);
const stage=el('stage'),canvas=el('model'),shadow=el('shadow');
const labels={attach:'绑定',follow:'跟随',fixed:'固定'};
const presets={
  system:'auto',crosshair:'crosshair',
  amber:'url("data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' width=\'24\' height=\'24\'%3E%3Ccircle cx=\'12\' cy=\'12\' r=\'11\' fill=\'%23ff893a\' stroke=\'white\'/%3E%3Ccircle cx=\'12\' cy=\'12\' r=\'2\'/%3E%3C/svg%3E") 12 12, auto'
};
let scene,camera,renderer,current,preview,player,previousPlayback,request=0;
let viewport,zoom,center,pointer,last=0,overview=false;
let selected='state',capture=null,buttons=0,space=false;
const activeRows=new Map();
const canvasDip=185, modelScale=.96;
const modelRadius=canvasDip*modelScale/2;
let guideRadius=.9*modelRadius, orbitTargets=[], guide, demonstration=null, sampled=false;
let lastInspect=-Infinity,logKey='';
const studio=setupStudio({get:()=>current,commit(work){
  serializeManifest(work);
  checkLayers(work,current.bones,current.nodes);
  const changed=JSON.stringify(current.work.events)!==JSON.stringify(work.events);
  current.work=checkWork(work,current.names,validate);
  if(changed)renderBindings();
  reset();
  message('设置已应用。在预览区操作，或展开输入模拟来检验。');
},solo});
function message(text,error=false){
  el('message').textContent=text;
  el('message').classList.toggle('error',error);
}
function report(e){
  message((e.path?e.path+'　':'')+(e.code?e.message:'无法加载，请检查模型和配置文件。'),true);
}
function validateTitle(){
  const title=el('title').value.trim();
  if(title) current.work.title=title;
  el('save').disabled=!title;
  refresh();
}
function refresh(){
  el('manifest').textContent=JSON.stringify(current.work,null,2);
  el('name').textContent=current.work.title;
}
function reset(){
  preview=null;
  clearCapture();
  demonstration=null;sampled=false;lastInspect=-Infinity;
  player=createPlayer(current.work,current.durations,performance.now());
  aimCamera();
  showOrbitTools();
  refresh();
}
function solo(event){
  const clip=Object.hasOwn(current.work.events,event)?current.work.events[event]:current.work.rules?.find(r=>r.id===event)?.clip;
  if(!clip)return;
  demonstration=null;
  player.clearOrbit();
  preview={event,clip,loop:false,startedMs:performance.now()};
}
function chooseGroup(id){
  selected=id;
  for(const group of groups){
    const show=group.id===id;
    el('group-'+group.id).setAttribute('aria-pressed',String(show));
    el('list-'+group.id).hidden=!show;
    if(show)el('eventHint').textContent=group.hint;
  }
}
function updateCounts(){
  for(const {id,items} of groups){
    const keys=Object.keys(items);
    const used=keys.filter(key=>current.work.events[key]).length;
    el('count-'+id).textContent=used+'/'+keys.length;
  }
}
function binding(event) {
  const row=document.createElement('div'),select=document.createElement('select');
  const label=document.createElement('label'),play=document.createElement('button');
  row.className='binding';row.dataset.event=event;
  activeRows.set(event,row);
  label.textContent=titles[event];label.htmlFor=select.id='map-'+event;
  if(loops.has(event)){
    const mark=document.createElement('span');
    mark.className='loop';mark.textContent='循环';label.append(mark);
  }
  if(event!=='idle')select.add(new Option('未配置',''));
  for(const name of current.names)select.add(new Option(clipLabel(current.work,name),name));
  select.value=current.work.events[event]??'';
  play.textContent='▶';play.setAttribute('aria-label','试播'+titles[event]);play.disabled=!select.value;
  play.onclick=()=>solo(event);
  select.onchange=()=>{
    if(select.value)current.work.events[event]=select.value;
    else delete current.work.events[event];
    play.disabled=!select.value;
    updateCounts();reset();solo(event);
  };
  row.append(label,select,play);
  return row;
}
function renderBindings(){
  el('events').replaceChildren();el('groups').replaceChildren();activeRows.clear();
  for(const {id,title,items} of groups) {
    const button=document.createElement('button'),count=document.createElement('span');
    const list=document.createElement('div');
    button.dataset.group=id;button.id='group-'+id;
    count.id='count-'+id;
    button.append(title,count);
    button.onclick=()=>chooseGroup(id);
    list.id='list-'+id;
    button.setAttribute('aria-controls',list.id);
    for(const event of Object.keys(items))list.append(binding(event));
    el('groups').append(button);el('events').append(list);
  }
  updateCounts();chooseGroup(selected);
}
function renderPosition(){
  const p=current.work.position;
  for(const b of document.querySelectorAll('[data-mode]'))
    b.setAttribute('aria-pressed',String(b.dataset.mode===p.mode));
  el('params').replaceChildren();
  el('status').textContent=labels[p.mode];
  function hint(){
    el('positionHint').textContent={
      attach:'靠近边缘时模型会被裁切，点击位置保持不变。',
      fixed:'模型停在预览区的指定比例位置，仍响应所有已绑定的事件。',
      follow:p.mode==='follow'?'当前预览停距 '+followDistance(p,current.size)+' DIP。移入停距后，角色会原地等候。':''
    }[p.mode];
  }
  function slider(key,title,min,max,scale,unit,object=p) {
    const label=document.createElement('label'),caption=document.createElement('span');
    const input=document.createElement('input');
    input.id='position-'+key;input.type='range';input.min=min;input.max=max;
    input.value=Math.round(object[key]*scale);
    const update=()=>caption.textContent=title+'　'+Math.round(object[key]*scale)+unit;
    input.oninput=()=>{object[key]=Number(input.value)/scale;clearOrbit();showOrbitTools();hint();update();refresh();};
    update();label.append(caption,input);el('params').append(label);
  }
  if(p.mode==='follow'){
    slider('speed','速度',60,2400,1,' DIP/s');slider('distance',p.clearance?'最小停距':'停留距离',0,240,1,' DIP');
    const label=document.createElement('label'),check=document.createElement('input');
    check.type='checkbox';check.id='position-clearance';check.checked=!!p.clearance;
    check.onchange=()=>{
      if(check.checked)p.clearance={ratio:.54,margin:6};else delete p.clearance;
      renderPosition();
    };
    label.append(check,'随角色大小调整停距');el('params').append(label);
    if(p.clearance){
      slider('ratio','尺寸比例',0,80,100,'%',p.clearance);
      slider('margin','额外留白',0,32,1,' DIP',p.clearance);
    }
  } else if(p.mode==='fixed'){
    slider('x','水平',0,100,100,'%');slider('y','垂直',0,100,100,'%');
  } else el('params').textContent='模型中心与指针热点保持重合。';
  hint();
  clearOrbit();showOrbitTools();refresh();
}
function release(root){
  root.traverse(obj=>{
    obj.geometry?.dispose();
    obj.skeleton?.dispose();
    for(const m of [obj.material].flat()) if(m){
      for(const x of Object.values(m)) if(x?.isTexture){x.image?.close?.();x.dispose();}
      m.dispose();
    }
  });
}
async function prepare(bytes,manifest,title){
  const {names,bones,nodes}=await inspect(bytes);
  const work=checkWork(structuredClone(manifest??newWork(title,names)),names,validate);
  checkLayers(work,bones,nodes);
  const gltf=await new GLTFLoader().parseAsync(bytes.buffer,'');
  const root=gltf.scene;
  try{
    const bounds=new T.Box3().setFromObject(root,true);
    const side=referenceSize(bounds.getSize(new T.Vector3()));
    const radius=bounds.getBoundingSphere(new T.Sphere()).radius;
    if(!Number.isFinite(radius)||radius<=0)throw new Error('Invalid bounds');
    // Use parent groups for framing. Animation tracks keep the model's own reference frame.
    const pivot=new T.Group(),offset=new T.Group();
    pivot.scale.setScalar(modelScale/radius);
    offset.position.copy(bounds.getCenter(new T.Vector3())).negate();
    offset.add(root);pivot.add(offset);
    const animator=createAnimator(root,gltf.animations,names);
    const durations=new Map(gltf.animations.map((clip,i)=>[names[i],clip.duration*1000]));
    // Use the projected desktop reference square, independent of zoom.
    const size=modelRadius*side/radius;
    return {work,bytes,pivot,animator,durations,names,bones,nodes,size,original:{...work.events}};
  }catch(e){release(root);throw e;}
}
function takeReference(){
  // Render the same front view as the desktop into a small local canvas.
  // Only the neutral pose is retained. No screen images or external files.
  const side=current.size/canvasDip;
  const front=new T.OrthographicCamera(-side,side,side,-side,.1,30);
  front.position.set(0,.29,4);
  front.lookAt(0,0,0);
  current.animator.play(current.work.events.idle,true,0,0);
  if(renderer.cpu)renderer.render(scene,front,true);
  else renderer.render(scene,front);
  const picture=document.createElement('canvas');
  picture.width=picture.height=320;
  picture.getContext('2d').drawImage(canvas,0,0,320,320);
  return picture;
}
async function load(read,demo='',imported=false){
  const token=++request;
  message('正在校验作品…');
  try{
    const args=await read();
    if(token!==request)return;
    if(!args){message('已取消导入。');return;}
    const candidate=await prepare(...args);
    if(token!==request){release(candidate.pivot);return;}
    if(current){
      current.animator.stop();
      scene.remove(current.pivot);release(current.pivot);
    }
    current=candidate;current.imported=imported;previousPlayback=null;overview=false;
    scene.add(current.pivot);
    el('note').hidden=true;canvas.hidden=shadow.hidden=false;
    for(const b of document.querySelectorAll('[data-demo]'))
      b.setAttribute('aria-pressed',String(demo===b.dataset.demo));
    el('title').value=current.work.title;
    el('save').disabled=false;
    el('count').textContent=current.names.length+' 段动画';
    selected=current.work.events.fastOrbit?'gesture':'state';
    renderBindings();renderPosition();resize();reset();
    current.reference=takeReference();
    studio.render();studio.switchTab(current.work.rules?.length?'rule':'preset');
    const cursor=current.work.cursor??'system';
    el('cursor').value=Object.hasOwn(presets,cursor)?cursor:'';
    stage.style.cursor=presets[el('cursor').value]??'auto';
    if(!el('cursor').value) message('当前预览不支持该光标样式，已保留原配置。',true);
    else if(current.names.some(n=>n.startsWith('@')))message('未命名或同名动画按序号引用。重新导出模型后请复查顺序。');
    else if(args[1]?.spec)message('已转换旧清单，保留原来的事件设置。');
    else if(!__A2C_DESKTOP__&&demo)message(sample[demo].message);
    else message('本地作品已加载，请检查事件映射。');
  }catch(e){ if(token===request)report(e); }
}
function example(name){
  const data=sample[name];
  return load(async()=>[Uint8Array.from(atob(data.bytes),c=>c.charCodeAt(0)),data.manifest],name);
}
async function readFiles(files){
  const data=await readWorkFiles(files,{zip:false});
  return [data.bytes,data.json?parseManifest(data.json):undefined,data.title];
}
function download(file,bytes,type){
  const url=URL.createObjectURL(new Blob([bytes],{type})),a=document.createElement('a');
  a.href=url;a.download=file;a.click();setTimeout(()=>URL.revokeObjectURL(url),10000);
}
function aimCamera(){
  if(overview||player?.usesRegions())camera.position.set(0,.37,5.2);
  else camera.position.set(-2.9,.76,4.3);
  camera.lookAt(0,0,0);
}
function resize(){
  if(!current)return;
  const following=current.work.position.mode==='follow';
  if(!following)overview=false;
  stage.classList.toggle('following',following);
  el('followTools').hidden=!following;
  el('overview').textContent=overview?'放大角色':'查看全景';
  aimCamera();
  // A close-up may cover only 360 DIP. Keep a long chase possible even
  // when the editor is opened in a small window, without editing the work.
  zoom=overview?stage.clientWidth/1080:Math.min(2,stage.clientWidth/360,stage.clientHeight/215);
  viewport={width:stage.clientWidth/zoom,height:stage.clientHeight/zoom};
  clearOrbit();sampled=false;
  renderer.setSize(Math.round(canvasDip*zoom),Math.round(canvasDip*zoom));
  el('orbitGuide').style.width=2*guideRadius*zoom+'px';
  shadow.style.width=118*zoom+'px';shadow.style.height=16*zoom+'px';
  center={x:viewport.width*.5,y:viewport.height*.5};
  pointer={x:center.x+(following?followDistance(current.work.position,current.size):0),y:center.y};
}
function place(node,x,y){
  node.style.transform='translate3d('+x*zoom+'px,'+y*zoom+'px,0) translate(-50%,-50%)';
}
function eventName(id){
  return Object.hasOwn(titles,id)?titles[id]:id;
}
function orbitRadius(){
  // Size-aware follow uses the same reference square as the desktop.
  // Keep the original bounding sphere for previously authored previews.
  return current.work.position.clearance?current.size/2:modelRadius;
}
function showOrbitTools(){
  const {work}=current,attached=work.position.mode==='attach';
  const chooser=el('orbitTarget'),selection=chooser.value;
  orbitTargets=[];
  if(player?.usesOrbit())orbitTargets.push({label:'快速环绕',options:orbitConfig(work.recognition?.orbit),id:'fastOrbit'});
  const configs=player?.orbitOptions()??[];
  // An independent orbit in a nested condition has its own settings and tracker.
  for(const [rule,r] of (work.rules??[]).entries()){
    if(r.enabled===false)continue;
    let i=0;
    function collect(value){
      if(!value||typeof value!=='object')return;
      if(value.orbit){
        const options=orbitConfig(value.orbit);
        const index=configs.findIndex(item=>JSON.stringify(item)===JSON.stringify(options));
        const label=r.id+(++i>1?' · '+i:'');
        orbitTargets.push({label,id:r.id,rule,index,options});
      }else for(const child of Object.values(value))collect(child);
    }
    collect(r.when);
  }
  chooser.replaceChildren(...orbitTargets.map(({label},i)=>new Option(label,i)));
  if(orbitTargets[selection])chooser.value=selection;
  guide=orbitTargets[Number(chooser.value)];
  const multiple=orbitTargets.length>1;
  el('orbitTools').hidden=!guide;
  el('orbitGuide').hidden=!guide||attached;
  el('orbitDemo').disabled=attached;
  el('degrees').hidden=attached;
  el('orbitLabel').hidden=!(guide&&!multiple);
  chooser.hidden=!multiple;
  if(!guide)return;
  el('orbitLabel').textContent=guide.label;
  const {minRadius,maxRadius,unit,direction,withinMs,degrees}=guide.options;
  const scale=unit==='dip'?1:orbitRadius();
  const margin=(maxRadius-minRadius)*.18;
  const follow=current.work.position;
  const limit=follow.mode==='follow'?followDistance(follow,current.size):Infinity;
  const preferred=Math.min(.9*orbitRadius(),.92*limit);
  guideRadius=T.MathUtils.clamp(preferred,(minRadius+margin)*scale,(maxRadius-margin)*scale);
  if(limit>minRadius*scale)guideRadius=Math.min(guideRadius,(limit+minRadius*scale)*.5);
  el('orbitGuide').style.width=2*guideRadius*(zoom??1)+'px';
  const dir={either:'顺逆均可',cw:'顺时针',ccw:'逆时针'}[direction];
  guide.button=({360:'演示一圈',720:'演示两圈'})[degrees]??'演示 '+degrees+'°';
  el('orbitDemo').textContent=guide.button;
  el('orbitHint').textContent=attached?'绑定时模型和指针重合。切换到固定或跟随即可环绕。':
    '沿虚线在 '+withinMs/1000+' 秒内绕行，'+dir+'。'+(guide.rule!==undefined?'其他条件也需满足。':'');
}
function clearOrbit(){
  demonstration=null;
  player?.clearOrbit();
}
function motionSample(buttonMask=0){
  const target=current.work.position.mode==='attach'?null:{center,radius:orbitRadius(),size:current.size};
  return {point:pointer,buttons:buttonMask,target};
}
function demonstrate(kind){
  if(kind==='orbit'&&(!guide||current.work.position.mode==='attach'))return;
  if(demonstration||capture!==null||space)cancel();
  preview=null;
  if(kind==='chase'){
    if(current.work.position.mode!=='follow')return;
    // Start each rehearsal with a clean session, including cooldowns.
    el('previewFrame').scrollIntoView({block:'nearest',behavior:'instant'});
    reset();overview=true;resize();
    center.x=110;
    pointer={...center};
  }
  const start=performance.now();
  const steps=[];
  const add=(t,type,x=0,y=0)=>steps.push({at:start+t,type,x,y});
  if(kind==='chase'){
    const span=viewport.width-2*center.x;
    for(let i=0;i<=20;i++){
      const f=i/20;
      add(i*16,'motion',center.x+span*f*f*(3-2*f),center.y);
    }
  }else if(kind==='orbit'){
    const {degrees,withinMs,maxGapMs,direction}=guide.options;
    const count=Math.ceil(degrees/6),duration=Math.min(.75*withinMs,15*count,maxGapMs*.65*count);
    // Start a fresh trace. A previous attempt must not supply the first half-turn.
    player.clearOrbit();
    for(let i=0;i<=count;i++){
      const a=-Math.PI/2+(direction==='ccw'?-1:1)*degrees*Math.PI/180*i/count;
      add(duration*i/count,'motion',guideRadius*Math.cos(a),guideRadius*Math.sin(a));
    }
  }else if(kind==='near')add(0,'motion',18);
  else if(kind==='flick'){
    for(let i=0;i<=6;i++)add(16*i,'motion',i*36-108);
  }else if(kind==='triple'){
    for(let i=0;i<3;i++){
      add(i*240,'middleDown');add(i*240+70,'middleUp');
    }
  }else if(kind==='sequence'){
    add(0,'leftDown',78);add(75,'leftUp',78);add(270,'rightDown',78);add(345,'rightUp',78);
  }
  demonstration={kind,steps,index:0,lastAt:start};
}
function replay(now){
  // Replay input only. No animation or state is forced by a demonstration.
  const d=demonstration;
  while(d.index<d.steps.length&&d.steps[d.index].at<=now){
    const {x,y,type,at}=d.steps[d.index++];
    sampled=true;
    pointer=d.kind==='chase'?{x,y}:{x:center.x+x,y:center.y+y};
    player.input(type,at,motionSample());
  }
  if(d.index!==d.steps.length)return;
  // Keep the simulated pointer visible without inventing further movement.
  if(d.kind==='chase'&&Math.hypot(pointer.x-center.x,pointer.y-center.y)>followDistance(current.work.position,current.size)+1e-6)return;
  demonstration=null;
}
function drawOrbit(now,playing){
  const chase=demonstration?.kind==='chase';
  if(stage.classList.contains('chase-demo')!==chase){
    stage.classList.toggle('chase-demo',chase);
    el('chaseDemo').querySelector('span').textContent=chase?'停止演示':'演示追赶';
  }
  el('orbitPointer').hidden=!demonstration;
  if(demonstration)place(el('orbitPointer'),pointer.x,pointer.y);
  if(el('orbitGuide').hidden)return;
  const hit=!preview&&playing.event===guide.id;
  const target=guide.options.degrees;
  const sweep=hit?target/360:player.orbitProgress(now,guide.index);
  const arc=el('orbitArc');
  const turn=Math.abs(sweep);
  const fraction=hit?1:turn?(turn%1||1):0;
  arc.style.strokeDashoffset=String(100*(1-fraction));
  if(sweep&&!hit){
    const a=Math.atan2(pointer.y-center.y,pointer.x-center.x)*180/Math.PI-360*sweep;
    arc.setAttribute('transform','translate(100 100) rotate('+a+') scale(1 '+Math.sign(sweep)+') translate(-100 -100)');
  }
  el('orbitGuide').classList.toggle('hit',hit);
  el('orbitGuide').classList.toggle('second',turn>=1);
  const degrees=(hit?target:Math.floor(360*turn+1e-6))+'° / '+target+'°';
  const label=demonstration?.kind==='orbit'?'演示中…':guide.button;
  if(el('degrees').textContent!==degrees)el('degrees').textContent=degrees;
  if(el('orbitDemo').textContent!==label)el('orbitDemo').textContent=label;
  place(el('orbitGuide'),center.x,center.y);
}
function monitor(now){
  if(now-lastInspect<80)return;
  lastInspect=now;
  const {metrics,state,lastRule,log,rules}=player.inspect();
  studio.feedback(rules);
  const current={liveState:state,liveSpeed:Math.round(metrics.speed),liveDistance:
    Number.isFinite(metrics.distance)?Math.round(metrics.distance):'—',liveRule:lastRule?eventName(lastRule.id):'—'};
  for(const [id,v] of Object.entries(current)){
    const field=el(id);
    if(field.textContent!==String(v))field.textContent=String(v);
    field.title=String(v);
  }
  const key=JSON.stringify(log);
  if(key!==logKey){
    logKey=key;
    el('history').replaceChildren(...log.map(({id,clip,state})=>{
      const row=document.createElement('li');
      row.textContent=eventName(id)+(clip?' → '+clip:'')+'　·　'+state;
      return row;
    }));
  }
}
function advancePlayer(at,dt){
  if(demonstration)replay(at);
  center=player.travel(at,center,pointer,viewport,dt,current.size);
  return player.tick(at,sampled?motionSample():{target:null});
}
function previewFrame(now,elapsed){
  const d=demonstration;
  if(d?.kind!=='chase')return advancePlayer(now,Math.min(50,elapsed));
  // This preview owns a timestamped input path. A slow renderer can skip
  // frames, but the simulated actor still needs to take its steps between
  // samples. Bound catch-up after a long suspension and draw only once.
  let at=d.lastAt;
  for(let i=0;i<160&&now-at>25;i++){
    at+=25;
    advancePlayer(at,25);
  }
  d.lastAt=now;
  return advancePlayer(now,Math.min(50,now-at));
}
function frame(){
  const now=performance.now(),dt=now-last;last=now;
  if(current){
    const {animator,durations}=current;
    if(preview && now-preview.startedMs>=durations.get(preview.clip))preview=null;
    const actual=previewFrame(now,dt);
    const playing=preview??actual;
    current.yaw=nextYaw(current.yaw??0,playing,center,sampled?pointer:null,dt);
    current.pivot.rotation.y=current.yaw;
    current.pivot.scale.x=(playing.mirrorX?-1:1)*current.pivot.scale.y;
    animator.update(dt/1000);
    const changed=previousPlayback?.clip!==playing.clip||previousPlayback?.loop!==playing.loop||
      previousPlayback?.startedMs!==playing.startedMs;
    const base=playing.underlay??playing,lastBase=previousPlayback?.underlay??previousPlayback;
    const switchBase=lastBase?.clip!==base.clip||lastBase.loop!==base.loop||lastBase.startedMs!==base.startedMs;
    if(switchBase)animator.play(base.clip,base.loop,base.elapsedMs??Math.max(0,now-base.startedMs));
    if(switchBase||lastBase.rate!==base.rate)animator.setRate(base.rate);
    animator.apply(playing,now);
    if(changed||previousPlayback.event!==playing.event){
      for(const [id,row] of activeRows)row.classList.toggle('active',id===playing.event);
      studio.active(playing.event);
      el('action').textContent=(preview?'试播 · ':'')+eventName(playing.event)+' → '+playing.clip;
    }
    previousPlayback=playing;
    drawOrbit(now,playing);
    monitor(now);
    place(canvas,center.x,center.y);place(shadow,center.x,center.y+49);
    renderer.render(scene,camera);
  }
  requestAnimationFrame(frame);
}
function input(type,wheelY,mask=0){
  if(demonstration){
    clearOrbit();
    if(type!=='cancel')player.input('cancel',performance.now());
  }
  preview=null;
  sampled=type!=='cancel';
  player.input(type,performance.now(),{...motionSample(mask),wheelY});
}
function clearCapture(){
  const id=capture;
  capture=null;buttons=0;space=false;
  if(id!==null && stage.hasPointerCapture(id))stage.releasePointerCapture(id);
}
function cancel(){
  clearCapture();input('cancel');
}
// Pointer events only send down/up for the first/last button in a chord.
function buttonEdges(next){
  for(const [mask,key] of [[1,'left'],[2,'right'],[4,'middle']]){
    if((buttons^next)&mask)input(key+(next&mask?'Down':'Up'));
  }
  buttons=next;
}
function updatePoint(e){
  const bounds=stage.getBoundingClientRect();
  pointer={x:(e.clientX-bounds.x)/zoom,y:(e.clientY-bounds.y)/zoom};
}
async function main(){
  scene=new T.Scene();
  renderer=makeRenderer(canvas,{avoidSoftwareGL:true});
  renderer.setPixelRatio(Math.min(devicePixelRatio,2));
  camera=new T.OrthographicCamera(-1,1,1,-1,.1,30);
  camera.position.set(-2.9,.76,4.3);camera.lookAt(0,0,0);
  scene.add(new T.HemisphereLight(0xfff9f1,0xedd5c5,1.96));
  const light=new T.DirectionalLight(0xfff9ef,1.96);light.position.set(-3,5,3);scene.add(light);
  const edge=new T.DirectionalLight(0xafffee,2.3);edge.position.set(2,3,-4);scene.add(edge);
  if(__A2C_DESKTOP__){
    const host=window.a2cEditor;
    await load(async()=>{
      const {bytes,work}=await host.load();
      return [bytes,work];
    });
    el('sendDesktop').onclick=async()=>{
      if(!el('title').value.trim())return message('请先填写作品名。',true);
      el('sendDesktop').disabled=true;
      message('正在检查桌面作品…');
      try{
        const work=checkWork(current.work,current.names,validate);
        const json=new TextEncoder().encode(serializeManifest(work));
        const draft=current;
        const result=await host.apply(draft.bytes,json,draft.imported);
        if(!result.error)draft.imported=false;
        if(draft!==current)return;
        if(result.error)message(result.error,true);
        else message(result.paused?'已保存。回到控制面板，点击「继续」即可显示角色。':'已应用到桌面，关闭编辑器后仍会运行。');
      }catch(e){report(e);}
      finally{el('sendDesktop').disabled=false;}
    };
  }else await example(Object.keys(sample).at(-1));
  if(!current)throw new Error('无法打开当前作品');
  el('orbitDemo').onclick=()=>demonstrate('orbit');
  el('overview').onclick=()=>{
    if(demonstration)cancel();
    overview=!overview;resize();
  };
  el('chaseDemo').onclick=()=>{
    if(demonstration?.kind==='chase'){cancel();resize();}
    else demonstrate('chase');
  };
  el('orbitTarget').onchange=showOrbitTools;
  el('orbitSettings').onclick=()=>guide?.rule===undefined?studio.settingsEditor(true):studio.edit(guide.rule);
  el('restart').onclick=()=>{reset();message('已恢复作品的初始状态。');};
  for(const button of document.querySelectorAll('[data-sim]'))
    button.onclick=()=>demonstrate(button.dataset.sim);
  el('title').oninput=validateTitle;
  if(__A2C_DESKTOP__){
    const host=window.a2cEditor;
    el('upload').onclick=()=>load(async()=>{
      const result=await host.open();
      if(result.error)throw {code:'RESOURCE',message:result.error};
      return result.canceled?null:[result.bytes,result.work];
    },'',true);
    async function saveDraft(config){
      try{
        const json=config?new TextEncoder().encode(serializeManifest(checkWork(current.work,current.names,validate))):undefined;
        const result=await host.save(current.bytes,json);
        if(result.error)message(result.error,true);
        else if(!result.canceled)message(config?'已导出配置。请和 model.glb 保存在同一目录。':'已导出模型。');
      }catch(e){report(e);}
    }
    el('save').onclick=()=>saveDraft(true);
    el('download').onclick=()=>saveDraft(false);
  }else{
    el('upload').onclick=()=>el('files').click();
    el('files').onchange=e=>{
      const files=Array.from(e.target.files);e.target.value='';
      if(files.length)load(()=>readFiles(files));
    };
    el('save').onclick=()=>{
      try{
        checkWork(current.work,current.names,validate);
        download('manifest.json',serializeManifest(current.work),'application/json');
        message('已导出配置。请和 model.glb 保存在同一目录。');
      }catch(e){report(e);}
    };
    el('download').onclick=()=>download('model.glb',current.bytes,'model/gltf-binary');
  }
  el('reset').onclick=()=>{
    current.work.events={...current.original};renderBindings();reset();
  };
  if(!__A2C_DESKTOP__)for(const button of document.querySelectorAll('[data-demo]'))
    button.onclick=()=>example(button.dataset.demo);
  for(const button of document.querySelectorAll('[data-mode]'))
    button.onclick=()=>{
      if(current.work.position.mode===button.dataset.mode)return;
      current.positions??={};
      current.positions[current.work.position.mode]=current.work.position;
      current.work.position=structuredClone(current.positions[button.dataset.mode]??defaults[button.dataset.mode]);
      renderPosition();resize();reset();
    };
  el('cursor').onchange=e=>{
    const style=e.target.value;
    if(style==='system')delete current.work.cursor;
    else current.work.cursor=style;
    stage.style.cursor=presets[style];refresh();
  };
  stage.onpointerdown=e=>{
    if(!e.isPrimary || capture!==null || !(e.buttons&7))return;
    if(space)cancel();
    updatePoint(e);
    stage.focus({preventScroll:true});
    capture=e.pointerId;
    stage.setPointerCapture(capture);
    buttonEdges(e.buttons);
    e.preventDefault();
  };
  stage.onpointermove=e=>{
    if(!e.isPrimary || (capture!==null && capture!==e.pointerId))return;
    const before=pointer;
    updatePoint(e);
    if(before.x!==pointer.x || before.y!==pointer.y)input('motion',undefined,e.buttons);
    if(capture===e.pointerId)buttonEdges(e.buttons);
  };
  stage.onpointerleave=()=>{if(!demonstration&&capture===null){sampled=false;player.clearOrbit();}};
  stage.onpointerup=e=>{
    if(capture!==e.pointerId)return;
    updatePoint(e);buttonEdges(0);
    clearCapture();
  };
  stage.onpointercancel=stage.onlostpointercapture=e=>{
    if(capture===e.pointerId)cancel();
  };
  stage.oncontextmenu=stage.onauxclick=e=>e.preventDefault();
  window.addEventListener('blur',cancel);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)cancel();});
  stage.addEventListener('wheel',e=>{
    if(e.ctrlKey)return;
    e.preventDefault();updatePoint(e);
    if(e.deltaX||e.deltaY)input('wheel',e.deltaY);
  },{passive:false});
  stage.onblur=()=>{if(space)cancel();};
  stage.onkeyup=e=>{
    if(e.code==='Space' && space){space=false;input('leftUp');e.preventDefault();}
  };
  stage.onkeydown=e=>{
    if(e.code==='Space'){
      e.preventDefault();
      if(!e.repeat && capture===null){space=true;input('leftDown');}
      return;
    }
    const dir={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[e.code];
    if(dir){
      e.preventDefault();
      pointer={x:T.MathUtils.clamp(pointer.x+dir[0]*18,0,viewport.width),
        y:T.MathUtils.clamp(pointer.y+dir[1]*18,0,viewport.height)};
      input('motion');
    }
  };
  new ResizeObserver(resize).observe(stage);
  frame();
  stage.classList.add('ready');
}
main().catch(e=>{
  el('note').textContent='需要支持 WebGL 2 的桌面浏览器才能打开 3D 预览。';
  console.error(e);
});

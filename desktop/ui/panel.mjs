import {createFigure} from './figure.mjs';
import {readWorkFiles} from '../../review/files.mjs';
import {positions as defaults,clipLabel} from '../../review/author.mjs';
import {followDistance} from '../../review/behavior.mjs';
import {titles} from '../../review/events.mjs';
import {orbitConfig} from '../../review/orbit.mjs';
import {createPanel} from '../src/main.mjs';
const api=createPanel();
const el=id=>document.getElementById(id);
const descriptions={
  follow:'角色向指针靠近，进入停留距离后停下。',
  attach:'角色的中心与指针重合，点击位置保持不变。绑定时不识别环绕。',
  fixed:'角色固定在选定位置，仍会回应其他窗口里的鼠标操作。'
};
const modes=document.querySelectorAll('[data-mode]');
const buttons=document.querySelectorAll('[data-fps]');
const front=-.19;
let state,modelId,figure,toastTimer,soloTimer,signature='',yaw=front,drag,modelRevision=0;
const history={};
function toast(text,error=false){
  clearTimeout(toastTimer);
  el('toast').classList.toggle('error',error);
  el('toast').textContent=text;el('toast').hidden=false;
  toastTimer=setTimeout(()=>el('toast').hidden=true,error?5500:3200);
}
let pending=false;
const collection=el('collection');
function feedback(message,error){
  if(collection.open)el('libraryStatus').textContent=message;
  else toast(message,error);
}
async function run(action,value){
  const operation=['drop','import','switch','remove','export','folder'].includes(action);
  if((busy||pending)&&action!=='quit')return;
  if(operation){
    pending=true;
    document.body.classList.add('pending');
    el('settings').disabled=true;
    if(collection.open)el('libraryStatus').textContent='处理中…';
    if(action==='drop')el('status').textContent='正在校验作品…';
  }
  try{
    if(action==='drop')value=await readWorkFiles(value);
    const result=await api.perform(action,value);
    if(result?.error)feedback(result.error,true);
    else{
      if(action==='switch')collection.close();
      if(collection.open)el('libraryStatus').textContent='';
      if(result?.message)feedback(result.message,false);
    }
  }catch(error){feedback(error?.code?error.message:'操作已中断，请重试。',true);}
  finally{
    if(operation){
      pending=false;
      document.body.classList.remove('pending');
    }
    if(action!=='quit')render(await api.snapshot());
  }
}
function renderLibrary(){
  const {library,current}=state;
  if(!library.length){collection.close();return;}
  const shelf=el('shelf');
  const counts=new Map();
  for(const {title} of library)counts.set(title,(counts.get(title)??0)+1);
  const labels={follow:'跟随',fixed:'固定',attach:'绑定'};
  const rows=library.map(({key,title,mode,bindings,rules})=>{
    const row=document.createElement('div'),work=document.createElement('div');
    row.className='row';work.className='work';
    const name=document.createElement('strong'),info=document.createElement('small');
    name.textContent=name.title=title;
    const label=mode?labels[mode]+' · '+bindings+' 项绑定 · '+rules+' 条规则':'本地作品';
    info.textContent=label+(counts.get(title)>1?' · '+key.slice(0,8):'');
    work.append(name,info);row.append(work);
    if(key===current){
      row.classList.add('current');
      const badge=document.createElement('span');
      badge.className='badge';badge.textContent='当前作品';row.append(badge);
    }else{
      const use=document.createElement('button');
      use.textContent='切换';use.setAttribute('aria-label','切换到 '+title);
      use.onclick=()=>run('switch',key);
      row.append(use);
    }
    const remove=document.createElement('button');
    remove.textContent='移除';remove.className='subtle';remove.setAttribute('aria-label','移除 '+title);
    remove.onclick=()=>run('remove',key);
    row.append(remove);
    return row;
  });
  shelf.replaceChildren(...rows);
}
function dragFiles(event){
  event.preventDefault();
  const allowed=state&&!busy&&!pending&&!collection.open&&event.dataTransfer.types.includes('Files');
  event.dataTransfer.dropEffect=allowed?'copy':'none';
  el('dropTarget').hidden=!allowed;
}
window.addEventListener('dragover',dragFiles);
window.addEventListener('dragleave',event=>{
  if(!event.relatedTarget)el('dropTarget').hidden=true;
});
window.addEventListener('drop',event=>{
  event.preventDefault();
  el('dropTarget').hidden=true;
  if(state&&!collection.open&&event.dataTransfer.files.length)void run('drop',Array.from(event.dataTransfer.files));
});
function setSlider(control,value,suffix){
  control.value=value;
  control.style.setProperty('--fill',100*(+control.value-Number(control.min))/(control.max-control.min)+'%');
  control.nextElementSibling.textContent=control.value+suffix;
}
function slider(key,text,min,max,scale,suffix){
  const row=document.createElement('label'),name=document.createElement('span');
  const input=document.createElement('input'),output=document.createElement('output');
  name.textContent=text;
  input.type='range';input.min=min;input.max=max;input.id=key;
  row.className='slider';row.htmlFor=key;row.append(name,input,output);
  setSlider(input,Math.round(state.work.position[key]*scale),suffix);
  input.oninput=()=>{
    setSlider(input,input.value,suffix);
    if(key==='distance')distanceHint(state.prefs.size,+input.value);
  };
  input.onchange=()=>run('position',{...state.work.position,[key]:Number(input.value)/scale});
  el('params').append(row);
}
function distanceHint(size,distance=state.work.position.distance){
  const p=state.work.position;
  if(p.mode==='follow'&&p.clearance)
    el('modeHint').textContent='随角色大小调整，当前停距 '+followDistance({...p,distance},size)+' DIP。';
}
function options(){
  const mode=state.work.position.mode;
  el('params').replaceChildren();
  history[mode]=state.work.position;
  for(const b of modes)b.setAttribute('aria-pressed',String(mode===b.dataset.mode));
  el('modeHint').textContent=descriptions[mode];
  if(mode==='follow'){
    slider('speed','跟随速度',60,2400,1,' DIP/s');
    slider('distance',state.work.position.clearance?'最小停距':'停留距离',0,240,1,' DIP');
    distanceHint(state.prefs.size);
  }
  if(mode==='fixed'){
    slider('x','水平位置',0,100,100,'%');
    slider('y','垂直位置',0,100,100,'%');
    if(state.screens.length>1){
      const line=document.createElement('div'),title=document.createElement('label'),list=document.createElement('select');
      line.className='row';title.textContent='显示器';title.htmlFor=list.id='screen';
      list.add(new Option('当前指针所在屏幕','auto'));
      for(const d of state.screens)list.add(new Option(d.title,d.id));
      list.value=state.screens.some(s=>s.id===state.prefs.screen)?state.prefs.screen:'auto';
      list.onchange=()=>run('settings',{screen:list.value});
      line.append(title,list);el('params').append(line);
    }
  }
}
function resetView(){yaw=front;figure?.rotate(yaw);}
function describe(event,work){
  if(event==='fastOrbit'){
    const o=orbitConfig(work.recognition?.orbit);
    return (o.withinMs/1000)+' 秒内绕角色 '+Number((o.degrees/360).toFixed(2))+' 圈';
  }
  return titles[event]||event;
}
function showActions({work}){
  clearTimeout(soloTimer);
  figure?.turnTo(yaw);
  el('actions').replaceChildren();
  const seen=new Set();
  const rules=(work.rules??[]).filter(r=>r.enabled!==false&&r.clip);
  const picks=[...rules.slice(0,2).map(r=>r.id),'leftClick','rightDown','middleDown','leftDoubleClick',
    ...rules.slice(2).map(r=>r.id),'fastOrbit',...Object.keys(work.events)];
  let defaultHint='拖动旋转模型';
  if(work.events.fastOrbit&&work.position.mode!=='attach')
    defaultHint=describe('fastOrbit',work)+'，试试「'+clipLabel(work,work.events.fastOrbit)+'」';
  el('hint').textContent=defaultHint;
  for(const key of picks){
    const clip=Object.hasOwn(work.events,key)?work.events[key]:work.rules?.find(rule=>rule.id===key)?.clip;
    if(!clip||seen.has(clip))continue;
    seen.add(clip);
    const label=clipLabel(work,clip);
    const button=document.createElement('button'),caption=document.createElement('span');
    button.innerHTML='<svg><use href="#i-play"/></svg>';
    caption.textContent=label;button.append(caption);
    button.dataset.clip=clip;
    button.title='试播 '+label+' · '+describe(key,work);
    button.setAttribute('aria-label',button.title);
    function finished(){
      el('hint').textContent=defaultHint;
      button.setAttribute('aria-pressed','false');
      figure?.turnTo(yaw);
      figure?.play(work.events.idle);
    }
    button.onclick=()=>{
      if(!figure)return;
      clearTimeout(soloTimer);
      for(const b of el('actions').children)b.setAttribute('aria-pressed','false');
      button.setAttribute('aria-pressed','true');
      el('hint').textContent=describe(key,work)+'  ·  '+label;
      const rule=rules.find(r=>r.id===key);
      const cycle=rule?.play==='loop';
      // A solo preview has no pointer to follow. Show directional actions
      // from a running angle unless the viewer chose their own perspective.
      const directional=rule?.facing==='heading'||rule?.facing==='pointer';
      figure.turnTo(directional&&yaw===front?-.94:yaw);
      const duration=figure.play(clip,cycle);
      soloTimer=setTimeout(finished,(cycle?Math.max(duration,2250):duration)+40);
    };
    el('actions').append(button);
  }
}
function previewError(){
  el('unavailable').hidden=false;
  el('unavailable').textContent='无法显示预览，请确认显卡支持 WebGL 2。';
}
async function loadModel(id){
  const ticket=++modelRevision;
  clearTimeout(soloTimer);
  try{
    const payload=await api.model();
    if(ticket!==modelRevision||payload.id!==id)return;
    figure??=createFigure(el('figure'),{panel:true,fail:previewError});
    if(figure.cpu){
      el('fps').hidden=true;el('cpu').hidden=false;
    }
    if(!await figure.load(payload)||ticket!==modelRevision)return;
    syncPreview();
    el('unavailable').hidden=true;
    resetView();
    showActions(state);
  }catch{previewError();}
}

function render(next){
  if(state?.current!==next.current)for(const key of Object.keys(history))delete history[key];
  state=next;
  const {work,prefs,phase,warning,input,pointer,platform,canHide,id}=state;
  const empty=phase==='empty';
  document.body.classList.toggle('empty',empty);
  document.body.classList.toggle('waiting',!work&&!empty);
  el('opening').hidden=!!work||empty;
  el('welcome').hidden=!empty;
  el('workspace').hidden=!work;
  el('library').hidden=!next.library.length;
  el('total').textContent=next.library.length;
  el('welcomeTitle').textContent=next.library.length?'选择或导入作品':'导入你的第一个作品';
  if(el('collection').open)renderLibrary();
  for(const control of document.querySelectorAll('[data-loaded]'))control.disabled=!work;
  el('settings').disabled=pending||!work;
  el('phase').textContent={empty:'等待导入',paused:'已暂停',sleep:'休眠中',loading:'正在载入',active:'桌面运行中'}[phase];
  el('phase').parentNode.classList.toggle('off',phase!=='active');
  el('pause').querySelector('span').textContent=prefs.paused?'继续显示':'暂停显示';
  el('pause').querySelector('use').setAttribute('href',prefs.paused?'#i-play':'#i-pause');
  let message=warning;
  if(!message&&input==='limited')message='全局按键和滚轮监听不可用，当前仅支持指针跟随。';
  if(!message&&pointer==='blocked')message='系统无法保持自定义光标，已恢复系统指针。';
  if(!message&&prefs.pointer==='work'&&work?.cursor&&!['system','amber','crosshair'].includes(work.cursor))
    message='当前作品的光标样式不可用，已保留系统指针。';
  el('status').classList.toggle('warning',!!message);
  if(!message&&!work)message=empty?'当前没有运行中的角色，鼠标监听已关闭。':'正在读取本地作品…';
  if(!message&&prefs.paused)message='桌面角色已隐藏，鼠标监听已停止。';
  if(!message&&!canHide&&work)message='托盘不可用，关闭控制面板会退出应用。';
  if(!message&&canHide)message='角色支持点击穿透。关闭面板后，可从'+(platform==='darwin'?'菜单栏':'系统托盘')+'重新打开。';
  el('status').textContent=message||'载入桌面角色…';
  if(!work){
    if(modelId){
      modelRevision++;modelId=null;signature='';drag=null;
      clearTimeout(soloTimer);
      figure?.destroy();figure=null;
      el('actions').replaceChildren();
    }
    return;
  }
  el('name').textContent=el('name').title=work.title;
  el('count').textContent=state.names.length+' 段动画';
  el('bindings').textContent=Object.keys(work.events).length+' 项事件绑定 · '+
    (work.rules?.length?work.rules.length+' 条自定义规则':'设置手势条件和动画');
  setSlider(el('size'),prefs.size,' DIP');
  distanceHint(prefs.size);
  el('pointer').value=prefs.pointer;
  for(const b of buttons)b.setAttribute('aria-pressed',String(prefs.fps===Number(b.dataset.fps)));
  const changed=modelId!==id;
  if(changed){
    el('actions').replaceChildren();
    modelId=id;void loadModel(id);
  }
  const key=JSON.stringify([state.current,work,state.screens,prefs.screen]);
  if(key!==signature){
    signature=key;
    options();
    if(figure&&!changed){figure.play(work.events.idle);showActions(state);}
  }
}
for(const id of ['import','export','folder','pause','editor','quit'])el(id).onclick=()=>run(id);
el('firstImport').onclick=()=>run('import');
el('addWork').onclick=()=>{el('collection').close();void run('import');};
el('library').onclick=()=>{
  el('libraryStatus').textContent='';
  renderLibrary();
  el('collection').showModal();
};
el('closeLibrary').onclick=()=>el('collection').close();
for(const b of modes)b.onclick=()=>{
  const mode=b.dataset.mode;
  if(state.work.position.mode!==mode)run('position',history[mode]??defaults[mode]);
};
for(const b of buttons)b.onclick=()=>run('settings',{fps:Number(b.dataset.fps)});
el('size').oninput=e=>{setSlider(e.target,e.target.value,' DIP');distanceHint(+e.target.value);};
el('size').onchange=e=>run('settings',{size:Number(e.target.value)});
el('pointer').onchange=e=>run('settings',{pointer:e.target.value});
el('resetView').onclick=resetView;
const canvas=el('figure');
canvas.onpointerdown=e=>{
  if(e.button!==0)return;
  drag={x:e.clientX,angle:figure?.angle??yaw};canvas.setPointerCapture(e.pointerId);
};
canvas.onpointermove=e=>{
  if(drag){yaw=drag.angle+(e.clientX-drag.x)*.014;figure?.rotate(yaw);}
};
canvas.onlostpointercapture=()=>drag=null;
canvas.onkeydown=e=>{
  if(e.key==='Home')resetView();
  if(e.key==='ArrowLeft'||e.key==='ArrowRight'){
    yaw=(figure?.angle??yaw)+(e.key==='ArrowLeft'?-.22:.22);figure?.rotate(yaw);
  }
};
let busy=false;
function syncPreview(){
  figure?.setVisible(!busy&&!document.hidden&&el('studio').hidden);
}
// The editor covers the whole panel and owns its own renderer. Stop the
// covered canvas even when the system still reports the window as visible.
new MutationObserver(syncPreview).observe(el('studio'),{attributeFilter:['hidden']});
api.busy(value=>{
  busy=value;
  syncPreview();
  document.body.classList.toggle('preparing',busy);
  if(busy)el('status').textContent='正在准备桌面角色…';
  else api.snapshot().then(render);
});
document.addEventListener('visibilitychange',syncPreview);
api.subscribe(render);
api.snapshot().then(render);

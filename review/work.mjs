import {compileProgram,checkBudget} from './rules.mjs';

export function requireRule(pass, code, path, message) {
  if(!pass) throw Object.assign(new Error(message),{code,path});
}
// Legacy tags are consumed once on input. All other code uses the same untagged work.
function importLegacy(source){
  if(!source||!Object.hasOwn(source,'spec'))return source;
  const {spec,...work}=source;
  requireRule(['a2c/0.2','a2c/0.3','a2c/0.4'].includes(spec),'SPEC','/spec','无法识别旧清单。');
  requireRule(!['rules','recognition','initialState','clipOptions','motion','eventOptions','prop'].some(k=>Object.hasOwn(work,k)),
    'SCHEMA','/spec','请移除旧清单标记再使用自定义规则。');
  const old=new Set(['idle','move','stop','leftDown','rightDown','wheel','inactive','wake']);
  if(spec==='a2c/0.2')requireRule(Object.keys(work.events??{}).every(k=>old.has(k)),'SCHEMA','/events','旧清单包含未知事件。');
  if(work.events?.fastOrbit){
    requireRule(spec==='a2c/0.4','SCHEMA','/events/fastOrbit','旧清单不含环绕事件。');
    work.recognition={orbit:{degrees:360,withinMs:1200}};
  }
  return work;
}
export function checkWork(source,names,schema){
  const work=importLegacy(source);
  checkBudget(work);
  if(!schema(work)){
    const errors=schema.errors;
    const e=errors.find(e=>e.keyword==='additionalProperties'&&e.instancePath==='')??
      errors.reduce((a,b)=>b.instancePath.length>a.instancePath.length?b:a);
    const path=e.instancePath+(e.keyword==='additionalProperties'?'/'+e.params.additionalProperty:'');
    requireRule(false,'SCHEMA',path,'请检查清单字段 '+(path||'/')+'。');
  }
  function checkClip(name,path){
    requireRule(names.includes(name),'CLIP',path,'模型没有动画「'+name+'」，请重新选择。');
  }
  for(const clip of Object.keys(work.clipLabels??{}))checkClip(clip,'/clipLabels/'+clip);
  for(const [event,opt] of Object.entries(work.eventOptions??{})){
    requireRule(Object.hasOwn(work.events,event),'RULE','/eventOptions/'+event,'没有对应的事件绑定。');
    requireRule(event!=='idle'||(opt.setState===undefined&&opt.cooldownMs===undefined),'RULE',
      '/eventOptions/idle','默认待机不能触发状态切换或设置冷却。');
  }
  const files=new Set();
  function checkFile(file,ext,path){
    if(!file)return;
    const [name,end,...more]=file.split('.');
    requireRule(!more.length&&end===ext&&!/^(?:nul|prn|con|aux|com[1-9]|lpt[1-9])$/.test(name),
      'RULE',path,'请使用安全的小写 .'+ext+' 文件名。');
    files.add(file);
    requireRule(files.size<=32,'RULE',path,'一个作品最多使用 32 个媒体文件。');
  }
  function checkMedia(opt,path){
    checkFile(opt.cursor?.file,'png',path+'/cursor/file');
    checkFile(opt.sound?.file,'wav',path+'/sound/file');
  }
  checkMedia(work,'');
  if(work.prop){
    const p=work.prop;
    checkFile(p.file,'png','/prop/file');
    checkFile(p.backdrop,'png','/prop/backdrop');
    requireRule(p.radius*2<=p.size,'RULE','/prop/radius','道具半径不能大于尺寸的一半。');
    requireRule((p.grabButton??'left')!==(p.dismissButton??'right'),'RULE','/prop/grabButton','抓取和收起不能共用一个按键。');
    for(const k of ['launchX','launchY'])if(p[k])requireRule(p[k][1]>=p[k][0],'RULE','/prop/'+k,'速度下界不能大于上界。');
  }
  for(const [clip,opt] of Object.entries(work.clipOptions??{})){
    const path='/clipOptions/'+clip;
    checkClip(clip,path);
    requireRule(!opt.bones||!opt.nodes,'RULE',path,'bones 和 nodes 只能选一个。');
    requireRule(!opt.layer||opt.bones||opt.nodes,'RULE',path+'/layer','独立动画层需要指定骨骼分支。');
    checkMedia(opt,path);
  }
  const motion=work.motion??{};
  for(const [clip,options] of Object.entries(motion.clips??{})){
    checkClip(clip,'/motion/clips/'+clip);
    requireRule(!options.strideSync||motion.gait,'RULE','/motion/clips/'+clip,'局部步伐同步需要设置共享步态。');
  }
  for(const entries of [motion.springs,motion.drivers])for(const item of entries??[])
    for(const clip of item.clips??[])checkClip(clip,'/motion');
  for(const [i,driver] of (motion.drivers??[]).entries())
    requireRule(driver.threshold===undefined||driver.source==='side','RULE','/motion/drivers/'+i+'/threshold','仅适用于 side 朝向信号。');
  const channels=new Map();
  for(const [i,spring] of (motion.springs??[]).entries()){
    const path='/motion/springs/'+i;
    const enabled=spring.channels??['rotation'];
    if(spring.scaleRange)requireRule(enabled.includes('scale')&&spring.scaleRange[1]>=spring.scaleRange[0],
      'RULE',path+'/scaleRange','缩放限制需要启用 scale，下界不能大于上界。');
    for(const [j,impulse] of (spring.impulses??[]).entries()){
      const src=path+'/impulses/'+j;
      for(const side of ['from','to'])for(const clip of impulse[side]??[])checkClip(clip,src+'/'+side);
      for(const [field,channel] of [['rotate','rotation'],['translate','translation'],['scale','scale']])
        requireRule(!impulse[field]||enabled.includes(channel),'RULE',src+'/'+field,'未启用对应弹簧通道。');
    }
    const mask=(spring.clips??names).reduce((bits,name)=>bits|(1n<<BigInt(names.indexOf(name))),0n);
    for(const node of spring.nodes)for(const channel of enabled){
      const key=channel+' '+node,used=channels.get(key)??0n;
      requireRule(!(used&mask),'RULE','/motion/springs/'+i,'骨骼「'+node+'」同一通道的弹簧配置重叠。');
      channels.set(key,used|mask);
    }
  }
  const g=motion.gait;
  if(g)requireRule(g.minHz<=g.maxHz&&g.runMinHz<=g.runMaxHz&&
    work.rules?.some(r=>r.id===g.rule&&r.enabled!==false&&r.stride?.walk),
    'RULE','/motion/gait','步态需要启用的走跑规则，且最小步频不能超过最大步频。');
  for(const [event,name] of Object.entries(work.events))checkClip(name,'/events/'+event);
  function checkConditions(v,path){
    if(typeof v!=='object')return;
    for(const [k,field] of Object.entries(v)){
      if(k==='finished'||k==='playing')checkClip(field,path+'/'+k);
      else checkConditions(field,path+'/'+k);
    }
  }
  for(const [i,rule] of (work.rules??[]).entries()){
    const root='/rules/'+i;
    checkConditions(rule.when,root+'/when');
    for(const key of ['choices','cancelClips'])for(const clip of rule[key]??[]){
      checkClip(clip,root+'/'+key);
      if(key==='choices')requireRule(rule.clip&&rule.clip!==clip&&!rule.stride&&
          work.clipOptions?.[rule.clip]?.layer===work.clipOptions?.[clip]?.layer,
        'RULE',root+'/choices','随机候选需与主动画不同、同层且不能与步幅组合。');
    }
    if(rule.stride&&(rule.stride.minRate===undefined||rule.stride.maxRate===undefined)){
      requireRule(g?.rule===rule.id&&!g.useRateLimits,'SCHEMA',root+'/stride','请设置 minRate 和 maxRate。');
    }
    if(rule.clip)checkClip(rule.clip,'/rules/'+i+'/clip');
    const walk=rule.stride?.walk;
    if(!walk)continue;
    const path='/rules/'+i+'/stride/walk';
    checkClip(walk.clip,path+'/clip');
    requireRule(walk.clip!==rule.clip,'RULE',path+'/clip','走路和跑步需要两个不同的片段。');
    requireRule(walk.walkAt<walk.runAt,'RULE',path+'/walkAt','退回走路的速度应低于开始跑步的速度。');
  }
  compileProgram(work);
  return work;
}

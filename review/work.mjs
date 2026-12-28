import {compileProgram,checkBudget} from './rules.mjs';

export function requireRule(pass, code, path, message) {
  if(!pass) throw Object.assign(new Error(message),{code,path});
}
// Legacy tags are consumed once on input. All other code uses the same untagged work.
function importLegacy(source){
  if(!source||!Object.hasOwn(source,'spec'))return source;
  const {spec,...work}=source;
  requireRule(['a2c/0.2','a2c/0.3','a2c/0.4'].includes(spec),'SPEC','/spec','无法识别旧清单。');
  requireRule(!['rules','recognition','initialState','clipOptions','motion'].some(k=>Object.hasOwn(work,k)),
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
  for(const clip of Object.keys(work.clipOptions??{}))checkClip(clip,'/clipOptions/'+clip);
  const motion=work.motion??{};
  for(const [clip,options] of Object.entries(motion.clips??{})){
    checkClip(clip,'/motion/clips/'+clip);
    requireRule(!options.strideSync||motion.gait,'RULE','/motion/clips/'+clip,'局部步伐同步需要设置共享步态。');
  }
  for(const entries of [motion.springs,motion.drivers])for(const item of entries??[])
    for(const clip of item.clips??[])checkClip(clip,'/motion');
  const channels=new Map();
  for(const [i,spring] of (motion.springs??[]).entries()){
    const mask=(spring.clips??names).reduce((bits,name)=>bits|(1n<<BigInt(names.indexOf(name))),0n);
    for(const node of spring.nodes)for(const channel of spring.channels??['rotation']){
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
  for(const [i,rule] of (work.rules??[]).entries()){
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

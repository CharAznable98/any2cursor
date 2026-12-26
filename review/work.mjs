import {compileProgram,checkBudget} from './rules.mjs';

export function requireRule(pass, code, path, message) {
  if(!pass) throw Object.assign(new Error(message),{code,path});
}
// Legacy tags are consumed once on input. All other code uses the same untagged work.
function importLegacy(source){
  if(!source||!Object.hasOwn(source,'spec'))return source;
  const {spec,...work}=source;
  requireRule(['a2c/0.2','a2c/0.3','a2c/0.4'].includes(spec),'SPEC','/spec','无法识别旧清单。');
  requireRule(!['rules','recognition','initialState'].some(k=>Object.hasOwn(work,k)),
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
  for(const [event,name] of Object.entries(work.events))checkClip(name,'/events/'+event);
  for(const [i,rule] of (work.rules??[]).entries())if(rule.clip)checkClip(rule.clip,'/rules/'+i+'/clip');
  compileProgram(work);
  return work;
}

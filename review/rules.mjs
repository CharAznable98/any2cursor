import {events,continuous,loops,priorityOf,defaults} from './events.mjs';
import {compileScript} from './script.mjs';
import {orbitConfig} from './orbit.mjs';
import {contains} from './region.mjs';

const OFF=0,LEVEL=1,PULSE=2;
// Only the original 21 presets and seven signals were reserved in 1.0.4.
// Future events claim a rule ID only when the work binds that preset.
const reservedIds=new Set([...events.slice(0,21),'motion','scroll','chasing','freeChase',
  'scrolling','gentleShake','strongShake']);
const cmp={'>=':(a,b)=>a>=b,'>':(a,b)=>a>b,'<=':(a,b)=>a<=b,'<':(a,b)=>a<b,
  '==':(a,b)=>a===b,'!=':(a,b)=>a!==b};
const bad=(path,message)=>{throw Object.assign(new Error(message),{path,code:'RULE'});};
export function checkOrbit(options,path){
  const o=orbitConfig(options);
  if(o.minRadius>=o.maxRadius)bad(path+'/maxRadius','最大距离应大于最小距离。');
  if(o.unit==='radius'&&o.maxRadius>50)bad(path+'/maxRadius','按半径计量时，上限为 50 倍。');
  if(o.maxGapMs>o.withinMs)bad(path+'/maxGapMs','允许的中断时间不能超过统计窗口。');
  return o;
}

// Guard the input before recursively validating a user-supplied condition tree.
export function checkBudget(work){
  if(!Array.isArray(work?.rules))return;
  let nodes=0;
  const stack=work.rules.map((value,i)=>({value,path:'/rules/'+i,depth:0}));
  while(stack.length){
    const {value,path,depth}=stack.pop();
    if(value===null||typeof value!=='object')continue;
    if(depth>24||++nodes>768)bad(path,'规则结构过深或过多，请拆分条件。');
    for(const [key,v] of Object.entries(value))stack.push({value:v,path:path+'/'+key,depth:depth+1});
  }
}

// Same seeded xorshift32 and inclusive integer ranges as the native player.
export function sampler(seed=0x9e3779b9){
  let x=(seed>>>0)||1;
  return n=>{
    x^=x<<13;x^=x>>>17;x^=x<<5;
    return Math.floor((x>>>0)*n/4294967296);
  };
}

function schedule(spec,path,accept){
  for(const key of ['afterMs','durationMs','repeatMs']){
    const range=spec[key];
    if(range&&range[0]>range[1])bad(path+'/'+key,'时间下界不能大于上界。');
  }
  if(spec.initialDurationMs&&!spec.durationMs||spec.defer&&spec.durationMs)
    bad(path,'initialDurationMs 需要 durationMs，defer 只用于单次触发。');
  const draw=([lo,hi],choose)=>lo+(hi===lo?0:choose(hi-lo+1));
  let origin,next,end,offered=false,firstWidth=spec.initialDurationMs;
  const repeat=(t,choose)=>spec.repeatMs?t+draw(spec.repeatMs,choose):Infinity;
  if(spec.defer)accept.push((at,choose)=>{
    if(offered&&at-origin>=next){offered=false;next=repeat(at-origin,choose);}
  });
  return f=>{
    const elapsed=f.metrics[spec.clock],start=f.atMs-elapsed;
    if(origin===undefined||Math.abs(start-origin)>1e-4){
      if(origin!==undefined)firstWidth=undefined;
      next=(origin===undefined?spec.initialMs:undefined)??draw(spec.afterMs,f.choose);
      origin=start;end=-Infinity;
    }
    offered=false;
    if(spec.blockedBy?.some(event=>f.events.has(event)))return OFF;
    if(spec.blockedBy&&Number.isFinite(end)&&elapsed>=end){
      next=elapsed+(next-end);
      end=-Infinity;
    }
    if(elapsed>=next){
      if(spec.defer){offered=true;return PULSE;}
      end=next+(firstWidth??(spec.durationMs?draw(spec.durationMs,f.choose):0));
      firstWidth=undefined;
      next=repeat(Math.max(elapsed,end),f.choose);
      if(!spec.durationMs){end=-Infinity;return PULSE;}
      if(elapsed>=end)end=-Infinity;
    }
    return elapsed<end?LEVEL:OFF;
  };
}

// A condition produces either a persistent level or an individual pulse. Children
// are evaluated eagerly, so nested timers never depend on short-circuit ordering.
export function compileProgram(work,history=new Map()){
  const needs=new Set(),orbitSpecs=new Map();
  const names=new Set();
  if(work.motion?.drivers?.some(d=>d.source==='volume'))needs.add('volumeChanged');
  let nodes=0,usesRegions=false;
  const orbit=checkOrbit(work.recognition?.orbit,'/recognition/orbit');
  const observe=(kind,key)=>{
    if(kind==='event')needs.add(key);
    if(kind==='metric'&&key==='orbitDegrees')needs.add('fastOrbit');
    if(kind==='metric'&&key==='volume')needs.add('volumeChanged');
    if(kind==='metric'&&key==='quietMs')needs.add('typing');
    if(kind==='metric'&&key==='leftMs')needs.add('leftUp');
    if(kind==='metric'&&key==='rightMs')needs.add('rightUp');
    if(kind==='metric'&&key==='middleMs')needs.add('middleUp');
    if(kind==='pressed')needs.add(key+'Up');
  };
  function build(c,path,watch,accept,depth=0){
    if(depth>8||++nodes>320)bad(path,'单个条件最多嵌套 8 层，整份作品最多使用 320 个条件节点。');
    const child=(v,suffix)=>build(v,path+'/'+suffix,watch,accept,depth+1);
    if(c.event){
      observe('event',c.event);
      const result=continuous.has(c.event)?LEVEL:PULSE;
      return f=>f.events.has(c.event)?result:OFF;
    }
    if(c.schedule){
      observe('metric',c.schedule.clock);
      for(const event of c.schedule.blockedBy??[])observe('event',event);
      return schedule(c.schedule,path+'/schedule',accept);
    }
    if(c.finished){
      needs.add('animationEnd');
      return f=>f.finished===c.finished?PULSE:OFF;
    }
    if(c.playing)return f=>f.playing.has(c.playing)?LEVEL:OFF;
    if(c.region){
      usesRegions=true;
      return f=>{
        const offset=c.region.node?f.anchors?.[c.region.node]:{x:0,y:0};
        return offset&&contains(c.region,f.metrics.offsetX-offset.x*f.size,f.metrics.offsetY-offset.y*f.size,f.size)?LEVEL:OFF;
      };
    }
    if(c.metric){
      observe('metric',c.metric);
      const op=cmp[c.op];
      return f=>Number.isFinite(f.metrics[c.metric])&&op(f.metrics[c.metric],c.value)?LEVEL:OFF;
    }
    if(c.pressed){
      observe('pressed',c.pressed);
      return f=>f.held.has(c.pressed)?LEVEL:OFF;
    }
    if(c.state)return f=>f.state===c.state?LEVEL:OFF;
    if(c.orbit){
      const options=checkOrbit(c.orbit,path+'/orbit');
      const key=JSON.stringify(options);
      if(!orbitSpecs.has(key))orbitSpecs.set(key,{event:'orbit#'+orbitSpecs.size,options});
      if(orbitSpecs.size>16)bad(path,'每个作品最多可使用 16 组独立环绕条件。');
      const id=orbitSpecs.get(key).event;
      return f=>f.events.has(id)?PULSE:OFF;
    }
    if(c.script!==undefined){
      const pulses=new Set();
      let run;
      try{
        run=compileScript(c.script,(kind,key)=>{
          observe(kind,key);
          if(kind==='event'&&!continuous.has(key))pulses.add(key);
        });
      }catch(e){bad(path+'/script',e.message);}
      if(run.pulseOnly)return f=>run(f)?PULSE:OFF;
      return f=>{
        if(!run(f))return OFF;
        for(const p of pulses)if(f.events.has(p))return PULSE;
        return LEVEL;
      };
    }
    if(c.all||c.any){
      const all=!!c.all;
      const parts=(c.all??c.any).map((v,i)=>child(v,(all?'all/':'any/')+i));
      return f=>{
        let matched=all,pulse=false,level=false;
        for(const read of parts){
          const result=read(f);
          if(result===PULSE)pulse=true;
          if(result===LEVEL)level=true;
          if(result&&!all)matched=true;
          if(!result&&all)matched=false;
        }
        return matched?(all?(pulse?PULSE:LEVEL):(level?LEVEL:PULSE)):OFF;
      };
    }
    if(c.not){
      const read=child(c.not,'not');
      return f=>read(f)?OFF:LEVEL;
    }
    if(c.hold){
      if(isPulse(c.hold.when))bad(path+'/hold','持续时间需要配合持续条件，例如按住左键。');
      const read=child(c.hold.when,'hold/when');
      let since=null;
      watch.push(at=>({kind:'hold',value:since===null?0:Math.min(at-since,c.hold.ms),total:c.hold.ms}));
      return f=>{
        if(read(f)!==LEVEL){since=null;return OFF;}
        since??=f.atMs;
        const due=since+c.hold.ms;
        if(due<=f.atMs)return LEVEL;
        f.next=Math.min(f.next,due);
        return OFF;
      };
    }
    if(c.count){
      const read=edge(child(c.count.when,'count/when')),{times,withinMs}=c.count;
      const hits=[];
      watch.push(at=>({kind:'count',value:hits.filter(hit=>at-hit<=withinMs).length,total:times}));
      return f=>{
        if(!read(f))return OFF;
        while(hits.length&&f.atMs-hits[0]>withinMs)hits.shift();
        hits.push(f.atMs);
        if(hits.length<times)return OFF;
        hits.length=0;
        return PULSE;
      };
    }
    if(c.sequence){
      const {steps,withinMs}=c.sequence;
      const parts=steps.map((v,i)=>edge(child(v,'sequence/steps/'+i)));
      // Keep the latest possible start for each matched prefix. A sample can
      // advance only one step of a given sequence, even for repeated buttons.
      const starts=parts.map(()=>-Infinity);
      watch.push(at=>({kind:'sequence',value:starts.findLastIndex(hit=>at-hit<=withinMs)+1,total:parts.length}));
      return f=>{
        const hit=parts.map(read=>read(f));
        for(let i=parts.length-1;i>=0;--i){
          if(!hit[i])continue;
          const start=i===0?f.atMs:starts[i-1];
          if(f.atMs-start>withinMs)continue;
          if(i===parts.length-1){starts.fill(-Infinity);return PULSE;}
          starts[i]=start;
        }
        return OFF;
      };
    }
    bad(path,'未知的触发条件。');
  }
  function edge(read){
    let high=false;
    return f=>{
      const value=read(f);
      const hit=value===PULSE||(value===LEVEL&&!high);
      high=value===LEVEL;
      return hit;
    };
  }
  const compiled=[];
  function add(rule,path,preset){
    if(!preset){
      if(names.has(rule.id)||reservedIds.has(rule.id)||Object.hasOwn(work.events,rule.id)||rule.id.startsWith('orbit#'))
        bad(path+'/id','规则名称重复或占用了预设名称。');
      names.add(rule.id);
      if(!rule.clip&&rule.play==='loop')bad(path+'/play','只切换状态的规则应使用单次触发。');
      if(!rule.clip&&(rule.facing||rule.holdPosition))bad(path+'/clip','设置朝向或原地播放时需要选择一段动画。');
      if(rule.holdPosition&&rule.play==='loop')bad(path+'/holdPosition','原地播放只适用于单次动作，避免循环时一直无法追上指针。');
      if(rule.stride&&rule.play!=='loop')bad(path+'/stride','步频调节只适用于循环动作。');
      if(rule.play==='loop'&&isPulse(rule.when))bad(path+'/play','瞬时条件只能触发单次动作。循环请用持续条件。');
    }
    const watch=[],accept=[],reader=build(rule.when,path+'/when',watch,accept);
    const priority=rule.priority??defaults.priority;
    const event=rule.when.event,lane=work.clipOptions?.[rule.clip]?.layer??0;
    if(lane&&(rule.play==='loop'||rule.holdPosition||rule.facing))bad(path,'独立骨骼层只支持单次播放，位置和朝向由基础层决定。');
    if(rule.enabled===false)return;
    if(rule.cancelOn?.includes('dragStart'))needs.add('dragStart');
    const implicit=event==='stop'?['motion']:event==='dragStart'?['release']:[];
    compiled.push({rule,reader,watch,accept,priority,preset,lane,activePriority:rule.activePriority??priority,
      cancelOn:rule.cancelOn??implicit,blockOrbit:rule.blockOrbit??(event==='fastOrbit'),loop:rule.play==='loop',high:false,last:history.get(rule.id)??-Infinity,allowed:false,retry:false});
  }
  for(const [index,rule] of (work.rules??[]).entries()){
    if(rule.enabled===false){
      // Validate disabled rules without registering their input or timers.
      const savedNeeds=[...needs],savedOrbits=[...orbitSpecs],savedRegions=usesRegions;
      add(rule,'/rules/'+index,false);
      usesRegions=savedRegions;
      needs.clear();orbitSpecs.clear();
      for(const key of savedNeeds)needs.add(key);
      for(const [key,value] of savedOrbits)orbitSpecs.set(key,value);
    }else add(rule,'/rules/'+index,false);
  }
  for(const id of events){
    const clip=work.events[id];
    if(!clip)continue;
    add({id,when:{event:id},clip,play:loops.has(id)?'loop':'once',priority:priorityOf(id),
      cooldownMs:id==='fastOrbit'?work.recognition?.orbitCooldownMs:0,...work.eventOptions?.[id]},'/events/'+id,true);
  }
  compiled.sort((a,b)=>b.priority-a.priority||(b.rule.order??0)-(a.rule.order??0));
  compiled.forEach((item,index)=>item.rank=index);
  function evaluate(frame){
    const best={playback:Array(5)};
    for(const item of compiled){
      const value=item.reader(frame);
      const entered=value===PULSE||(value===LEVEL&&(!item.high||item.retry));
      item.retry=false;
      item.high=value===LEVEL;
      if(!value){item.allowed=false;continue;}
      if(entered)item.allowed=frame.atMs-item.last>=(item.rule.cooldownMs??0);
      const retry=entered&&value===LEVEL&&item.rule.retry==='whileTrue';
      if(!item.allowed||(!entered&&!item.loop)){item.retry=retry;continue;}
      if(!item.rule.clip){
        if(best.transition)item.retry=retry;
        else best.transition=item;
      }else if(best.playback[item.lane]){
        // A waiting loop still owes its first entry (state change, choice).
        if(entered&&value===LEVEL){
          if(item.rule.retry==='drop')item.allowed=false;
          else item.retry=item.loop||retry;
        }
      }else best.playback[item.lane]={item,entered,persistent:value===LEVEL};
    }
    return best;
  }
  function status(at){
    return compiled.filter(item=>!item.preset).map(item=>({
      id:item.rule.id,held:item.high,waiting:item.retry,
      cooldownLeftMs:Math.max(0,item.last+(item.rule.cooldownMs??0)-at),
      progress:item.watch.map(read=>read(at))
    }));
  }
  return {needs,orbitSpecs:[...orbitSpecs.values()],orbit,usesRegions,evaluate,status};
}

// A timer over a momentary button edge would never elapse. Check it during
// semantic validation.
export function isPulse(c){
  if(c.event)return !continuous.has(c.event);
  if(c.orbit||c.count||c.sequence||c.finished||c.schedule&&!c.schedule.durationMs)return true;
  if(c.script!==undefined){
    // The compiler below supplies the full field path for invalid source.
    try{return compileScript(c.script).pulseOnly;}catch{return false;}
  }
  if(c.all)return c.all.some(isPulse);
  if(c.any)return c.any.every(isPulse);
  return false;
}

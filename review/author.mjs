// Defaults for a bare GLB and for changing placement in either editor.
// Importing a manifest always uses the author's placement verbatim.
export const positions={
  attach:{mode:'attach'},follow:{mode:'follow',speed:480,distance:80},fixed:{mode:'fixed',x:.5,y:.5}
};
export function newWork(title,names){
  return {title:title?.trim().slice(0,96)||'新作品',model:'model.glb',
    position:{...positions.follow},events:{idle:names[0]}};
}
export function clipLabel(work,clip){
  if(work.clipLabels&&Object.hasOwn(work.clipLabels,clip))return work.clipLabels[clip];
  return clip.startsWith('@')?'片段 '+(Number(clip.slice(1))+1):clip;
}

// A convenience for a new GLB, producing ordinary editable rules. Never
// infer a skeleton or bind a clip the author did not explicitly select.
export function withCompanionActions(source,{run,walk,touch,wave,rest,restMs=4000}){
  if(!run&&!walk&&!touch&&!wave&&!rest)throw new Error('请至少选择一个要绑定的动作。');
  if(walk&&!run)throw new Error('请为走跑切换再选一段跑步动画。');
  if(run&&source.position.mode!=='follow')throw new Error('请先把移动方式切换到跟随。');
  if(run&&walk===run)throw new Error('走路和跑步需要两个不同的片段。');
  const work=structuredClone(source);
  function add(rule){
    const rules=work.rules??=[];
    if(rules.some(r=>r.id===rule.id))throw new Error('已经有「'+rule.id+'」，可到自定义规则里编辑。');
    rules.push(rule);
  }
  function interrupt(clip,policy){
    const current=work.clipOptions?.[clip];
    work.clipOptions={...work.clipOptions,[clip]:{interrupt:policy,...current}};
  }
  if(run){
    const stride={length:1.75,minRate:.25,maxRate:2.25};
    if(walk)stride.walk={clip:walk,length:.92,runAt:1.85,walkAt:1.35};
    add({id:'跟随脚步',when:{all:[{event:'chasing'},{metric:'chaseTravel',op:'>=',value:2}]},
      clip:run,play:'loop',priority:4,facing:'pointer',stride});
  }
  if(touch){
    add({id:'轻触角色',when:{all:[{event:'leftClick'},
      {region:{shape:'ellipse',x:.5,y:.5,width:.8,height:1}}]},
      clip:touch,priority:40,holdPosition:true});
    interrupt(touch,'chase');
  }
  if(wave)work.events.middleDown=wave;
  if(rest){
    if(restMs>=(work.recognition?.inactiveAfterMs??6500))
      throw new Error('休息动作需要早于「长时间静止」。请缩短等待时间，或在识别设置里延长静止时间。');
    add({id:'空闲小动作',when:{all:[{event:'idle'},{metric:'idleMs',op:'>=',value:restMs},
      ...['left','right','middle'].map(pressed=>({not:{pressed}}))]},clip:rest,priority:11});
    interrupt(rest,'input');
  }
  return work;
}

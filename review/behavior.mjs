// The same player accepts a complete work or a bare preset map for small embeds.
import {createOrbitTracker} from './orbit.mjs';
import {recognitionDefaults,defaults} from './events.mjs';
import {compileProgram,sampler} from './rules.mjs';
import {sideAngle,followMotion,shakeDetector,cadence,rollRate,interval} from './motion.mjs';
export {events} from './events.mjs';
export const {stopAfterMs,inactiveAfterMs,wheelGapMs,doubleClickMs,longPressMs,dragDistance}=recognitionDefaults;
const maxStepMs=200;
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
const buttons=['left','right','middle'];
const edges=['Down','Up','Click','DoubleClick','LongPress'];
const system=new Set(['busy','typing','volume','volumeInit']);
const types=new Set([...system,'wheelX','motion','leftDown','leftUp','rightDown','rightUp','middleDown','middleUp','wheel','cancel']);

// The authored distance is always a floor. Moving the pointer inside it
// must never push the actor away from a click.
export function followDistance(position,size){
  const {distance,clearance}=position;
  if(!clearance||!(size>0))return distance;
  return Math.max(distance,Math.ceil(size*clearance.ratio+clearance.margin));
}

export function createPlayer(source,durations,startMs=0,seed) {
  const work=source.events?source:{events:source};
  const settings={...recognitionDefaults,...work.recognition};
  const {stopAfterMs,inactiveAfterMs,wheelGapMs,doubleClickMs,longPressMs,dragDistance,chaseGapMs}=settings;
  const {dragButton='left',wheelAxis='y'}=settings;
  const immediate=settings.singleClick==='immediate',doubleDistance=settings.doubleClickDistance??dragDistance;
  const frameDrag=settings.dragClock==='frame';
  const alwaysDrag=settings.dragMode==='always',combined=settings.wheelMode==='both';
  const frameIdle=settings.idleClock==='frame',inactiveBlockedBy=settings.inactiveBlockedBy??buttons;
  const canSleep=()=>!inactiveBlockedBy.some(b=>held.has(b));
  let sampled=[0,0];
  function idleTimes(at){
    return [lastInput,Math.max(lastInput,lastKey)].map((start,i)=>
      (start>frameAt?0:sampled[i])+interval(Math.max(0,at-Math.max(start,frameAt))/1000));
  }
  const idleReset=new Set(settings.idleResetOn??['motion','press','release','wheel']);
  const both=settings.releaseMode==='both',blockedBy=settings.shake?.blockedBy??['left'];
  const transition=work.motion?.transition??{};
  const strideWeight=dt=>transition.strideMs===0?1:-Math.expm1(-Math.max(0,dt)/(transition.strideMs??80));
  const history=new Map(),press=new Map(),pending=new Map(),slots=Array(5).fill(null);
  const choose=sampler(seed);
  let prop,epoch=startMs,lastKey=startMs,busyUntil=-Infinity,volume;

  let program=compileProgram(work,history);
  const {needs}=program;
  const options=clip=>work.motion?.clips?.[clip];
  const makeShake=()=>needs.has('gentleShake')||needs.has('strongShake')?shakeDetector(settings.shake):null;
  let follower=followMotion(work.position,work.motion?.follow),shake=makeShake(),cycle=cadence(work,durations);
  const frameRadius=work.motion?.follow?.lockRadiusClock==='frame';
  let stepOrigin,lastRadius,entryAngle,lastTop,frameAt=startMs,clockSec=0,scrollAt=-Infinity,scrollFrame=false,scrollDelta=0,roll=0;
  const dragEnabled=alwaysDrag||['dragStart','drag','dragEnd'].some(e=>needs.has(e));
  const trackers=program.orbitSpecs.map(({event,options})=>({event,options,tracker:createOrbitTracker(options)}));
  const orbit=needs.has('fastOrbit')?createOrbitTracker(program.orbit):null;
  if(orbit)trackers.push({event:'fastOrbit',options:program.orbit,tracker:orbit});
  const held=new Map();
  let clock=startMs,lastInput=startMs,lastMove=-Infinity,lastWheel=-Infinity,wheelEvent;
  let point={x:0,y:0},hasPoint=false,target=null;
  let freeMotion=false,following=false,moving=false,sleeping=false,base=null,baseId=null;
  let state=work.initialState??defaults.initialState,stateSince=startMs;
  let moveSince=startMs,followSince=null,lastTravel=-Infinity,lastPoint,dx=0,dy=0,speed=0,acceleration=0,vx=0,vy=0,direction;
  let actorSpeed=0,smoothedSpeed=0,chaseTravel=0,phaseAt=startMs;
  let gait,turnAngle,stepLength=0;
  let nextRuleDue=Infinity,lastRule=null,metrics={};
  const log=[];
  function updateSpatial(at,sample){
    if(!sample)return;
    if(Object.hasOwn(sample,'prop'))prop=sample.prop;
    if(sample.point){point={...sample.point};hasPoint=true;}
    if(Object.hasOwn(sample,'target')){
      const t=sample.target;
      target=work.position?.mode!=='attach'&&t?.center?{center:{...t.center},radius:t.radius,size:t.size??2*t.radius,anchors:t.anchors&&structuredClone(t.anchors)}:null;
    }
    // A slow pointer can move less than one frame's travel budget. Its last
    // step still counts as running even if we have already caught up.
    const canFollow=work.position?.mode==='follow'&&target?.center&&!slots[0]?.playback.holdPosition;
    following=canFollow&&(follower?follower.walking:
      lastTravel===at||distance(point,target.center)>followDistance(work.position,target.size)+1e-6);
    // Integer mouse positions often repeat for several frames. Bridge only
    // *actual* steps while the pointer is moving. A stationary frame cannot
    // start a stride, extend the deadline or count towards a freeChase hold.
    const stride=canFollow&&followSince!==null&&moving&&at-lastTravel<chaseGapMs;
    followSince=following||stride?(followSince??at):null;
    if(followSince===null)chaseTravel=0;
  }
  function resetMotion(){
    moving=false;
    speed=acceleration=dx=dy=vx=vy=0;
    turnAngle=direction=lastPoint=undefined;
  }
  function playbackFor(rule,loop,startedMs){
    const play={event:rule.id,clip:rule.clip,loop,startedMs};
    if(rule.holdPosition&&work.position?.mode==='follow')play.holdPosition=true;
    if(rule.facing==='front')play.faceFront=true;
    if(rule.facing==='pointer')play.facePointer=true;
    if(rule.facing==='heading')play.keepHeading=true;
    // Latch a one-shot's side at takeoff. Moving the pointer to the other
    // side during the landing must not flip the actor in mid-air.
    if(rule.facing==='mirror'&&metrics.offsetX<0)play.mirrorX=true;
    return play;
  }
  function motion(at){
    if(!moving)moveSince=at;
    turnAngle=undefined;
    const interval=(at-lastMove)/1000;
    if(lastPoint&&interval>0){
      dx=point.x-lastPoint.x;dy=point.y-lastPoint.y;
      vx=dx/interval;vy=dy/interval;
      const value=Math.hypot(vx,vy);
      acceleration=(value-speed)/interval;
      speed=value;
      const before=direction;
      direction=speed?(360+Math.atan2(dy,dx)*180/Math.PI)%360:undefined;
      if(before!==undefined&&direction!==undefined)turnAngle=Math.abs((direction-before+540)%360-180);
    }
    moving=true;
    lastPoint=point;lastMove=at;
  }
  function commit(item,at){
    const {rule}=item;
    item.last=at;
    history.set(rule.id,at);
    for(const accept of item.accept)accept(at,choose);
    if(rule.choices)item.selected=[rule.clip,...rule.choices][choose(rule.choices.length+1)];
    if(rule.cancelClips)slots.forEach((s,i)=>{
      if(s&&rule.cancelClips.includes(s.playback.clip))slots[i]=null;
    });
    if(!item.preset||!item.loop){
      lastRule={id:rule.id,atMs:at,clip:item.selected??rule.clip,state};
      log.unshift(lastRule);
      if(log.length>6)log.pop();
    }
  }
  function evaluate(at,pulses=[],wheelY=0,wheelX=0,hit,finished){
    const events=new Set(pulses);
    if(scrollFrame)events.add('scrollFrame');
    if(events.has('scroll')||at-scrollAt<wheelGapMs)events.add('scrolling');
    if(moving)events.add('move');
    if(press.get(dragButton)?.dragging&&dragEnabled)events.add('drag');
    if(sleeping)events.add('inactive');
    if(!moving&&!sleeping&&!events.has('drag'))events.add('idle');
    if(at<busyUntil)events.add('systemBusy');
    if(prop)events.add('propPresent');
    if(prop?.held)events.add('propHeld');
    if(followSince!==null){
      events.add('chasing');
      if(following&&freeMotion)events.add('freeChase');
    }
    const pos=hit?.point??(hasPoint?point:null),box=hit?hit.target:target;
    const d=pos&&box?.center?distance(pos,box.center):undefined;
    const before=events.has('frame')&&d!==undefined?distance(pos,stepOrigin??box.center):undefined;
    const tracking=d!==undefined&&work.position?.mode==='follow';
    const lag=tracking?d-followDistance(work.position,box.size):undefined;
    const [idleMs,quietMs]=frameIdle?idleTimes(at).map(t=>t*1000):[at-lastInput,at-Math.max(lastInput,lastKey)];
    metrics={x:pos?.x,y:pos?.y,dx,dy,speed,acceleration,velocityX:vx,velocityY:vy,direction,turnAngle,
      distance:d,radiusRatio:d!==undefined&&box.radius>0?d/box.radius:undefined,
      beforeMoveDistance:before,beforeMoveRadiusRatio:before!==undefined&&box.radius>0?before/box.radius:undefined,
      chaseLag:tracking?(lag>1e-6?lag:0):undefined,
      chaseTravel:tracking?chaseTravel:undefined,actorSpeed:tracking?actorSpeed:undefined,
      offsetX:d!==undefined?pos.x-box.center.x:undefined,
      offsetY:d!==undefined?pos.y-box.center.y:undefined,
      idleMs,stillMs:moving?0:at-(Number.isFinite(lastMove)?lastMove:moveSince),
      movingMs:moving?at-moveSince:0,chasingMs:followSince===null?0:at-followSince,
      leftMs:at-(held.get('left')??at),rightMs:at-(held.get('right')??at),middleMs:at-(held.get('middle')??at),
      stateMs:at-stateSince,orbitDegrees:(orbit?.progress(at)??0)*360,wheelY,wheelX,
      quietMs,timeMs:at-epoch,volume,propSpeed:prop?.speed,propDistance:prop?.distance,
      clipMs:slots[0]?elapsed(slots[0],at):base?at-base.startedMs:0};
    const playing=new Set(slots.filter(Boolean).map(s=>s.playback.clip));
    if(base)playing.add(base.clip);
    const frame={atMs:at,events,metrics,held,state,size:box?.size,anchors:box?.anchors,playing,finished,choose,next:Infinity};
    const wins=program.evaluate(frame);
    nextRuleDue=frame.next;
    baseId=null;
    let transition=wins.transition;
    if(transition){commit(transition,at);if(transition.rule.setState===undefined)transition=undefined;}
    wins.playback.forEach(({item,entered,persistent},lane)=>{
      const {rule,priority,loop}=item,active=slots[lane];
      if(active){
        const {rule:old}=active.item;
        const fresh=active.fresh&&settings.entryPriorityUntil==='frame';
        const rank=fresh?active.item.priority:active.item.activePriority;
        if(rank>priority||rank===priority&&(loop||fresh&&active.item.rank<item.rank||old.restart==='higher'||old.restart==='finish'&&item===active.item)){
          if(!lane&&loop&&(active.playback.bones||active.playback.nodes))baseId=item;
          if(entered&&persistent&&rule.retry==='drop')item.allowed=false;
          item.retry=entered&&persistent&&rule.retry!=='drop';
          return;
        }
      }
      if(entered){
        commit(item,at);
        if(rule.setState!==undefined&&(!transition||item.rank<transition.rank))transition=item;
      }
      if(loop){
        slots[0]=null;
        baseId=item;
      }else if(entered){
        const clip=item.selected??rule.clip,opts=options(clip);
        const offset=active?.playback.clip===clip?(opts?.reenterMs??0):0;
        const playback=playbackFor({...rule,clip},false,at);
        const bones=work.clipOptions?.[clip]?.bones;
        if(bones)playback.bones=bones;
        if(work.clipOptions?.[clip]?.nodes)playback.nodes=work.clipOptions[clip].nodes;
        const key=opts?.holdButton??'trigger';
        const button=buttons.find(b=>edges.some(e=>events.has(b+e)));
        const trigger=button?[button]:[...held.keys()];
        const owners=key==='any'?buttons:key!=='trigger'?[key]:trigger;
        const phase=opts?.clock==='frame'?Math.fround(offset/1000):undefined;
        slots[lane]={item,playback,trigger,owners,offset,phase,fresh:true,end:at+durations.get(clip)-offset};
      }
    });
    const next=transition?.rule.setState;
    if(next!==undefined&&state!==next){
      state=next;stateSince=at;
      for(const row of log)if(row.atMs===at)row.state=state;
    }
  }

  function settle(button,at){
    const click=pending.get(button);
    if(!click)return;
    pending.delete(button);
    const named=needs.has(button+'Click');
    if(immediate||!named&&both)return;
    evaluate(at,[button+(named?'Click':'Up')],0,0,click.hit);
  }
  function elapsed(slot,now){
    return slot.phase===undefined?Math.max(0,now+durations.get(slot.playback.clip)-slot.end):slot.phase*1000;
  }
  function holding(slot){return slot.owners.some(key=>held.has(key));}
  function advance(now){
    if(!Number.isFinite(now)||now<clock)throw new RangeError('Expected a monotonic timestamp');
    for(const slot of slots){
      if(!slot)continue;
      const clip=slot.playback.clip,ms=options(clip)?.holdAtMs;
      if(slot.phase!==undefined){
        const length=durations.get(clip);
        const gap=now-Math.max(frameAt,slot.playback.startedMs);
        const done=slot.phase>=Math.fround(length/1000)||gap>maxStepMs&&gap+1000*slot.phase>=length;
        slot.end=gap>0&&!(ms!==undefined&&holding(slot))&&done?now:Infinity;
        continue;
      }
      if(!holding(slot))continue;
      if(ms!==undefined)slot.end+=Math.max(0,now-Math.max(clock,slot.end-durations.get(clip)+ms));
    }
    const previous=clock;
    clock=now;
    const watchEnd=needs.has('animationEnd');
    for(let n=0;n<512;n++){
      const stop=moving?lastMove+stopAfterMs:Infinity;
      const sleep=!frameIdle&&!sleeping&&canSleep()?Math.max(previous,lastInput+inactiveAfterMs):Infinity;
      let due=Math.min(stop,sleep,nextRuleDue);
      for(const p of pending.values())due=Math.min(due,p.due);
      for(const p of press.values())if(!p.dragging&&!p.long)due=Math.min(due,p.at+longPressMs);
      if(watchEnd)for(const slot of slots)if(slot)due=Math.min(due,slot.end);
      if(due>now)break;
      const pulses=[];
      if(due===stop){
        resetMotion();
        if(!press.get(dragButton)?.dragging||!dragEnabled)pulses.push('stop');
      }
      if(due===sleep)sleeping=true;
      for(const button of buttons){
        if(pending.get(button)?.due===due)settle(button,due);
        const p=press.get(button);
        if(p&&!p.dragging&&!p.long&&p.at+longPressMs===due){
          p.long=true;pulses.push(button+'LongPress');
        }
      }
      let finished;
      for(const [i,slot] of slots.entries()){
        if(!slot||slot.end>due)continue;
        slots[i]=null;
        if(watchEnd){finished=slot.playback.clip;pulses.push('animationEnd');break;}
      }
      evaluate(due,pulses,0,0,undefined,finished);
    }
    slots.forEach((s,i)=>{if(s&&now>=s.end)slots[i]=null;});
  }
  function interrupt(reasons,button,d=0){
    slots.forEach((slot,i)=>{
      if(!slot)return;
      const {item,playback,trigger}=slot,opts=work.clipOptions?.[playback.clip];
      if(button&&trigger.length&&!trigger.includes(button))return;
      const kind=opts?.interrupt;
      if(item.cancelOn.some(k=>reasons.includes(k))||
        kind==='input'&&reasons.includes('input')||kind==='move'&&reasons.includes('motion')||
        kind==='chase'&&reasons.includes('chase')&&d>(opts.interruptDistance??0)*(target?.size??0)||
        reasons.includes('dragStart')&&!item.rule.cancelOn&&(alwaysDrag||needs.has('drag'))&&item.activePriority<=(settings.dragCancelPriority??40))
        slots[i]=null;
    });
  }
  const pastDragThreshold=d=>settings.dragThreshold==='above'?d>dragDistance:d>=dragDistance;
  function checkDrag(now,pulses){
    const p=press.get(dragButton);
    if(!p||p.dragging)return;
    const delta=distance(p.hit.point,point);
    if(!pastDragThreshold(delta))return;
    p.dragging=true;
    if(!dragEnabled){settle(dragButton,now);return;}
    pending.delete(dragButton);
    interrupt(['dragStart']);
    pulses.push('dragStart');
  }
  const capture=()=>({point,target});
  function release(button,now,pulses){
    const p=press.get(button),up=button+'Up';
    if(button===dragButton){if(!frameDrag)checkDrag(now,[]);}
    else if(p&&distance(p.hit.point,point)>=dragDistance)p.dragging=true;
    interrupt(['release'],button);
    press.delete(button);
    if(p?.dragging&&button===dragButton){
      if(dragEnabled)resetMotion();
      if(alwaysDrag||needs.has('dragEnd')){
        if(both)pulses.push(up);
        pulses.push('dragEnd');
        return;
      }
    }
    if(!p||p.long||p.dragging||frameDrag&&button===dragButton&&pastDragThreshold(distance(p.hit.point,point))){pulses.push(up);return;}
    const hit=settings.clickPosition==='press'?p.hit:capture();
    const last=pending.get(button);
    if(both)pulses.push(up);
    if(last&&distance(last.hit.point,hit.point)<doubleDistance){
      pending.delete(button);
      pulses.push(button+'DoubleClick');
      return hit;
    }
    if(needs.has(button+'DoubleClick')){
      settle(button,now);
      pending.set(button,{due:now+doubleClickMs,hit});
      if(immediate){
        if(needs.has(button+'Click'))pulses.push(button+'Click');
        else if(!both)pulses.push(up);
        return hit;
      }
    }else if(needs.has(button+'Click')){
      pulses.push(button+'Click');
      return hit;
    }else if(!both)pulses.push(up);
  }
  function clearOrbit(){
    for(const {tracker} of trackers)tracker.clear();
  }
  function cancel(now,keepState=false){
    if(!keepState)history.clear();
    program=compileProgram(work,history);
    for(const {tracker} of trackers)tracker.reset();
    resetMotion();held.clear();hasPoint=false;point={x:0,y:0};
    sleeping=false;press.clear();pending.clear();
    base=baseId=target=followSince=null;
    lastTravel=-Infinity;following=freeMotion=false;
    actorSpeed=smoothedSpeed=chaseTravel=stepLength=0;
    gait=null;
    follower=followMotion(work.position,work.motion?.follow);cycle=cadence(work,durations);shake=makeShake();
    stepOrigin=lastRadius=lastTop=entryAngle=undefined;frameAt=now;clockSec=roll=scrollDelta=0;scrollAt=-Infinity;scrollFrame=false;
    lastKey=lastInput=moveSince=now;sampled.fill(0);
    lastMove=lastWheel=-Infinity;
    nextRuleDue=Infinity;
    metrics={};
    if(!keepState){
      state=work.initialState??defaults.initialState;
      slots.fill(null);lastRule=null;epoch=stateSince=now;busyUntil=-Infinity;
      log.length=0;
    }
  }
  return {
    orbitProgress(now,index){
      const tracker=index===undefined?orbit:trackers[index]?.tracker;
      return tracker?.progress(now)??0;
    },
    orbitOptions(){return program.orbitSpecs.map(spec=>({...spec.options}));},
    usesOrbit(){return Boolean(orbit);},
    usesRegions(){return program.usesRegions;},
    get trailYaw(){return follower?.yaw;},
    get initialYaw(){return (work.motion?.follow?.initialYaw??0)*Math.PI/180;},
    turn(previous,play,center,pointer,dt){
      if(entryAngle!==undefined){
        previous=(previous<0?-1:1)*sideAngle(entryAngle,previous)*Math.PI/180;
        entryAngle=undefined;
      }
      if(!play.faceFront&&!play.facePointer&&!play.keepHeading&&!play.underlay?.facePointer&&follower?.yaw!==undefined)
        return follower.yaw;
      return nextYaw(previous,play,center,pointer,dt,work.motion?.follow,clock-lastInput);
    },
    clearOrbit,
    rebase(now){advance(now);cancel(now,true);},
    inspect(){return {state,metrics:{...metrics},lastRule:lastRule&&{...lastRule},log:log.map(x=>({...x})),rules:program.status(clock)};},
    input(type,now,sample={}){
      if(!types.has(type))throw new TypeError('Unknown input');
      advance(now);
      if(type==='cancel'){cancel(now);return;}
      if(system.has(type)){
        const pulses=[],v=sample.value??0;
        if(type==='typing'){lastKey=now;sampled[1]=0;pulses.push(type);}
        else if(type==='busy'){
          busyUntil=v===2?now+(settings.busyTimeoutMs??12000):
            v<0?Math.min(busyUntil,now+(settings.busyReleaseMs??800)):v?Infinity:-Infinity;
        }else{
          const level=Math.max(0,Math.min(1,v));
          if(type!=='volumeInit'&&(volume===undefined||Math.abs(volume-level)>(settings.volumeThreshold??.004)))
            pulses.push('volumeChanged');
          volume=level;
        }
        evaluate(now,pulses);
        return;
      }
      const wheel=type==='wheel'||type==='wheelX';
      const delta=wheel?(type==='wheel'?sample.wheelY:sample.wheelX)??0:0;
      if(wheel&&(!delta&&settings.wheelUnits==='steps'||wheelAxis!=='both'&&(wheelAxis==='x')!==(type==='wheelX')))return;
      const down=type.endsWith('Down')?type.slice(0,-4):null;
      const up=type.endsWith('Up')?type.slice(0,-2):null;
      if(up&&!held.has(up))return;
      const reasons=['input'];
      const box=Object.hasOwn(sample,'target')?sample.target:target;
      const d=box?.center?distance(sample.point??point,box.center):0;
      if(type==='motion'){
        reasons.push(type);
        if(work.position?.mode==='follow'&&box&&d>followDistance(work.position,box.size??2*box.radius)+1e-6)
          reasons.push('chase');
      }
      interrupt(reasons,null,d);
      freeMotion=type==='motion'&&!held.size&&!sample.buttons;
      if(type!=='motion')for(const {tracker,options} of trackers)if(wheel||!options.allowButtons)tracker.clear();
      if(down){
        for(const b of buttons){
          const other=pending.get(b);
          if(other&&(down!==b||distance(other.hit.point,sample.point??point)>=doubleDistance))settle(b,now);
        }
        held.set(down,now);
      }else if(up)held.delete(up);
      const activity=idleReset.has(wheel?'wheel':up?'release':down?'press':'motion')&&
        (type!=='motion'||!settings.idleDistance||hasPoint&&distance(sample.point??point,point)>settings.idleDistance);
      updateSpatial(now,sample);
      const pulses=sleeping&&activity?['wake']:[];
      if(activity){sleeping=false;lastInput=now;sampled.fill(0);}
      let hit;
      if(type==='motion'){
        motion(now);
        for(const [b,p] of press)if(b!==dragButton&&distance(p.hit.point,point)>=dragDistance)p.dragging=true;
        pulses.push('motion');
        if(!frameDrag)checkDrag(now,pulses);
        const blocked=slots.some(a=>a?.item.blockOrbit);
        for(const {event,tracker,options} of trackers){
          if(!target||(held.size||sample.buttons)&&!options.allowButtons){tracker.clear();continue;}
          if(tracker.move(now,sample.point,target,blocked))pulses.push(event);
        }
      }else if(wheel){
        scrollAt=now;scrollDelta=delta;scrollFrame=true;
        pulses.push('scroll');
        const dir=delta<0?'wheelUp':delta>0?'wheelDown':'wheel';
        const event=needs.has(dir)||combined?dir:'wheel';
        if((needs.has(event)||combined)&&(event!==wheelEvent||now-lastWheel>=wheelGapMs)){
          pulses.push(event);
          if(combined)pulses.push("wheel");
          lastWheel=now;wheelEvent=event;
        }
      }else if(up)hit=release(up,now,pulses);
      else{
        press.set(down,{at:now,hit:capture(),long:false,dragging:false});
        pulses.push(type);
      }
      evaluate(now,pulses,type==='wheel'?delta:0,type==='wheelX'?delta:0,hit);
    },
    travel(now,center,pointer,viewport,dtMs,size=target?.size){
      // Evaluate timers against the last visible pose before integrating.
      // Advancing the clock on held frames prevents catch-up teleports.
      advance(now);
      stepOrigin={...center};
      if(work.position.mode!=='follow')return step(work.position,center,pointer,viewport,dtMs);
      if(slots[0]?.playback.holdPosition){
        follower?.stop();
        actorSpeed=smoothedSpeed=chaseTravel=stepLength=0;
        return {...center};
      }
      const radius=frameRadius&&now-frameAt<=maxStepMs?
        (now<lastRadius?.end?lastRadius.value:undefined):options(slots[0]?.playback.clip)?.lockRadius;
      const next=follower?follower.step(center,pointer,size,dtMs,followDistance(work.position,size),
        held.has(dragButton),now-lastInput,radius):
        step(work.position,center,pointer,viewport,dtMs,size);
      const moved=distance(center,next);
      stepLength+=moved;
      if(moved>1e-6){
        lastTravel=now;
        chaseTravel+=moved;
      }
      // Integrate only real, local steps. A single repeated integer mouse
      // position shouldn't change cadence abruptly, even on fast displays.
      actorSpeed=dtMs>0?1000*moved/dtMs:0;
      smoothedSpeed+=(actorSpeed-smoothedSpeed)*strideWeight(dtMs);
      return next;
    },
    tick(now,sample){
      advance(now);
      updateSpatial(now,sample);
      const dt=now-frameAt,seconds=Math.min(maxStepMs,dt)/1000;
      if(frameIdle){
        sampled=idleTimes(now);
        if(canSleep()&&sampled[0]>inactiveAfterMs/1000)sleeping=true;
      }
      frameAt=now;clockSec+=seconds;
      const signal=hasPoint&&shake?.(now,point,dt,blockedBy.some(b=>held.has(b)));
      const pulses=signal?[signal,'frame']:['frame'];
      if(frameDrag&&hasPoint)checkDrag(now,pulses);
      evaluate(now,pulses);
      stepOrigin=undefined;
      scrollFrame=false;
      cycle?.advance(baseId?.rule.id,actorSpeed/(target?.size||1),seconds);
      const enter=play=>{
        const changed=lastTop?.clip!==play.clip||lastTop?.startedMs!==play.startedMs;
        lastTop=play;
        const yaw=options(play.clip)?.entryYaw;
        if(changed&&yaw!==undefined){entryAngle=yaw;follower?.face(yaw);}
      };
      function track(slot){
        if(!slot)return;
        slot.fresh=false;
        const {playback:play,end,offset}=slot,cfg=options(play.clip);
        if(slot.phase!==undefined){
          const hold=holding(slot)?cfg.holdAtMs:undefined;
          const pin=Math.fround(hold/1000),limit=Math.fround(durations.get(play.clip)/1000);
          slot.phase=slot.phase>pin?pin:Math.min(limit,Math.fround(slot.phase+Math.fround(seconds)));
          if(slot.phase>=pin){
            if(slot.phase>=limit)slot.phase=pin;
            return {...play,elapsedMs:hold};
          }
          return {...play,elapsedMs:slot.phase*1000};
        }
        if(!offset&&cfg?.holdAtMs===undefined&&cfg?.clock!=='step')return play;
        const length=durations.get(play.clip);
        let elapsedMs=Math.max(0,now+length-end);
        if(cfg?.clock==='step'){
          const limit=holding(slot)?(cfg.holdAtMs??length):length;
          elapsedMs=Math.min(elapsedMs+seconds*1000,limit);
        }
        return {...play,elapsedMs};
      }
      const overlay=track(slots[0]);
      if(frameRadius){
        const a=slots[0],clip=overlay?.clip;
        lastRadius=a&&!(a.phase>=Math.fround(durations.get(clip)/1000))?{value:options(clip)?.lockRadius,end:a.end}:undefined;
      }
      const result=play=>slots.some((s,i)=>i&&s)?{...play,layers:slots.slice(1).map(track)}:play;
      if(overlay)enter(overlay);
      if(overlay&&!overlay.bones&&!overlay.nodes){base=gait=null;stepLength=0;return result(overlay);}
      let rule=baseId?.rule??{id:'idle',clip:work.events.idle};
      if(baseId?.selected)rule={...rule,clip:baseId.selected};
      const previous=base;
      const stride=work.position?.mode==='follow'&&target?.size>0&&rule.stride;
      const walk=stride?.walk;
      if(walk&&cycle?.rule.id===rule.id){
        if(!cycle.running)rule={...rule,clip:walk.clip};
        const length=durations.get(rule.clip);
        base={...playbackFor(rule,true,previous?.event===rule.id?previous.startedMs:now),
          phase:cycle.phase,rate:cycle.hz*length/1000,elapsedMs:cycle.phase*length};
      }else if(walk){
        // Express both thresholds in body lengths per second. Seed a new
        // pursuit from its first actual step, never from a pointer jump.
        if(gait?.rule!==rule)gait={rule,running:false,speed:actorSpeed,cycles:0};
        const dt=Math.max(0,now-phaseAt);
        gait.speed+=(actorSpeed-gait.speed)*strideWeight(dt);
        const speed=gait.speed/target.size;
        gait.running=gait.running?speed>walk.walkAt:speed>=walk.runAt;
        if(!gait.running)rule={...rule,clip:walk.clip};
        // Both source clips start at the same foot contact. Preserve the
        // fraction through the cycle, even on a mid-step walk/run switch.
        // Gradually lengthen the step across the change of gait. An
        // instantaneous jump to the longer running stride would make the
        // feet slow down just as the character accelerates.
        // Leave some room for cadence to increase as the steps lengthen.
        const full=Math.max((transition.mixRun??2)*walk.runAt,(transition.mixWalk??1.25)*walk.walkAt*stride.length/walk.length);
        const mix=Math.max(0,Math.min(1,(speed-walk.walkAt)/(full-walk.walkAt)));
        const length=target.size*(walk.length+(stride.length-walk.length)*mix);
        const duration=durations.get(rule.clip);
        const floor=gait.running&&stepLength?stride.minRate:0;
        // Clamp the cadence, not an individual pixel. At 120 Hz a 1 DIP
        // sample can otherwise lose part of a step, even at 30 DIP/s.
        const raw=gait.speed*duration/(length*1000);
        const limited=Math.max(floor,Math.min(stride.maxRate,raw));
        gait.cycles+=stepLength/length*(raw?limited/raw:1);
        const phase=gait.cycles%1;
        const start=previous?.event===rule.id&&previous.clip===rule.clip?previous.startedMs:now;
        base={...playbackFor(rule,true,start),phase,partner:gait.running?walk.clip:gait.rule.clip,
          partnerWeight:gait.running?1-mix:mix,elapsedMs:gait.cycles*duration,
          rate:Math.max(floor,Math.min(stride.maxRate,Math.round(limited*100)/100))};
      }else{
        gait=null;
        base=loopPlayback(rule,stride,previous,now);
      }
      stepLength=0;
      phaseAt=now;
      const cfg=options(base.clip);
      let output=base;
      if(cfg?.clock==='time')output={...base,elapsedMs:clockSec*1000};
      if(cfg?.clock==='stride'&&(cycle||base.phase!==undefined))output={...base,elapsedMs:(cycle?.phase??base.phase)*durations.get(base.clip)};
      if(cfg?.clock==='wheel'){
        if(base.startedMs===now)roll=0;
        roll+=seconds*rollRate(cfg,scrollDelta);roll-=Math.floor(roll);
        output={...base,elapsedMs:roll*durations.get(base.clip)};
      }
      if(cfg?.loopFromMs){
        const length=durations.get(base.clip),intro=cfg.loopFromMs;
        const time=output.elapsedMs??now-base.startedMs;
        if(time>=length&&intro<length)output={...output,elapsedMs:intro+(time-intro)%(length-intro)};
      }
      if(!overlay)enter(output);
      return result(overlay?{...overlay,underlay:output}:output);
    }
  };

  function loopPlayback(rule,stride,previous,now){
    // Two rules can name the same looping clip. Keep its phase when
    // only the winning event (or its facing policy) has changed.
    const continuing=previous?.clip===rule.clip;
    const reuse=continuing&&previous.event===rule.id;
    const loop=reuse?previous:playbackFor(rule,true,continuing?previous.startedMs:now);
    if(!stride&&(!continuing||previous.elapsedMs===undefined))return loop;
    // Changing speed never restarts a clip. Keep an integrated offset
    // for renderers reappearing after their window has been hidden.
    const elapsedMs=continuing?(previous.elapsedMs??phaseAt-previous.startedMs)+(now-phaseAt)*(previous.rate??1):0;
    const raw=stride?smoothedSpeed*durations.get(rule.clip)/(1000*target.size*stride.length):1;
    const rate=stride?Math.max(stride.minRate,Math.min(stride.maxRate,Math.round(raw*100)/100)):1;
    return {...loop,rate,elapsedMs};
  }
}

// Smooth an optional, authored turn in radians. Yaw belongs to a framing
// parent, so it never overwrites the artist's local skeletal rotations.
export function nextYaw(previous,playing,center,pointer,dtMs,follow,quiet=0){
  if(playing.keepHeading)return previous;
  let target=0;
  const rad=Math.PI/180,trail=follow?.target==='trail';
  if(!playing.faceFront&&(playing.facePointer||playing.underlay?.facePointer)&&pointer){
    const d=distance(center,pointer);
    const span=follow?.pointerYaw===undefined ? .94 : follow.pointerYaw*rad;
    if(d>.01)target=span*(pointer.x-center.x)/d;
    if(target&&(follow?.restAfterMs!==undefined||follow?.restYaw!==undefined)&&quiet>(follow.restAfterMs??350)){
      const rest=sideAngle(follow.restYaw??0,target)*rad;
      if(Math.abs(Math.abs(target)-rest)>(follow.restTolerance??0)*rad)target=Math.sign(target)*rest;
    }
  }
  const dt=Math.max(0,dtMs)/1000;
  const cap=dt===0?0:dt*(follow?.turnRate??(trail?15:Infinity));
  const speed=follow?.turnResponse??(trail?18:1000/75);
  const result=previous+Math.max(-cap,Math.min(cap,(target-previous)*-Math.expm1(-dt*speed)));
  return Math.abs(target-result)<.002&&Math.abs(target-previous)<=cap?target:result;
}

// Coordinates are display-local DIP. Each adapter supplies its own display and clock.
export function step(position,previous,pointer,viewport,dtMs,size) {
  switch(position.mode) {
    case 'attach': return {...pointer};
    case 'fixed': return {x:position.x*viewport.width,y:position.y*viewport.height};
    case 'follow': {
      const dx=pointer.x-previous.x,dy=pointer.y-previous.y,d=Math.hypot(dx,dy);
      const travel=Math.min(Math.max(0,d-followDistance(position,size)),
        position.speed*Math.min(50,Math.max(0,dtMs))/1000);
      const ratio=d>0?travel/d:0;
      return {x:previous.x+dx*ratio,y:previous.y+dy*ratio};
    }
    default: throw new TypeError('Unknown position mode');
  }
}

// The same player accepts a complete work or a bare preset map for small embeds.
import {createOrbitTracker} from './orbit.mjs';
import {recognitionDefaults,defaults} from './events.mjs';
import {compileProgram} from './rules.mjs';
import {followMotion,shakeDetector,cadence,rollRate} from './motion.mjs';
export {events} from './events.mjs';
export const {stopAfterMs,inactiveAfterMs,wheelGapMs,doubleClickMs,longPressMs,dragDistance}=recognitionDefaults;
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
const types=new Set(['motion','leftDown','leftUp','rightDown','rightUp','middleDown','middleUp','wheel','cancel']);

// The authored distance is always a floor. Moving the pointer inside it
// must never push the actor away from a click.
export function followDistance(position,size){
  const {distance,clearance}=position;
  if(!clearance||!(size>0))return distance;
  return Math.max(distance,Math.ceil(size*clearance.ratio+clearance.margin));
}

export function createPlayer(source,durations,startMs=0) {
  const work=source.events?source:{events:source};
  const settings={...recognitionDefaults,...work.recognition};
  const {stopAfterMs,inactiveAfterMs,wheelGapMs,doubleClickMs,longPressMs,dragDistance,chaseGapMs}=settings;
  const history=new Map();
  let program=compileProgram(work,history);
  const {needs}=program;
  const options=clip=>work.motion?.clips?.[clip];
  const makeShake=()=>needs.has('gentleShake')||needs.has('strongShake')?shakeDetector(settings.shake):null;
  let follower=followMotion(work.position,work.motion?.follow),shake=makeShake(),cycle=cadence(work);
  let lastTop,frameAt=startMs,clockSec=0,scrollAt=-Infinity,scrollDelta=0,roll=0;
  const dragEnabled=['dragStart','drag','dragEnd'].some(e=>needs.has(e));
  const trackLeft=dragEnabled||['leftUp','leftClick','leftDoubleClick','leftLongPress'].some(e=>needs.has(e));
  const trackers=program.orbitSpecs.map(({event,options})=>({event,tracker:createOrbitTracker(options)}));
  const orbit=needs.has('fastOrbit')?createOrbitTracker(program.orbit):null;
  if(orbit)trackers.push({event:'fastOrbit',tracker:orbit});
  const held=new Map();
  let clock=startMs,lastInput=startMs,lastMove=-Infinity,lastWheel=-Infinity,wheelEvent;
  let point={x:0,y:0},hasPoint=false,target=null,press=null,pending=null,right=false,middle=false;
  let freeMotion=false,following=false,moving=false,sleeping=false,active=null,base=null,baseId=null;
  let state=work.initialState??defaults.initialState,stateSince=startMs;
  let moveSince=startMs,followSince=null,lastTravel=-Infinity,lastPoint,dx=0,dy=0,speed=0,acceleration=0,vx=0,vy=0,direction;
  let actorSpeed=0,smoothedSpeed=0,chaseTravel=0,phaseAt=startMs;
  let gait,turnAngle,stepLength=0;
  let nextRuleDue=Infinity,lastRule=null,metrics={};
  const log=[];
  function updateSpatial(at,sample){
    if(!sample)return;
    if(sample.point){point={...sample.point};hasPoint=true;}
    if(Object.hasOwn(sample,'target')){
      const t=sample.target;
      target=work.position?.mode!=='attach'&&t?.center?{center:{...t.center},radius:t.radius,size:t.size??2*t.radius}:null;
    }
    // A slow pointer can move less than one frame's travel budget. Its last
    // step still counts as running even if we have already caught up.
    const canFollow=work.position?.mode==='follow'&&target?.center&&!active?.playback.holdPosition;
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
  function evaluate(at,pulses=[],wheelY=0){
    const events=new Set(pulses);
    if(events.has('scroll')||at-scrollAt<wheelGapMs)events.add('scrolling');
    if(moving)events.add('move');
    if(press?.dragging)events.add('drag');
    if(sleeping)events.add('inactive');
    if(!moving&&!sleeping&&!press?.dragging)events.add('idle');
    if(followSince!==null){
      events.add('chasing');
      if(following&&freeMotion)events.add('freeChase');
    }
    const d=hasPoint&&target?.center?distance(point,target.center):undefined;
    const tracking=d!==undefined&&work.position?.mode==='follow';
    const lag=tracking?d-followDistance(work.position,target.size):undefined;
    metrics={x:hasPoint?point.x:undefined,y:hasPoint?point.y:undefined,dx,dy,speed,acceleration,velocityX:vx,velocityY:vy,direction,turnAngle,
      distance:d,radiusRatio:d!==undefined&&target.radius>0?d/target.radius:undefined,
      chaseLag:tracking?(lag>1e-6?lag:0):undefined,
      chaseTravel:tracking?chaseTravel:undefined,actorSpeed:tracking?actorSpeed:undefined,
      offsetX:d!==undefined?point.x-target.center.x:undefined,
      offsetY:d!==undefined?point.y-target.center.y:undefined,
      idleMs:at-lastInput,stillMs:moving?0:at-(Number.isFinite(lastMove)?lastMove:moveSince),
      movingMs:moving?at-moveSince:0,chasingMs:followSince===null?0:at-followSince,
      leftMs:at-(held.get('left')??at),rightMs:at-(held.get('right')??at),middleMs:at-(held.get('middle')??at),
      stateMs:at-stateSince,orbitDegrees:(orbit?.progress(at)??0)*360,wheelY};
    const frame={atMs:at,events,metrics,held,state,size:target?.size,next:Infinity};
    const winner=program.evaluate(frame);
    nextRuleDue=frame.next;
    if(active&&at>=active.end)active=null;
    baseId=null;
    if(!winner)return;
    const {item,entered,persistent}=winner;
    const {rule,priority,loop}=item;
    if(active&&(active.priority>priority||(loop&&active.priority===priority))){
      // The one-shot owns the selected joints. A lower priority loop can
      // still drive the legs without committing that rule's state change.
      if(loop&&active.playback.bones)baseId=rule;
      // A level may still be true after the interruption. Never queue stale impulses.
      item.retry=entered&&persistent;
      return;
    }
    if(entered){
      item.last=at;history.set(rule.id,at);
      if(rule.setState!==undefined&&rule.setState!==state){
        state=rule.setState;
        stateSince=at;
      }
      if(!item.preset||!loop){
        lastRule={id:rule.id,atMs:at,clip:rule.clip,state};
        log.unshift(lastRule);
        if(log.length>6)log.pop();
      }
    }
    if(!rule.clip)return;
    if(loop){
      active=null;
      baseId=rule;
    }else if(entered){
      const options=work.clipOptions?.[rule.clip];
      const playback=playbackFor(rule,false,at);
      if(options?.bones)playback.bones=options.bones;
      active={priority,end:at+durations.get(rule.clip),playback,interrupt:options?.interrupt};
    }
  }
  function settleClick(pulses){
    pending=null;
    pulses.push(needs.has('leftClick')?'leftClick':'leftUp');
  }
  function advance(now){
    if(!Number.isFinite(now)||now<clock)throw new RangeError('Expected a monotonic timestamp');
    if(active&&held.size){
      const clip=active.playback.clip;
      const at=options(clip)?.holdAtMs;
      if(at!==undefined)active.end+=Math.max(0,now-Math.max(clock,active.end-durations.get(clip)+at));
    }
    clock=now;
    for(;;){
      const stopAt=moving?lastMove+stopAfterMs:Infinity;
      const clickAt=pending?.due??Infinity;
      const holdAt=press&&!press.dragging&&!press.held?press.at+longPressMs:Infinity;
      const sleepAt=!sleeping&&!press&&!right&&!middle?lastInput+inactiveAfterMs:Infinity;
      const due=Math.min(stopAt,clickAt,holdAt,sleepAt,nextRuleDue);
      if(due>now)break;
      const pulses=[];
      if(due===stopAt){
        resetMotion();
        if(!press?.dragging||!dragEnabled)pulses.push('stop');
      }
      if(due===clickAt)settleClick(pulses);
      if(due===holdAt){press.held=true;pulses.push('leftLongPress');}
      if(due===sleepAt)sleeping=true;
      evaluate(due,pulses);
    }
    if(active&&now>=active.end)active=null;
  }
  function checkDrag(now,pulses){
    if(!press||press.dragging||distance(press.origin,point)<dragDistance)return;
    if(pending){
      if(dragEnabled)pending=null;
      else settleClick(pulses);
    }
    press.dragging=true;
    if(!dragEnabled)return;
    if(needs.has('drag')&&active?.priority<=40)active=null;
    pulses.push('dragStart');
  }
  function releaseLeft(now,pulses){
    checkDrag(now,pulses);
    const {dragging,held}=press;
    press=null;
    if(dragging){
      if(dragEnabled){
        resetMotion();
        if(active?.playback.event==='dragStart')active=null;
      }
      const start=pulses.indexOf('dragStart');
      if(start!==-1)pulses.splice(start,1);
      pulses.push(needs.has('dragEnd')?'dragEnd':'leftUp');
    }else if(held){
      pulses.push('leftUp');
    }else if(pending && distance(pending.point,point)<dragDistance){
      pending=null;
      pulses.push('leftDoubleClick');
    }else{
      if(pending)settleClick(pulses);
      if(needs.has('leftDoubleClick'))pending={due:now+doubleClickMs,point};
      else settleClick(pulses);
    }
  }
  function clearOrbit(){
    for(const {tracker} of trackers)tracker.clear();
  }
  function cancel(now,keepState=false){
    if(!keepState)history.clear();
    program=compileProgram(work,history);
    for(const {tracker} of trackers)tracker.reset();
    resetMotion();held.clear();hasPoint=false;point={x:0,y:0};
    sleeping=right=middle=false;
    press=pending=base=baseId=target=followSince=null;
    lastTravel=-Infinity;following=freeMotion=false;
    actorSpeed=smoothedSpeed=chaseTravel=stepLength=0;
    gait=null;
    follower=followMotion(work.position,work.motion?.follow);cycle=cadence(work);shake=makeShake();
    lastTop=undefined;frameAt=now;clockSec=roll=scrollDelta=0;scrollAt=-Infinity;
    lastInput=moveSince=now;
    lastMove=lastWheel=-Infinity;
    nextRuleDue=Infinity;
    metrics={};
    if(!keepState){
      state=work.initialState??defaults.initialState;
      active=lastRule=null;stateSince=now;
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
    clearOrbit,
    rebase(now){advance(now);cancel(now,true);},
    inspect(){return {state,metrics:{...metrics},lastRule:lastRule&&{...lastRule},log:log.map(x=>({...x})),rules:program.status(clock)};},
    input(type,now,sample={}){
      if(!types.has(type))throw new TypeError('Unknown input');
      advance(now);
      if(type==='cancel'){cancel(now);return;}
      // A reaction that holds its position can itself prevent 'chasing'
      // from becoming true. Test the actual pointer before applying the lock.
      const interrupt=active?.interrupt;
      if(interrupt==='input'||(type==='motion'&&(interrupt==='move'||
        (interrupt==='chase'&&work.position?.mode==='follow'&&sample.point&&sample.target?.center&&
          distance(sample.point,sample.target.center)>followDistance(work.position,sample.target.size??sample.target.radius*2)+1e-6)))){
        active=null;
      }
      // A drag, click or wheel event ends the free chase. Releasing a button
      // does not turn a long drag into a new fling. Wait for real movement.
      freeMotion=type==='motion'&&!held.size&&!sample.buttons;
      if(type!=='motion'){
        clearOrbit();
        if(type.endsWith('Down'))held.set(type.slice(0,-4),now);
        if(type.endsWith('Up'))held.delete(type.slice(0,-2));
      }
      if((type==='leftUp'&&!press)||(type==='rightUp'&&!right)||(type==='middleUp'&&!middle)
        ||(type==='middleDown'&&!needs.has('middleDown')&&!needs.has('middleUp')))return;
      updateSpatial(now,sample);
      const pulses=[];
      if(pending&&(type==='rightDown'||type==='middleDown'||
          (type==='leftDown'&&distance(pending.point,point)>=dragDistance)))settleClick(pulses);
      if(sleeping)pulses.push('wake');
      sleeping=false;
      lastInput=now;
      if(type==='motion'){
        if(active?.playback.event==='stop')active=null;
        motion(now);
        pulses.push('motion');
        checkDrag(now,pulses);
        if(held.size||sample.buttons)clearOrbit();
        else for(const {event,tracker} of trackers){
          if(tracker.move(now,sample.point,target,active?.playback.event===event))pulses.push(event);
        }
      }else if(type==='wheel'){
        scrollAt=now;scrollDelta=sample.wheelY??0;
        pulses.push('scroll');
        const dir=sample.wheelY<0?'wheelUp':sample.wheelY>0?'wheelDown':'wheel';
        const event=needs.has(dir)?dir:'wheel';
        if(needs.has(event)&&(event!==wheelEvent||now-lastWheel>=wheelGapMs)){
          pulses.push(event);
          lastWheel=now;wheelEvent=event;
        }
      }else if(type==='leftUp'){
        releaseLeft(now,pulses);
      }else{
        if(type==='leftDown'&&trackLeft)press={at:now,origin:point,held:false,dragging:false};
        if(type==='rightDown')right=needs.has('rightUp');
        if(type==='rightUp')right=false;
        if(type==='middleDown')middle=needs.has('middleUp');
        if(type==='middleUp')middle=false;
        pulses.push(type);
      }
      evaluate(now,pulses,type==='wheel'?sample.wheelY??0:0);
    },
    travel(now,center,pointer,viewport,dtMs,size=target?.size){
      // Evaluate timers against the last visible pose before integrating.
      // Advancing the clock on held frames prevents catch-up teleports.
      advance(now);
      if(work.position.mode!=='follow')return step(work.position,center,pointer,viewport,dtMs);
      if(active?.playback.holdPosition){
        follower?.stop();
        actorSpeed=smoothedSpeed=chaseTravel=stepLength=0;
        return {...center};
      }
      const next=follower?follower.step(center,pointer,size,dtMs,followDistance(work.position,size),
        held.has('left'),now-lastInput,options(active?.playback.clip)?.lockRadius):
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
      smoothedSpeed+=(actorSpeed-smoothedSpeed)*-Math.expm1(-Math.max(0,dtMs)/80);
      return next;
    },
    tick(now,sample){
      advance(now);
      updateSpatial(now,sample);
      const dt=now-frameAt,seconds=Math.min(200,dt)/1000;
      frameAt=now;clockSec+=seconds;
      const signal=hasPoint&&shake?.(now,point,dt,held.has('left'));
      evaluate(now,signal?[signal]:[]);
      cycle?.advance(baseId?.id,actorSpeed/(target?.size||1),seconds);
      const enter=play=>{
        const changed=lastTop?.clip!==play.clip||lastTop?.startedMs!==play.startedMs;
        lastTop=play;
        const yaw=options(play.clip)?.entryYaw;
        if(changed&&yaw!==undefined)follower?.face(yaw);
      };
      let overlay=active?.playback;
      if(overlay){
        const cfg=options(overlay.clip);
        if(cfg?.holdAtMs!==undefined||cfg?.clock==='step'){
          const length=durations.get(overlay.clip);
          let elapsed=Math.max(0,now+length-active.end);
          if(cfg.clock==='step'&&!overlay.bones){
            const limit=held.size?(cfg.holdAtMs??length):length;
            elapsed=Math.min(elapsed+seconds*1000,limit);
          }
          overlay={...overlay,elapsedMs:Math.min(elapsed,length)};
        }
        enter(overlay);
      }
      if(overlay&&!overlay.bones){base=gait=null;stepLength=0;return overlay;}
      let rule=baseId??{id:'idle',clip:work.events.idle};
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
        gait.speed+=(actorSpeed-gait.speed)*-Math.expm1(-dt/80);
        const speed=gait.speed/target.size;
        gait.running=gait.running?speed>walk.walkAt:speed>=walk.runAt;
        if(!gait.running)rule={...rule,clip:walk.clip};
        // Both source clips start at the same foot contact. Preserve the
        // fraction through the cycle, even on a mid-step walk/run switch.
        // Gradually lengthen the step across the change of gait. An
        // instantaneous jump to the longer running stride would make the
        // feet slow down just as the character accelerates.
        // Leave some room for cadence to increase as the steps lengthen.
        const full=Math.max(2*walk.runAt,1.25*walk.walkAt*stride.length/walk.length);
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
      if(cfg?.clock==='time')base={...base,elapsedMs:clockSec*1000};
      if(cfg?.clock==='stride')base={...base,elapsedMs:(cycle?.phase??base.phase??0)*durations.get(base.clip)};
      if(cfg?.clock==='wheel'){
        if(base.startedMs===now)roll=0;
        roll+=seconds*rollRate(cfg,scrollDelta);roll-=Math.floor(roll);
        base={...base,elapsedMs:roll*durations.get(base.clip)};
      }
      if(!overlay)enter(base);
      return overlay?{...overlay,underlay:base}:base;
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
export function nextYaw(previous,playing,center,pointer,dtMs){
  if(playing.keepHeading)return previous;
  let target=0;
  if((playing.facePointer||playing.underlay?.facePointer)&&pointer){
    const d=distance(center,pointer);
    if(d>.01)target=.94*(pointer.x-center.x)/d;
  }
  const result=previous+(target-previous)*(-Math.expm1(-Math.max(0,dtMs)/75));
  return Math.abs(target-result)<.002?target:result;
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

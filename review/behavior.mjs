// The same player accepts a complete work or a bare preset map for small embeds.
import {createOrbitTracker} from './orbit.mjs';
import {recognitionDefaults,defaults} from './events.mjs';
import {compileProgram} from './rules.mjs';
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
    following=canFollow&&(lastTravel===at||distance(point,target.center)>followDistance(work.position,target.size)+1e-6);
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
    direction=lastPoint=undefined;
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
    const interval=(at-lastMove)/1000;
    if(lastPoint&&interval>0){
      dx=point.x-lastPoint.x;dy=point.y-lastPoint.y;
      vx=dx/interval;vy=dy/interval;
      const value=Math.hypot(vx,vy);
      acceleration=(value-speed)/interval;
      speed=value;
      direction=speed?(360+Math.atan2(dy,dx)*180/Math.PI)%360:undefined;
    }
    moving=true;
    lastPoint=point;lastMove=at;
  }
  function evaluate(at,pulses=[],wheelY=0){
    const events=new Set(pulses);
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
    metrics={x:hasPoint?point.x:undefined,y:hasPoint?point.y:undefined,dx,dy,speed,acceleration,velocityX:vx,velocityY:vy,direction,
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
      active={priority,end:at+durations.get(rule.clip),playback:playbackFor(rule,false,at)};
    }
  }
  function settleClick(pulses){
    pending=null;
    pulses.push(needs.has('leftClick')?'leftClick':'leftUp');
  }
  function advance(now){
    if(!Number.isFinite(now)||now<clock)throw new RangeError('Expected a monotonic timestamp');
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
    actorSpeed=smoothedSpeed=chaseTravel=0;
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
    clearOrbit,
    rebase(now){advance(now);cancel(now,true);},
    inspect(){return {state,metrics:{...metrics},lastRule:lastRule&&{...lastRule},log:log.map(x=>({...x})),rules:program.status(clock)};},
    input(type,now,sample={}){
      if(!types.has(type))throw new TypeError('Unknown input');
      advance(now);
      if(type==='cancel'){cancel(now);return;}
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
        actorSpeed=smoothedSpeed=chaseTravel=0;
        return {...center};
      }
      const next=step(work.position,center,pointer,viewport,dtMs,size);
      const moved=distance(center,next);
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
      evaluate(now);
      if(active){base=null;return active.playback;}
      const rule=baseId??{id:'idle',clip:work.events.idle};
      const previous=base;
      if(base?.event!==rule.id){
        // Two rules can name the same looping clip. Keep its phase when
        // only the winning event (or its facing policy) has changed.
        base=playbackFor(rule,true,base?.clip===rule.clip?base.startedMs:now);
      }
      const stride=work.position?.mode==='follow'&&target?.size>0&&rule.stride;
      const continuing=previous?.clip===base.clip;
      if(stride||(continuing&&previous.elapsedMs!==undefined)){
        // Changing speed never restarts a clip. Keep an integrated offset
        // for renderers reappearing after their window has been hidden.
        const elapsedMs=continuing?(previous.elapsedMs??phaseAt-previous.startedMs)+(now-phaseAt)*(previous.rate??1):0;
        const raw=stride?smoothedSpeed*durations.get(rule.clip)/(1000*target.size*stride.length):1;
        const rate=stride?Math.max(stride.minRate,Math.min(stride.maxRate,Math.round(raw*100)/100)):1;
        base={...base,rate,elapsedMs};
      }
      phaseAt=now;
      return base;
    }
  };
}

// Smooth an optional, authored turn in radians. Yaw belongs to a framing
// parent, so it never overwrites the artist's local skeletal rotations.
export function nextYaw(previous,playing,center,pointer,dtMs){
  if(playing.keepHeading)return previous;
  let target=0;
  if(playing.facePointer&&pointer){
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

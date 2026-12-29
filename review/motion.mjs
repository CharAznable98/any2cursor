// Portable motion reference for the authoring SDK. The desktop has its own
// native implementation and never loads this file.
const clamp=(x,lo,hi)=>Math.max(lo,Math.min(hi,x));
const radians=Math.PI/180, tau=Math.PI*2;
export const sideAngle=(angle,ref)=>typeof angle==='object'?angle[ref<0?'left':'right']:angle;
const ease=(w,t)=>-Math.expm1(-w*t);
const wrap=x=>x-tau*Math.floor((x+Math.PI)/tau);
const scale=(x,y,max)=>{
  const k=Math.min(1,max/(Math.hypot(x,y)||1));
  return [x*k,y*k];
};
export function interval(dt){
  const rate=Math.round(1/dt);
  return Number.isFinite(rate)&&Math.abs(rate*dt-1)<1e-9?1/rate:dt;
}
function response(w,z,dt){
  if(z===undefined)return [ease(w,dt),0,0,0];
  const k=w*z,d=w*Math.sqrt(Math.abs(z*z-1));
  let c,s;
  if(d<1e-5){c=Math.exp(-k*dt);s=c*dt;}
  else if(z<1){
    const a=Math.exp(-k*dt);
    c=a*Math.cos(d*dt);s=a*Math.sin(d*dt)/d;
  }else{
    const a=Math.exp(dt*(d-k)),b=Math.exp(-dt*(d+k));
    c=(a+b)/2;s=(a-b)/(2*d);
  }
  return [1-c-k*s,s,w*w*s,c-k*s];
}

export function followMotion(position,f){
  if(position?.mode!=='follow'||!f)return;
  const limit=f.speedMode?f.speedMode==='limit':f.response!==undefined;
  const trail=f.target==='trail';
  let quietSec=0,vx=0,vy=0,guided=false,locked=false,marker;
  let yaw=trail?(f.initialYaw??0)*radians:0,wanted=yaw;
  function steer(pointer,size,dt,held,quiet,radius){
    const step=interval(dt);
    quietSec=marker&&quiet<dt*1000-1e-6?0:quietSec+step;
    const restAfter=f.restAfterMs??350;
    const resting=f.restClock==='frame'?quietSec>restAfter/1000:quiet>restAfter+1e-6;
    marker??={...pointer};
    const x=pointer.x-marker.x,y=pointer.y-marker.y,d=Math.sqrt(x*x+y*y);
    const leash=typeof f.leash==='object'?f.leash.length*(size/f.leash.referenceSize):(f.leash??.065)*size;
    const rest=sideAngle(f.restYaw??0,wanted)*radians;
    if(d>leash+(f.leashTolerance??1e-8)){
      guided=true;
      marker={x:pointer.x-x/d*leash,y:pointer.y-y/d*leash};
      wanted=Math.atan2(x,y/(f.depth??.62));
    }else if(resting&&!held&&!locked&&radius===undefined&&
        (!guided||Math.abs(Math.abs(wanted)-rest)>(f.restTolerance??0)*radians)){
      wanted=wanted<0?-rest:rest;
    }
    locked=radius!==undefined;
    if(locked)return;
    let diff=wrap(wanted-yaw);
    if(f.turnPath!=='shortest'&&Math.abs(diff)>(f.reverseAngle===undefined?2.2:f.reverseAngle*radians)
      &&Math.cos(wanted)>(f.reverseTarget??-.4)&&Math.cos(yaw+diff*.5)<(f.reverseMid??-.1))diff-=Math.sign(diff)*tau;
    const cap=(f.turnRate??15)*dt;
    yaw=wrap(yaw+clamp(diff*ease(f.turnResponse??18,dt),-cap,cap));
  }
  return {
    walking:false,
    get yaw(){return trail?yaw:undefined;},
    face(angle){yaw=wanted=(yaw<0?-1:1)*sideAngle(angle,yaw)*radians;},
    stop(){vx=vy=0;this.walking=false;},
    step(center,pointer,size,dtMs,gap,held,quiet,radius){
      const dt=clamp(dtMs,0,50)/1000;
      const {speed,distance,clearance}=position;
      let x=pointer.x-center.x,y=pointer.y-center.y;
      if(trail){
        steer(pointer,size,dt,held,quiet,radius);
        const reach=clearance?Math.max(distance,clearance.ratio*size+clearance.margin):distance;
        x-=Math.sin(yaw)*reach;
        y-=Math.cos(yaw)*reach*(f.projection??.42)+(f.offsetY??0);
      }else{
        [x,y]=scale(x,y,Math.max(0,Math.hypot(x,y)-gap));
      }
      if(radius!==undefined)[x,y]=scale(x,y,Math.max(0,Math.hypot(x,y)-radius));
      if(!dt)return {...center};
      const d=Math.sqrt(x*x+y*y);
      const [a,b,c,e]=response((f.response??speed/100)*(held?f.dragGain??1:1),f.damping,dt);
      let dx=a*x+b*vx,dy=a*y+b*vy;
      vx=c*x+e*vx;vy=c*y+e*vy;
      if(limit){
        [dx,dy]=scale(dx,dy,speed*dt);
        [vx,vy]=scale(vx,vy,speed);
      }
      if(!trail||radius!==undefined){
        const dot=dx*x+dy*y;
        if((d<(f.snapDistance??.03)&&(!limit||d<=speed*dt))||dot>=d*d){dx=x;dy=y;vx=vy=0;}
        else if(dot<0&&d<speed*dt)dx=dy=vx=vy=0;
      }
      this.walking=Math.hypot(dx,dy)>(f.moveAt??.03)*size*dt||d>(f.lagAt??.01)*size;
      return {x:center.x+dx,y:center.y+dy};
    }
  };
}

export function shakeDetector(cfg={}){
  const frame=cfg.clock==='frame';
  let last,run=0,start=0,next=-Infinity,strokes=[],clock=0;
  return (at,p,dt,held)=>{
    if(frame){
      const step=interval(dt/1000);
      clock+=step;
      next-=step;
      at=clock*1000;dt=step*1000;
    }
    const value=cfg.axis==='y'?p.y:p.x,dx=value-(last??value);
    last=value;
    if(run*dx<0){
      const ms=at-start;
      if(Math.abs(run)>(cfg.distance??14)&&ms<(cfg.strokeMs??600)){
        if(strokes.length>=128)strokes.shift();
        strokes.push([at,Math.abs(run)*1000/Math.max(10,ms)]);
      }
      run=0;
    }
    if(!run)start=at-dt;
    run+=dx;
    while(strokes.length&&at-strokes[0][0] < -(cfg.withinMs??1300))strokes.shift();
    if(held||(frame?next>0:at<next)||strokes.length<(cfg.count??5))return;
    const mean=strokes.reduce((sum,item)=>sum+item[1],0)/strokes.length;
    const cooldown=cfg.cooldownMs??3000;
    next=frame?cooldown/1000:at+cooldown;strokes=[];
    return mean>(cfg.fastSpeed??1100)?'strongShake':'gentleShake';
  };
}

export function cadence(work,durations){
  const settings=work.motion?.gait;
  if(!settings)return;
  const rule=work.rules.find(r=>r.id===settings.rule);
  const {stride}=rule,{walk}=stride;
  return {
    rule,phase:0,running:false,hz:0,
    advance(id,speed,dt){
      this.running=id===rule.id&&speed>(this.running?walk.walkAt:walk.runAt);
      this.hz=this.running?clamp(speed/stride.length,settings.runMinHz,settings.runMaxHz):
        clamp(speed/walk.length,settings.minHz,settings.maxHz);
      if(settings.useRateLimits){
        const hz=1000/durations.get(this.running?rule.clip:walk.clip);
        this.hz=clamp(this.hz,stride.minRate*hz,stride.maxRate*hz);
      }
      this.phase=(this.phase+dt*this.hz)%1;
    }
  };
}
export function rollRate(v,delta){
  const gain=v.wheelGain??1;
  return (gain*delta<0?-1:1)*Math.min(v.wheelLimit??16,(v.wheelBase??4)+Math.abs(gain*delta))/tau;
}

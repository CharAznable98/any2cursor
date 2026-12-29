// Angular displacement around the displayed model. History contains no complete cursor trace.
export const orbitDefaults=Object.freeze({
  degrees:720,withinMs:2400,minRadius:.5,maxRadius:2,unit:'radius',
  direction:'either',consistency:.8,maxGapMs:200,rearmMs:400,maxStep:90,allowButtons:false
});
const turn=2*Math.PI;
const finitePoint=p=>Number.isFinite(p?.x)&&Number.isFinite(p?.y);
export const orbitConfig=options=>({...orbitDefaults,...options});

export function createOrbitTracker(options){
  const config=orbitConfig(options);
  const {degrees,withinMs,minRadius,maxRadius,unit,direction,consistency,maxGapMs,rearmMs}=config;
  const threshold=degrees*turn/360, spacing=Math.max(4,withinMs/512);
  const angles=[];
  let previous,lastMotion=-Infinity,latched=false,progress=0;
  function clear(){
    angles.length=0;
    previous=undefined;
    progress=0;
  }
  function reset(){
    clear();
    latched=false;
    lastMotion=-Infinity;
  }
  function move(now,point,target,playing=false){
    const {center,radius}=target??{};
    if(!finitePoint(point)||!finitePoint(center)||!Number.isFinite(radius)||radius<=0){
      clear();
      return false;
    }
    const x=point.x-center.x,y=point.y-center.y;
    const d=Math.hypot(x,y)/(unit==='dip'?1:radius);
    if(!d||d<minRadius||d>maxRadius){clear();return false;}
    if(previous && previous.px===point.x && previous.py===point.y)return false;
    if(now-lastMotion>=rearmMs)latched=false;
    if(now-lastMotion>maxGapMs)clear();
    lastMotion=now;
    if(latched||playing){clear();return false;}
    const delta=previous?Math.atan2(previous.x*y-previous.y*x,previous.x*x+previous.y*y):0;
    previous={x,y,px:point.x,py:point.y};
    if(Math.abs(delta)>(config.maxStep+1e-7)*turn/360)angles.length=0;
    while(angles.length && now-angles[0].at>withinMs)angles.shift();
    if(!angles.length){
      angles.push({at:now,signed:0,travel:0});
      progress=0;
      return false;
    }
    const last=angles.at(-1);
    const signed=last.signed+delta,travel=last.travel+Math.abs(delta);
    // Keep the oldest boundary and coalesce high-rate devices.
    if(angles.length>1 && now-angles.at(-2).at<spacing)angles.pop();
    let best=0;
    for(const start of angles){
      const value=signed-start.signed;
      if((direction==='cw'&&value<0)||(direction==='ccw'&&value>0))continue;
      const net=Math.abs(value);
      if(net>Math.abs(best) && net>=consistency*(travel-start.travel)-1e-9)best=value;
    }
    angles.push({at:now,signed,travel});
    progress=best/turn;
    if(Math.abs(best)<threshold-1e-9)return false;
    latched=true;
    angles.length=0;
    previous=undefined;
    return true;
  }
  return {move,clear,reset,progress:now=>now-lastMotion>maxGapMs?0:progress};
}

export const orbitFields={
  degrees:['累计角度',90,3600,'°'],
  withinMs:['统计窗口',200,30000,'ms'],
  minRadius:['最小距离',0,4000,''],
  maxRadius:['最大距离',.01,4000,''],
  consistency:['方向一致性',.5,1,''],
  maxGapMs:['允许间隔',20,2000,'ms'],
  rearmMs:['再次识别前停顿',50,10000,'ms']
};

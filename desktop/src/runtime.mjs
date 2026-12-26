import {createSession} from '../../review/sdk.mjs';

const clamp=(v,min,max)=>Math.min(Math.max(v,min),max);
const display=d=>({id:String(d.id),width:d.bounds.width,height:d.bounds.height});
function locate(screen,point){
  const pos={x:Math.round(point.x),y:Math.round(point.y)};
  const d=screen.getDisplayNearestPoint(pos);
  return {display:display(d),point:{x:point.x-d.bounds.x,y:point.y-d.bounds.y}};
}
export function initialPoint(position,home,pointer,radius){
  if(position.mode!=='follow')return pointer;
  const dir=pointer.x>home.width/2?-1:1;
  return {x:clamp(pointer.x+position.distance*dir,radius,home.width-radius),
    y:clamp(pointer.y,radius,home.height-radius)};
}

export function overlayBox(frame,screens,size){
  const d=screens.find(s=>String(s.id)===frame.display.id);
  if(!d)return null;
  const {x,y,width,height}=d.bounds;
  const side=Math.min(Math.ceil(size*1.64/2)*2,width,height);
  const cx=Math.round(frame.center.x),cy=Math.round(frame.center.y);
  const left=clamp(Math.round(cx-side/2),0,width-side);
  const top=clamp(Math.round(cy-side/2),0,height-side);
  return {x:x+left,y:y+top,width:side,height:side,dx:cx-left-side/2,dy:cy-top-side/2};
}

// Compare native timestamps only within a single drained batch. They use a
// different epoch on each OS. Never rewind past the last submitted frame.
export function createRuntime(screen,asset,prefs,start,physical=process.platform==='win32'){
  const duration=new Map(asset.durations);
  const {position}=asset.work;
  const cursor=screen.getCursorScreenPoint();
  const at=locate(screen,cursor);
  const pinned=position.mode==='fixed'&&screen.getAllDisplays().find(d=>String(d.id)===prefs.screen);
  const home=pinned?display(pinned):at.display;
  const radius=prefs.size/2;
  const origin=initialPoint(position,home,at.point,radius);
  const session=createSession(asset.work,duration,home,radius,start,origin);
  let last=start,seq=0,buttons=0;
  let lastPosition=cursor;
  const queue=[];
  const accept=(type,t,raw,bits,dy)=>{
    const pos=locate(screen,raw);
    session.accept({...pos,type,seq:++seq,atMs:t,buttons:bits,wheelY:dy});
    lastPosition=raw;
    buttons=bits;
  };
  // An existing pointer anchors the first frame even if the user stays still.
  accept('motion',start,cursor,0,0);
  return {
    push(e){
      if(queue.length>=512){queue.length=0;queue.push({type:'reset'});}
      queue.push(e);
    },
    poll(now,fallback){
      const tail=queue.at(-1);
      // A mouse sample arriving just before a frame can already be several
      // pixels old by the time the native queue is drained. Coalesce only
      // its trailing motion with the current DIP position. Never retarget
      // a click or replay a button edge as free movement.
      if(tail?.type==='motion'&&position.mode==='follow'&&Number.isInteger(tail.x)&&Number.isInteger(tail.y)){
        queue[queue.length-1]={...tail,...screen.getCursorScreenPoint(),dip:true};
      }else if(!tail&&fallback){
        const point=screen.getCursorScreenPoint();
        if(point.x!==Math.round(lastPosition.x)||point.y!==Math.round(lastPosition.y))
          queue.push({type:'motion',...point,buttons,stamp:now,dip:true});
      }
    },
    frame(now){
      const end=queue.at(-1)?.stamp??0;
      let lastMotion=-Infinity,t=last;
      for(let i=0;i<queue.length;i++){
        const e=queue[i];
        if(e.type==='reset'){session.reset(t);buttons=0;continue;}
        t=clamp(now+e.stamp-end,t,now);
        if(e.type==='motion'&&t-lastMotion<2&&queue[i+1]?.type==='motion')continue;
        if(e.type==='motion')lastMotion=t;
        const point=physical&&!e.dip?screen.screenToDipPoint({x:e.x,y:e.y}):{x:e.x,y:e.y};
        accept(e.type,t,point,e.buttons,e.wheelY);
      }
      queue.length=0;
      last=now;
      return session.frame(now);
    },
    inspect:session.inspect
  };
}

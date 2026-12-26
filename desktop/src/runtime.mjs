import {createSession,initialPoint} from '../../review/sdk.mjs';
export {initialPoint};

const clamp=(v,min,max)=>Math.min(Math.max(v,min),max);
const display=d=>({id:String(d.id),width:d.bounds.width,height:d.bounds.height});
export function overlayBox(frame,screens,size){
  const d=screens.find(s=>String(s.id)===frame.display.id);
  if(!d)return null;
  const {x,y,width,height}=d.bounds;
  const side=Math.min(Math.ceil(size*1.64/2)*2,width,height);
  // Snap once to the monitor's physical pixels. Rounding to whole DIPs
  // first would skip every second pixel at 200% display scaling.
  const pixel=v=>Math.round(v*d.scale)/d.scale;
  const cx=pixel(frame.center.x),cy=pixel(frame.center.y);
  const left=clamp(pixel(cx-side/2),0,width-side);
  const top=clamp(pixel(cy-side/2),0,height-side);
  return {x:x+left,y:y+top,width:side,height:side,dx:cx-left-side/2,dy:cy-top-side/2};
}

// Compare native timestamps only within a single drained batch. They use a
// different epoch on each OS. Never rewind past the last submitted frame.
export function createRuntime(screen,asset,prefs,start){
  const duration=new Map(asset.durations);
  const {position}=asset.work;
  const cursor=screen.getCursorScreenPoint();
  const at=screen.locate(cursor);
  const pinned=position.mode==='fixed'&&screen.getAllDisplays().find(d=>String(d.id)===prefs.screen);
  const home=pinned?display(pinned):at.display;
  const radius=prefs.size/2;
  const origin=initialPoint(position,home,at.point,radius);
  const session=createSession(asset.work,duration,home,radius,start,origin);
  let last=start,seq=0,buttons=0;
  let lastPosition=cursor;
  const queue=[];
  const accept=(type,t,raw,bits,dy)=>{
    const pos=screen.locate(raw);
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
      // its trailing motion with the current pointer position. Never retarget
      // a click or replay a button edge as free movement.
      if(tail?.type==='motion'&&position.mode==='follow'&&Number.isInteger(tail.x)&&Number.isInteger(tail.y)){
        queue[queue.length-1]={...tail,...screen.getCursorScreenPoint()};
      }else if(!tail&&fallback){
        const point=screen.getCursorScreenPoint();
        if(point.x!==lastPosition.x||point.y!==lastPosition.y)
          queue.push({type:'motion',...point,buttons,stamp:now});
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
        accept(e.type,t,{x:e.x,y:e.y},e.buttons,e.wheelY);
      }
      queue.length=0;
      last=now;
      return session.frame(now);
    },
    inspect:session.inspect
  };
}

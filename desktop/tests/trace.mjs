// Golden replay produced by the independent JS SDK, never run by the player.
import works from '../../examples/works.json' with {type:'json'};
import {readFileSync} from 'node:fs';
import {createSession} from '../../review/sdk.mjs';
const out=o=>console.log(JSON.stringify(o));
function emit(session,atMs,events,prop){
 const {playback:p,center,yaw}=session.frame(atMs,undefined,prop);
 const b=p.underlay??p;
 out([atMs,events,center.x,center.y,yaw,p.event,p.clip,p.underlay?.clip??null,b.phase??null,b.partnerWeight??null,
   session.inspect().state,p.loop,p.startedMs,p.mirrorX??false,b.elapsedMs??atMs-b.startedMs,b.rate??1,
   (p.layers??[]).map(t=>t?[t.clip,t.elapsedMs??atMs-t.startedMs]:null),p.elapsedMs??atMs-p.startedMs,prop??null]);
}
for(const example of Object.values(works)){
 const read=name=>readFileSync(new URL('../../examples/'+example+'/'+name,import.meta.url));
 const bytes=read('model.glb'),doc=JSON.parse(bytes.subarray(20,20+bytes.readUInt32LE(12)));
 const durations=new Map(doc.animations.map(a=>[a.name,1000*Math.max(...a.samplers.map(s=>doc.accessors[s.input].max[0]))]));
 const original=JSON.parse(read('manifest.json'));
 const display={id:'0',width:4096,height:2160},origin={x:2048,y:1080};
 const {x,y}=origin;
 for(const size of [72,96,192,260])for(const hz of [30,60,120]){
  const run=(mode,seconds,samples)=>{
   const work=structuredClone(original);
   if(mode==='fixed')work.position={mode,x:.5,y:.5};
   const session=createSession(work,durations,display,size/2,0,origin);
   out({work,size,durations:[...durations],hz});
   let seq=0;
   for(let i=0;i<=seconds*hz;i++){
    const t=i/hz,atMs=t*1000;
    const events=samples(t,i);
    for(const [type,x,y,buttons=0,wheelY=0]of events)session.accept({seq:++seq,display,type,atMs,point:{x,y},buttons,wheelY,value:wheelY});
    emit(session,atMs,events);
   }
  }
  run('base',6,(t,i)=>{
   const v=Math.round(x+(t<1?30*t:t<2?30+260*(t-1):t<3?290-360*(t-2):t<4?-70+1500*(t-3):1430));
   return [...(t<=4?[['motion',v,y]]:[]),
    ...([hz,hz*2,hz*3].includes(i)?[[i===hz?'middleDown':i===hz*2?'rightDown':'leftDown',v,y]]:[]),
    ...([hz+1,hz*2+1,hz*3+1].includes(i)?[[i===hz+1?'middleUp':i===hz*2+1?'rightUp':'leftUp',v,y]]:[])];
  });
  run('base',4,(t,i)=>i===0?[['leftDown',x,y-10,1]]:i===3?[['leftUp',x,y-10]]:t>.2?[['motion',x+Math.round((t-.2)*360),y]]:[]);
  run('fixed',3,(t,i)=>t>2.1?[]:[['motion',x+Math.cos(t*Math.PI*2)*size*.7,y+Math.sin(t*Math.PI*2)*size*.7]]);
  const events=new Map([[0,[['motion',x,y]]],[1,[['leftDown',x,y]]],[2,[['leftUp',x,y]]],[3,[['leftDown',x,y]]],[4,[['leftUp',x,y]]],[10,[['wheel',x,y,0,1]]],[15,[['wheel',x,y,0,-1]]],[20,[['leftDown',x,y,1]]],[100,[['motion',x+80,y,1]]],[102,[['leftUp',x+80,y]]],[160,[['leftDown',x,y+size*.26]]],[162,[['leftUp',x,y+size*.26]]]]);
  run('fixed',6,(t,i)=>events.get(i)??[]);
  if(hz===60&&size===96){
   const wake=original.recognition.inactiveAfterMs/1000+.5;
   run('base',wake+2,(t,i)=>i===0||i===wake*hz?[['motion',x+Math.floor(t),y]]:[]);
   if(example==='midnight'){
    // Keep the original activity clock running while the host is busy.
    // An expired play window must not be replayed when the host clears.
    const busy=new Map([[0,[['motion',x,y]]],[5*hz,[['busy',x,y,0,1]]],[45*hz,[['busy',x,y,0,0]]],
      [48*hz,[['busy',x,y,0,1]]],[80*hz+8,[['busy',x,y,0,0]]],[84*hz,[['motion',x-20,y+26]]]]);
    run('base',86,(_,i)=>busy.get(i)??[]);
   }
  }
 }
}

// Exercise authored rules and variable render intervals on synthetic works.
// The trace is deterministic, independent of wall clock and platform.
const display={id:'0',width:4096,height:2160},origin={x:2048,y:1080};
const durations=new Map([['rest',970],['gait',550],['gesture',310],['pose',800],['scroll',340]]);
const rule=(id,when,extra={})=>({id,when,clip:'gesture',...extra});
const variants=[
 [rule('组合',{all:[{event:'leftClick'},{any:[{region:{shape:'ellipse',x:.5,y:.5,width:1,height:1}},{not:{pressed:'middle'}}]}]},{facing:'mirror'}),
  rule('按住',{hold:{when:{pressed:'left'},ms:183}},{holdPosition:true,cooldownMs:320})],
 [rule('连续',{sequence:{steps:[{event:'leftDown'},{event:'rightDown'}],withinMs:685}},{clip:'pose'}),
  rule('计数',{count:{when:{event:'motion'},times:5,withinMs:133}},{priority:12,cooldownMs:295})],
 [rule('判定',{script:'const v = hypot(velocityX, velocityY); return v >= 80 && !pressed("left") && event("motion");'},
       {cooldownMs:113,priority:30}),
  rule('状态',{all:[{state:'start'},{event:'scroll'}]},{setState:'wheeled'}),
  rule('进入',{script:'inState("wheeled") && stateMs > 220'},{clip:'pose',setState:'start'})],
 [rule('走路',{event:'chasing'},{play:'loop',clip:'gait',facing:'pointer',priority:6,stride:{length:1.2,minRate:.25,maxRate:2.25}}),
  rule('环绕',{orbit:{degrees:380,withinMs:2400,unit:'dip',minRadius:12,maxRadius:165,direction:'ccw'}},{clip:'pose'})],
 [rule('长按',{all:[{pressed:'left'},{metric:'leftMs',op:'>=',value:225}]},{clip:'pose'}),
  rule('加速',{script:'abs(acceleration)>120 && min(1,clamp(speed,0,800)) > 0'},{cooldownMs:267})]
];
for(const [id,rules]of variants.entries())for(const mode of ['attach','fixed','follow']){
 const work={title:'随机回放 '+id+' '+mode,model:'model.glb',
   position:mode==='attach'?{mode}:mode==='fixed'?{mode,x:.5,y:.5}:{mode,speed:450,distance:47},
   events:{idle:'rest',leftDoubleClick:'pose',leftLongPress:'gesture',rightDown:'gesture',wheelDown:'scroll',
           wheelUp:'scroll',dragStart:'gesture',drag:'gait',dragEnd:'gesture',wake:'pose',inactive:'rest'},
   initialState:'start',rules,recognition:{inactiveAfterMs:1200,stopAfterMs:93,chaseGapMs:107}};
 const size=135;
 const session=createSession(work,durations,display,size/2,0,origin);
 out({work,size,durations:[...durations],hz:'mixed'});
 let seq=0,atMs=0,held=0,x=origin.x,y=origin.y;
 for(let i=0;i<1030;i++){
  const events=[];
  const send=(type,wheel=0)=>events.push([type,x,y,held,wheel]);
  atMs+=[8,7,15,23,9,57,6,8,14,12,20][i%11];
  if(i%163!==120&&i<905){
   if(i<142){x=origin.x+Math.round(61*Math.cos(i*.09));y=origin.y-Math.round(61*Math.sin(i*.09));}
   else{x=origin.x+Math.round(223*Math.cos(i*.02));y=origin.y+Math.round(58*Math.sin(i*.071));}
   send('motion');
   if(i%89===14||i%89===18||i%89===38){held|=1;send('leftDown');}
   if(i%89===15||i%89===19||i%89===78){held&=~1;send('leftUp');}
   if(i%55===21){held|=2;send('rightDown');held&=~2;send('rightUp');}
   if(i%60===33)send('wheel',i%120>60?-4:1);
  }
  for(const [type,x,y,buttons,wheelY]of events)session.accept({seq:++seq,display,type,atMs,point:{x,y},buttons,wheelY});
  emit(session,atMs,events);
 }
}


// Independent synthetic rig. Show the shared stride clock through
// turns, an overlaid input, shaking, a wheel burst and a long rest.
for (const hz of [30,60,120]) for (const damping of [undefined,.62,1,1.8]) {
 const size=110;
 const work={
  title:'轨迹与时钟',model:'model.glb',position:{mode:'follow',speed:900,distance:23},
  events:{idle:'idle',leftDown:'tap'},
  recognition:{inactiveAfterMs:18000,shake:{axis:'y',distance:15,count:4,fastSpeed:650,cooldownMs:900}},
  motion:{follow:{target:'trail',initialYaw:-25,restYaw:35,response:19,damping},
   gait:{rule:'stride',minHz:.7,maxHz:2.8,runMinHz:2,runMaxHz:4},
   clips:{idle:{clock:'time'},tap:{clock:'step',holdAtMs:140},wheel:{clock:'wheel',wheelGain:-.8},
    fast:{clock:'step',entryYaw:34,lockRadius:62},slow:{clock:'step',lockRadius:62}}},
  rules:[
   {id:'stride',clip:'run',when:{event:'chasing'},priority:4,play:'loop',
    stride:{length:1.1,minRate:.6,maxRate:2,walk:{clip:'walk',length:.48,runAt:2,walkAt:1.45}}},
   {id:'wheel-test',clip:'wheel',when:{event:'scrolling'},priority:7,play:'loop'},
   {id:'small',clip:'slow',when:{event:'gentleShake'},priority:30},
   {id:'large',clip:'fast',when:{event:'strongShake'},priority:30}]
 };
 const durations=new Map(Object.entries({idle:1550,walk:812,run:477,tap:460,wheel:780,slow:590,fast:980}));
 const session=createSession(work,durations,display,size/2,0,origin);
 out({work,size,durations:[...durations],hz});
 let seq=0,previous;
 for(let i=0;i<=hz*11;i++){
  const t=i/hz,atMs=t*1000,events=[];
  const a=Math.max(0,Math.min(t-.5,3.2));
  const x=origin.x+285*Math.sin(a*1.8);
  const y=origin.y+(t>4&&t<5.4?33*Math.sin(2*Math.PI*3*(t-4)):
    t>6.5&&t<7.6?102*Math.sin(2*Math.PI*4*(t-6.5)):0);
  if(!previous||x!==previous.x||y!==previous.y)events.push(['motion',x,y,Number(t>1&&t<=1.5),0]);
  previous={x,y};
  if(t===1)events.push(['leftDown',x,y,1,0]);
  if(t===1.5)events.push(['leftUp',x,y,0,0]);
  if(t>8.5&&t<9.1)events.push(['wheel',x,y,0,t<8.8?3:-2]);
  for(const [type,x,y,buttons,wheelY]of events)session.accept({seq:++seq,display,type,atMs,point:{x,y},buttons,wheelY});
  emit(session,atMs,events);
 }
}

// Layered reactions, completion chains and system input all share one clock.
// Feed real timestamped host samples to both independent implementations.
for(const hz of [30,60,120])for(const singleClick of ['immediate','wait']){
 const size=120;
 const work={
  title:'信号与局部动画',model:'model.glb',position:{mode:'fixed',x:.5,y:.5},
  events:{idle:'rest',systemBusy:'pose',volumeChanged:'voice',rightClick:'gait',rightDoubleClick:'pose',
    middleDown:'arm',middleLongPress:'gesture',leftDown:'gesture',wheel:'scroll'},
  recognition:{singleClick,wheelAxis:'both',wheelMode:'both',wheelUnits:'steps',dragButton:'middle',releaseMode:'both',
    idleDistance:.2,dragThreshold:'above',idleResetOn:['motion','press','wheel']},
  motion:{clips:{arm:{clock:'frame',holdAtMs:70},voice:{reenterMs:100,clock:'step'}}},
  eventOptions:{rightClick:{setState:'touched'},middleDown:{activePriority:1,cancelOn:['dragStart']}},
  clipOptions:{arm:{nodes:['wrist'],layer:1},blink:{nodes:['face'],layer:2}},
  rules:[
    {id:'blink',clip:'blink',when:{schedule:{clock:'timeMs',afterMs:[200,470],repeatMs:[360,700]}}},
    {id:'after',when:{finished:'voice'},setState:'talked'},
    {id:'quiet',when:{schedule:{clock:'quietMs',afterMs:[350,420],durationMs:[500,800],repeatMs:[100,200]}},
      priority:8,clip:'gesture',choices:['gait','pose'],play:'loop',retry:'whileTrue'},
    {id:'picked',when:{event:'propHeld'},setState:'held'},
    {id:'touch',when:{all:[{event:'propPresent'},{metric:'propDistance',op:'<',value:22}]},clip:'arm',priority:45},
    {id:'reaching',when:{pressed:'middle'},clip:'arm',priority:12,retry:'whileTrue'}
  ]
 };
 const times=new Map([...durations,['voice',400],['arm',180],['blink',130]]);
 const session=createSession(work,times,display,size/2,0,origin);
 out({work,size,durations:[...times],hz});
 let seq=0;
 for(let i=0;i<hz*12;i++){
   const atMs=1000*i/hz,events=[],u=i%(hz*4);
   const send=(type,buttons=0,value=0)=>events.push([type,origin.x,origin.y,buttons,value]);
   if(!i)send('motion');
   if(!u)send('volumeInit',0,.33);
   if(u===2)send('busy',0,2);
   if(u===8||u===12)send('volume',0,u===8?.05:.65);
   if(u===9)send('typing');
   if(u===16)send('busy',0,-1);
   if(u===hz)send('middleDown',4);
   if(u===hz*2)send('middleUp');
   if(u===2*hz+3)send('wheelX',0,-3);
   if(u===2*hz+7||u===2*hz+10)send('rightDown',2);
   if(u===2*hz+8||u===2*hz+11)send('rightUp');
   const prop=u>hz*3?{held:u%8===2,speed:25,distance:u%35}:null;
   for(const [type,x,y,buttons,value] of events)
     session.accept({seq:++seq,display,type,atMs,point:{x,y},buttons,value,wheelX:value,wheelY:value});
   emit(session,atMs,events,prop);
 }
}

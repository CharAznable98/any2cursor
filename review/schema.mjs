// Generate the portable JSON Schema from the same event and parameter catalog as the runtime.
import {events,signals,continuous,buttons,metrics,settings,ops} from './events.mjs';
import {orbitFields} from './orbit.mjs';
const object=(properties,required=[])=>({type:'object',additionalProperties:false,properties,...(required.length?{required}:{})});
const number=(minimum,maximum,type='integer')=>({type,minimum,maximum});
const one=(...values)=>({enum:values});
const ref=name=>({$ref:'#/$defs/'+name});
const array=(items,minItems=1,maxItems=16)=>({type:'array',items,minItems,maxItems});
const named=maxLength=>({type:'string',minLength:1,maxLength,pattern:'^[^\\u0000-\\u001f\\u007f]+$',not:{pattern:'^\\s*$'}});
const group=properties=>object(properties,Object.keys(properties));
const withinMs=number(1,3600000);
const unit=one('dip','radius'),direction=one('either','cw','ccw');
const condition=ref('condition');
const extent=number(.001,2,'number');
const lengths=number(.05,20,'number');
const real=(a,b)=>number(a,b,'number');
const vector=limit=>array(real(-limit,limit),3,3);
const names={...array(ref('name'),1,128),uniqueItems:true};
const channel={nodes:names,clips:names};
const changeImpulse={...object({from:names,to:names,rotate:vector(1440),translate:vector(2000),scale:vector(24)}),
  anyOf:[{required:['rotate']},{required:['translate']},{required:['scale']}]};
const angle=real(0,180),response=real(.1,160),damping=real(.05,4);
const yaw={oneOf:[angle,group({left:angle,right:angle})]};
const hz=real(.01,24);
const choice=one('left','right','middle');
const delay=array(number(1,3600000),2,2);
const soundBase={overlap:{type:'boolean'},delayMs:number(0,2000),cooldownMs:number(0,60000),gain:ref('ratio')};
const file={type:'string',maxLength:48,pattern:'^[a-z][a-z0-9.-]*$'};
const priority=number(0,100);
const policy={
  priority,activePriority:priority,order:number(-1000,1000),cooldownMs:number(0,3600000),
  retry:one('active','whileTrue','drop'),rest:{type:'boolean'},blockOrbit:{type:'boolean'},cancelOn:{...array(one('motion','release','dragStart','input','chase'),0,5),uniqueItems:true},
  facing:one('pointer','heading','front','mirror'),restart:one('always','finish','higher'),
  setState:ref('label')
};
export const schema={
  $schema:'https://json-schema.org/draft/2020-12/schema',
  $id:'urn:any2cursor:work',title:'Any2Cursor · 作品',
  ...object({
    title:ref('name'),model:{const:'model.glb'},
    position:{oneOf:[
      group({mode:{const:'attach'}}),
      object({mode:{const:'follow'},speed:number(60,2400),distance:number(0,240),
        clearance:group({ratio:number(0,.8,'number'),margin:number(0,32)})},['mode','speed','distance']),
      group({mode:{const:'fixed'},x:ref('ratio'),y:ref('ratio')})
    ]},
    events:object(Object.fromEntries(events.map(e=>[e,ref('name')])),['idle']),
    eventOptions:object(Object.fromEntries(events.map(e=>[e,ref('policy')]))),
    clipLabels:{type:'object',propertyNames:ref('name'),additionalProperties:ref('label'),maxProperties:64},
    clipOptions:{type:'object',propertyNames:ref('name'),additionalProperties:ref('clipOptions'),maxProperties:64},
    recognition:object({
      ...Object.fromEntries(Object.entries(settings).map(([k,[,,min,max]])=>[k,number(min,max)])),
      idleClock:one('input','frame'),inactiveBlockedBy:{...array(choice,0,3),uniqueItems:true},
      idleDistance:real(0,200),idleResetOn:{...array(one('motion','press','release','wheel'),1,4),uniqueItems:true},
      dragButton:choice,dragClock:one('input','frame'),dragCancelPriority:priority,dragThreshold:one('atLeast','above'),dragMode:one('auto','always'),
      releaseMode:one('gesture','both'),doubleClickDistance:real(.5,200),singleClick:one('wait','immediate'),
      wheelMode:one('direction','both'),entryPriorityUntil:one('event','frame'),
      clickPosition:one('press','release'),wheelAxis:one('x','y','both'),wheelUnits:one('legacy','steps'),
      volumeThreshold:real(0,1),busyTimeoutMs:withinMs,busyReleaseMs:number(0,60000),
      orbit:ref('orbit'),orbitCooldownMs:number(0,3600000),
      shake:object({clock:one('input','frame'),blockedBy:{...array(choice,0,3),uniqueItems:true},axis:one('x','y'),distance:real(.5,2000),strokeMs:number(10,5000),
        count:number(2,32),withinMs:number(20,10000),cooldownMs:number(0,60000),fastSpeed:real(1,100000)})
    }),
    motion:ref('motion'),
    initialState:ref('label'),
    rules:array(ref('rule'),0,64),
    prop:object({
      label:ref('label'),file,backdrop:file,size:number(16,128),radius:real(2,64),
      grabButton:choice,dismissButton:choice,spinFactor:real(-8,8),
      launchX:array(real(0,4000),2,2),launchY:array(real(-4000,4000),2,2),
      damping:real(.05,20),bounce:ref('ratio'),stopSpeed:real(.1,100),dragGain:ref('ratio'),maxSpeed:real(1,6000),
      hitMargin:real(0,64),hitSpeed:real(1,6000),hitGain:real(0,4),hitLimit:real(0,6000),hitBias:real(0,2)
    },['label','file','size','radius']),
    cursor:ref('cursor')
  },['title','model','position','events']),
  $defs:{
    policy:object(policy),
    cursor:{oneOf:[file,object({file,hotspot:array(number(0,31),2,2)},['file'])]},
    motion:{...object({
      context:object({menuScale:real(.1,1),menuResponse:real(0,160),fadeResponse:real(0,160),menuOpacity:ref('ratio'),typingOpacity:ref('ratio')}),
      feedback:object({turnResponse:response,accelerationResponse:response,accelerationLimit:real(.1,2000)}),
      transition:object({blendMs:number(0,2000),restartMs:number(0,2000),overlayMs:number(0,2000),strideMs:number(0,2000),mixRun:real(1,10),mixWalk:real(1,10)}),
      follow:object({
        target:one('radius','trail'),speedMode:one('limit','response'),pointerYaw:angle,
        turnPath:one('shortest','front'),reverseAngle:angle,reverseTarget:real(-1,1),reverseMid:real(-1,1),response,damping,dragGain:real(.1,8),
        leash:{oneOf:[real(0,2),group({length:real(0,1024),referenceSize:real(1,4096)})]},
        snapDistance:real(0,50),leashTolerance:real(0,50),depth:real(.05,1),projection:real(.05,1),offsetY:real(-256,256),
        initialYaw:real(-180,180),restYaw:yaw,restClock:one('input','frame'),lockRadiusClock:one('input','frame'),restTolerance:angle,restAfterMs:number(0,30000),
        turnRate:real(.1,100),turnResponse:response,moveAt:real(0,10),lagAt:real(0,5)
      }),
      view:object({size:real(.00001,100000),center:vector(100000),tilt:real(-89,89)}),
      gait:object({rule:ref('label'),minHz:hz,maxHz:hz,runMinHz:hz,runMaxHz:hz,useRateLimits:{type:'boolean'}},['rule','minHz','maxHz','runMinHz','runMaxHz']),
      clips:{type:'object',propertyNames:ref('name'),maxProperties:64,additionalProperties:object({
        clock:one('time','stride','wheel','step','frame'),blendMs:number(0,2000),holdAtMs:number(0,30000),
        loopFromMs:number(0,30000),holdButton:one('any','trigger','left','middle','right'),reenterMs:number(0,30000),overlayMs:number(0,2000),
        lockRadius:real(0,4000),entryYaw:yaw,springGain:real(.1,10),
        wheelBase:real(0,60),wheelGain:real(-60,60),wheelLimit:real(.1,100),
        reflectX:group({nodes:names,side:one('left','right')}),
        exitShrink:group({nodes:names,response:real(1,160)}),
        strideSync:object({nodes:{...names,maxItems:512},periodMs:real(1,30000),untilMs:real(1,30000)},['nodes','periodMs'])
      })},
      springs:array(object({...channel,response,damping,limit:angle,
        impulses:array(changeImpulse,1,32),scaleRange:array(real(.001,100),2,2),
        channels:{...array(one('rotation','translation','scale'),1,3),uniqueItems:true}
      },['nodes','response','damping']),0,64),
      drivers:array({...object({...channel,
        source:one('turn','acceleration','push','brake','speed','lookX','lookY','view','side','screenYaw','wave','stride','constant','volume'),
        rotate:vector(720),translate:vector(1000),scale:vector(4),
        threshold:real(-1,1),gain:real(-100,100),phase:real(-360,360),frequency:real(.01,60)
      },['nodes','source']),anyOf:[{required:['rotate']},{required:['translate']},{required:['scale']}]},0,128)
    }),minProperties:1},
    name:named(96),label:named(64),ratio:number(0,1,'number'),
    clipOptions:{...object({
      cursor:ref('cursor'),layer:number(1,4),interruptDistance:real(0,10),
      previewOnly:{type:'boolean'},hint:ref('label'),
      interrupt:one('input','move','chase'),
      bones:{...array(ref('name')),uniqueItems:true},nodes:names,
      sound:{oneOf:[
        object({...soundBase,notes:array(number(55,2400),1,8),noteMs:number(25,220),wave:one('sine','triangle')},['notes','noteMs']),
        object({...soundBase,file},['file'])
      ]}
    }),minProperties:1},
    orbit:object({unit,direction,maxStep:real(1,180),allowButtons:{type:'boolean'},...Object.fromEntries(Object.entries(orbitFields).map(([k,[,min,max]])=>
      [k,number(min,max,k.endsWith('Ms')?'integer':'number')]))}),
    condition:{oneOf:[
      group({event:one(...Object.keys(signals))}),
      group({region:object({shape:one('ellipse','rect'),node:ref('name'),x:ref('ratio'),y:ref('ratio'),width:extent,height:extent},['shape','x','y','width','height'])}),
      group({schedule:object({clock:one('idleMs','quietMs','timeMs','stateMs'),afterMs:delay,initialMs:withinMs,initialDurationMs:withinMs,durationMs:delay,repeatMs:delay,blockedBy:{...array(one(...continuous),1,continuous.size),uniqueItems:true},defer:{type:'boolean'}},['clock','afterMs'])}),
      group({finished:ref('name')}),group({playing:ref('name')}),
      group({metric:one(...Object.keys(metrics)),op:one(...ops),value:number(-1e12,1e12,'number')}),
      group({pressed:one(...Object.keys(buttons))}),group({state:ref('label')}),
      group({all:array(condition)}),group({any:array(condition)}),group({not:condition}),
      group({hold:group({ms:withinMs,when:condition})}),
      group({count:group({times:number(2,100),withinMs,when:condition})}),
      group({sequence:group({steps:array(condition,2),withinMs})}),
      group({orbit:ref('orbit')}),group({script:{type:'string',minLength:1,maxLength:1024}})
    ]},
    rule:{...object({
      id:ref('label'),enabled:{type:'boolean'},when:condition,clip:ref('name'),play:one('once','loop'),
      ...policy,holdPosition:{type:'boolean'},
      stride:object({length:lengths,minRate:number(.1,1,'number'),maxRate:number(1,4,'number'),
        walk:group({clip:ref('name'),length:lengths,runAt:lengths,walkAt:lengths})},
        ['length']),
      choices:{...names,maxItems:32},cancelClips:{...names,maxItems:64}
    },['id','when']),anyOf:[{required:['clip']},{required:['setState']},{required:['cancelClips']}],
      dependentSchemas:{stride:{required:['clip','play'],properties:{play:{const:'loop'}}}}}
  }
};

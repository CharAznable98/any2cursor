// Generate the portable JSON Schema from the same event and parameter catalog as the runtime.
import {events,signals,buttons,metrics,settings,ops} from './events.mjs';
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
const angle=real(0,180),response=real(.1,160),damping=real(.05,4);
const hz=real(.01,24);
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
    clipLabels:{type:'object',propertyNames:ref('name'),additionalProperties:ref('label'),maxProperties:64},
    clipOptions:{type:'object',propertyNames:ref('name'),additionalProperties:ref('clipOptions'),maxProperties:64},
    recognition:object({
      ...Object.fromEntries(Object.entries(settings).map(([k,[,,min,max]])=>[k,number(min,max)])),
      orbit:ref('orbit'),orbitCooldownMs:number(0,3600000),
      shake:object({axis:one('x','y'),distance:real(.5,2000),strokeMs:number(10,5000),
        count:number(2,32),withinMs:number(20,10000),cooldownMs:number(0,60000),fastSpeed:real(1,100000)})
    }),
    motion:ref('motion'),
    initialState:ref('label'),
    rules:array(ref('rule'),0,64),
    cursor:{type:'string',maxLength:48,pattern:'^[a-z][a-z0-9.-]*$'}
  },['title','model','position','events']),
  $defs:{
    motion:{...object({
      follow:object({
        target:one('radius','trail'),response,damping,dragGain:real(.1,8),
        leash:real(0,2),depth:real(.05,1),projection:real(.05,1),offsetY:real(-256,256),
        initialYaw:real(-180,180),restYaw:angle,restTolerance:angle,restAfterMs:number(0,30000),
        turnRate:real(.1,100),turnResponse:response,moveAt:real(0,10),lagAt:real(0,5)
      }),
      view:object({size:real(.00001,100000),center:vector(100000),tilt:real(-89,89)}),
      gait:group({rule:ref('label'),minHz:hz,maxHz:hz,runMinHz:hz,runMaxHz:hz}),
      clips:{type:'object',propertyNames:ref('name'),maxProperties:64,additionalProperties:object({
        clock:one('time','stride','wheel','step'),blendMs:number(0,2000),holdAtMs:number(0,30000),
        lockRadius:real(0,4000),entryYaw:angle,springGain:real(.1,10),
        wheelBase:real(0,60),wheelGain:real(-60,60),wheelLimit:real(.1,100),
        strideSync:object({nodes:{...names,maxItems:512},periodMs:real(1,30000),untilMs:real(1,30000)},['nodes','periodMs'])
      })},
      springs:array(object({...channel,response,damping,limit:angle,
        channels:{...array(one('rotation','translation','scale'),1,3),uniqueItems:true}
      },['nodes','response','damping']),0,64),
      drivers:array({...object({...channel,
        source:one('turn','acceleration','push','brake','speed','lookX','lookY','view','side','wave','stride','constant'),
        rotate:vector(720),translate:vector(1000),scale:vector(4),
        gain:real(-100,100),phase:real(-360,360),frequency:real(.01,60)
      },['nodes','source']),anyOf:[{required:['rotate']},{required:['translate']},{required:['scale']}]},0,128)
    }),minProperties:1},
    name:named(96),label:named(64),ratio:number(0,1,'number'),
    clipOptions:{...object({
      hint:ref('label'),
      interrupt:one('input','move','chase'),
      bones:{...array(ref('name')),uniqueItems:true},
      sound:object({notes:array(number(55,2400),1,8),noteMs:number(25,220),
        delayMs:number(0,2000),gain:ref('ratio'),wave:one('sine','triangle')},['notes','noteMs'])
    }),minProperties:1},
    orbit:object({unit,direction,...Object.fromEntries(Object.entries(orbitFields).map(([k,[,min,max]])=>
      [k,number(min,max,k.endsWith('Ms')?'integer':'number')]))}),
    condition:{oneOf:[
      group({event:one(...Object.keys(signals))}),
      group({region:group({shape:one('ellipse','rect'),x:ref('ratio'),y:ref('ratio'),width:extent,height:extent})}),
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
      facing:one('pointer','heading','mirror'),holdPosition:{type:'boolean'},
      stride:object({length:lengths,minRate:number(.1,1,'number'),maxRate:number(1,4,'number'),
        walk:group({clip:ref('name'),length:lengths,runAt:lengths,walkAt:lengths})},
        ['length','minRate','maxRate']),
      priority:number(0,100),cooldownMs:number(0,3600000),setState:ref('label')
    },['id','when']),anyOf:[{required:['clip']},{required:['setState']}],
      dependentSchemas:{stride:{required:['clip','play'],properties:{play:{const:'loop'}}}}}
  }
};

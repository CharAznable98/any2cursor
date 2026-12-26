// Generate the portable JSON Schema from the same event and parameter catalog as the editor.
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
    recognition:object({
      ...Object.fromEntries(Object.entries(settings).map(([k,[,,min,max]])=>[k,number(min,max)])),
      orbit:ref('orbit'),orbitCooldownMs:number(0,3600000)
    }),
    initialState:ref('label'),
    rules:array(ref('rule'),0,64),
    cursor:{type:'string',maxLength:48,pattern:'^[a-z][a-z0-9.-]*$'}
  },['title','model','position','events']),
  $defs:{
    name:named(96),label:named(64),ratio:number(0,1,'number'),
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
      stride:group({length:number(.05,20,'number'),minRate:number(.1,1,'number'),maxRate:number(1,4,'number')}),
      priority:number(0,100),cooldownMs:number(0,3600000),setState:ref('label')
    },['id','when']),anyOf:[{required:['clip']},{required:['setState']}],
      dependentSchemas:{stride:{required:['clip','play'],properties:{play:{const:'loop'}}}}}
  }
};

import assert from 'node:assert/strict';
import test from 'node:test';
import Ajv from 'ajv/dist/2020.js';
import {schema} from './schema.mjs';
import {checkWork} from './contract.mjs';
import {compileScript} from './script.mjs';
import {createPlayer} from './behavior.mjs';
import {manifestBytes,parseManifest,serializeManifest} from './manifest.mjs';

const validate=new Ajv().compile(schema);
const rest={title:'漂浮',model:'model.glb',position:{mode:'attach'},events:{idle:'a'}};
const rule=(when,extra={})=>({id:'rule',when,clip:'b',...extra});
const check=delta=>checkWork({...rest,...delta},['a','b'],validate);
const event={event:'leftDown'};
const always={state:'默认'};
const tiny={metric:'speed',op:'>',value:5};
const bytes=text=>new TextEncoder().encode(text);
test('manifest is UTF-8, rejects repeated escaped keys and distinguishes distinct nested scopes',()=>{
  const example={a:{id:2,script:'"x": {}'},b:{id:1},c:['{}',']',[{id:2}]]};
  assert.deepEqual(parseManifest(bytes(serializeManifest(example))),example);
  assert.throws(()=>parseManifest(bytes('{"a":{"id":0,"\\u0069d":1}}')),{code:'SCHEMA'});
  assert.throws(()=>parseManifest(bytes('{"events":{},"events":{}}')),{code:'SCHEMA'});
  for(const text of ['null','[]','false','{unclosed','{"bad":0,}'])assert.throws(()=>parseManifest(bytes(text)),{code:'SCHEMA'});
  assert.throws(()=>parseManifest(new Uint8Array([0xc1,0xfe])),{code:'SCHEMA'});
  assert.throws(()=>parseManifest(bytes('{"nested":'+'['.repeat(33)+'0'+']'.repeat(33)+'}')),{code:'LIMIT'});
});
test('byte budget is symmetric and a large valid document uses compact formatting',()=>{
  const work={x:'a'.repeat(manifestBytes-8)};
  assert.equal(bytes(serializeManifest(work)).byteLength,manifestBytes);
  assert.deepEqual(parseManifest(bytes(serializeManifest(work))),work);
  assert.throws(()=>parseManifest(new Uint8Array(manifestBytes+1)),{code:'LIMIT'});
  assert.throws(()=>serializeManifest({x:'字'.repeat(24000)}),{code:'LIMIT'});
});
for(const [id,delta,code,path] of [
  ['bad clip',{rules:[rule(event,{clip:'missing'})]},'CLIP','/rules/0/clip'],
  ['disabled bad clip',{rules:[rule(event,{clip:'missing',enabled:false})]},'CLIP'],
  ['reserved event name',{rules:[rule(event,{id:'scroll'})]},'RULE','/rules/0/id'],
  ['duplicate rule name',{rules:[rule(event),rule(tiny)]},'RULE','/rules/1/id'],
  ['no response',{rules:[{id:'empty',when:event}]},'SCHEMA'],
  ['multiple conditions without a group',{rules:[rule({...event,...always})]},'SCHEMA'],
  ['invalid timing',{recognition:{doubleClickMs:0}},'SCHEMA'],
  ['reversed distance',{rules:[rule({orbit:{minRadius:2,maxRadius:2}})]},'RULE','/rules/0/when/orbit/maxRadius'],
  ['unbounded distance',{recognition:{orbit:{maxRadius:62}}},'RULE'],
  ['invalid gap',{recognition:{orbit:{maxGapMs:400,withinMs:300}}},'RULE'],
  ['unknown input',{rules:[rule({event:'onCat'})]},'SCHEMA'],
  ['unknown metric',{rules:[rule({...tiny,metric:'osTime'})]},'SCHEMA'],
  ['empty steps',{rules:[rule({sequence:{steps:[],withinMs:2000}})]},'SCHEMA'],
  ['count of one',{rules:[rule({count:{when:event,times:1,withinMs:200}})]},'SCHEMA'],
  ['state-only loop',{rules:[{id:'x',setState:'on',play:'loop',when:always}]},'RULE'],
  ['momentary loop',{rules:[rule({all:[event,tiny]},{play:'loop'})]},'RULE'],
  ['hold over pulse',{rules:[rule({hold:{when:event,ms:50}})]},'RULE'],
  ['hold over event script',{rules:[rule({hold:{when:{script:'event("leftDown") && speed > 3'},ms:50}})]},'RULE'],
  ['invalid script even if disabled',{rules:[rule({script:'window.document'},{enabled:false})]},'RULE','/rules/0/when/script'],
  ['priority out of range',{rules:[rule(tiny,{priority:120})]},'SCHEMA'],
  ['negative cooldown',{rules:[rule(tiny,{cooldownMs:-1})]},'SCHEMA'],
  ['state cannot be blank',{rules:[rule(tiny,{setState:'  '})]},'SCHEMA'],
  ['too many rules',{rules:Array.from({length:65},(_,i)=>rule(event,{id:String(i)}))},'SCHEMA']
])test('reject '+id,()=>assert.throws(()=>check(delta),path?{code,path}:{code}));
test('bounds recursion and total rule complexity before evaluating scripts',()=>{
  const nested=n=>Array.from({length:n}).reduce(when=>({not:when}),tiny);
  check({rules:[rule(nested(8))]});
  for(const n of [9,80,8000])assert.throws(()=>check({rules:[rule(nested(n))]}),{code:'RULE'});
  const rules=Array.from({length:20},(_,i)=>rule({all:Array(16).fill(tiny)},{id:String(i)}));
  assert.throws(()=>check({rules}),{code:'RULE'});
  const many=Array.from({length:17},(_,i)=>rule({orbit:{degrees:140+i}},{id:String(i)}));
  assert.throws(()=>check({rules:many}),{code:'RULE'});
});
const frame={state:'平静',held:new Map([['left',0]]),events:new Set(['motion']),
  metrics:{speed:1200,dx:40,dy:3,x:12,y:-8}};
test('typed expression rules read only the declared metrics, button, state and signal',()=>{
  const used=[];
  const script=compileScript('const dx2 = abs(dx) > abs(dy); return dx2 && pressed("left") && event("motion") && inState("平静") && speed > 900;',
    (what,key)=>used.push(what+':'+key));
  assert.ok(script(frame));
  assert.deepEqual(used,['metric:dx','metric:dy','pressed:left','event:motion','inState:平静','metric:speed']);
  assert.ok(!script({...frame,held:new Map()}));
  assert.ok(script.pulseOnly);
  assert.ok(compileScript('const r = hypot(3, 4); clamp(r, 0, 3) == 3 && max(r, 4) == 5 && min(r, 1) == 1')(frame));
  assert.ok(compileScript('!(speed === 0) ? sqrt(25) === 5 : false')(frame));
});
test('script guards collapse undefined and non-finite results to no match',()=>{
  for(const source of ['1/0 > 3','sqrt(-5) < 20','speed/distance > 0','distance != 1','!(direction > 4)','speed%0 === 0'])
    assert.equal(compileScript(source)(frame),false,source);
});
test('scripts reject unsupported syntax, host access, invalid result types and excessive cost',()=>{
  for(const source of [
    '','{}','true; false','while (true) {}','fetch("https://example.invalid/")','globalThis','x.constructor',
    'event["prototype"]','this','eval("1")','import("fs")','window.location','(()=>true)()','speed = 1',
    'const speed=5; return true;','const event=true;return event;','return;','return 4;','x && true','!1',
    'const a=1; const b=2; a+b','event("unknown")','pressed("side")','event(x)','abs(x,y)>0',
    'let s=true;return s;','new RegExp("x")','/test/','1n','1e900>1','true ? 1 : false',
    'true'.padEnd(1025),'!'.repeat(19)+'true',Array.from({length:13},(_,i)=>'const v'+i+'=1;').join('')+'true'
  ])assert.throws(()=>compileScript(source),undefined,source);
});
test('scripts share the real observer and response pipeline including held keys and default orbit',()=>{
  const work=check({rules:[rule({script:'return event("motion") && pressed("middle") && speed >= 900 && orbitDegrees === 0;'},{setState:'动'})]});
  const p=createPlayer(work,new Map([['a',900],['b',700]]));
  assert.equal(p.usesOrbit(),true);
  p.input('middleDown',0);
  p.input('motion',10,{point:{x:4,y:7}});
  p.input('motion',20,{point:{x:14,y:7}});
  assert.equal(p.tick(20).clip,'b');
  assert.equal(p.inspect().state,'动');
  p.input('middleUp',21);
  p.input('motion',22,{point:{x:30,y:7}});
  assert.equal(p.tick(22).startedMs,20);
});
test('authors can label their own clips without changing playback identifiers',()=>{
  const manifest=check({clipLabels:{a:'漂浮',b:'发光'}});
  assert.equal(manifest.events.idle,'a');
  assert.equal(manifest.clipLabels.a,'漂浮');
  assert.deepEqual(check({}).events,{idle:'a'});
  assert.throws(()=>check({clipLabels:{missing:'某动作'}}),{code:'CLIP'});
  for(const clipLabels of [{a:''},{a:'  '},{a:'x'.repeat(65)},{a:42},['oops']])
    assert.throws(()=>check({clipLabels}),{code:'SCHEMA'});
});

test('region shape, extent, bounds and extraneous properties are validated before use',()=>{
  const region={shape:'ellipse',x:.5,y:0,width:.001,height:2};
  const valid=r=>check({rules:[rule({region:r})]});
  assert.doesNotThrow(()=>valid(region));
  for(const edit of [{shape:'circle'},{x:-.1},{y:1.1},{width:0},{height:2.1},{width:'.4'},{height:null},{name:'wrong'}])
    assert.throws(()=>valid({...region,...edit}),{code:'SCHEMA'});
  const {width,...partial}=region;
  assert.throws(()=>valid(partial),{code:'SCHEMA'});
});

test('adaptive clearance and stride have explicit bounds and only alter opted-in follow loops',()=>{
  const position={mode:'follow',speed:600,distance:62};
  const stride={length:1.75,minRate:.75,maxRate:1.35};
  const running=rule({event:'chasing'},{play:'loop',stride});
  assert.deepEqual(check({position}).position,position);
  for(const clearance of [{ratio:0,margin:0},{ratio:.8,margin:32}]){
    const result=check({position:{...position,clearance},rules:[running]});
    assert.deepEqual(result.position.clearance,clearance);
    assert.deepEqual(result.rules[0].stride,stride);
  }
  for(const clearance of [{ratio:.5},{ratio:.81,margin:1},{ratio:-.01,margin:2},{ratio:.3,margin:32.1},
    {ratio:.5,margin:1.5},{ratio:.5,margin:-1}]){
    assert.throws(()=>check({position:{...position,clearance}}),{code:'SCHEMA'});
  }
  assert.throws(()=>check({position:{mode:'attach',clearance:{ratio:.5,margin:5}}}),{code:'SCHEMA'});
  for(const extra of [{play:'once'},{play:undefined},{stride:{...stride,length:0}},
     {stride:{...stride,minRate:1.1}},{stride:{...stride,maxRate:4.1}},{stride:{length:1}}]){
    assert.throws(()=>check({position,rules:[{...running,...extra}]}),{code:'SCHEMA'});
  }
});

test('clip behavior and gait options are optional and scoped to a named animation',()=>{
  const hit={hint:'摸头',bones:['Upper.A'],interrupt:'chase',
    sound:{notes:[300,450],wave:'triangle',gain:.6,noteMs:50,delayMs:140}};
  const good=check({clipOptions:{a:hit}});
  assert.deepEqual(good.clipOptions.a,hit);
  assert.throws(()=>check({clipOptions:{missing:hit}}),{code:'CLIP'});
  for(const item of [{},{bones:[]},{bones:['x','x']},{bones:Array.from({length:17},(_,i)=>String(i))},
    {interrupt:'never'},{hint:' '},{sound:{notes:[440],noteMs:70,url:'local'}},
    ...[{wave:'custom'},{gain:2},{noteMs:0},{delayMs:-1},{delayMs:2001},{notes:[]},{notes:[440.2]},
      {notes:[54]},{notes:[2401]},{notes:Array(9).fill(440)}].map(s=>({sound:{...hit.sound,...s}}))])
    assert.throws(()=>check({clipOptions:{a:item}}),{code:'SCHEMA'});
  const stride=walk=>({rules:[rule({event:'chasing'},{play:'loop',stride:{length:1.5,minRate:.5,maxRate:2,walk}})]});
  const walk={clip:'a',walkAt:1,runAt:1.3,length:.8};
  check(stride(walk));
  for(const patch of [{clip:'b'},{walkAt:1.3},{runAt:.9}])
    assert.throws(()=>check(stride({...walk,...patch})),{code:'RULE'});
  assert.throws(()=>check(stride({...walk,clip:'unknown'})),{code:'CLIP'});
  for(const patch of [{length:-1},{walkAt:0},{runAt:21}])
    assert.throws(()=>check(stride({...walk,...patch})),{code:'SCHEMA'});
});

test('author-selected companion actions preserve unrelated mappings, settings and the source',async()=>{
  const {withCompanionActions,newWork}=await import('./author.mjs');
  const source=newWork('伙伴',['a','b']);
  source.events.rightDown='a';
  source.clipOptions={b:{hint:'轻触',interrupt:'move'}};
  const before=structuredClone(source);
  const mapped=withCompanionActions(source,{run:'a',walk:'b',touch:'b',wave:'a',rest:'a'});
  assert.deepEqual(source,before);
  assert.doesNotThrow(()=>checkWork(mapped,['a','b'],validate));
  assert.equal(mapped.events.rightDown,'a');
  assert.equal(mapped.events.middleDown,'a');
  assert.equal(mapped.rules[0].stride.walk.clip,'b');
  assert.equal(mapped.rules[1].holdPosition,true);
  assert.deepEqual(mapped.clipOptions.b,source.clipOptions.b);
  assert.equal(mapped.clipOptions.a.interrupt,'input');
  assert.equal(withCompanionActions(source,{wave:'b'}).rules,undefined);
  for(const actions of [{},{walk:'a'},{walk:'a',run:'a'},{rest:'a',restMs:6500}])
    assert.throws(()=>withCompanionActions(source,actions));
  assert.throws(()=>withCompanionActions(mapped,{run:'b'}));
  assert.throws(()=>withCompanionActions(rest,{run:'a'}));
});

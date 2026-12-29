// Exercise the CLI as an external author would. Work-specific expectations
// belong here, never in the desktop player or the source-only distribution.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,mkdirSync,readFileSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {resolve,join} from 'node:path';
import works from '../../examples/works.json' with {type:'json'};

const dir=mkdtempSync(join(tmpdir(),'any2cursor-works-'));
const exe=name=>resolve(process.env.CARGO_TARGET_DIR||'target','debug/examples',name+(process.platform==='win32'?'.exe':''));
const run=(name,args,input)=>execFileSync(exe(name),args,{encoding:'utf8',input,maxBuffer:32<<20,stdio:['pipe','pipe','pipe']});
const remap=(src,lookup)=>Object.fromEntries(Object.entries(src).map(([k,v])=>[lookup.get(k),v]));

// Change every animation and node name and reorder the clips. Rewrite only
// typed references; a preset called "idle" is independent of a clip named idle.
function variant(src,out){
  mkdirSync(out);
  const bytes=readFileSync(join(src,'model.glb')),end=20+bytes.readUInt32LE(12);
  const model=JSON.parse(bytes.subarray(20,end));
  const rename=(items,prefix)=>new Map(items.map((item,i)=>[item.name,item.name=prefix+i]));
  const clips=rename(model.animations,'animation_'),nodes=rename(model.nodes,'node_');
  model.animations.reverse();
  const text=Buffer.from(JSON.stringify(model)),padded=Buffer.alloc((text.length+3)&~3,32);
  text.copy(padded);
  const data=Buffer.concat([bytes.subarray(0,20),padded,bytes.subarray(end)]);
  data.writeUInt32LE(data.length,8);
  data.writeUInt32LE(padded.length,12);
  writeFileSync(join(out,'model.glb'),data);
  const w=JSON.parse(readFileSync(join(src,'manifest.json')));
  w.title='Unnamed';
  for(const key of Object.keys(w.events))w.events[key]=clips.get(w.events[key]);
  w.clipOptions=remap(w.clipOptions,clips);
  if(w.motion.clips)w.motion.clips=remap(w.motion.clips,clips);
  delete w.clipLabels;
  const visit=o=>{
    if(!o||typeof o!=='object')return;
    for(const [k,v] of Object.entries(o)){
      if(['clip','playing','finished'].includes(k))o[k]=clips.get(v);
      else if(['choices','cancelClips','clips','from','to'].includes(k)&&Array.isArray(v))o[k]=v.map(id=>clips.get(id));
      else if(['bones','nodes'].includes(k))o[k]=v.map(id=>nodes.get(id));
      else if(k==='node')o[k]=nodes.get(v);
      else visit(v);
    }
  };
  visit(w);
  writeFileSync(join(out,'manifest.json'),JSON.stringify(w));
  return new Map(Array.from(clips,([name,id])=>[id,name]));
}

const start={t:0,x:1100,y:1000};
const input=(t,kind,value)=>({t,events:[{kind,value}]});
const click=(t,key)=>[input(t,key+'Down'),input(t+50,key+'Up')];
function* paths(nunu){
  yield [start,...click(100,'left'),...click(1100,'right'),...click(2100,'middle'),{t:3500}];
  yield [start,...Array.from({length:155},(_,i)=>({t:300+i*16,x:1100-i*3})),{t:3900}];
  if(nunu){
    yield [start,{t:7000},...click(7050,'right'),{t:8200,x:1162}];
    yield [start,{t:200,x:1162,y:1025},...click(400,'left'),{t:1700}];
    yield [start,{t:200,x:1162,y:980},...click(400,'left'),{t:1700}];
    yield [start,{t:350,x:3200},{t:3100}];
    yield [start,{t:7700},{t:7800,x:1162},{t:9000}];
    yield [start,...Array.from({length:94},(_,i)=>{
      const angle=4.5*Math.PI*i/93;
      return {t:300+i*17,x:1162+45*Math.cos(angle),y:1000+45*Math.sin(angle)};
    }),{t:2400}];
    yield [start,{t:350,x:1150},{t:367,x:1170},{t:384,x:1150},{t:900}];
    yield [start,{t:26500},{t:26600,x:1105},{t:27200}];
  }else{
    yield [{...start,...input(0,'volumeInit',.6)},input(400,'busy',1),input(1700,'volume',.05),
      input(2020,'volume',.72),input(2270,'volume',1),input(3950,'busy',0),input(4050,'wheelWinX',120),{t:4550}];
    yield [start,input(300,'leftDown'),{t:450,x:1500},input(900,'leftUp'),{t:1300}];
    for(const [amp,hz] of [[35,3],[100,4]])yield [start,...Array.from({length:108},(_,i)=>({
      t:(i+1)*1000/60,x:1100+Math.round(amp*Math.sin((i+1)*Math.PI*hz/30))
    }))];
    yield [start,{t:85500},{t:85600,x:1105},{t:86400}];
    yield [start,{t:9400,events:[{kind:'typing'}]},{t:27000}];
  }
}

function replay(path,trace,rename=new Map(),options=[]){
  const input=trace.map(row=>JSON.stringify(row)).join('\n')+'\n';
  const raw=run('replay',['--json',path,'-',...options],input);
  return raw.trim().split('\n').map(line=>JSON.parse(line,(key,value)=>rename.get(value)??value));
}
function test(zip,name){
  const src=resolve('../examples',name),copy=join(dir,name),packed=join(dir,zip);
  const reverse=variant(src,copy);
  run('work',['pack',copy,packed]);
  for(const path of [src,packed]){
    run('work',['check',path,'--strict']);
    const report=JSON.parse(run('work',['inspect',path,'--size','96']));
    assert.equal(report.clips.length,reverse.size);
    assert.deepEqual(report.warnings,[]);
  }
  const nunu=name==='nunu-desktop';
  let frames=0;
  const seen=new Set();
  const compare=(trace,extra=[])=>{
    const args=['--all',...extra];
    const a=replay(src,trace,undefined,args),b=replay(packed,trace,reverse,args);
    assert.equal(a.length,b.length);
    for(let i=0;i<a.length;i++){
      const {clip,base,layers}=a[i];
      seen.add(clip).add(base);
      for(const layer of layers)seen.add(layer.clip);
      assert.deepEqual(a[i],b[i],name+' at '+a[i].t+' ms');
    }
    frames+=a.length;
  };
  for(const trace of paths(nunu))compare(trace);
  if(nunu){
    const rows=replay(src,[start,{t:7000,expect:{clip:'polish',state:'擦币'}},
      {...input(7050,'rightDown'),expect:{clip:'punchRight',state:'平静'}}]);
    assert.ok(rows.at(-1).decisions.some(e=>e.selected.includes('收好布币')&&e.selected.includes('rightDown')));
  }else{
    compare([start,{t:13500}],['--seed','9']);
    // A native packet and a JSON timestamp can round differently by one ULP.
    const precise=216.66666666666666;
    const stamped=replay(src,[start,{t:precise,events:['typing 1100 1000 0 1 '+precise]}]).at(-1);
    assert.ok(stamped.decisions.some(e=>e.signals.includes('typing')));
    // A press before a synthetic pointer move retains its actual timestamp and
    // owns the held button during the move. An explicit move must not double it.
    const early={kind:'leftDown',t:6,x:start.x};
    const batched=replay(src,[start,{t:16,x:1130,events:[early]}]).at(-1);
    const explicit=replay(src,[start,{t:16,x:1130,events:[early,{kind:'motion'}]}]).at(-1);
    assert.deepEqual(batched,explicit);
    assert.equal(batched.decisions.find(e=>e.signals.includes('leftDown')).at,6);
    assert.equal(batched.decisions.find(e=>e.signals.includes('motion')).buttons,1);
    assert.throws(()=>replay(src,[{...start,events:[{...early,t:-1}]}]),e=>e.status!==0);
    replay(src,[start,{t:300,prop:true,expect:{prop:{held:false}}},
      {t:1200,prop:false,expect:{prop:null}}]);
    const rows=replay(src,[{...start,...input(0,'volumeInit',.5),expect:{sound:false}},
      {...input(500,'busy',1),expect:{clip:'loading'}},
      {...input(1700,'volume',.05),expect:{clip:'meow',sound:true}},
      {...input(2020,'volume',.72),expect:{clip:'meow',sound:false}},
      {...input(2270,'volume',1),expect:{clip:'meow',sound:true}}]);
    assert.ok(rows.at(-1).wav>44);
  }
  assert.throws(()=>replay(src,[{...start,expect:{clip:'unavailable'}}]),e=>e.status!==0&&e.stderr.includes('/clip'));
  assert.deepEqual([...reverse.values()].filter(c=>!seen.has(c)),[],name+' unreachable animations');
  console.log(name+': '+seen.size+' animations, '+frames+' frames unchanged after renaming and repacking.');
}
try{
  for(const [zip,name] of Object.entries(works))test(zip,name);
}finally{rmSync(dir,{recursive:true,force:true});}

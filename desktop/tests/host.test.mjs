import {test} from 'node:test';
import assert from 'node:assert/strict';
import {stat} from 'node:fs/promises';
import {appLimit,enforceBudget,webFiles} from '../build/budget.mjs';
import {createHost} from '../src/host.mjs';
import {work,clips} from './fixture.mjs';
import {defaults} from '../src/preferences.mjs';

test('the whole application budget uses decimal bytes, separately from work limits',async()=>{
  assert.equal(appLimit,5_000_000);
  assert.doesNotThrow(()=>enforceBudget('ZIP',5_000_000));
  for(const n of [5_000_001,5*1024*1024,0,-1,Infinity,NaN,1.5]){
    assert.throws(()=>enforceBudget('app',n),/5000000/);
  }
  const sizes=await Promise.all(webFiles.map(async name=>(await stat('out/app/'+name)).size));
  enforceBudget('web assets',sizes.reduce((a,b)=>a+b,0));
});

function scene(){
  let played=[],rates=[],renders=[],bounds=[],angles=[],destroyed=0;
  const stage={style:{}};
  const host=createHost({stage,send:text=>bounds.push(text)});
  const figure={
    play:(...args)=>played.push(args),setRate:r=>rates.push(r),
    render:t=>renders.push(t),orient:a=>angles.push(a),fps:()=>{},
    destroy:()=>destroyed++
  };
  const screens=JSON.stringify([{id:1,x:0,y:0,width:2000,height:1200,scale:1}]);
  const modified=structuredClone(work);
  modified.position.clearance={ratio:.54,margin:6};
  modified.rules[0].stride={length:1.75,minRate:.75,maxRate:1.35};
  const use=(size=96)=>host.use(figure,{work:modified,durations:clips,prefs:{...defaults,size}});
  host.screens(screens);use();
  return {host,played,rates,renders,bounds,angles,screens,use,stage,destroyed:()=>destroyed};
}

test('the native view clock varies rate without replay and rebases size in place',()=>{
  const {host,played,rates,renders,bounds,angles,screens,use,destroyed}=scene();
  const tick=(x,at)=>host.tick(x+' 600\nmotion '+x+' 600 0 0 '+at,at);
  tick(1250,1000);
  assert.deepEqual(played[0],['idle',true,0,0]);
  for(let i=1;i<=60;i++)tick(1250+2*i,1000+1000*i/60);
  assert.equal(rates.at(-1),.75);
  host.screens(screens);
  for(let i=1;i<=60;i++)tick(1370+10*i,2000+1000*i/60);
  assert.equal(rates.at(-1),1.35);
  assert.deepEqual(played.map(([clip])=>clip),['idle','follow']);
  assert.equal(renders.length,121);
  assert.ok(angles.at(-1)>0);
  use(192);
  host.tick('1500 600\n',3050);
  assert.equal(bounds.at(-1),'bounds 1232 442 316 316');
  assert.equal(played.at(-1)[0],'idle');
  assert.equal(destroyed(),0);
  host.stop();host.stop();
  assert.equal(destroyed(),1);
  host.tick('1500 600\n',3200);
  assert.equal(renders.length,122);
});

test('native event batches preserve edge ordering and clear motion on resume',()=>{
  const {host,played,renders,bounds}=scene();
  host.tick('1200 540\n',0);
  host.tick('1200 540\nrightDown 1200 540 2 0 200\nrightUp 1200 540 0 0 201',16);
  assert.equal(played.at(-1)[0],'wave');
  assert.equal(bounds.length,1);
  host.rebase();
  host.tick('1200 540\n',10000);
  assert.equal(played.at(-1)[0],'idle');
  assert.equal(played.at(-1)[3],0);
  assert.equal(bounds.length,2);
  assert.deepEqual(renders,[0,16,10000]);
});

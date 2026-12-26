import {test} from 'node:test';
import assert from 'node:assert/strict';
import {nextDeadline,positionRate} from '../src/cadence.mjs';

test('animation preferences do not halve the position update rate of a moving window',()=>{
  assert.equal(positionRate('fixed',30),30);
  for(const mode of ['follow','attach']){
    for(const fps of [30,60])assert.equal(positionRate(mode,fps),60);
  }
});

test('display refresh and timer rounding do not accumulate missed frames',()=>{
  for(const hz of [60,75,90,120,144,165])for(const fps of [20,30,60]){
    let due=-Infinity,count=0;
    for(let i=0;i<5*hz;i++){
      const now=i*1000/hz;
      if(now>=due-1.4){due=nextDeadline(due,now,fps);count++;}
    }
    assert.equal(count,5*fps,hz+' Hz / '+fps+' fps');
  }
});
test('a long suspension discards the backlog',()=>{
  const due=nextDeadline(50,10000,60);
  assert.equal(due,10000+1000/60);
  assert.equal(nextDeadline(due,due+4,60),due+1000/60);
});

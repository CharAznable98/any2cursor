// Distribution entry for a native host or another editor. No GL renderer or decoder required.
import validate from './dist/validate.cjs';
import {events,signals,metrics} from './events.mjs';
import {checkWork,requireRule} from './work.mjs';
import {createPlayer as newPlayer} from './behavior.mjs';
import {makeSession} from './desktop.mjs';
import {serializeManifest} from './manifest.mjs';
export {windowsPoint,macPoint,initialPoint} from './desktop.mjs';
export {parseManifest,serializeManifest} from './manifest.mjs';
export {step,followDistance} from './behavior.mjs';

export const eventNames=Object.freeze([...events]);
export const signalNames=Object.freeze(Object.keys(signals));
export const metricNames=Object.freeze(Object.keys(metrics));
export function bindWork(source,names){
  const work=checkWork(source,names,validate);
  serializeManifest(work);
  return structuredClone(work);
}
function prepare(source,durations,startMs){
  requireRule(Number.isFinite(startMs),'INPUT','/startMs','启动时间必须为单调时钟毫秒数。');
  const clips=new Map(durations);
  requireRule(clips.size>0&&clips.size<=64,'CLIP','/clips','请提供模型里的 1–64 段动画。');
  for(const [id,ms] of clips){
    requireRule(typeof id==='string'&&id.trim().length&&Number.isFinite(ms)&&ms>0&&ms<=30000,
      'CLIP','/clips','请检查动画名称和毫秒时长。');
  }
  const work=bindWork(source,[...clips.keys()]);
  for(const [name,option] of Object.entries(work.motion?.clips??{})){
    const end=clips.get(name), sync=option.strideSync;
    requireRule(!(option.holdAtMs>=end),'CLIP','/motion/clips/'+name,'按住时间点应在片段结束前。');
    requireRule(!sync||Math.max(sync.periodMs,sync.untilMs??0)<=end+.001,
      'CLIP','/motion/clips/'+name,'步伐周期和同步时间不能超过片段时长。');
  }
  return {player:newPlayer(work,clips,startMs),position:work.position};
}
export function createPlayer(source,durations,startMs=0){
  return prepare(source,durations,startMs).player;
}
export function createSession(source,durations,display,radius,startMs=0,origin){
  const {player,position}=prepare(source,durations,startMs);
  return makeSession(player,position,display,radius,startMs,origin);
}

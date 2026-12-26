import {AnimationClip,AnimationMixer,LoopOnce,LoopRepeat} from 'three';

// Desktop and editor share the same clock and blending rules. Three's
// fadeOut starts at full weight, even if a fade-in was only half complete.
// Instead, start each transition at the weights of the last displayed pose.
export function createAnimator(root,clips,names){
  const mixer=new AnimationMixer(root);
  const actions=new Map(clips.map((clip,i)=>[names[i],mixer.clipAction(clip)]));
  const layers=new Map(),repeats=new Map();
  // Restarting an in-flight one-shot on the same Three action rewinds the
  // displayed pose. A second playhead can blend the old strike into the
  // new one. Share immutable keyframe tracks and bound the pool per clip.
  function replay(original){
    let spare=repeats.get(original);
    if(!spare){
      const clip=original.getClip();
      spare=mixer.clipAction(new AnimationClip(clip.name,clip.duration,clip.tracks,clip.blendMode));
      repeats.set(original,spare);
    }
    return layers.has(spare)&&spare.weight>original.weight?original:spare;
  }
  let target,duration=0,progress=0;
  function stop(){
    mixer.stopAllAction();
    layers.clear();
    target=null;
    duration=0;
  }
  function update(seconds){
    if(duration){
      progress=Math.min(1,progress+seconds/duration);
      const t=progress*progress*(3-2*progress);
      for(const [action,from] of layers){
        if(action!==target&&progress===1){
          action.stop();
          layers.delete(action);
        }else action.setEffectiveWeight(from*(1-t)+(action===target?t:0));
      }
      if(progress===1)duration=0;
    }
    mixer.update(seconds);
  }
  function play(name,loop=true,elapsedMs=0,blend=.11){
    let action=actions.get(name);
    if(!action)throw new Error('找不到动画片段。');
    const length=action.getClip().duration;
    if(!blend||(loop&&action===target))stop();
    if(!loop&&(layers.has(action)||layers.has(repeats.get(action)))){
      if(layers.has(action))action=replay(action);
      blend=Math.min(.065,blend);
    }
    // Resuming a still-visible walk must pick up its planted foot. Explicit
    // seeks, fresh plays and one-shots use the host's elapsed time.
    const resume=layers.has(action)&&loop&&action.loop===LoopRepeat;
    for(const a of layers.keys()){
      if(a!==action&&a.weight<.0001){a.stop();layers.delete(a);}
      else layers.set(a,a.weight);
    }
    if(!resume){
      action.reset().setLoop(loop?LoopRepeat:LoopOnce,loop?Infinity:1);
      action.clampWhenFinished=!loop;
      action.time=loop?(elapsedMs/1000)%length:Math.min(elapsedMs/1000,length);
    }
    duration=layers.size?Math.min(blend,length/2):0;
    progress=0;
    target=action;
    action.setEffectiveTimeScale(1);
    layers.set(action,duration?(layers.get(action)??0):1);
    action.setEffectiveWeight(layers.get(action)).play();
    update(0);
    return length*1000;
  }
  function setRate(rate=1){
    if(target?.loop===LoopRepeat)target.setEffectiveTimeScale(rate);
  }
  return {play,update,stop,setRate};
}

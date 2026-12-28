import {AnimationClip,AnimationMixer,LoopOnce,LoopRepeat} from 'three';

// Desktop and model viewer share the same clock and blending rules. Three's
// fadeOut starts at full weight, even if a fade-in was only half complete.
// Instead, start each transition at the weights of the last displayed pose.
export function createAnimator(root,clips,names){
  const mixer=new AnimationMixer(root);
  const actions=new Map(clips.map((clip,i)=>[names[i],mixer.clipAction(clip)]));
  const layers=new Map(),repeats=new Map();
  const pose=createPoseLayer(root,clips,names);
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
    pose.clear();
    mixer.stopAllAction();
    layers.clear();
    target=null;
    duration=0;
  }
  function update(seconds){
    pose.restore();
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
    pose.restore();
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
  function apply(playback,now){
    const base=playback.underlay??playback;
    if(base.phase!==undefined&&target){
      // Seek from the integrated distance even if the renderer skipped a
      // frame. Sample both feet at the same phase during a gait change.
      target.time=base.phase*target.getClip().duration;
      const other=actions.get(base.partner);
      if(other&&base.partnerWeight!==undefined){
        // Treat the pair as a single crossfade layer. The distance clock
        // uses the same weighted cycle length as the feet shown here.
        const weight=target.weight+(layers.has(other)?other.weight:0);
        if(base.partnerWeight>0){
          if(!layers.has(other)){
            other.reset().setLoop(LoopRepeat,Infinity).play();
            layers.set(other,0);
          }
          other.time=base.phase*other.getClip().duration;
          other.setEffectiveWeight(weight*base.partnerWeight);
        }else if(layers.has(other)){
          other.stop();layers.delete(other);
        }
        target.setEffectiveWeight(weight*(1-base.partnerWeight));
      }else if(other&&layers.has(other))other.time=base.phase*other.getClip().duration;
      mixer.update(0);
    }
    pose.sample(playback,now);
  }
  return {play,update,stop,setRate,apply};
}

// A normal Three mixer blends *all* of each clip's bound properties. A
// second full-strength action would average the waving arm with the stride.
// Sample only the selected joint subtrees, after the locomotion blend.
function createPoseLayer(root,clips,names){
  const joints=new Map(),tracks=new Map(),channels=new Map();
  root.traverse(node=>{
    if(node.isBone)joints.set(node.name,node);
  });
  // Keep a scratch pose per affected property. Cache the mask once per
  // clip, so a long gesture allocates no vectors or quaternions mid-frame.
  const visible=new Set(),outgoing=new Set();
  let previous=null,changedAt=0,applied=false;
  function restore(){
    // Three does not rewrite constant tracks each frame. Always put back
    // the unmasked value before sampling, interrupting or stopping a clip.
    if(!applied)return;
    for(const c of visible)c.property.copy(c.base);
    applied=false;
  }
  function clear(){
    restore();visible.clear();outgoing.clear();previous=null;tracks.clear();
  }
  function compile(layer){
    const {clip,bones}=layer;
    const items=[];
    for(const track of clips[names.indexOf(clip)].tracks){
      const split=track.name.lastIndexOf('.');
      const node=joints.get(track.name.slice(0,split));
      const key=track.name.slice(split+1);
      if(!node||!['quaternion','position','scale'].includes(key))continue;
      let selected=false;
      for(let n=node;n&&!selected;n=n.parent)selected=n.isBone&&bones.includes(n.userData.name??n.name);
      if(!selected)continue;
      const p=node[key];
      if(!channels.has(p))channels.set(p,{property:p,base:p.clone(),from:p.clone(),shown:p.clone(),next:p.clone()});
      items.push({channel:channels.get(p),read:track.createInterpolant()});
    }
    const cached={bones,items};
    tracks.set(clip,cached);
    return cached;
  }
  function mix(c,weight,value){
    const p=c.property;
    c.base.copy(p);
    if(outgoing.has(c))p.copy(c.from);
    if(p.isQuaternion)p.slerp(value??c.base,weight);
    else p.lerp(value??c.base,weight);
    c.shown.copy(p);visible.add(c);
  }
  function sample(play,now){
    restore();
    const layer=play.underlay?play:null;
    if(!layer&&!previous&&!visible.size)return;
    if(previous?.clip!==layer?.clip||previous?.startedMs!==layer?.startedMs){
      outgoing.clear();
      for(const c of visible){c.from.copy(c.shown);outgoing.add(c);}
      changedAt=layer?.startedMs??now;
      previous=layer;
    }
    const f=Math.min(1,Math.max(0,now-changedAt)/100),weight=f*f*(3-2*f);
    if(f===1)outgoing.clear();
    visible.clear();
    if(layer){
      const cached=tracks.get(layer.clip);
      const {items}=cached?.bones===layer.bones?cached:compile(layer);
      for(const {channel,read} of items)
        mix(channel,weight,channel.next.fromArray(read.evaluate((now-layer.startedMs)/1000)));
    }
    for(const c of outgoing)if(!visible.has(c))mix(c,weight);
    applied=visible.size>0;
  }
  return {restore,clear,sample};
}

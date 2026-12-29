import {AnimationClip,AnimationMixer,LoopOnce,LoopRepeat} from 'three';

// Desktop and model viewer share the same clock and blending rules. Three's
// fadeOut starts at full weight, even if a fade-in was only half complete.
// Instead, start each transition at the weights of the last displayed pose.
export function createAnimator(root,clips,names,motion={}){
  const mixer=new AnimationMixer(root);
  const actions=new Map(clips.map((clip,i)=>[names[i],mixer.clipAction(clip)]));
  const layers=new Map(),repeats=new Map();
  const overlays=Array.from({length:5},()=>createPoseLayer(root,clips,names,motion));
  function restore(){for(let i=overlays.length-1;i>=0;--i)overlays[i].restore();}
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
    restore();
    for(const layer of overlays)layer.clear();
    mixer.stopAllAction();
    layers.clear();
    target=null;
    duration=0;
  }
  function update(seconds){
    restore();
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
  function play(name,loop=true,elapsedMs=0,blend){
    restore();
    let action=actions.get(name);
    if(!action)throw new Error('找不到动画片段。');
    const length=action.getClip().duration;
    const repeated=!loop&&(layers.has(action)||layers.has(repeats.get(action)));
    const authored=motion.clips?.[name]?.blendMs??(repeated?motion.transition?.restartMs:motion.transition?.blendMs);
    blend??=authored===undefined ? .11 : authored/1000;
    if(!blend||(loop&&action===target)){mixer.stopAllAction();layers.clear();target=null;duration=0;}
    if(!loop&&(layers.has(action)||layers.has(repeats.get(action)))){
      if(layers.has(action))action=replay(action);
      if(authored===undefined)blend=Math.min(.065,blend);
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
    duration=layers.size?(authored===undefined?Math.min(blend,length/2):blend):0;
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
    restore();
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
    }else if(base.elapsedMs!==undefined&&target){
      const sec=base.elapsedMs/1000,duration=target.getClip().duration;
      target.time=base.loop?sec%duration:Math.min(sec,duration);
      mixer.update(0);
    }
    overlays[0].sample(playback.underlay?playback:null,now);
    for(let i=1;i<overlays.length;++i)overlays[i].sample(playback.layers?.[i-1]??null,now);
  }
  return {play,update,stop,setRate,apply};
}

// A normal Three mixer blends *all* of each clip's bound properties. A
// second full-strength action would average the waving arm with the stride.
// Sample only the selected joint subtrees, after the locomotion blend.
function createPoseLayer(root,clips,names,motion){
  const joints=new Map(),tracks=new Map(),channels=new Map();
  root.traverse(node=>{
    if(node.name)joints.set(node.name,node);
    joints.set(node.uuid,node);
  });
  // Keep a scratch pose per affected property. Cache the mask once per
  // clip, so a long gesture allocates no vectors or quaternions mid-frame.
  const visible=new Set(),outgoing=new Set();
  let previous=null,changedAt=0,span=0,applied=false;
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
  // Morph weights are mutable arrays, whereas TRS channels expose the
  // equivalent copy/interpolate operations on Three vectors and quaternions.
  function weights(values){
    return {values,
      clone(){return weights(values.slice());},
      copy(other){return this.fromArray(other.values);},
      fromArray(src){for(let i=0;i<values.length;++i)values[i]=src[i];return this;},
      lerp(other,t){for(let i=0;i<values.length;++i)values[i]+=(other.values[i]-values[i])*t;}
    };
  }
  function compile(layer){
    const {clip,bones,nodes}=layer;
    const items=[];
    for(const track of clips[names.indexOf(clip)].tracks){
      const split=track.name.lastIndexOf('.');
      const node=joints.get(track.name.slice(0,split));
      const key=track.name.slice(split+1);
      const morph=nodes&&key==='morphTargetInfluences';
      if(!node||!nodes&&!node.isBone||!morph&&!['quaternion','position','scale'].includes(key))continue;
      let selected=false;
      for(let n=node;n&&!selected;n=n.parent)selected=!!(nodes||n.isBone)&&(nodes??bones).includes(n.userData.name??n.name);
      if(!selected)continue;
      const p=node[key];
      if(!p)continue;
      if(!channels.has(p)){
        const property=morph?weights(p):p;
        channels.set(p,{property,base:property.clone(),from:property.clone(),shown:property.clone(),next:property.clone()});
      }
      items.push({channel:channels.get(p),read:track.createInterpolant()});
    }
    const cached={bones,nodes,items};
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
  function sample(layer,now){
    if(!layer&&!previous&&!visible.size)return;
    if(previous?.clip!==layer?.clip||previous?.startedMs!==layer?.startedMs){
      outgoing.clear();
      for(const c of visible){c.from.copy(c.shown);outgoing.add(c);}
      const cfg=motion.clips?.[layer?.clip??previous?.clip];
      span=cfg?.overlayMs??cfg?.blendMs??motion.transition?.overlayMs??100;
      changedAt=layer?.startedMs??now;
      previous=layer;
    }
    const f=span?Math.min(1,Math.max(0,now-changedAt)/span):1,weight=f*f*(3-2*f);
    if(f===1)outgoing.clear();
    visible.clear();
    if(layer){
      const cached=tracks.get(layer.clip);
      const {items}=cached&&cached.bones===layer.bones&&cached.nodes===layer.nodes?cached:compile(layer);
      for(const {channel,read} of items)
        mix(channel,weight,channel.next.fromArray(read.evaluate((layer.elapsedMs??now-layer.startedMs)/1000)));
    }
    for(const c of outgoing)if(!visible.has(c))mix(c,weight);
    applied=visible.size>0;
  }
  return {restore,clear,sample};
}

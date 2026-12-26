// Defaults for a bare GLB and for changing placement in either editor.
// Importing a manifest always uses the author's placement verbatim.
export const positions={
  attach:{mode:'attach'},follow:{mode:'follow',speed:480,distance:80},fixed:{mode:'fixed',x:.5,y:.5}
};
export function newWork(title,names){
  return {title:title?.trim().slice(0,96)||'新作品',model:'model.glb',
    position:{...positions.follow},events:{idle:names[0]}};
}
export function clipLabel(work,clip){
  if(work.clipLabels&&Object.hasOwn(work.clipLabels,clip))return work.clipLabels[clip];
  return clip.startsWith('@')?'片段 '+(Number(clip.slice(1))+1):clip;
}

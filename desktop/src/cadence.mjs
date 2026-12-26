// The panel's fps setting controls pose rendering. A moving native window
// can still take smaller steps when drawing a new pose is expensive.
export const positionRate=(mode,animationFps)=>mode==='fixed'?animationFps:60;

// Schedule from the intended time, not the arrival of the last timer or
// display refresh. Drop missed frames instead of bursting after a stall.
export function nextDeadline(due,now,fps){
  const period=1000/fps;
  return (now-due>=period?now:due)+period;
}

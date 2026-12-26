// A screen-space reference square follows the model centre. Coordinates
// are fractions of its side, independent of scale, monitor DPI or GLB units.
export const shapes={ellipse:'椭圆',rect:'矩形'};
export function contains(region,dx,dy,size){
  if(!(size>0)||!Number.isFinite(size)||!Number.isFinite(dx)||!Number.isFinite(dy))return false;
  const x=2*(dx/size+.5-region.x)/region.width;
  const y=2*(dy/size+.5-region.y)/region.height;
  // Include boundary points even after a non-integer display conversion.
  const bound=1+1e-12;
  return region.shape==='ellipse'?x*x+y*y<=bound:Math.max(Math.abs(x),Math.abs(y))<=bound;
}

// Match the framing used by the desktop overlay, including deep models.
export function referenceSize({x,y,z}){
  return Math.max(y,x,z*.85);
}

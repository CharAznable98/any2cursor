// Tileable textile maps. Synthesized from yarn height fields, no photo assets.
import {writeFileSync, mkdirSync} from 'node:fs';
import {deflateSync} from 'node:zlib';
const target=process.argv.includes('--compact')?'build/compact':'build';
mkdirSync(target,{recursive:true});
const N=target==='build'?512:256, tau=2*Math.PI;
const crcTable=Array.from({length:256},(_,n)=>{
  for(let i=0;i<8;++i)n=n&1?0xedb88320^(n>>>1):n>>>1;
  return n>>>0;
});
function word(n) {const b=Buffer.alloc(4);b.writeUInt32BE(n>>>0);return b;}
function block(type,bytes) {
  const data=Buffer.concat([Buffer.from(type),bytes]);
  let crc=-1;for(const c of data)crc=(crc>>>8)^crcTable[(crc^c)&255];
  return Buffer.concat([word(bytes.length),data,word(~crc)]);
}
function png(name,pixels) {
  const rows=Buffer.alloc(N*(3*N+1));
  for(let j=0;j<N;j++)Buffer.from(pixels.buffer,3*N*j,N*3).copy(rows,1+j*(N*3+1));
  const header=Buffer.concat([word(N),word(N),Buffer.of(8,2,0,0,0)]);
  const bytes=Buffer.concat([Buffer.of(137,80,78,71,13,10,26,10),
    block('IHDR',header),block('IDAT',deflateSync(rows,{level:9})),block('IEND',Buffer.alloc(0))]);
  writeFileSync(target+'/'+name+'.png',bytes);
}
let state=229441;
function noise(){state=(Math.imul(state,1664525)+1013904223)>>>0;return state/2147483648-1;}
const blend=(a,b,k)=>a+(b-a)*k;
const sat=t=>Math.max(0,Math.min(1,t));
const ease=t=>t*t*(3-2*t);
function field(w,h=w) {
  const grid=Float32Array.from({length:w*h},noise);
  const at=(i,j)=>grid[((j%h+h)%h)*w+((i%w+w)%w)];
  return (x,y)=>{
    const i=Math.floor(x*=w),j=Math.floor(y*=h),a=ease(x-i),b=ease(y-j);
    return blend(blend(at(i,j),at(i+1,j),a),blend(at(i,j+1),at(i+1,j+1),a),b);
  };
}
const billow=field(6,5),flow=field(13,16),curls=field(38,51),warp=field(33,84),knots=field(97,174),
      fuzz=field(189,264),grain=field(356,433),pile=field(52,193),knit=field(57,59);
const shade=()=>new Uint8ClampedArray(N*N*3);
function fabric(style) {
  const bump=new Float32Array(N*N),albedo=shade(),normal=shade();
  for(let j=0;j<N;j++)for(let i=0;i<N;i++) {
    const u=(i+.5)/N,v=(j+.5)/N;
    const x=u+.004*billow(v,u)+.002*flow(v,u),y=v+.005*flow(u,v)+.0017*curls(u,v);
    const a=warp(x,y),b=knots(x,y),c=fuzz(x,y),d=grain(x,y),e=pile(x,y);
    const little=noise(),roll=Math.cos(tau*(45*y+.075*e+.23*flow(v,u)));
    const vertical=Math.cos(tau*(49*x+.09*knit(x,y)+.083*roll));
    const interlace=roll*vertical;
    let height,color;
    if(style==='nap'){
      height=.57*a+.44*b+.31*c+.21*d+.52*e+.13*little+.073*roll;
      color=236+7.2*billow(x,y)+5.7*flow(x,y)+10*a+11*b+6.9*c+7*d+9.4*e+3*roll+5*little;
    }else{
      height=.20*a+.15*b+.23*c+.14*d+.54*roll+.25*vertical+.33*interlace+.06*little;
      color=238+4*billow(x,y)+4*a+9*b+6*c+4*d+7*roll+5*vertical+7*interlace+3*little;
    }
    bump[j*N+i]=height;
    albedo.fill(color,(j*N+i)*3,(j*N+i+1)*3);
  }
  const at=(i,j)=>bump[((j+N)%N)*N+(i+N)%N];
  for(let j=0;j<N;j++)for(let i=0;i<N;i++){
    // glTF OpenGL tangent space, image rows increase downwards.
    const m=style==='nap'?.80:.63,dx=(at(i-1,j)-at(i+1,j))*m,dy=(at(i,j-1)-at(i,j+1))*m;
    const f=127/Math.hypot(dx,dy,1);
    normal.set([127.5+f*dx,127.5+f*dy,127.5+f],(j*N+i)*3);
  }
  png(style,albedo);
  png(style+'-n',normal);
}
fabric('nap');fabric('knit');
// A satin plaid with a wide ink line and twin fine pale stripes at each crossing.
const plaid=shade();
const dist=(v,t)=>Math.abs(v-t-Math.round(v-t));
const band=(v,t,w)=>ease(sat((w-dist(v,t))*288+.5));
for(let j=0;j<N;j++)for(let i=0;i<N;i++){
  const x=(i+.5)/N,y=(j+.5)/N;
  const u=x+.002*flow(y,x)+.0008*curls(x,y),v=y+.001*flow(x,y);
  let p=[138,97,170];
  function dye(c,f){p=p.map((s,k)=>blend(s,c[k],f));}
  for(const [t,ratio] of [[u,1],[v,1.5]]){
    dye([107,74,148],band(t,.28,.175*ratio)*.73);
    dye([74,46,104],band(t,.28,.023*ratio)*.94);
    for(const off of [-.083,.083]){
      dye([216,187,242],band(t,.28+off*ratio,.0154*ratio)*.96);
    }
    dye([189,151,218],band(t,.78,.0075*ratio)*.72);
  }
  const weft=8*Math.cos(tau*68*x)*Math.sin(tau*48*y)+4*warp(x,y)+4*noise();
  plaid.set(p.map(c=>c+weft),(j*N+i)*3);
}
png('plaid',plaid);

// Small orthographic CPU fallback for machines with WebGL disabled. Three.js
// still evaluates the actual GLB hierarchy, morph targets and skeletal poses.
// The CPU path uses vertex lighting and a depth buffer, not baked sprites.
import * as T from 'three';

const clamp=(x,lo,hi)=>Math.max(lo,Math.min(hi,x));
const gamma=x=>x<.0031308?12.92*x:1.055*x**(1/2.4)-.055;
function wrap(v,mode){
  if(mode===T.ClampToEdgeWrapping)return clamp(v,0,.9999999);
  if(mode===T.MirroredRepeatWrapping)return Math.min(.9999999,1-Math.abs(((v%2)+2)%2-1));
  return v-Math.floor(v);
}
function readTexture(texture){
  const source=texture.image;
  const scale=Math.min(1,1024/Math.max(source.width,source.height));
  const canvas=document.createElement('canvas');
  const w=canvas.width=Math.max(1,Math.round(source.width*scale));
  const h=canvas.height=Math.max(1,Math.round(source.height*scale));
  const ctx=canvas.getContext('2d',{willReadFrequently:true});
  ctx.drawImage(source,0,0,w,h);
  return {w,h,rgba:ctx.getImageData(0,0,w,h).data,s:texture.wrapS,t:texture.wrapT};
}

function cacheMesh(mesh,textures){
  const g=mesh.geometry,m=mesh.material,a=g.attributes;
  const values=new Float32Array(a.position.count*10);
  const base=m.color?.clone().convertLinearToSRGB()??new T.Color(1,1,1);
  const color=m.vertexColors?a.color:null;
  const uv=m.map?a['uv'+(m.map.channel||'')]:null;
  if(uv&&!textures.has(m.map))textures.set(m.map,readTexture(m.map));
  for(let i=0,j=0;i<a.position.count;i++,j+=10){
    values[j+4]=base.r*(color?gamma(color.getX(i)):1);
    values[j+5]=base.g*(color?gamma(color.getY(i)):1);
    values[j+6]=base.b*(color?gamma(color.getZ(i)):1);
    values[j+7]=m.opacity*(color?.itemSize===4?color.getW(i):1);
    if(uv){
      values[j+8]=uv.getX(i);
      values[j+9]=m.map.flipY?1-uv.getY(i):uv.getY(i);
    }
  }
  // Vertices bound entirely to one joint share the same transform. For
  // blended weights or animated morphs keep Three's full deformation path.
  let rigid;
  if(mesh.isSkinnedMesh&&!g.morphAttributes.position?.length){
    const transforms=new Map(),joint=new Array(a.position.count);
    const w=a.skinWeight;
    for(let i=0;i<joint.length;i++){
      if(w.getX(i)!==1||w.getY(i)||w.getZ(i)||w.getW(i))continue;
      const index=a.skinIndex.getX(i);
      if(!transforms.has(index))transforms.set(index,new T.Matrix4());
      joint[i]=transforms.get(index);
    }
    rigid={joint,transforms};
  }
  return {values,tex:uv?textures.get(m.map):null,mat:m,rigid};
}

export function canvasRenderer(canvas,maxFps=24){
  const ctx=canvas.getContext('2d',{alpha:true});
  if(!ctx)throw new Error('Canvas is unavailable');
  let ratio=1,w=0,h=0,frame,depth,last=-Infinity;
  const projection=new T.Matrix4(),model=new T.Matrix4(),normalMatrix=new T.Matrix3();
  const pos=new T.Vector3(),n=new T.Vector3();
  const geometry=new WeakMap(),textures=new WeakMap();
  function resize(width,height,style=true){
    const scale=Math.min(Math.max(1.4,ratio),740/Math.max(width,height));
    const x=Math.max(1,Math.round(width*scale)),y=Math.max(1,Math.round(height*scale));
    if(style)Object.assign(canvas.style,{width:width+'px',height:height+'px'});
    if(x===w&&y===h)return;
    w=canvas.width=x;h=canvas.height=y;
    frame=ctx.createImageData(w,h);depth=new Float32Array(w*h);
    last=-Infinity;
  }
  function draw(mesh){
    if(!mesh.isMesh||Array.isArray(mesh.material)||!mesh.material?.visible)return;
    const g=mesh.geometry;
    if(!geometry.has(mesh))geometry.set(mesh,cacheMesh(mesh,textures));
    const {values:v,tex,mat,rigid}=geometry.get(mesh);
    const {position,normal}=g.attributes;
    model.multiplyMatrices(projection,mesh.matrixWorld);
    normalMatrix.getNormalMatrix(mesh.matrixWorld);
    if(rigid){
      const {bones,boneInverses}=mesh.skeleton;
      for(const [index,matrix] of rigid.transforms){
        matrix.multiplyMatrices(model,mesh.bindMatrixInverse).multiply(bones[index].matrixWorld)
          .multiply(boneInverses[index]).multiply(mesh.bindMatrix);
      }
    }
    for(let i=0,j=0;i<position.count;i++,j+=10){
      const transform=rigid?.joint[i];
      if(transform)pos.fromBufferAttribute(position,i).applyMatrix4(transform);
      else mesh.getVertexPosition(i,pos).applyMatrix4(model);
      v[j]=(pos.x+1)*.5*w;
      v[j+1]=(1-pos.y)*.5*h;
      v[j+2]=pos.z;
      if(normal){
        n.fromBufferAttribute(normal,i).applyNormalMatrix(normalMatrix);
        const key=Math.max(0,-.50*n.x+.62*n.y+.60*n.z);
        const fill=Math.max(0,.64*n.x+.18*n.y+.72*n.z);
        const rim=Math.max(0,.36*n.x+.73*n.y-.59*n.z);
        v[j+3]=.71+.31*key+.135*fill+.19*rim;
      }else v[j+3]=.94;
    }
    const count=g.index?.count??position.count;
    const pixels=frame.data,index=g.index?.array;
    const cull=mat.side===T.DoubleSide?0:(mat.side===T.BackSide?-1:1)*(mesh.matrixWorld.determinant()<0?-1:1);
    for(let i=0;i+2<count;i+=3){
      const a=(index?index[i]:i)*10,b=(index?index[i+1]:i+1)*10,c=(index?index[i+2]:i+2)*10;
      const ax=v[a],ay=v[a+1],bx=v[b],by=v[b+1],cx=v[c],cy=v[c+1];
      const u=bx-ax,t=by-ay,q=cx-ax,r=cy-ay,det=u*r-t*q;
      if(Math.abs(det)<1e-6||cull*det>0)continue;
      const x0=Math.max(0,Math.ceil(Math.min(ax,bx,cx)-.5));
      const x1=Math.min(w-1,Math.floor(Math.max(ax,bx,cx)-.5));
      const y0=Math.max(0,Math.ceil(Math.min(ay,by,cy)-.5));
      const y1=Math.min(h-1,Math.floor(Math.max(ay,by,cy)-.5));
      if(x1<x0||y1<y0)continue;
      const db=r/det,dc=-t/det;
      for(let y=y0;y<=y1;y++){
        const dx=x0+.5-ax,dy=y+.5-ay;
        let B=(dx*r-dy*q)/det,C=(dy*u-dx*t)/det;
        for(let x=x0;x<=x1;x++,B+=db,C+=dc){
          const A=1-B-C;
          if(B< -1e-6||C< -1e-6||A< -1e-6)continue;
          const z=A*v[a+2]+B*v[b+2]+C*v[c+2],p=y*w+x;
          if(z>=depth[p]||z>1||z< -1)continue;
          let red=255,green=255,blue=255,alpha=A*v[a+7]+B*v[b+7]+C*v[c+7];
          if(tex){
            const s=wrap(A*v[a+8]+B*v[b+8]+C*v[c+8],tex.s);
            const t=wrap(A*v[a+9]+B*v[b+9]+C*v[c+9],tex.t);
            const k=4*(Math.floor(t*tex.h)*tex.w+Math.floor(s*tex.w));
            red=tex.rgba[k];green=tex.rgba[k+1];blue=tex.rgba[k+2];
            alpha*=tex.rgba[k+3]/255;
          }
          if(alpha<mat.alphaTest||alpha<.003)continue;
          if(!mat.transparent)alpha=1;
          const lit=A*v[a+3]+B*v[b+3]+C*v[c+3];
          const R=lit*red*(A*v[a+4]+B*v[b+4]+C*v[c+4]);
          const G=lit*green*(A*v[a+5]+B*v[b+5]+C*v[c+5]);
          const D=lit*blue*(A*v[a+6]+B*v[b+6]+C*v[c+6]);
          const j=4*p;
          if(alpha<1&&pixels[j+3]){
            const remain=(1-alpha)*pixels[j+3]/255;
            const total=alpha+remain;
            pixels[j]=(R*alpha+pixels[j]*remain)/total;
            pixels[j+1]=(G*alpha+pixels[j+1]*remain)/total;
            pixels[j+2]=(D*alpha+pixels[j+2]*remain)/total;
            pixels[j+3]=total*255;
          }else{
            pixels[j]=R;pixels[j+1]=G;pixels[j+2]=D;pixels[j+3]=alpha*255;
          }
          if(mat.depthWrite)depth[p]=z;
        }
      }
    }
  }
  return {
    cpu:true,shadowMap:{},setPixelRatio(value){ratio=value;},setSize:resize,
    setClearColor(){},dispose(){frame=depth=null;},
    render(scene,camera,force=false){
      const now=performance.now();
      if(!frame||(!force&&now-last<1000/maxFps))return;
      last=now;
      camera.updateMatrixWorld();scene.updateMatrixWorld(true);
      projection.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
      frame.data.fill(0);depth.fill(Infinity);
      scene.traverseVisible(draw);
      ctx.putImageData(frame,0,0);
    }
  };
}

export function makeRenderer(canvas,{avoidSoftwareGL=false,maxCpuFps=24}={}){
  const options={alpha:true,antialias:true,powerPreference:'low-power'};
  if(avoidSoftwareGL){
    // Emulated GL on a large preview can stall every window sharing the GPU
    // process for longer than the allowed gap between gesture samples.
    // Probe a detached canvas so the real surface can still use 2D.
    const probe=document.createElement('canvas').getContext('webgl2',options);
    if(!probe)return canvasRenderer(canvas,maxCpuFps);
    const debug=probe.getExtension('WEBGL_debug_renderer_info');
    const software=debug&&/SwiftShader|llvmpipe/i.test(probe.getParameter(debug.UNMASKED_RENDERER_WEBGL));
    probe.getExtension('WEBGL_lose_context')?.loseContext();
    if(software)return canvasRenderer(canvas,maxCpuFps);
  }
  const context=canvas.getContext('webgl2',options);
  if(!context)return canvasRenderer(canvas,maxCpuFps);
  return new T.WebGLRenderer({...options,canvas,context});
}

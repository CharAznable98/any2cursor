import {inspect,maxBytes} from '../../review/contract.mjs';
import {parseManifest,bindWork} from '../../review/sdk.mjs';
import {newWork} from '../../review/author.mjs';
import {requireRule} from '../../review/work.mjs';

function dimensions(bytes,mime){
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.length);
  if(mime==='image/png'&&bytes.length>=33&&view.getUint32(0)===0x89504e47&&
     view.getUint32(4)===0x0d0a1a0a&&view.getUint32(12)===0x49484452)
    return [view.getUint32(16),view.getUint32(20)];
  if(mime==='image/jpeg'&&bytes[0]===255&&bytes[1]===216){
    let pos=2;
    while(pos+8<bytes.length&&bytes[pos]===255){
      while(bytes[pos]===255)pos++;
      const code=bytes[pos++];
      if(code===218||code===217||pos+7>=bytes.length)break;
      const size=view.getUint16(pos);
      if(size<2||pos+size>bytes.length)break;
      if([192,193,194].includes(code)&&size>=8)
        return [view.getUint16(pos+5),view.getUint16(pos+3)];
      pos+=size;
    }
  }
  return [0,0];
}

function budget(ok,message,path=''){
  requireRule(ok,'LIMIT',path,message);
}

// Run before GLTFLoader and GPU allocation, including for editor imports.
export function preflight(bytes){
  budget(bytes instanceof Uint8Array&&bytes.length>=28&&bytes.length<=maxBytes,'请选择有效的 GLB 文件，最大 32 MiB。');
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.length);
  const n=view.getUint32(12,true),start=n+28;
  budget(n<=4*1024*1024&&start<=bytes.length&&view.getUint32(0,true)===0x46546c67&&
    view.getUint32(n+24,true)===0x004e4942,'GLB 缺少内嵌模型数据。');
  let g;
  try{g=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(20,n+20)));}
  catch{budget(false,'GLB 结构损坏。');}
  // Reject deep metadata and extension objects even if extensionsUsed is missing.
  const stack=[[g,0]];
  while(stack.length){
    const [object,depth]=stack.pop();
    budget(depth<=48&&!Object.hasOwn(object,'extensions')&&!Object.hasOwn(object,'__proto__'),
      '请关闭 glTF 扩展并精简嵌套的元数据。');
    for(const v of Object.values(object))if(v&&typeof v==='object')stack.push([v,depth+1]);
  }
  let pixels=0;
  for(const image of g.images??[]){
    const b=g.bufferViews?.[image.bufferView],offset=b?.byteOffset??0,len=b?.byteLength;
    budget(Number.isSafeInteger(offset)&&offset>=0&&Number.isSafeInteger(len)&&len>0&&
      start+offset+len<=bytes.length,'纹理数据不完整。','/images');
    const [w,h]=dimensions(bytes.subarray(start+offset,start+offset+len),image.mimeType);
    pixels+=w*h;
    budget(w&&h&&w<=4096&&h<=4096&&pixels<=24*1024*1024,
      '需要内嵌 PNG 或 JPEG，单边不超过 4096，总计不超过 24 兆像素。','/images');
  }
  let draws=0,vertices=0,values=0,tracks=0;
  for(const node of g.nodes??[]){
    if(node.mesh===undefined)continue;
    for(const part of g.meshes?.[node.mesh]?.primitives??[]){
      draws++;
      const attr=part.attributes?.POSITION;
      vertices+=g.accessors?.[part.indices??attr]?.count??0;
      values+=(g.accessors?.[attr]?.count??0)*(1+(part.targets?.length??0));
      budget(draws<=512&&vertices<=1200000&&values<=2000000&&
        (part.targets?.length??0)<=32,'请减少模型绘制次数、网格或形态键。','/meshes');
    }
  }
  let expanded=0;
  for(const animation of g.animations??[])for(const channel of animation.channels??[]){
    const sampler=animation.samplers?.[channel.sampler];
    expanded+=g.accessors?.[sampler?.output]?.count??0;
    budget(++tracks<=4096&&expanded<=2500000,'请减少动画通道或关键帧。','/animations');
  }
  return g;
}

export async function validateAsset({bytes,json,title}){
  const g=preflight(bytes);
  const {names}=await inspect(bytes);
  const source=json?parseManifest(json):newWork(title,names);
  const work=bindWork(source,names);
  const durations=g.animations.map((a,i)=>[names[i],
    1000*Math.max(...a.channels.map(c=>g.accessors[a.samplers[c.sampler].input].max[0]))]);
  budget(durations.every(([,ms])=>ms>0&&ms<=30000),'动画时长必须大于 0 且不超过 30 秒。','/animations');
  return {work,durations};
}

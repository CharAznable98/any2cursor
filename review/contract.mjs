// Offline review of trusted creator files. This is not a production decoder sandbox.
import {validateBytes} from 'gltf-validator';
import {requireRule} from './work.mjs';
export {checkWork} from './work.mjs';

import {maxBytes} from './files.mjs';
export {maxBytes};
export function checkModel(g) {
  requireRule(g.asset?.version==='2.0' && g.buffers?.length===1 &&
    !Object.hasOwn(g.buffers[0],'uri') && !g.extensionsUsed?.length && !g.extensionsRequired?.length &&
    (g.images??[]).every(i=>!Object.hasOwn(i,'uri') && Number.isInteger(i.bufferView) &&
      ['image/png','image/jpeg'].includes(i.mimeType)),
    'RESOURCE','/buffers','请导出单文件 GLB 2.0，嵌入纹理并关闭扩展与压缩。');
  requireRule(g.scenes?.length===1 && g.meshes?.length>0 && g.nodes?.some(n=>n.mesh!==undefined),
    'GLTF','/scenes','需要一个含网格的场景。');
  requireRule(g.nodes.length<=512 && (g.images?.length??0)<=8 &&
    (g.skins??[]).every(s=>s.joints.length<=128) && (g.accessors??[]).length<=4096 &&
    (g.accessors??[]).every(a=>!a.sparse && a.count<=500000) &&
    (g.accessors??[]).reduce((sum,a)=>sum+a.count,0)<=2500000,
    'LIMIT','/nodes','模型超出预览规格，请精简网格、纹理或骨骼，并关闭稀疏访问器。');
  const reachable=new Set();
  const stack=[...g.scenes[0].nodes];
  while(stack.length){
    const i=stack.pop();
    if(reachable.has(i)) continue;
    reachable.add(i);
    if(g.nodes[i]?.children) stack.push(...g.nodes[i].children);
  }
  requireRule([...reachable].some(i=>g.nodes[i]?.mesh!==undefined),'GLTF','/scenes','场景找不到可用网格。');
  const names=[];
  requireRule(g.animations?.length>0 && g.animations.length<=64,'CLIP','/animations','请随模型导出 1–64 段动画。');
  for(const [i,clip] of g.animations.entries()){
    const name=clip.name, path='/animations/'+i;
    // glTF names are optional and need not be unique. Reserve @<index> for such clips.
    const named=typeof name==='string' && name.trim() && [...name].length<=96 &&
      !/[\u0000-\u001f\u007f]/.test(name) && !name.startsWith('@') &&
      g.animations.filter(a=>a.name===name).length===1;
    names.push(named?name:'@'+i);
    requireRule(clip.channels?.length && clip.channels.every(c=>reachable.has(c.target.node)
      && ['translation','rotation','scale','weights'].includes(c.target.path)),
      'CLIP',path+'/channels','动画必须作用于当前场景内的节点。');
    const duration=Math.max(...clip.samplers.map(s=>g.accessors[s.input].max[0]));
    requireRule(Number.isFinite(duration) && duration>0 && duration<=30,'LIMIT',path,'片段时长应大于 0 秒且不超过 30 秒。');
  }
  return [...names];
}
export async function inspect(bytes) {
  requireRule(bytes.byteLength<=maxBytes,'LIMIT','','GLB 最大为 32 MiB。');
  const file=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  requireRule(bytes.length>=28 && file.getUint32(0,true)===0x46546c67 &&
    file.getUint32(4,true)===2 && file.getUint32(8,true)===bytes.length &&
    file.getUint32(16,true)===0x4e4f534a,'GLTF','','请提供有效的二进制 GLB 2.0 文件。');
  const n=file.getUint32(12,true);
  requireRule(n<=4*1024*1024 && 28+n<=bytes.length,'LIMIT','','GLB 结构不完整或 JSON 太大。');
  let g,names;
  try {
    g=JSON.parse(new TextDecoder('utf8',{fatal:true}).decode(bytes.subarray(20,20+n)));
    names=checkModel(g);
  } catch(e) {
    if(e.code) throw e;
    requireRule(false,'GLTF','','无法读取 GLB 结构。');
  }
  const {issues}=await validateBytes(bytes,{format:'glb',maxIssues:32,writeTimestamp:false});
  const first=issues.messages.find(m=>m.severity===0);
  requireRule(!issues.numErrors && !issues.truncated,'GLTF',first?.pointer??'',
    'glTF 校验未通过，检查 '+(first?.code??'模型数据')+'。');
  return {names,issues};
}

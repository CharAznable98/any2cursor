// Synthetic, texture-bearing GLB for the host suite. No external works,
// Blender files, network or sample directory are needed for a core build.
export const work={
  title:'测试三角形',model:'model.glb',position:{mode:'follow',speed:600,distance:62},
  events:{idle:'idle',inactive:'doze',leftClick:'pat',leftDoubleClick:'lucky',rightDown:'wave',fastOrbit:'dizzy'},
  rules:[
    {id:'追赶',when:{event:'chasing'},clip:'follow',play:'loop',facing:'pointer',priority:4},
    {id:'前扑',when:{all:[{hold:{ms:520,when:{event:'freeChase'}}},{metric:'distance',op:'>=',value:320}]},
      clip:'fall',play:'once',facing:'heading',holdPosition:true,priority:32,cooldownMs:18000}
  ],
  recognition:{chaseGapMs:112,orbit:{degrees:720,withinMs:2400}}
};
export const clips=new Map(Object.entries({
  idle:4800,follow:14000/30,pat:1900,wave:2000,lucky:3200,dizzy:2800,doze:4800,fall:2200
}));
const align=n=>(n+3)&~3;
export function triangle(scale=1){
  const bufferViews=[],accessors=[],parts=[];
  let size=0;
  function view(bytes){
    const index=bufferViews.push({buffer:0,byteOffset:size,byteLength:bytes.length})-1;
    parts.push(bytes,Buffer.alloc(align(bytes.length)-bytes.length));size+=align(bytes.length);
    return index;
  }
  function floats(values,type,count,bounds={}){
    const bufferView=view(Buffer.from(new Float32Array(values).buffer));
    return accessors.push({bufferView,componentType:5126,count,type,...bounds})-1;
  }
  const POSITION=floats([0,0,0,scale,0,0,0,scale,0],'VEC3',3,{min:[0,0,0],max:[scale,scale,0]});
  const TEXCOORD_0=floats([0,0,1,0,0,1],'VEC2',3);
  const bufferView=view(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64'));
  const output=floats([0,0,0,.1,.2,0],'VEC3',2);
  const animations=Array.from(clips,([name,ms])=>{
    const end=Math.fround(ms/1000);
    const input=floats([0,end],'SCALAR',2,{min:[0],max:[end]});
    return {name,samplers:[{input,output}],channels:[{sampler:0,target:{node:0,path:'translation'}}]};
  });
  const g={asset:{version:'2.0'},scene:0,scenes:[{nodes:[0]}],nodes:[{mesh:0}],
    meshes:[{primitives:[{attributes:{POSITION,TEXCOORD_0},material:0}]}],textures:[{source:0}],
    materials:[{pbrMetallicRoughness:{baseColorTexture:{index:0}}}],
    images:[{bufferView,mimeType:'image/png'}],bufferViews,accessors,animations,buffers:[{byteLength:size}]};
  const json=JSON.stringify(g),n=align(json.length);
  const header=Buffer.alloc(20);
  [0x46546c67,2,n+28+size,n,0x4e4f534a].forEach((v,i)=>header.writeUInt32LE(v,4*i));
  const bin=Buffer.alloc(8);bin.writeUInt32LE(size);bin.writeUInt32LE(0x004e4942,4);
  return new Uint8Array(Buffer.concat([header,Buffer.from(json.padEnd(n)),bin,...parts]));
}
export const sample={bytes:triangle(),json:new TextEncoder().encode(JSON.stringify(work))};

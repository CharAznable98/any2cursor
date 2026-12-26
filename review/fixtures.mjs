// Original reference fixtures. These are intentionally created without any imported art.
import { writeFileSync } from 'node:fs';
import { Matrix4, Vector3, Quaternion, Color, Euler, SphereGeometry, ConeGeometry,
  TubeGeometry, CatmullRomCurve3, CapsuleGeometry, Shape, ExtrudeGeometry } from 'three';

const save = (folder, file, content) =>
  writeFileSync(new URL('../examples/' + folder + '/' + file, import.meta.url), content);
const v = xyz => new Vector3(...xyz);
const q = (x=0, y=0, z=0) => new Quaternion().setFromEuler(new Euler(x, y, z));
const f32 = x => Math.fround(x);

function fixture(name) {
  const dark = name === 'pepper';
  const d = dark ? 1.14 : 1;
  const g = {
    asset: { version:'2.0', generator:'Any2Cursor design fixtures' },
    scene:0, scenes:[{nodes:[]}], nodes:[], accessors:[], bufferViews:[], animations:[]
  };
  let bin = Buffer.alloc(0);
  function acc(values, type, componentType=5126, target, bounds=false) {
    const C = {5126:Float32Array,5123:Uint16Array,5121:Uint8Array}[componentType];
    const data = new C(values), chunk = Buffer.from(data.buffer);
    const n = {SCALAR:1,VEC3:3,VEC4:4,MAT4:16}[type];
    const bufferView = g.bufferViews.push({buffer:0, byteOffset:bin.length, byteLength:chunk.length, target})-1;
    bin = Buffer.concat([bin,chunk,Buffer.alloc((4-chunk.length%4)%4)]);
    const a = {bufferView, componentType, count:data.length/n, type};
    if (bounds) {
      a.min = Array(n).fill(Infinity); a.max = Array(n).fill(-Infinity);
      data.forEach((x,i) => {a.min[i%n]=Math.min(a.min[i%n],x); a.max[i%n]=Math.max(a.max[i%n],x);});
    }
    return g.accessors.push(a)-1;
  }

  // Positions and rest bases are specified in glTF world coordinates (+Z forward).
  const joints = {}, world = {}, rest = {};
  function bone(id, parent, xyz) {
    const index = g.nodes.length;
    const pos = v(xyz), rot = dark ? q(.11*index,.47,.25*index) : q();
    world[id] = {pos,rot};
    const p = world[parent], inv = p ? p.rot.clone().invert() : q();
    const t = p ? pos.clone().sub(p.pos).applyQuaternion(inv) : pos;
    rest[id] = inv.multiply(rot);
    joints[id] = index;
    g.nodes.push({
      name: (dark ? 'p_' : 'm_') + index,
      translation:t.toArray(), rotation:rest[id].toArray()
    });
    if (parent) (g.nodes[joints[parent]].children ??= []).push(index);
    else g.scenes[0].nodes.push(index);
  }
  bone('root',null,[0,.46,-.24*d]);
  bone('spine','root',[0,.52,.04]);
  if (dark) bone('tail','root',[0,.55,-.45*d]);
  bone('head','spine',[0,.73,.33*d]);
  for (const s of dark ? [-1,1] : [1,-1]) {
    const side = s > 0 ? 'L':'R';
    bone('front'+side,'spine',[s*.158,.485,.23*d]);
    bone('paw'+side,'front'+side,[s*.158,.16,.24*d]);
    bone('back'+side,'root',[s*.16,.47,-.31*d]);
  }
  if (!dark) bone('tail','root',[0,.55,-.45*d]);
  // Pepper keeps its effect geometry inside the head until the dizzy clip lifts it.
  if(dark){
    bone('eyes','head',[0,.798,.385*d]);
    for(let i=0;i<3;i++)bone('spark'+i,'root',[0,.79,.385*d]);
  }
  {
    const positions=[], normals=[], colors=[], ids=[], weights=[], indices=[], inverse=[];
    for (const {pos,rot} of Object.values(world)) {
      inverse.push(...new Matrix4().compose(pos,rot,v([1,1,1])).invert().toArray());
    }
    const cream=0xfff6e5, coat=dark?0x394154:0xf5a052, patch=dark?0x20283b:0xc5622d;
    const ink=0x261f31, rose=0xf28083;
    function piece(id,geo,col,pos,scale,rotation=[]) {
      const mat=new Matrix4().compose(v(pos),q(...rotation),v(scale));
      geo.applyMatrix4(mat);
      const start=positions.length/3, rgb=Array.isArray(col)?null:new Color(col).toArray();
      const {position,normal}=geo.attributes;
      positions.push(...position.array); normals.push(...normal.array);
      for (let i=0;i<position.count;++i) {
        colors.push(...(Array.isArray(col)?col[i]:rgb)); ids.push(joints[id],0,0,0); weights.push(1,0,0,0);
      }
      const order=geo.index?.array ?? Array.from({length:position.count},(_,i)=>i);
      for (const i of order) indices.push(start+i);
      geo.dispose();
    }
    const ball=(id,col,pos,scale,rot)=>piece(id,new SphereGeometry(1,20,14),col,pos,scale,rot);
    const line=(id,col,a,b,width)=>{
      const dir=v(b).sub(v(a)), center=v(a).lerp(v(b),.5);
      const rot=new Quaternion().setFromUnitVectors(v([0,1,0]),dir.clone().normalize());
      const e=new Euler().setFromQuaternion(rot);
      piece(id,new CapsuleGeometry(width,dir.length(),3,8),col,center.toArray(),[1,1,1],[e.x,e.y,e.z]);
    };
    ball('root',coat,[0,.47,-.205*d],[.296,.299,.37*d]);
    ball('spine',coat,[0,.50,.065*d],[.282,.285,.375*d]);
    ball('spine',cream,[0,.448,.247*d],[.224,.231,.208]);
    const z=.385*d;
    if(dark){
      const star=new Shape();
      for(let j=0;j<10;j++){
        const angle=Math.PI*(.5+j/5),r=j%2?.46:1;
        star[j?'lineTo':'moveTo'](r*Math.cos(angle),r*Math.sin(angle));
      }
      star.closePath();
      for(let i=0;i<3;i++){
        const size=[.11,.091,.102][i];
        const geo=new ExtrudeGeometry(star,{depth:.21,bevelSize:.055,bevelThickness:.055,bevelSegments:2});
        piece('spark'+i,geo,[0xffc326,0xffe16a,0xffa222][i],[0,.79,z],[size,size,size],[0,-.5,0]);
      }
      // The eyes travel with the head bone, independently of the orbital gesture.
      for(const s of [-1,1]){
        const anchor=v([.174*s,.801,z+.365-.24]);
        ball('eyes',0xfffbdd,anchor.toArray(),[.088,.089,.028],[0,s*.39,0]);
        const points=Array.from({length:65},(_,i)=>{
          const r=.004+.063*i/64,a=Math.PI*4*i/64;
          return v([r*Math.cos(a),r*Math.sin(a),.03]).applyQuaternion(q(0,s*.39)).add(anchor);
        });
        piece('eyes',new TubeGeometry(new CatmullRomCurve3(points),64,.008,7,false),ink,[0,0,0],[1,1,1]);
      }
    }
    const face=new SphereGeometry(1,80,60);
    const pos=face.attributes.position;
    const fur=Array.from({length:pos.count},(_,i)=>{
      const x=pos.getX(i), y=pos.getY(i), nz=pos.getZ(i);
      const bib=Math.max(-.68-y,Math.min(nz-.17,.17+.20*Math.cos(x*5.5)-y,.91-Math.abs(x)));
      return new Color(coat).lerp(new Color(cream),Math.max(0,Math.min(1,.5+bib*6))).toArray();
    });
    piece('head',face,fur,[0,.795,z],[.412,.363,.396]);
    for (const s of [-1,1]) {
      const side=s>0?'L':'R';
      const front='front'+side, back='back'+side;
      const ear=(c,dy,dz,w,h,t)=>piece('head',new ConeGeometry(1,1,18),c,
        [s*(.265+dy*.38),1.098+dy,z+dz],[w,h,t],[-.08,0,-s*.38]);
      ear(s>0?coat:patch,0,-.022,.171,.4,.134);
      ear(rose,-.006,.036,.104,.266,.091);
      ball('head',ink,[.165*s,.798,z+.352],[.053,.069,.022],[0,s*.39,0]);
      ball('head',0xffffff,[.165*s+.003,.821,z+.371],[.015,.016,.008]);
      ball('head',rose,[.235*s,.716,z+.315],[.045,.021,.01],[0,s*.65,0]);
      ball('head',cream,[s*.052,.711,z+.38],[.081,.068,.045]);
      line('head',ink,[0,.704,z+.424],[s*.035,.681,z+.423],.006);
      line('head',ink,[s*.035,.681,z+.423],[s*.061,.694,z+.425],.0055);
      for (const a of [-1,1]) line('head',ink,[.182*s,.695+a*.018,z+.352],[s*.458,.684+a*.067,z+.31],.0054);
      ball(front,coat,[s*.158,.323,.23*d],[.1,.224,.107]);
      ball('paw'+side,cream,[s*.158,.098,.272*d],[.104,.097,.135]);
      ball(back,coat,[s*.16,.324,-.31*d],[.136,.205,.151]);
      ball(back,patch,[s*.16,.207,-.319*d],[.094,.13,.092]);
      ball(back,cream,[s*.16,.09,-.268*d],[.106,.089,.137]);
    }
    for (let i=-1;i<=1;i++) {
      ball('head',patch,[.097*i,1.088,z+.182],[.027,.089,.054],[-.8,0,.1*i]);
    }
    ball('head',rose,[0,.744,z+.423],[.038,.026,.024]);
    const tail=[[0,.53,-.45*d],[.013,.60,-.73*d],[.067,.74,-.83*d],
      [.147,.935,-.858*d],[.196,1.038,-.84*d],[.266,1.068,-.79*d]];
    const tube=new TubeGeometry(new CatmullRomCurve3(tail.map(v)),48,.073,14,false);
    const bands=Array.from({length:tube.attributes.position.count},(_,i)=>{
      const t=tube.attributes.uv.getX(i);
      return new Color(t>.80?cream:t>.64||t>.33&&t<.46?patch:coat).toArray();
    });
    piece('tail',tube,bands,[0,0,0],[1,1,1]);
    ball('tail',cream,tail.at(-1),[.073,.073,.073]);
    const attributes = {
      POSITION:acc(positions,'VEC3',5126,34962,true), NORMAL:acc(normals,'VEC3',5126,34962),
      COLOR_0:acc(colors,'VEC3',5126,34962), JOINTS_0:acc(ids,'VEC4',5121,34962),
      WEIGHTS_0:acc(weights,'VEC4',5126,34962)
    };
    g.meshes=[{primitives:[{attributes,indices:acc(indices,'SCALAR',5123,34963),material:0}]}];
    g.materials=[{pbrMetallicRoughness:{metallicFactor:0,roughnessFactor:.87}}];
    g.skins=[{skeleton:0,joints:Object.values(joints),inverseBindMatrices:acc(inverse,'MAT4')}];
    g.scenes[0].nodes.push(g.nodes.push({mesh:0,skin:0})-1);
  }

  function clip(id,duration,tracks,frames=32) {
    const animation={name:id,channels:[],samplers:[]};
    const times=Array.from({length:frames+1},(_,i)=>f32(duration*i/frames));
    const input=acc(times,'SCALAR',5126,undefined,true);
    for(const [joint,sample] of Object.entries(tracks)) {
      const axes=world[joint].rot;
      const values=times.flatMap((_,i)=>rest[joint].clone().multiply(axes.clone().invert())
        .multiply(sample(i/frames,2*Math.PI*i/frames)).multiply(axes).normalize().toArray());
      const output=acc(values,'VEC4');
      const sampler=animation.samplers.push({input,output,interpolation:'LINEAR'})-1;
      animation.channels.push({sampler,target:{node:joints[joint],path:'rotation'}});
    }
    g.animations.push(animation);
    // World-space rest offsets converted to the parent bone's local basis.
    return (joint,parent,offset)=>{
      const node=joints[joint], inv=world[parent].rot.clone().invert();
      const values=times.flatMap((_,i)=>v(offset(i/frames)).applyQuaternion(inv)
        .add(v(g.nodes[node].translation)).toArray());
      const output=acc(values,'VEC3');
      const sampler=animation.samplers.push({input,output,interpolation:'LINEAR'})-1;
      animation.channels.push({sampler,target:{node,path:'translation'}});
    };

  }
  const {sin,cos,PI}=Math;
  {
    clip('breathe',2.8,{
      spine:(_,a)=>q(.025*cos(a)), head:(_,a)=>q(.045*sin(a),.09*cos(a),.04*sin(a)),
      tail:(_,a)=>q(.1*cos(a),.42*sin(a))
    });
    clip('nap',4,{
      spine:(_,a)=>q(.15+.03*cos(a)), head:(_,a)=>q(.36,.34,.12), tail:(_,a)=>q(.15,.64+.1*sin(a))
    });
    clip('trot',.56,{
      frontL:(_,a)=>q(-.64*sin(a)), frontR:(_,a)=>q(.64*sin(a)),
      backL:(_,a)=>q(.55*sin(a)), backR:(_,a)=>q(-.55*sin(a)),
      pawL:(_,a)=>q(-.23+.23*cos(a)), pawR:(_,a)=>q(-.23-.23*cos(a)),
      spine:(_,a)=>q(.05*cos(2*a),.05*sin(a)), head:(_,a)=>q(-.047*cos(2*a),0,.042*sin(a)),
      tail:(_,a)=>q(.13*sin(2*a),.33*cos(a))
    });
    clip('swat',.52,{
      frontL:t=>q(-1.97*sin(PI*t)**2,0,.17*sin(PI*t)),
      pawL:t=>q(-.65*sin(PI*t)**2), head:t=>q(.15*sin(PI*t),.1*sin(PI*t),-.25*sin(PI*t)),
      spine:t=>q(-.16*sin(PI*t),-.1*sin(PI*t)), tail:t=>q(.31*sin(PI*t))
    });
  }
  const pulse=t=>sin(PI*t)**2;
  clip('brake',.32,{
    spine:t=>q(.24*pulse(t)), head:t=>q(-.16*pulse(t)),
    frontL:t=>q(-.35*pulse(t)), frontR:t=>q(-.35*pulse(t)),tail:t=>q(.34*pulse(t))
  });
  clip('tilt',.88,{
    head:t=>q(-.12*pulse(t),.12*pulse(t),.56*pulse(t)), tail:t=>q(0,-.33*sin(2*PI*t))
  });
  clip('shake',.48,{
    head:t=>q(0,.37*sin(4*PI*t)*sin(PI*t)), tail:t=>q(0,.55*sin(2*PI*t))
  });
  clip('stretch',.95,{
    spine:t=>q(.3*pulse(t)), head:t=>q(-.58*pulse(t)),
    frontL:t=>q(-.68*pulse(t)), frontR:t=>q(-.68*pulse(t)), tail:t=>q(-.43*pulse(t))
  });
  if(dark){
    const ramp=t=>{const u=Math.max(0,Math.min(1,t));return u*u*(3-2*u);};
    const sway=t=>ramp(t*8)*ramp((1-t)*4);
    const shift=clip('dizzy',2.1,{
      head:(t,a)=>q((.08+.23*cos(a*2.5))*sway(t),.34*sin(a*2.5)*sway(t),.44*sin(a*2.5+.52)*sway(t)),
      spine:(t,a)=>q(.12*sway(t),.08*sin(a*2.5-.6)*sway(t),.15*sin(a*2.5-.6)*sway(t)),
      tail:(t,a)=>q(-.16*sway(t),.53*sin(a*2.5-1.4)*sway(t)),
      spark0:(_,a)=>q(0,0,.28*sin(3*a)),spark1:(_,a)=>q(0,0,-.31*cos(3*a)),
      spark2:(_,a)=>q(0,0,.29*cos(3*a))
    },64);
    shift('eyes','head',t=>[0,0,.24*ramp((t-.04)*20)*ramp((.89-t)*20)]);
    for(let i=0;i<3;i++)shift('spark'+i,'root',t=>{
      const a=2*PI*(i/3+t*2.1),height=ramp(8*t)*ramp((1-t)*6);
      return [.449*cos(a)*height,(.66+.04*sin(2*a))*height,.385*sin(a)*height];
    });
  }
  g.buffers=[{byteLength:bin.length}];
  const json=Buffer.from(JSON.stringify(g)), padded=Buffer.concat([json,Buffer.alloc((4-json.length%4)%4,32)]);
  const u32=n=>{const b=Buffer.alloc(4); b.writeUInt32LE(n);return b;};
  save(name,'model.glb',Buffer.concat([Buffer.from('glTF'),u32(2),u32(28+padded.length+bin.length),
    u32(padded.length),Buffer.from('JSON'),padded,u32(bin.length),Buffer.from('BIN\0'),bin]));
  const manifest={
    title:dark?'胡椒':'味噌',model:'model.glb',
    position:dark?{mode:'fixed',x:.5,y:.5}:{mode:'follow',speed:520,distance:84},
    events:dark?{
      idle:'breathe',inactive:'nap',wake:'stretch',rightUp:'shake',middleDown:'swat',
      fastOrbit:'dizzy',leftClick:'tilt',leftDoubleClick:'swat',leftLongPress:'stretch',
      dragStart:'brake',drag:'trot',dragEnd:'shake',wheelUp:'stretch',wheelDown:'brake'
    }:{
      idle:'breathe',move:'trot',stop:'brake',leftDown:'swat',
      rightDown:'tilt',wheel:'shake',inactive:'nap',wake:'stretch'
    }
  };
  if(dark){
    manifest.recognition={orbit:{degrees:720,withinMs:2400,minRadius:.5,maxRadius:2,unit:'radius',direction:'either'}};
    manifest.initialState='平静';
    manifest.rules=[
      {id:'靠近轻拍',when:{all:[{event:'leftDown'},{metric:'distance',op:'<=',value:50}]},
        clip:'swat',priority:60,cooldownMs:500},
      {id:'三次中键',when:{count:{times:3,withinMs:1500,when:{event:'middleDown'}}},
        clip:'stretch',setState:'兴奋',priority:65},
      {id:'平静下来',when:{all:[{state:'兴奋'},{metric:'stateMs',op:'>=',value:3000}]},
        setState:'平静',clip:'tilt',priority:45}
    ];
  }
  save(name,'manifest.json',JSON.stringify(manifest,null,2)+'\n');
}
for (const name of ['miso','pepper']) fixture(name);

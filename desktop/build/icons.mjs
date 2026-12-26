import {Resvg} from '@resvg/resvg-js';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';

function png(name,size){
  const svg=readFileSync('assets/'+name+'.svg');
  return new Resvg(svg,{fitTo:{mode:'width',value:size}}).render().asPng();
}
function ico(){
  const sizes=[16,24,32,48,64,128,256],header=Buffer.alloc(6+16*sizes.length);
  header.writeUInt16LE(1,2);header.writeUInt16LE(sizes.length,4);
  let offset=header.length;
  const parts=[header];
  sizes.forEach((size,i)=>{
    const data=png('icon',size);
    const pos=6+16*i;
    header[pos]=header[pos+1]=size%256;
    header.writeUInt16LE(1,pos+4);header.writeUInt16LE(32,pos+6);
    header.writeUInt32LE(data.length,pos+8);header.writeUInt32LE(offset,pos+12);
    parts.push(data);offset+=data.length;
  });
  return Buffer.concat(parts);
}
function icns(){
  function chunk(id,bytes){
    const header=Buffer.alloc(8);
    header.write(id);header.writeUInt32BE(8+bytes.length,4);
    return Buffer.concat([header,bytes]);
  }
  const sizes={icp4:16,icp5:32,icp6:64,ic07:128,ic08:256,ic09:512,ic10:1024,ic11:32,ic12:64,ic13:256,ic14:512};
  return chunk('icns',Buffer.concat(Object.entries(sizes).map(([id,n])=>chunk(id,png('icon',n)))));
}
export function icons(directory='out/app'){
  const path=directory+'/images/';
  mkdirSync(path,{recursive:true});
  for(const [file,icon,size] of [['icon','icon',108],
    ['trayTemplate@2x','tray',36],['amber','amber',96],['crosshair','crosshair',96]]){
    writeFileSync(path+file+'.png',png(icon,size));
  }
  if(directory!=='out/app')return;
  writeFileSync('out/icon.ico',ico());writeFileSync('out/icon.icns',icns());
}

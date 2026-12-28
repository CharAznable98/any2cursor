// Used only by the standalone demonstration page. The desktop build never imports this module.
import {readFile} from 'node:fs/promises';
import works from '../examples/works.json' with {type:'json'};
import {inspect,checkWork,checkLayers} from './contract.mjs';

export async function examples(schema,nunu){
  const descriptions={
    'nunu-desktop':['butter','左右键出拳，中键招手。左键点琴音努努摸头，点黄衫抱币。'],
    midnight:['gray','按左右键抬爪，按中键举起双爪。试试滚动滚轮，或轻轻来回晃动鼠标。']
  };
  const samples={},buttons=[];
  for(const name of Object.values(works)){
    const dir='../examples/'+name+'/';
    const manifest=JSON.parse(await readFile(dir+'manifest.json','utf8'));
    const bytes=await readFile(dir+'model.glb');
    const {names,bones,nodes}=await inspect(bytes);
    checkWork(manifest,names,schema);
    checkLayers(manifest,bones,nodes);
    const [color,message]=descriptions[name];
    samples[name]={manifest,bytes:bytes.toString('base64'),message};
    buttons.push(`<button data-demo="${name}"><span class="dot ${color}"></span>${manifest.title}</button>`);
  }
  const first=nunu?'nunu-desktop':'midnight';
  return {
    header:'const sample='+JSON.stringify(samples)+',initialSample='+JSON.stringify(first)+';\n',
    choices:'<div class="choices">'+buttons.join('')+'</div>'
  };
}

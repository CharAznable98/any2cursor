// Used only by the standalone demonstration page. The desktop build never imports this module.
import {readFile} from 'node:fs/promises';
import {inspect,checkWork} from './contract.mjs';

export async function examples(schema,nunu){
  const descriptions={
    miso:'按下左键试试抬爪，切换到胡椒体验手势。',
    pepper:'试试靠近胡椒按左键，或连按三次中键。'
  };
  if(nunu)descriptions['nunu-desktop']='左右键出拳，中键招手。左键点琴音努努摸头，点黄衫抱币。';
  const samples={};
  for(const [name,message] of Object.entries(descriptions)){
    const dir='../examples/'+name+'/';
    const manifest=JSON.parse(await readFile(dir+'manifest.json','utf8'));
    const bytes=await readFile(dir+'model.glb');
    const {names}=await inspect(bytes);
    checkWork(manifest,names,schema);
    samples[name]={manifest,bytes:bytes.toString('base64'),message};
  }
  return {
    header:'const sample='+JSON.stringify(samples)+';\n',
    choices:'<div class="choices">'+(nunu?'<button data-demo="nunu-desktop"><span class="dot butter"></span>琴音努努</button>':'')+
      '<button data-demo="miso"><span class="dot"></span>示例 · 味噌</button>'+
      '<button data-demo="pepper"><span class="dot gray"></span>示例 · 胡椒</button></div>'
  };
}

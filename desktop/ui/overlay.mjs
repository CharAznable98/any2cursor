import {createFigure} from './figure.mjs';
const host=window.a2cOverlay;
const stage=document.querySelector('main');
function fail(error){console.error(error?.message||error);host.failed();}
async function start(){
  const figure=createFigure(document.querySelector('canvas'),{fail});
  const initial=await host.load();
  figure.fps(initial.fps);
  await figure.load(initial);
  host.subscribe(update=>{
    if(update.orientation){
      figure.orient(...update.orientation);
      if(__A2C_X11_TEST__)stage.dataset.orientation=JSON.stringify(update.orientation);
    }
    if(update.position)stage.style.transform='translate('+update.position[0]+'px,'+update.position[1]+'px)';
    if(update.play){
      figure.play(update.play.clip,update.play.loop,update.play.elapsed);
      if(__A2C_X11_TEST__)stage.dataset.clip=update.play.clip;
    }
    if(update.fps)figure.fps(update.fps);
    if(update.visible!==undefined)figure.setVisible(update.visible);
  });
  window.addEventListener('beforeunload',()=>figure.destroy(),{once:true});
  host.ready();
}
start().catch(fail);

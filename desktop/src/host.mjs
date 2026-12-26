import {createRuntime,overlayBox} from './runtime.mjs';
import {decodeLine} from './input.mjs';
import {displayAdapter} from './displays.mjs';
import {nextDeadline,positionRate} from './cadence.mjs';

// The native host sends a single bounded batch on its display clock.
// Position, orientation and skeletal pose are resolved together in this view.
export function createHost({send,stage}){
  let layout,screen,session,asset,prefs,figure,previous,box,offset,lastInput,due;
  function rebase(){
    session=previous=box=offset=null;
    lastInput=due=-Infinity;
  }
  function configure(next,model,settings){
    if(next!==figure){
      figure?.destroy();
      figure=next;
    }
    asset=model;prefs=settings;
    figure.fps(prefs.fps);
    rebase();
  }
  function tick(batch,now){
    if(!figure||!screen)return;
    const [pointer,...events]=batch.split('\n');
    const [x,y]=pointer.split(' ').map(Number);
    screen.setCursor({x,y});
    if(!session)session=createRuntime(screen,asset,prefs,now);
    for(const line of events){
      const event=decodeLine(line);
      if(!event)continue;
      lastInput=now;session.push(event);
    }
    if(asset.work.position.mode==='fixed'&&now<due-1)return;
    due=nextDeadline(due,now,positionRate(asset.work.position.mode,prefs.fps));
    session.poll(now,now-lastInput>50);
    const frame=session.frame(now),play=frame.playback;
    const b=overlayBox(frame,screen.getAllDisplays(),prefs.size);
    if(!b)return;
    const bounds=screen.physicalBox(frame.display.id,b).join(' ');
    if(bounds!==box){send('bounds '+bounds);box=bounds;}
    if(offset?.dx!==b.dx||offset?.dy!==b.dy){
      stage.style.transform='translate('+b.dx+'px,'+b.dy+'px)';
      offset=b;
    }
    figure.orient(frame.yaw,!!play.mirrorX);
    const changed=previous?.clip!==play.clip||previous?.loop!==play.loop||previous?.startedMs!==play.startedMs;
    if(changed)figure.play(play.clip,play.loop,play.elapsedMs??Math.max(0,now-play.startedMs),previous ? .11 : 0);
    if(changed||previous.rate!==play.rate)figure.setRate(play.rate);
    previous=play;
    if(typeof __A2C_TEST__!=='undefined'&&__A2C_TEST__)stage.dataset.frame=JSON.stringify(frame);
    figure.render(now);
  }
  return {
    screens(next){
      if(layout===next)return;
      layout=next;screen=displayAdapter(JSON.parse(layout));rebase();
    },
    use(next,{work,durations,prefs}){configure(next??figure,{work,durations},prefs);},
    prefs(next){prefs=next;figure.fps(prefs.fps);due=-Infinity;},
    tick,rebase,
    stop(){figure?.destroy();figure=asset=null;rebase();}
  };
}

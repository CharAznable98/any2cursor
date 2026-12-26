import {app,screen} from 'electron';
import {join} from 'node:path';
import {openInput} from './input.mjs';
import {cursorStyle} from './preferences.mjs';
import {createRuntime} from './runtime.mjs';
import {nextDeadline,positionRate} from './cadence.mjs';

export function createHost({notify,fail}){
  const native=app.isPackaged?process.resourcesPath:
    join(__dirname,'../native',process.platform+'-'+process.arch);
  let active,source,timer,session,inputState='off',pointerState='system',pointerRequest='system';
  let screens=[],due=-Infinity,lastSample=-Infinity,generation=0;
  let stopping=Promise.resolve();
  function status(){return {input:inputState,pointer:pointerState};}
  function receive(event){
    if(!session)return;
    switch(event.type){
      case 'ready':inputState='ready';break;
      case 'limited':
        inputState='limited';
        session.push({type:'reset'});
        pointerState=pointerRequest==='system'?'system':'blocked';
        break;
      case 'system':pointerState='system';break;
      case 'blocked':pointerState='blocked';break;
      case 'styled':pointerState=pointerRequest;break;
      default:
        lastSample=performance.now();
        session.push(event);
        return;
    }
    notify();
  }
  function tick(){
    try{
      if(!active||!session)return;
      source?.drain();
      const now=performance.now();
      if(now>=due-1){
        const mode=active.model.work.position.mode;
        session.poll(now,now-lastSample>50);
        due=nextDeadline(due,now,positionRate(mode,active.prefs.fps));
        active.actor.present(session.frame(now),screens,active.prefs,now);
      }
      timer=setTimeout(tick,Math.max(1,Math.round(due-performance.now())));
    }catch{
      void stop();
      fail('桌面输入或渲染中断，请尝试重新启动角色。');
    }
  }
  function stop(){
    clearTimeout(timer);timer=null;
    active?.actor.hide();active=null;session=null;generation++;
    inputState='off';pointerRequest=pointerState='system';
    const old=source;source=null;
    if(old){
      try{stopping=Promise.resolve(old.stop()).catch(()=>{});}
      catch{stopping=Promise.resolve();}
    }
    return stopping;
  }
  async function configure(model,settings,actor,reset=true){
    if(!actor?.valid||settings.paused){await stop();return;}
    await stopping;
    const changed=!active||actor!==active.actor||reset;
    const fresh=!active;
    active={model,prefs:settings,actor};
    if(changed){
      screens=screen.getAllDisplays();
      session=createRuntime(screen,model,settings,performance.now());
      lastSample=-Infinity;
    }
    const desired=cursorStyle(settings,model.work);
    if(fresh){
      const serial=++generation;
      inputState='starting';
      try{
        // Linux exists only in the isolated integration fixture. The four
        // distributed targets always load the binary beside their own ASAR.
        const test=__A2C_X11_TEST__&&process.platform==='linux'?
          ['python3',join(__dirname,'../../tests/x11-input.py')]:null;
        source=openInput(native,join(__dirname,'images'),e=>{if(serial===generation)receive(e);},test);
      }catch{inputState='limited';}
    }
    if(fresh||desired!==pointerRequest){
      pointerRequest=desired;
      if(!source)pointerState=desired==='system'?'system':'blocked';
      else{
        try{source.style(desired);}
        catch{source.style('system');pointerState='blocked';}
      }
    }
    clearTimeout(timer);
    due=-Infinity;
    tick();
  }
  return {stop,configure,status};
}

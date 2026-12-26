import {bindWork,serializeManifest} from '../../review/sdk.mjs';
import {createLibrary} from './library.mjs';
import {checkPreferences,defaults,cursorStyle} from './preferences.mjs';
import {chooseWork,confirmRemoval,validate} from './dialogs.mjs';
import {connect,filePort,fingerprint,sendBytes,binary} from './bridge.mjs';

const names=asset=>asset.durations.map(([name])=>name);
async function inspect(data){
  const next=await validate(data);
  return {...next,id:await fingerprint(next.bytes)};
}

export function createPanel(){
  const send=connect(receive),files=filePort(send);
  const store=createLibrary(files.storage);
  let info={screens:[],canHide:true},asset,prefs=defaults,warning='',initializing=true;
  let notify=()=>{},busy=()=>{},tail=Promise.resolve(),revision=0,editor;
  let sleeping=false,running=false,staged,serial=0,input='off',pointer='system';
  function snapshot(){
    return {work:asset?.work??null,id:asset?.id,names:asset?names(asset):[],prefs,warning,
      canHide:info.canHide,platform:info.platform,input,pointer,
      library:store.list(),current:asset?store.active:null,
      phase:!asset?(initializing?'loading':'empty'):sleeping?'sleep':prefs.paused?'paused':running?'active':'loading',
      screens:info.screens.map((d,i)=>({id:String(d.id),title:'显示器 '+(i+1)}))};
  }
  function update(){
    send('menu '+(asset?1:0)+' '+Number(prefs.paused)+' '+Number(prefs.pointer!=='system'));
    notify(snapshot());
  }
  function enqueue(action){
    const result=tail.then(action);
    tail=result.catch(()=>{});
    return result;
  }
  function stop(){
    running=false;input='off';pointer='system';
    send('stop');send('actor stop');
  }
  function fail(message){
    stop();
    prefs={...prefs,paused:true};warning=message;
    send('show');update();
  }
  function stage(candidate,id){
    return new Promise((resolve,reject)=>{
      const timeout=setTimeout(()=>finish(false),30000);
      function finish(ok){
        clearTimeout(timeout);staged=null;
        if(ok)resolve();else reject(new Error('角色窗口无法加载模型，请检查显卡或使用较小的模型。'));
      }
      staged={id,finish};
      send('actor begin '+id+' '+candidate.bytes.length);
      sendBytes(send,'actor part ',candidate.bytes);
      send('actor prepare '+JSON.stringify({id,names:names(candidate),idle:candidate.work.events.idle}));
    });
  }
  async function install(candidate,next,{save=true,key=store.active}={}){
    const reload=!next.paused&&(!running||candidate.id!==asset?.id);
    const changed=asset?.id!==candidate.id||JSON.stringify(asset?.work)!==JSON.stringify(candidate.work);
    const reset=reload||changed||prefs.size!==next.size||prefs.screen!==next.screen;
    const ticket=++serial;
    const previous=store.active;
    if(reload)busy(true);
    try{
      // Leave the old actor and selection intact until the new model has
      // decoded in its own window AND the library has committed atomically.
      if(reload)await stage(candidate,ticket);
      if(save)await store.save(candidate,next,key);
      if(changed||previous!==store.active)revision++;
      asset=candidate;prefs=next;warning='';
      if(next.paused)stop();
      else{
        const {work,durations}=asset;
        if(reset)send('actor use '+JSON.stringify({id:reload?ticket:null,work,durations,prefs}));
        else send('actor prefs '+JSON.stringify(prefs));
        if(!running)input='starting';
        running=true;
        send('run '+cursorStyle(prefs,work));
      }
      update();
    }catch(e){
      if(reload)send('actor discard '+ticket);
      throw e;
    }finally{if(reload)busy(false);}
  }

  async function boot(){
    try{
      const saved=await store.load();
      prefs=store.prefs;
      if(!saved)return;
      const candidate=await inspect(saved.data);
      try{await install(candidate,saved.prefs,{save:false});}
      catch(e){asset=candidate;fail(e.message);}
    }catch{
      prefs=store.prefs;
      warning='上次作品无法加载，请从作品库切换或重新导入。';
    }finally{initializing=false;update();}
  }
  function showEditor(){
    if(!asset||editor)return;
    const frame=document.createElement('iframe'),studio=document.getElementById('studio');
    const owner=editor={revision};
    const owned=action=>enqueue(async()=>{
      if(editor!==owner)throw new Error('编辑器已关闭。');
      return action();
    }).catch(e=>({error:e.message}));
    // An inline same-origin document works on both file-backed webviews.
    // Keep a revision check even if a tray action changes the active work.
    window.a2cEditor={
      load:async()=>({work:asset.work,bytes:asset.bytes}),
      async open(){
        const data=await chooseWork();
        return data?owned(()=>inspect(data)):{canceled:true};
      },
      save:(bytes,json)=>owned(async()=>{
        const checked=await validate({bytes,json});
        return files.exportFile(json?'json':'glb',json?serializeManifest(checked.work):checked.bytes);
      }),
      apply:(bytes,json,imported)=>owned(async()=>{
        if(!asset||owner.revision!==revision)throw new Error('桌面作品已变更，请先导出草稿再重新打开。');
        const next=await inspect({bytes,json});
        if(editor!==owner)throw new Error('编辑器已关闭。');
        await install(next,prefs,{key:imported||next.id!==asset.id?null:store.active});
        owner.revision=revision;
        return {paused:prefs.paused};
      })
    };
    frame.title='作品编辑器';frame.srcdoc=__EDITOR_HTML__;
    studio.hidden=false;studio.append(frame);send('editor');
    document.getElementById('back').onclick=()=>{
      frame.remove();studio.hidden=true;editor=null;delete window.a2cEditor;
      send('back');
    };
  }
  async function importWork(data){
    if(!data)return;
    await install(await inspect(data),prefs,{key:null});
    if(!data.json&&!data.archive)showEditor();
    return {message:prefs.paused?'作品已载入，点「继续显示」启用。':'作品已载入。'};
  }
  async function perform(action,value){
    if(['quit','hide'].includes(action)){send(action);return;}
    if(action==='editor'){showEditor();return;}
    const selected=store.active;
    try{
      if(action==='import'){
        value=await chooseWork();
        if(!value)return;
        action='drop';
      }
      return await enqueue(async()=>{
        if(action==='drop')return importWork(value);
        if(action==='switch'){
          const candidate=await inspect(await store.read(value));
          await install(candidate,prefs,{key:value});
          return {message:'已切换到「'+candidate.work.title+'」。'};
        }
        if(action==='remove'){
          const item=store.list().find(e=>e.key===value);
          if(!item||!await confirmRemoval(item.title))return;
          const active=store.active===value;
          await store.remove(value);
          if(active){stop();asset=null;revision++;warning='';}
          update();return {message:'已从作品库移除。'};
        }
        if(!asset)throw new Error('请先导入作品。');
        if(selected!==store.active&&['export','folder','position'].includes(action))
          throw new Error('当前作品已切换，请重新操作。');
        if(action==='settings'||action==='pause'){
          const patch=action==='pause'?{paused:!prefs.paused}:value;
          return install(asset,checkPreferences(patch,prefs));
        }
        if(action==='position'){
          const work=bindWork({...asset.work,position:value},names(asset));
          return install({...asset,work},prefs);
        }
        if(action==='export'||action==='folder'){
          const json=binary(serializeManifest(asset.work)),bytes=asset.bytes;
          const result=action==='export'?
            await files.exportFile('zip',await validate({bytes,json},true)):
            await files.exportFile('folder-'+json.length,json,bytes);
          if(!result.canceled)return {message:action==='export'?'已导出作品 ZIP。':'已在所选位置新建作品文件夹。'};
        }
      });
    }catch(e){return {error:e.message||'操作失败，请重试。'};}
  }
  function receive(message){
    const [type,value]=message.split(' ',2);
    switch(type){
      case 'reply':files.receive(message);return;
      case 'boot':info=JSON.parse(message.slice(5));void enqueue(boot);return;
      case 'screens':info.screens=JSON.parse(message.slice(8));break;
      case 'prepared':case 'rejected':if(staged?.id===+value)staged.finish(type==='prepared');return;
      case 'fault':fail('桌面角色无法显示，已恢复系统指针。请重新启用角色。');return;
      case 'sleep':sleeping=true;break;
      case 'wake':sleeping=false;break;
      case 'input':input=value;break;
      case 'pointer':pointer=value;break;
      case 'tray':
        void perform(value==='restore'?'settings':value,{pointer:'system'}).then(result=>{
          if(result?.error){warning=result.error;send('show');update();}
        });return;
      default:return;
    }
    notify(snapshot());
  }
  send('ready');
  return {
    snapshot:async()=>snapshot(),
    model:async()=>asset?{id:asset.id,bytes:asset.bytes,names:names(asset),idle:asset.work.events.idle}:null,
    busy:fn=>{busy=fn;},subscribe:fn=>{notify=fn;},perform
  };
}

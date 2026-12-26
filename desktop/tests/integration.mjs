// End-to-end exercise on a disposable X server. This fixture has no production
// switch. build/web.mjs --x11-test must explicitly compile it into a dev app.
import assert from 'node:assert/strict';
import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdir,mkdtemp,readFile,writeFile,rm,copyFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {_electron} from 'playwright-core';
import {exportArchive,exportWork,readSelection,verifyInWorker} from '../src/files.mjs';
import {root} from '../build/targets.mjs';
process.chdir(root);
assert.equal(process.platform,'linux');
assert.ok(process.env.DISPLAY&&process.env.A2C_ISOLATED_DISPLAY===process.env.DISPLAY,'Test only on an isolated display');
const exec=promisify(execFile);
const run=resolve('test-runs');
await mkdir(run,{recursive:true});
const tmp=await mkdtemp(join(run,'profile-'));
const errors=[];
const exe=process.env.A2C_ELECTRON;
const args=['--no-sandbox','--disable-dev-shm-usage',...(process.env.A2C_CPU?['--disable-webgl','--disable-gpu']:['--use-angle=swiftshader','--enable-unsafe-swiftshader']),
  '--user-data-dir='+tmp,process.env.A2C_APP||'out/app'];
async function until(test,message,timeout=14000){
  const start=Date.now();
  while(Date.now()-start<timeout){
    const value=await test();
    if(value)return value;
    await delay(55);
  }
  throw new Error('Timed out waiting for '+message);
}
async function launch(){
  const app=await _electron.launch({executablePath:exe,args,timeout:70000});
  app.on('window',p=>{
    p.on('pageerror',e=>{errors.push(e.message);console.error(e);});
    p.on('console',m=>{if(m.type()==='error')console.log('console:',m.text().slice(0,250));});
  });
  const panel=await app.firstWindow();
  try{await panel.waitForSelector('#welcome:not([hidden]),#actions button',{timeout:70000});}
  catch(e){await app.close();throw e;}
  return {app,panel};
}
const inject=(action,...values)=>exec('python3',['tests/x11-fixture.py',action,...values.map(String)]);
let {app,panel}=await launch();
const state=()=>panel.evaluate(()=>window.a2cPanel.snapshot());
const perform=(action,value)=>panel.evaluate(([k,v])=>window.a2cPanel.perform(k,v),[action,value]);
const actor=()=>app.windows().find(w=>w.url().endsWith('overlay.html'));
const info=()=>app.evaluate(({BrowserWindow})=>{
  const win=BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().endsWith('overlay.html'));
  return win?{exists:true,visible:win.isVisible(),focus:win.isFocused(),bounds:win.getBounds()}:
    {exists:false,visible:false};
});
let receiver,received='';
const select=paths=>app.evaluate(({dialog},files)=>{
  dialog.showOpenDialog=async()=>({canceled:false,filePaths:files});
},paths);
const worker=resolve('out/app/validator.cjs');
const originalZip=join(tmp,'work.zip'),secondZip=join(tmp,'second.zip');
const packageFiles=dir=>['model.glb','manifest.json'].map(name=>resolve(dir,name));
async function packExample(dir,path){
  const data=await readSelection(packageFiles(dir));
  const candidate=await verifyInWorker(worker,data);
  await exportArchive(worker,path,candidate);
}
try{
  assert.equal((await state()).phase,'empty');
  assert.equal((await state()).input,'off');
  assert.equal((await info()).exists,false);
  await panel.screenshot({path:join(run,'empty.png')});
  const invalidZip=join(tmp,'bad.zip');
  await writeFile(invalidZip,'bad zip');
  await select([invalidZip]);
  assert.match((await perform('import')).error,/ZIP/);
  assert.equal((await state()).phase,'empty');
  if(process.env.A2C_TEST_WORK)await copyFile(process.env.A2C_TEST_WORK,originalZip);
  else await packExample('../examples/nunu-desktop',originalZip);
  await select([originalZip]);
  await panel.locator('#firstImport').click();
  await panel.waitForSelector('#actions button',{timeout:70000});
  assert.equal(await panel.locator('[data-clip="fall"]').innerText(),(await state()).work.clipLabels?.fall??'fall');
  assert.equal((await state()).library.length,1);
  await rm(originalZip);
  console.log('PASS clean shell without input, rejected invalid ZIP, installed separate work and deleted source ZIP');
  assert.equal((await state()).work.title,'琴音努努');
  await until(async()=>(await state()).input==='ready','input fixture');
  await panel.locator('#toast').waitFor({state:'hidden'});
  await panel.screenshot({path:join(run,'panel.png')});
  assert.equal((await state()).prefs.size,96);
  assert.equal((await state()).work.position.mode,'follow');
  assert.equal((await panel.locator('#actions button').count()),10);
  for(const clip of ['punchLeft','punchRight','pat','wave','lucky']){
    const item=panel.locator('[data-clip="'+clip+'"]');
    assert.equal(await item.innerText(),(await state()).work.clipLabels[clip]);
  }
  for(const clip of ['follow','fall']){
    const button=panel.locator('[data-clip="'+clip+'"]');
    await button.click();
    await panel.waitForSelector('[data-clip="'+clip+'"][aria-pressed=true]');
    if(clip==='fall'){
      await delay(760);
      await panel.screenshot({path:join(run,'solo-fall.png')});
    }
  }
  await panel.locator('[data-clip="lucky"]').click();
  await panel.waitForSelector('[data-clip="lucky"][aria-pressed=true]');
  await panel.locator('[data-mode="fixed"]').click();
  await until(async()=>(await state()).work.position.mode==='fixed','fixed mode');
  await until(async()=>!(await info()).visible,'own window unobstructed');
  console.log('PASS panel, real model, solo playback and own-window overlap');
  const size=await app.evaluate(({screen})=>screen.getPrimaryDisplay().size);
  const cx=Math.floor(size.width/2),cy=Math.floor(size.height/2);
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getFocusedWindow().close());
  await until(async()=>(await info()).visible&&panel.isClosed(),'panel renderer released');
  assert.equal((await info()).focus,false);
  receiver=spawn('python3',['tests/x11-fixture.py','receiver'],{stdio:['ignore','pipe','inherit']});
  receiver.stdout.on('data',buffer=>{received+=buffer;});
  await until(()=>received.includes('ready'),'receiver');
  async function assertOnTop(file){
    const path=join(run,file);
    const area='140x140+'+(cx-70)+'+'+(cy-70);
    // Mapped windows can precede their first composited WebGL frame. Require
    // visible pixels at the click site before accepting a click-through test.
    const start=Date.now();
    let colors=0;
    do{
      await delay(150);
      await exec('import',['-window','root',path]);
      const {stdout}=await exec('convert',[path,'-crop',area,'-format','%k','info:']);
      colors=Number(stdout);
    }while(colors<=400&&Date.now()-start<8500);
    assert.ok(colors>400,'The figure must visibly cover the receiver at the click position. Observed colors '+colors);
    console.log('PASS visible actor ('+colors+' colors at click position, '+(Date.now()-start)+' ms)');
  }
  await assertOnTop('before-click.png');
  const overlay=actor();
  await overlay.evaluate(()=>{
    window.plays=[];
    const stage=document.querySelector('main');
    new MutationObserver(()=>window.plays.push(stage.dataset.clip)).observe(stage,{attributes:true,attributeFilter:['data-clip']});
  });
  const clips=()=>overlay.evaluate(()=>window.plays);
  const played=name=>until(async()=>(await clips()).includes(name),'real clip '+name,8500);
  await inject('left',cx,cy);
  await until(()=>received.includes('input 1 '+cx+' '+cy),'click under the figure');
  await played('pat');
  await inject('left',cx,cy+25);
  await played('lucky');
  await inject('left',cx+96,cy);
  await played('punchLeft');
  await inject('right',cx,cy);
  await played('punchRight');
  await inject('middle',cx,cy);
  await played('wave');
  assert.deepEqual((await clips()).filter(c=>c!=='idle'),['pat','lucky','punchLeft','punchRight','wave']);
  await until(()=>received.includes('input 2 '+cx+' '+cy),'middle click reached underlying window');
  assert.equal((await info()).focus,false);
  assert.equal((received.match(/input 1/g)??[]).length,3);
  assert.ok(received.includes('input 3'));
  console.log('PASS independent window received clicks through actor, observed',await clips());
  await inject('orbit',cx,cy,1.1);
  assert.ok(!(await clips()).includes('dizzy'));
  await delay(450);
  await inject('orbit',cx,cy,2.28);
  await played('dizzy');
  console.log('PASS 1.1 turns ignored, 2.28 turns triggered dizzy');
  await assertOnTop('pass-through.png');
  await app.evaluate(({app})=>app.emit('second-instance'));
  panel=await until(()=>app.windows().find(w=>w.url().endsWith('panel.html')),'recreate panel');
  await panel.waitForSelector('#actions button',{timeout:70000});
  await perform('settings',{pointer:'amber'});
  await until(async()=>(await state()).pointer==='blocked','pointer fallback');
  await perform('settings',{pointer:'system'});
  await perform('pause');
  assert.equal((await state()).input,'off');
  assert.equal((await info()).exists,false);
  await until(()=>overlay.isClosed(),'paused overlay released');
  await inject('left',cx,cy);await delay(600);
  assert.equal((await info()).exists,false);
  await perform('pause');
  await until(async()=>(await state()).input==='ready','resume');
  await perform('hide');
  await perform('position',{mode:'follow',speed:820,distance:80});
  await inject('move',cx+320,cy);
  await until(async()=>{
    const {bounds}=await info();
    return Math.abs(bounds.x+bounds.width/2-(cx+240))<2;
  },'follow standoff');
  const chase=actor().locator('main');
  const clipFor=async()=>chase.getAttribute('data-clip');
  const orientation=async()=>JSON.parse(await chase.getAttribute('data-orientation'));
  await until(async()=>await clipFor()==='idle','rest before slow travel');
  await chase.evaluate(stage=>{
    window.strides=[];
    new MutationObserver(()=>window.strides.push(stage.dataset.clip))
      .observe(stage,{attributes:true,attributeFilter:['data-clip']});
  });
  await inject('crawl',cx+320,cy);
  await until(async()=>{
    const {bounds}=await info();
    return await clipFor()==='idle'&&Math.abs(bounds.x+bounds.width/2-(cx+300))<2;
  },'slow travel complete');
  assert.deepEqual(await chase.evaluate(()=>window.strides),['follow','idle']);
  console.log('PASS one continuous run over 60 sparse mouse samples');
  await inject('move',52,cy);
  await until(async()=>await clipFor()==='follow'&&(await orientation())[0]<-.1,'leftward run');
  await until(async()=>await clipFor()==='fall','real distance-triggered fall');
  const landing=(await info()).bounds;
  const heading=await orientation();
  assert.ok(heading[0]<-.8&&!heading[1],'fall retains the leftward run without mirroring the rig');
  await inject('move',size.width-44,cy);
  await delay(570);
  assert.equal(await clipFor(),'fall');
  assert.deepEqual((await info()).bounds,landing);
  assert.deepEqual(await orientation(),heading);
  await until(async()=>await clipFor()==='follow'&&(await orientation())[0]>.1,'turn and resume pursuit');
  assert.ok(!(await orientation())[1]);
  await until(async()=>await clipFor()==='idle','catch up during cooldown');
  console.log('PASS directional run, stationary fall, reversed target, recovery and cooldown');
  await app.evaluate(({dialog,BrowserWindow})=>{
    dialog.showOpenDialog=async()=>{
      const actor=BrowserWindow.getAllWindows().find(win=>win.webContents.getURL().endsWith('overlay.html'));
      if(!actor||actor.isVisible())throw new Error('actor covered the modal dialog');
      return {canceled:true,filePaths:[]};
    };
  });
  assert.deepEqual(await perform('import'),{});
  await until(async()=>(await info()).visible,'actor reappears after canceling the picker');
  await perform('position',{mode:'attach'});
  await inject('move',24,28);
  await until(async()=>{
    const {bounds}=await info();
    return bounds.x===0&&bounds.y===0;
  },'screen edge attachment');
  await until(async()=>(await actor().locator('main').evaluate(e=>e.style.transform)).includes('-55px'),'hotspot alignment');
  console.log('PASS pointer refusal, pause/resume, follow, bind and viewport clipping');
  receiver.kill();receiver=null;
  await app.evaluate(({app})=>app.emit('second-instance'));
  await until(()=>panel.evaluate(()=>!document.hidden),'resume panel');
  await panel.locator('#editor').click();
  const editor=await until(()=>app.windows().find(w=>w.url().endsWith('editor.html')),'open editor');
  await editor.waitForSelector('#stage.ready',{timeout:70000});
  assert.equal(await editor.locator('#title').inputValue(),'琴音努努');
  assert.ok(await editor.locator('#followTools').isHidden());
  await editor.locator('[data-mode=follow]').click();
  const original=await editor.locator('#manifest').textContent();
  await editor.locator('#chaseDemo').click();
  await editor.locator('#action').filter({hasText:'fall'}).waitFor({timeout:12000});
  assert.equal((await state()).work.position.mode,'attach','simulation should only affect the editor');
  await editor.locator('#action').filter({hasText:'idle'}).waitFor({timeout:16000});
  assert.equal(await editor.locator('#manifest').textContent(),original);
  await editor.locator('#overview').click();
  await editor.locator('[data-mode=attach]').click();
  console.log('PASS wide preview, authored trip and unaffected desktop');
  await editor.getByRole('button',{name:'编辑点黄衫抱币'}).click();
  assert.equal(await editor.locator('#when-1-shape').inputValue(),'rect');
  assert.equal(await editor.locator('#when-1-area').isVisible(),true);
  await editor.screenshot({path:join(run,'region.png')});
  await editor.keyboard.press('Escape');
  await editor.getByRole('button',{name:'编辑跑得太急'}).click();
  assert.equal(await editor.locator('#ruleTravel').inputValue(),'hold');
  assert.equal(await editor.locator('#ruleFacing').inputValue(),'heading');
  await editor.keyboard.press('Escape');
  await editor.locator('#presetTab').click();
  await editor.locator('#title').fill('琴音努努 · 桌面测试');
  await editor.locator('#map-leftClick').selectOption('wave',{force:true});
  await editor.locator('#sendDesktop').click();
  await until(async()=>(await state()).work.title==='琴音努努 · 桌面测试','apply editor');
  assert.equal((await state()).work.events.leftClick,'wave');
  await editor.screenshot({path:join(run,'editor.png')});
  await editor.close();
  await perform('settings',{size:158,fps:60});
  console.log('PASS reopened panel, standalone editor and applied changes');
  const invalid=join(tmp,'bad.glb');
  await writeFile(invalid,'not a model');
  await select([invalid]);
  assert.ok((await perform('import')).error);
  assert.equal((await state()).work.title,'琴音努努 · 桌面测试');
  await select([tmp]);
  const exported=await perform('folder');
  assert.ok(exported.message);
  const saved=JSON.parse(await readFile(join(tmp,'Any2Cursor','manifest.json')));
  assert.equal(saved.events.leftClick,'wave');
  const editedZip=join(tmp,'desktop.zip');
  await app.evaluate(({dialog},filePath)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath});},editedZip);
  assert.ok((await perform('export')).message);
  const copy=await verifyInWorker(worker,await readSelection([editedZip]));
  assert.deepEqual(copy.work,saved);
  await select([editedZip]);
  assert.ok((await perform('import')).message);
  assert.equal((await state()).library.length,1);
  const oldKey=(await state()).current;
  if(process.env.A2C_TEST_SECOND)await copyFile(process.env.A2C_TEST_SECOND,secondZip);
  else await packExample('../examples/miso',secondZip);
  const secondWork=await verifyInWorker(worker,await readSelection([secondZip]));
  const second=await exportWork(tmp,secondWork);
  await select(packageFiles(second));
  const imported=await perform('import');
  assert.ok(!imported.error,imported.error);
  assert.equal((await state()).work.title,'味噌');
  assert.equal((await state()).library.length,2);
  await panel.locator('#library').click();
  await panel.screenshot({path:join(run,'library.png')});
  await panel.getByRole('button',{name:'切换到 琴音努努 · 桌面测试'}).click();
  await until(async()=>(await state()).current===oldKey,'restored edited work');
  assert.equal((await state()).work.events.leftClick,'wave');
  await perform('settings',{paused:true});
  console.log('PASS rejection preserved work, ZIP/folder export, import deduplication, custom GLB and library switch');
  await app.close();
  ({app,panel}=await launch());
  assert.equal((await state()).library.length,2);
  assert.equal((await state()).current,oldKey);
  assert.equal((await state()).work.events.leftClick,'wave');
  assert.equal((await state()).prefs.size,158);
  assert.equal((await state()).prefs.fps,60);
  assert.equal((await state()).phase,'paused');
  assert.equal((await info()).exists,false);
  await perform('pause');
  assert.equal((await state()).phase,'active');
  console.log('PASS clean restart, saved preferences and no renderer exceptions');

  async function openEditor(){
    await perform('editor');
    const window=await until(()=>app.windows().find(w=>w.url().endsWith('editor.html')),'open editor');
    await window.waitForSelector('#stage.ready',{timeout:70000});
    return window;
  }
  async function drop(paths){
    await panel.evaluate(()=>{
      const input=document.createElement('input');
      input.type='file';input.id='dragSample';input.multiple=true;input.hidden=true;
      document.body.append(input);
    });
    await panel.locator('#dragSample').setInputFiles(paths);
    await panel.evaluate(()=>{
      const input=document.getElementById('dragSample'),dataTransfer=new DataTransfer();
      for(const file of input.files)dataTransfer.items.add(file);
      input.remove();
      for(const type of ['dragover','drop'])window.dispatchEvent(new DragEvent(type,{dataTransfer,cancelable:true}));
    });
    await until(()=>panel.evaluate(()=>!document.body.matches('.pending,.preparing')),'drop completed',45000);
  }
  const other=await openEditor();
  await select([secondZip]);
  await other.locator('#upload').click();
  await until(async()=>await other.locator('#title').inputValue()==='味噌','read ZIP in editor');
  assert.equal((await state()).current,oldKey);
  await other.locator('#title').fill('新映射');
  await other.locator('#sendDesktop').click();
  await until(async()=>(await state()).work.title==='新映射','apply second draft');
  assert.equal((await state()).library.length,3);
  const draftKey=(await state()).current;
  await other.locator('#title').fill('第二次编辑');
  await other.locator('#sendDesktop').click();
  await until(async()=>(await state()).work.title==='第二次编辑','apply edit in place');
  assert.equal((await state()).current,draftKey);
  assert.equal((await state()).library.length,3);
  await perform('switch',oldKey);
  await other.locator('#sendDesktop').click();
  await other.locator('#message').filter({hasText:'桌面作品已变更'}).waitFor();
  assert.equal((await state()).current,oldKey);
  const draftFile=join(tmp,'draft.json');
  const draftModel=join(tmp,'draft.glb');
  await app.evaluate(({dialog},[json,glb])=>{
    dialog.showSaveDialog=async(_owner,options)=>({canceled:false,filePath:options.defaultPath==='manifest.json'?json:glb});
  },[draftFile,draftModel]);
  await other.locator('#save').click();
  await other.locator('#message').filter({hasText:'已导出配置'}).waitFor();
  await other.locator('#download').click();
  await other.locator('#message').filter({hasText:'已导出模型'}).waitFor();
  const roundTrip=await verifyInWorker(worker,await readSelection([draftFile,draftModel]));
  assert.equal(roundTrip.work.title,'第二次编辑');
  assert.deepEqual(roundTrip.bytes,secondWork.bytes);
  assert.equal((await state()).current,oldKey);
  await other.close();
  console.log('PASS editor ZIP import, explicit apply, same-model edits, stale editor protection');

  await drop([secondZip]);
  const switched=await state();
  assert.equal(switched.work.title,'味噌');
  assert.equal(switched.library.length,3);
  await drop([invalidZip]);
  assert.equal((await state()).current,switched.current);
  await app.evaluate(({dialog})=>{dialog.showMessageBox=async()=>({response:0});});
  await perform('remove',switched.current);
  assert.equal((await state()).current,switched.current);
  await app.evaluate(({dialog})=>{dialog.showMessageBox=async()=>({response:1});});
  await perform('remove',switched.current);
  assert.equal((await state()).phase,'empty');
  assert.equal((await state()).input,'off');
  assert.equal((await info()).exists,false);
  assert.equal((await state()).library.length,2);
  await perform('switch',draftKey);
  assert.equal((await state()).work.title,'第二次编辑');
  await perform('pause');
  await drop([join(second,'model.glb')]);
  const bare=await state();
  assert.equal(bare.work.title,'model');
  assert.deepEqual(bare.work.events,{idle:secondWork.durations[0][0]});
  assert.equal(bare.phase,'paused');
  assert.equal((await info()).exists,false);
  await until(()=>app.windows().some(w=>w.url().endsWith('editor.html')),'automatic editor for bare GLB');
  console.log('PASS drag and drop, failed load rollback, confirmed removal, shared model retention, bare GLB');

  await app.close();
  await writeFile(join(tmp,'works','models',bare.id+'.glb'),'damaged');
  ({app,panel}=await launch());
  assert.equal((await state()).phase,'empty');
  assert.ok((await state()).warning);
  assert.equal((await state()).input,'off');
  await perform('switch',oldKey);
  assert.equal((await state()).work.events.leftClick,'wave');
  await drop(packageFiles(second));
  assert.equal((await state()).work.title,'味噌');
  assert.equal((await state()).phase,'paused');
  assert.deepEqual(errors,[]);
  console.log('PASS corrupted saved model stays idle and can be recovered without losing other entries');
}finally{
  receiver?.kill();
  if(app)await app.close().catch(()=>{});
}

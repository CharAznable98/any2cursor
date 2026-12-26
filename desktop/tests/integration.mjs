// Isolated browser documents connected through the production C bridge.
// Linux fixture only. No OS events are injected and no user library is read.
import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
import {createInterface} from 'node:readline';
import {mkdir,mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';
import {chromium,webkit} from 'playwright-core';
import {packArchive,unpackArchive} from '../src/archive.mjs';
import {sample,work} from './fixture.mjs';

const temp=await mkdtemp(join(tmpdir(),'a2c-webview-'));
const driver=join(temp,'shell');
execFileSync(process.env.CC||'cc',['-O2','-Wall','-Wextra','-Werror','tests/shell-driver.c',
  'native/shell.c','native/storage-posix.c','-o',driver]);
// Exercise process-boundary behavior independently of browser rendering.
// Use a throwaway library, including a transfer interrupted by stop.
const probe=join(temp,'protocol');
await mkdir(probe);
const protocol=execFileSync(driver,{cwd:probe,encoding:'utf8',input:[
  'p ready','a ready','a run amber','a quit','a read 8 desktop.json','a bounds 4 5 40 40',
  'p begin','p append AQ==','p stop','p write 9 desktop.json',
  'p begin','p append AQ=A','p write 10 desktop.json',
  'p begin','p append AQ==','p write 11 ../desktop.json','p read 12 desktop.json',
  'p run system','a bounds 0 0 5000 1','a bounds -90 45 100 100',
  't 10','t 20','t 30','a drawn','t 40','! 1','t 9010','! 0','t 9020','t 12521',''
].join('\n')}).trim().split('\n');
assert.deepEqual(protocol.filter(v=>v.startsWith('p reply ')),[
  'p reply 9 error','p reply 10 error','p reply 11 error','p reply 12 missing'
]);
assert.deepEqual(protocol.filter(v=>/^[rbw] /.test(v)),['r S','b -90 45 100 100','r S']);
assert.equal(protocol.filter(v=>v==='a tick 70 90').length,4);
assert.equal(protocol.filter(v=>v==='p fault').length,1);
const out=resolve('test-runs',String(Date.now()));
await mkdir(out,{recursive:true});
console.log('Evidence',out);
const apple=process.env.A2C_WEBKIT==='1';
const browser=apple?await webkit.launch({headless:true,executablePath:process.env.A2C_WEBKIT_BIN}):await chromium.launch({headless:true,
  executablePath:process.env.CHROMIUM||'/usr/bin/chromium',
  args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage']});
const errors=[];
const supplied=process.env.A2C_TEST_WORK;
const input=join(temp,'work.zip');
const data=supplied?await readFile(supplied):await packArchive({work,bytes:sample.bytes});
const asset=await unpackArchive(data),source=JSON.parse(new TextDecoder().decode(asset.json));
await writeFile(input,data);
async function launch(){
  const driverProcess=spawn(driver,[],{cwd:temp,stdio:['pipe','pipe','inherit']});
  const history=[];
  const ctx=await browser.newContext({acceptDownloads:false});
  const p=await ctx.newPage(),a=await ctx.newPage();
  await p.setViewportSize({width:1050,height:802});
  await a.setViewportSize({width:158,height:158});
  let delivery=Promise.resolve(),closed=false;
  const inject=(page,message)=>page.evaluate(text=>window.testReceive(text),message);
  const lines=createInterface({input:driverProcess.stdout});
  lines.on('line',line=>{
    const dest=line[0],value=line.slice(2);
    if(dest==='a'||dest==='p'){
      delivery=delivery.then(()=>!closed&&inject(dest==='p'?p:a,value)).catch(e=>{if(!closed)errors.push(e.message);});
    }else history.push(line);
  });
  for(const [name,page] of [['panel',p],['overlay',a]]){
    page.setDefaultTimeout(30000);
    page.on('pageerror',e=>{errors.push(e.message);console.error(name,e.message);});
    page.on('console',m=>{if(m.type()==='error')console.error(name,m.text().slice(0,180));});
    const origin='https://app.any2cursor.invalid/';
    const directory=resolve('out/integration');
    await page.route(/^https?:/,route=>{
      const url=route.request().url();
      if(url.startsWith(origin)&&/^[a-z0-9./-]+$/.test(url.slice(origin.length))&&!url.includes('..'))
        return route.fulfill({path:join(directory,url.slice(origin.length))});
      errors.push('External request '+url);return route.abort();
    });
    await page.exposeFunction('testPost',text=>{
      if(!closed)driverProcess.stdin.write((page===p?'p ':'a ')+text+'\n');
    });
    await page.addInitScript(apple=>{
      if(window!==top)return;
      document.addEventListener('securitypolicyviolation',e=>console.error('CSP',e.blockedURI,e.violatedDirective));
      const postMessage=text=>void window.testPost(text);
      if(apple){
        window.webkit={messageHandlers:{a2c:{postMessage}}};
        window.testReceive=text=>window.a2cReceive(text);
      }else{
        window.chrome??={};
        window.chrome.webview={postMessage,addEventListener:(_,fn)=>{window.testReceive=text=>fn({data:text});}};
      }
    },apple);
    await page.goto(apple||process.env.A2C_TEST_FILE?pathToFileURL(join(directory,name+'.html')).href:origin+name+'.html');
  }
  const tick=async(x,y,events='')=>a.evaluate(text=>{
    window.testReceive(text);
    return JSON.parse(document.querySelector('main').dataset.frame);
  },'tick '+x+' '+y+'\n'+events);
  return {p,a,history,tick,bridge:driverProcess.stdin,async close(){
    closed=true;driverProcess.stdin.end();await ctx.close();
  }};
}
async function choose(p,id,path){
  const event=p.waitForEvent('filechooser');
  await p.click(id);
  await (await event).setFiles(path);
}
const active=p=>p.locator('#phase').filter({hasText:'桌面运行中'}).waitFor();
const slider=(control,value)=>control.evaluate((el,v)=>{
  el.value=v;el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));
},String(value));

let app;
try{
  app=await launch();
  const {p,a,tick,history,bridge}=app;
  await p.waitForSelector('#welcome');
  assert.ok(await p.locator('.brand img').evaluate(img=>img.complete&&img.naturalWidth>0));
  await p.screenshot({path:join(out,'welcome.png')});
  await writeFile(join(temp,'bad.zip'),'bad');
  await choose(p,'#firstImport',join(temp,'bad.zip'));
  await p.waitForSelector('#toast.error');
  assert.match(await p.textContent('#toast'),/ZIP/);
  await choose(p,'#firstImport',input);
  await active(p);
  await p.waitForSelector('#actions button');
  assert.equal(await p.textContent('#name'),source.title);
  await p.screenshot({path:join(out,'panel.png')});
  const frame=await tick(960,540);
  assert.equal(frame.playback.clip,source.events.idle);
  const moving=await tick(1170,540,'motion 1170 540 0 0 100');
  assert.ok(moving.center.x>frame.center.x);
  assert.ok(moving.center.x-frame.center.x<=30.001);
  if(source.position.clearance){
    assert.equal(await p.locator('#actions button').count(),10);
    await slider(p.locator('#size'),192);
    await p.locator('#modeHint').filter({hasText:'110 DIP'}).waitFor();
    await a.setViewportSize({width:316,height:316});
    const f=await tick(1050,540);
    assert.equal(f.center.x,940);
    assert.equal((await tick(1050,540,'leftDown 1050 540 1 0 110\nleftUp 1050 540 0 0 120')).playback.clip,'punchLeft');
    assert.equal((await tick(940,509,'leftDown 940 509 1 0 150\nleftUp 940 509 0 0 160')).playback.clip,'pat');
    assert.equal((await tick(940,591,'leftDown 940 591 1 0 180\nleftUp 940 591 0 0 200')).playback.clip,'lucky');
    assert.equal((await tick(1050,540,'rightDown 1050 540 2 0 230')).playback.clip,'punchRight');
    assert.equal((await tick(1050,540,'rightUp 1050 540 0 0 240\nmiddleDown 1050 540 4 0 250')).playback.clip,'wave');
    await p.screenshot({path:join(out,'large.png')});
  }
  const side=await tick(-400,250,'motion -400 250 0 0 400');
  assert.equal(side.display.id,'2');assert.equal(side.center.x,source.position.clearance?850:960);
  await p.click('#pause');await p.locator('#phase').filter({hasText:'已暂停'}).waitFor();
  await a.waitForSelector('canvas',{state:'detached'});
  assert.ok(history.includes('s stop'));
  await p.click('#pause');await active(p);
  bridge.write('! 1\n');await p.locator('#phase').filter({hasText:'休眠中'}).waitFor();
  bridge.write('! 0\n');await active(p);
  await p.click('#editor');
  const editor=p.frameLocator('#studio iframe');
  await editor.locator('#stage.ready').waitFor();
  assert.equal(await editor.locator('#title').inputValue(),source.title);
  if(source.position.clearance){
    assert.equal(await editor.locator('#position-ratio').inputValue(),'54');
    await editor.locator('button[data-mode=fixed]').click();
    await editor.locator('button[data-mode=follow]').click();
    assert.equal(await editor.locator('#position-margin').inputValue(),'6');
  }
  await p.screenshot({path:join(out,'editor.png')});
  await editor.locator('#title').fill(source.title+' · 本机');
  await editor.locator('#sendDesktop').click();
  await p.locator('#name').filter({hasText:'本机'}).waitFor({state:'attached'});
  await p.click('#back');
  await p.click('#export');await p.locator('#toast').filter({hasText:'已导出作品'}).waitFor();
  await p.click('#folder');await p.locator('#toast').filter({hasText:'新建作品文件夹'}).waitFor();
  const exported=await unpackArchive(await readFile(join(temp,'export.zip')));
  assert.deepEqual(exported.bytes,asset.bytes);
  assert.deepEqual(JSON.parse(new TextDecoder().decode(exported.json)),{...source,title:source.title+' · 本机'});
  assert.deepEqual(new Uint8Array(await readFile(join(temp,'Any2Cursor','model.glb'))),asset.bytes);
  assert.ok(history.some(line=>line.startsWith('b ')));
  await app.close();
  app=await launch();
  const panel=app.p;
  await active(panel);assert.equal(await panel.textContent('#name'),source.title+' · 本机');
  if(source.position.clearance)assert.equal(await panel.inputValue('#size'),'192');
  await panel.click('#library');await panel.click('#shelf button.subtle');
  await panel.click('#confirm button[value=yes]');await panel.waitForSelector('#welcome');
  assert.equal(await panel.textContent('#total'),'0');
  assert.deepEqual(errors,[]);
  console.log('PASS',source.title,'import, real overlay, input, pause, resume, editor, export, reopen, remove');
}catch(e){
  if(app){
    console.error('Panel',await app.p.locator('body').innerText().then(v=>v.slice(-360)).catch(()=>'?'));
    console.error('Native',app.history.slice(-8),'Page',errors.slice(-8));
    await app.p.screenshot({path:join(out,'failure.png')}).catch(()=>{});
  }
  throw e;
}finally{
  await app?.close();await browser.close();await rm(temp,{force:true,recursive:true});
}

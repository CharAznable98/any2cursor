"""Load the two complete offline pages into a local Chromium test browser.
Only projects generated here are used. Verify downloads byte-for-byte.
"""
from pathlib import Path
import os,json
from playwright.sync_api import sync_playwright
root=Path(__file__).resolve().parents[2]
here=Path(__file__).resolve().parent
build=here/'build'
def load(browser,path,w=1080,h=780):
    page=browser.new_page(viewport={'width':w,'height':h},reduced_motion='reduce')
    page.set_default_timeout(65000)
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.on('request',lambda r:errors.append(r.url) if r.url.startswith(('http:','https:')) else None)
    page.on('console',lambda m:errors.append(m.text) if m.type=='error' else None)
    page.set_content(path.read_text(encoding='utf8'))
    return page

def download(page,selector,model):
    with page.expect_download() as request:page.click(selector)
    part=request.value
    assert part.suggested_filename==model.name,part.suggested_filename
    data=part.path().read_bytes()
    if model.suffix=='.json':assert json.loads(data)==json.loads(model.read_bytes())
    else:assert data==model.read_bytes()

def snapshot(page,name):
    if os.getenv('SNAPS'):
        page.screenshot(path=str(build/(name+'.png')))
def inspect_viewer(browser):
    page=load(browser,build/'Kotone-Nunu.html',960,758)
    page.wait_for_selector('#doll[data-ready=true]')
    full=build/'detail'
    names=list(json.loads((full/'manifest.json').read_text())['clipLabels'])
    assert page.locator('#motions button').count()==len(names)==17
    snapshot(page,'album')
    for d in (90,180,0):
        button=page.locator(f'[data-angle="{d}"]')
        button.click()
        page.wait_for_selector(f'[data-angle="{d}"][aria-pressed=true]')
        if d==180:snapshot(page,'album-back')
    print('Front, side, back buttons OK',flush=True)
    for b in ['closer','farther','home']:page.click('#'+b)
    page.click('#save')
    download(page,'#glb',full/'model.glb')
    download(page,'#json',full/'manifest.json')
    page.click('#save')
    print('Downloads match the model and event file',flush=True)
    for w,h in [(390,844),(360,640),(320,640),(768,1024),(740,390),(568,320),(960,760),(1024,800),(1360,740)]:
        page.set_viewport_size({'width':w,'height':h})
        bounds=page.evaluate("""()=>Array.from(document.querySelectorAll('button:not([hidden]), canvas')).filter(b=>b.getBoundingClientRect().width).map(b=>{const r=b.getBoundingClientRect();return [b.id || b.textContent,r.left,r.top,r.right,r.bottom]})""")
        assert all(x1>=-1 and y1>=-1 and x2<=w+1 and y2<=h+1 for name,x1,y1,x2,y2 in bounds), (w,h,bounds)
        if w==390:snapshot(page,'album-mobile')
    print('Desktop, portrait and landscape layouts OK',flush=True)
    page.set_viewport_size({'width':810,'height':670})
    for name in names[1:]+names[:1]:
        page.locator('#motions button[data-clip="'+name+'"]').evaluate('(b)=>b.click()')
        assert page.locator('#doll').get_attribute('data-clip')==name
    stage=page.locator('#doll')
    def active(name):page.wait_for_selector('#doll[data-clip="'+name+'"]',state='attached')
    stage.click();active('pat')
    stage.dblclick();active('pat')
    bounds=stage.bounding_box()
    stage.click(position={'x':bounds['width']/2,'y':bounds['height']*.73})
    active('lucky')
    stage.click(position={'x':50,'y':50});active('punchLeft')
    stage.click(button='right');active('punchRight')
    stage.click(button='middle');active('wave')
    page.keyboard.press('0');active('fall')
    page.keyboard.press('1');active('idle')
    # Synthetic pointer positions are fed through the page's actual listener.
    page.evaluate("""()=>{
      const c=document.querySelector('#doll'),r=c.getBoundingClientRect(),m=.359*r.height;
      const p=i=>new PointerEvent('pointermove',{clientX:r.x+r.width/2+m*Math.cos(i*Math.PI/36),clientY:r.y+r.height/2+m*Math.sin(i*Math.PI/36),pointerType:'mouse',buttons:0});
      for(let i=0;i<=73;i++)c.dispatchEvent(p(i));
      if(c.dataset.clip==='dizzy')throw Error('One lap should not trigger');
      for(let i=74;i<=152;i++)c.dispatchEvent(p(i));
    }""")
    page.wait_for_selector('#doll[data-trigger=orbit]',state='attached')
    active('dizzy')
    print('Seventeen animations, face and shirt regions, both punches, middle button and orbit OK',flush=True)
    page.close()

def inspect_editor(browser):
    page=load(browser,root/'review/dist/Any2Cursor-Kotone-Nunu.html',1280,856)
    stage=page.locator('#stage.ready')
    stage.wait_for()
    assert page.locator('#name').inner_text()=='琴音努努'
    assert page.locator('#count').text_content().startswith('17')
    assert page.locator('[data-demo=nunu-desktop]').get_attribute('aria-pressed')=='true'
    compact=root/'examples/nunu-desktop'
    assert json.loads(page.locator('#manifest').text_content())==json.loads((compact/'manifest.json').read_text())
    snapshot(page,'nunu-studio')
    assert page.locator('#position-clearance').is_checked()
    assert page.locator('#position-ratio').input_value()=='54'
    assert page.locator('#position-margin').input_value()=='6'
    page.locator('[aria-label=编辑追着跑]').click()
    assert page.locator('#ruleCadence').input_value()=='stride'
    assert float(page.locator('#strideLength').input_value())==1.75
    assert page.locator('#walkClip').input_value()=='walk'
    assert float(page.locator('#walkLength').input_value())==.44
    page.locator('#ruleCadence').select_option('')
    assert page.locator('#strideLength').count()==0
    page.keyboard.press('Escape')
    assert json.loads(page.locator('#manifest').text_content())==json.loads((compact/'manifest.json').read_text())
    print('Kotone-Nunu cursor editor ready',flush=True)
    def active(clip):
        page.locator('#action').filter(has_text=clip).wait_for(timeout=16000)
    # Use actual pointer coordinates relative to the current render. The
    # default follow mode initially starts a few pixels away from centre.
    def click(x,y,clip,button='left'):
        b=page.locator('#model').bounding_box()
        page.mouse.click(b['x']+b['width']*x,b['y']+b['height']*y,button=button)
        active(clip)
    click(.5,.47,'pat')
    click(.5,.68,'lucky')
    click(.86,.5,'punchLeft')
    click(.5,.5,'punchRight','right')
    click(.5,.5,'wave','middle')
    page.locator('[aria-label=编辑点黄衫抱币]').click()
    region=page.locator('#when-1-area')
    region.scroll_into_view_if_needed()
    assert page.locator('#when-1-shape').input_value()=='rect'
    assert region.evaluate("c=>c.getContext('2d').getImageData(160,90,1,1).data[3]")>100
    snapshot(page,'region')
    b=region.bounding_box()
    for i,(x,y) in enumerate([(.2,.3),(.8,.7)]):
        page.mouse.move(b['x']+b['width']*x,b['y']+b['height']*y)
        if i==0:page.mouse.down()
        else:page.mouse.up()
    for k,n in dict(x=.5,y=.5,width=.6,height=.4).items():
        assert abs(float(page.locator('#when-1-'+k).input_value())-n)<.013
    page.keyboard.press('Escape')
    assert json.loads(page.locator('#manifest').text_content())==json.loads((compact/'manifest.json').read_text())
    print('Region drawing, cancel and all five button responses OK',flush=True)
    page.click('#orbitDemo');active('dizzy')
    print('Cursor events and two-lap demo OK',flush=True)
    # Run a long swipe in the editor's wide view and verify that the
    # recipe determines whether the actor trips.
    before=page.locator('#manifest').text_content()
    page.evaluate("""()=>{
        const action=document.querySelector('#action'), canvas=document.querySelector('#model');
        window.poses=[];
        window.track=new MutationObserver(()=>poses.push([action.textContent,canvas.getBoundingClientRect().x]));
        track.observe(action,{childList:true});
    }""")
    page.click('#chaseDemo')
    active('fall')
    assert page.locator('#orbitPointer').is_visible()
    snapshot(page,'chase')
    active('idle')
    result=page.evaluate('()=>{track.disconnect();return poses}')
    # During the opening pixels, either idle label can be displayed.
    # A change in facing alone retains the same idle clip and playhead.
    for label in ('待机 → idle','看向指针 → idle'):
        if result and result[0][0]==label:result=result[1:]
    assert [row[0].split(' → ')[-1] for row in result]==['follow','fall','follow','idle'],result
    assert result[0][1]<result[1][1] and result[2][1]<result[3][1],result
    assert page.locator('#manifest').text_content()==before
    # Force sparse rendering. A slow renderer must not stretch the chase
    # until the 6.5-second coin routine replaces the expected idle.
    page.evaluate("""()=>{
        window.originalRAF=window.requestAnimationFrame.bind(window);
        window.requestAnimationFrame=cb=>originalRAF(()=>setTimeout(()=>cb(performance.now()),330));
        document.getElementById('chaseDemo').click();
    }""")
    active('fall')
    active('idle')
    assert page.locator('#orbitPointer').is_hidden()
    page.evaluate('()=>{window.requestAnimationFrame=originalRAF}')
    print('Chase returned to idle even at <= 3 fps',flush=True)
    page.locator('[aria-label="启用跑得太急"]').uncheck()
    page.click('#chaseDemo')
    active('follow');active('idle')
    assert '跑得太急' not in page.locator('#history').inner_text()
    page.locator('[aria-label="启用跑得太急"]').check()
    page.click('#chaseDemo');active('fall')
    page.click('#chaseDemo');active('idle')
    page.click('#overview')
    assert page.locator('#overview').inner_text()=='查看全景'
    page.set_viewport_size({'width':320,'height':640})
    page.click('#overview')
    assert page.evaluate("""()=>{
        const pane=document.getElementById('stage').getBoundingClientRect(),
              tools=document.getElementById('followTools').getBoundingClientRect(),
              action=document.getElementById('action').getBoundingClientRect();
        return action.right<=tools.left && tools.right<=pane.right && tools.bottom<=pane.bottom;
    }""")
    page.set_viewport_size({'width':1280,'height':856})
    print('Long chase, rule-controlled trip, recovery, disable and cancellation OK',flush=True)
    # Switch back to the unmodified sample before checking exported bytes.
    page.click('[data-demo=midnight]')
    page.locator('#name').filter(has_text='Midnight').wait_for()
    page.click('[data-demo=nunu-desktop]')
    page.locator('#name').filter(has_text='琴音努努').wait_for()
    download(page,'#download',compact/'model.glb')
    download(page,'#save',compact/'manifest.json')
    print('Cursor downloads and switching examples OK',flush=True)
    page.close()
if __name__=='__main__':
    errors=[]
    with sync_playwright() as pw:
        b=pw.chromium.launch(executable_path=os.getenv('CHROMIUM','/usr/bin/chromium'),headless=True,
                             args=['--use-angle=swiftshader','--enable-unsafe-swiftshader'])
        test=os.getenv('TEST','all')
        if test in ('editor','all'):inspect_editor(b)
        if test in ('album','all'):inspect_viewer(b)
        b.close()
    assert not errors,errors
    print('Offline checks passed')

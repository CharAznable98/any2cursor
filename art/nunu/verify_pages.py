"""Check the read-only model viewer and its offline downloads."""
from pathlib import Path
import os,json
from playwright.sync_api import sync_playwright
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

if __name__=='__main__':
    errors=[]
    with sync_playwright() as pw:
        b=pw.chromium.launch(executable_path=os.getenv('CHROMIUM','/usr/bin/chromium'),headless=True,
                             args=['--use-angle=swiftshader','--enable-unsafe-swiftshader'])
        inspect_viewer(b)
        b.close()
    assert not errors,errors
    print('Offline checks passed')

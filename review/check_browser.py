"""Optional offline work editor smoke test. Use a desktop Chromium with WebGL 2."""
import json
import math
import os
from pathlib import Path
from playwright.sync_api import sync_playwright

here = Path(__file__).resolve().parent
root = here.parent
errors = []


def check(page):
    page.set_content((here / 'dist/Any2Cursor.html').read_text(encoding='utf-8'))
    page.wait_for_selector('#stage.ready', timeout=10000)
    stage = page.locator('#stage')
    page.wait_for_timeout(420)
    if os.getenv('SCREENSHOT_DIR'):
        page.screenshot(path=str(Path(os.environ['SCREENSHOT_DIR'])/'editor.png'))
        stage.screenshot(path=str(Path(os.environ['SCREENSHOT_DIR'])/'role.png'))

    def recipe():
        return json.loads(page.locator('#manifest').text_content())

    def playing(key):
        page.wait_for_selector('.binding.active[data-event="'+key+'"]', state='attached', timeout=3700)

    def group(name):
        page.click('#presetTab')
        page.click('[data-group="'+name+'"]')
        assert page.locator('#list-'+name).is_visible()

    def bind(key, name):
        group(page.locator('[data-event="'+key+'"]').evaluate("row=>row.parentNode.id.slice(5)"))
        page.select_option('#map-'+key, name)

    def upload(*files):
        page.set_input_files('#files', list(files))
        page.locator('#message').filter(has_text='正在校验').wait_for(state='hidden')

    def download(button):
        with page.expect_download() as output:
            page.click(button)
        value = output.value
        return dict(name=value.suggested_filename, buffer=value.path().read_bytes(),
                    mimeType='application/json' if button == '#save' else 'model/gltf-binary')

    traces = json.loads((root / 'spec/event-traces.json').read_text(encoding='utf8'))
    cat = dict(name='model.glb', buffer=(root / 'examples/midnight/model.glb').read_bytes(),
               mimeType='model/gltf-binary')

    def preset(name):
        upload(dict(name='manifest.json', buffer=json.dumps(traces[name]).encode(),
                    mimeType='application/json'), cat)
        assert recipe() == traces[name]
        stage.evaluate("el=>el.scrollIntoView({block:'center'})")

    assert recipe()['title'] == 'Midnight'
    for name in ['nunu-desktop', 'midnight']:
        source = root / 'examples' / name
        page.click('[data-demo="'+name+'"]')
        page.locator('[data-demo="'+name+'"][aria-pressed="true"]').wait_for()
        assert recipe() == json.loads((source / 'manifest.json').read_text(encoding='utf8'))
        assert page.locator('#count').inner_text() == '17 段动画'
        assert download('#download')['buffer'] == (source / 'model.glb').read_bytes()
    print('Both bundled works load and export their original models')

    preset('work')
    assert page.locator('.binding').count() == 21
    assert recipe()['events']['fastOrbit'] == 'fall'
    assert 'spec' not in recipe()
    assert page.locator('#orbitGuide').is_visible()
    def row(key):
        return page.locator('[data-rule="'+key+'"]')

    def visible_state(value):
        page.locator('#liveState').filter(has_text=value).wait_for(timeout=4500)

    def open_template(key):
        page.click('#createRule')
        page.select_option('#ruleTemplate', key)

    def apply():
        page.click('#applyEditor')
        page.locator('#editDialog').wait_for(state='hidden',timeout=1500)

    assert page.locator('#rulesCount').inner_text() == '3'
    assert page.locator('#rulePanel').is_visible()
    assert recipe()['recognition']['orbit']['degrees'] == 720
    assert recipe()['recognition']['orbit']['withinMs'] == 2400
    visible_state('平静')
    rect = stage.bounding_box()
    page.mouse.click(rect['x']+rect['width']/2, rect['y']+rect['height']/2)
    page.locator('[data-rule="靠近轻拍"].active').wait_for(timeout=2000)
    page.locator('#liveRule').filter(has_text='靠近轻拍').wait_for(timeout=1500)
    page.click('#monitor summary')
    page.click('[data-sim=triple]')
    visible_state('兴奋')
    page.locator('#history li').filter(has_text='三次中键').wait_for()
    visible_state('平静')
    page.locator('#history li').filter(has_text='平静下来').wait_for()
    print('Distance + click, timed triple input and automatic state return passed')
    page.click('#orbitSettings')
    page.fill('#orbit-degrees','540')
    page.fill('#orbit-withinMs','1800')
    page.select_option('#orbit-direction','ccw')
    page.fill('#orbit-maxRadius','0.4')
    page.click('#applyEditor')
    page.locator('#editError').filter(has_text='最大距离').wait_for(timeout=2000)
    assert recipe()['recognition']['orbit']['degrees'] == 720
    page.fill('#orbit-maxRadius','1.8')
    page.fill('#setting-longPressMs','800')
    apply()
    assert recipe()['recognition']['longPressMs'] == 800
    assert '逆时针' in page.locator('#orbitHint').inner_text()
    page.click('#orbitDemo')
    playing('fastOrbit')
    assert page.locator('#degrees').inner_text() == '540° / 540°'
    page.click('#ruleTab')
    open_template('sequence')
    page.fill('#ruleId','组合手势')
    page.fill('#when-within','600')
    page.select_option('#ruleClip', 'meow')
    page.fill('#ruleCooldown','90')
    apply()
    assert recipe()['rules'][-1]['when']['sequence']['withinMs'] == 600
    page.click('[data-sim=sequence]')
    page.locator('[data-rule="组合手势"].active').wait_for(timeout=1600)
    assert '组合手势 → meow' in page.locator('#action').inner_text()
    open_template('stay')
    page.fill('#when-ms','240')
    page.fill('#when-sub-value','28')
    page.fill('#ruleState','放松')
    page.select_option('#ruleClip','')
    apply()
    page.click('[data-sim=near]')
    visible_state('放松')
    page.click('#restart')
    visible_state('平静')
    open_template('script')
    good_script=page.locator('#when-script').input_value()
    page.fill('#when-script','return window.document;')
    page.click('#applyEditor')
    page.locator('#editError').filter(has_text='/script').wait_for(timeout=1500)
    assert len(recipe()['rules']) == 5
    page.fill('#when-script',good_script)
    page.fill('#rulePriority','73')
    page.fill('#ruleState','飞奔')
    apply()
    page.click('[data-sim=flick]')
    visible_state('飞奔')
    assert '横向甩动' in page.locator('#history').inner_text()
    open_template('orbit')
    page.fill('#ruleId','另一个环绕')
    page.fill('#when-degrees','270')
    page.fill('#when-withinMs','1000')
    page.select_option('#when-direction','cw')
    page.select_option('#ruleClip','meow')
    apply()
    page.select_option('#orbitTarget','1')
    page.click('#orbitDemo')
    page.locator('[data-rule="另一个环绕"].active').wait_for(timeout=2700)
    assert page.locator('#degrees').inner_text() == '270° / 270°'
    page.click('#orbitSettings')
    assert page.locator('#ruleId').input_value() == '另一个环绕'
    page.click('#cancelEditor')
    row('另一个环绕').locator('input').uncheck()
    assert not recipe()['rules'][-1]['enabled']
    assert page.locator('#orbitTarget').is_hidden()
    row('横向甩动').get_by_role('button',name='上移横向甩动').click()
    assert recipe()['rules'][-3]['id'] == '横向甩动'
    row('组合手势').locator('.mainEdit').click()
    page.get_by_role('button',name='复制新建').click()
    page.fill('#ruleId','组合手势')
    page.click('#applyEditor')
    page.locator('#editError').filter(has_text='重复').wait_for(timeout=1500)
    page.fill('#ruleId','组合手势副本')
    apply()
    assert recipe()['rules'][-1]['id'] == '组合手势副本'
    row('组合手势副本').locator('.mainEdit').click()
    page.get_by_role('button',name='删除规则').click()
    page.get_by_role('button',name='确定删除').click()
    assert len(recipe()['rules'])==7
    print('Settings, rule templates, safe script, priorities, enable, copy and deletion passed')
    new_work=recipe()
    config=download('#save')
    local_model=download('#download')
    upload(config,local_model)
    assert recipe()==new_work
    assert page.locator('.ruleCard').count() == 7
    assert not row('另一个环绕').locator('input').is_checked()
    unsafe = json.loads(config['buffer'])
    unsafe['rules'][0]['when']={'script':'fetch("https://example.invalid/")'}
    upload(dict(config,buffer=json.dumps(unsafe).encode()),local_model)
    assert page.locator('#message.error').count()==1
    assert recipe()==new_work
    page.click('#monitor summary')
    preset('work')
    page.locator('#rulesCount').filter(has_text='3').wait_for()
    print('Custom rule export/import, script rejection and rollback passed')
    page.click('#orbitDemo')
    page.locator('#orbitPointer').wait_for(state='visible', timeout=2000)
    playing('fastOrbit')
    assert page.locator('#degrees').inner_text() == '720° / 720°'
    assert page.locator('#action').inner_text() == '快速环绕 → fall'
    if os.getenv('SCREENSHOT_DIR'):
        page.wait_for_timeout(475)
        page.screenshot(path=str(Path(os.environ['SCREENSHOT_DIR'])/'fall.png'))
    playing('idle')
    page.click('[data-mode=attach]')
    assert page.locator('#orbitDemo').is_disabled()
    assert page.locator('#orbitGuide').is_hidden()
    page.click('[data-mode=fixed]')
    def orbit(direction):
        stage.scroll_into_view_if_needed()
        rect = page.locator('#orbitGuide').bounding_box()
        radius = rect['width']/2
        cx, cy = rect['x']+radius, rect['y']+rect['height']/2
        for i in range(18):
            angle = direction * 2 * math.pi * i/8
            page.mouse.move(cx+radius*math.cos(angle), cy+radius*math.sin(angle))
            if i == 8:
                assert '快速环绕' not in page.locator('#action').inner_text()
    orbit(-1)
    playing('fastOrbit')
    assert page.locator('#action').inner_text() == '快速环绕 → fall'
    bind('fastOrbit','leftPaw')
    playing('idle')
    page.click('[data-mode=follow]')
    page.click('#orbitDemo')
    playing('fastOrbit')
    assert page.locator('#action').inner_text() == '快速环绕 → leftPaw'
    bind('fastOrbit','')
    assert page.locator('#orbitTools').is_hidden()
    print('Orbit replay, counter-clockwise pointer, three positions and clip reassignment passed')
    preset('baseline')
    assert page.locator('.binding:visible').count() == 5
    assert 'spec' not in recipe()
    assert page.locator('#count-gesture').inner_text() == '0/7'
    assert recipe()['events']['leftDown'] == 'leftPaw'
    rect = stage.bounding_box()
    x, y = rect['x']+rect['width']*.67, rect['y']+rect['height']*.53
    page.mouse.move(x, y)
    playing('move')
    playing('stop')
    playing('idle')
    page.mouse.click(x, y)
    playing('leftDown')
    page.mouse.click(x, y, button='right')
    playing('rightDown')
    playing('idle')
    page.mouse.wheel(0, 42)
    playing('wheel')
    for name in ['state','button','gesture','wheel']:
        group(name)
        rows = page.locator('.binding:visible')
        for row in rows.all():
            key = row.get_attribute('data-event')
            if key not in recipe()['events']:
                assert row.locator('button').is_disabled()
                page.select_option('#map-'+key, 'meow')
            row.locator('button').click()
            playing(key)
    assert len(recipe()['events']) == 21
    assert page.locator('#count-gesture').inner_text() == '7/7'
    assert 'spec' not in recipe()
    all_mappings = download('#save')
    original_model = download('#download')
    upload(all_mappings, original_model)
    assert recipe() == json.loads(all_mappings['buffer'])
    preset('baseline')
    assert len(recipe()['events']) == 8
    print('All 21 event slots, play buttons, mapping counts and round trip passed')

    page.click('[data-mode=attach]')
    page.mouse.move(x, y)
    page.wait_for_timeout(120)
    box = page.locator('#model').bounding_box()
    assert abs(box['x']+box['width']/2-x) < 1.5
    assert abs(box['y']+box['height']/2-y) < 1.5
    page.click('[data-mode=fixed]')
    page.locator('#position-x').fill('35')
    page.wait_for_timeout(130)
    old = page.locator('#model').bounding_box()
    page.mouse.move(x-100, y-20)
    page.wait_for_timeout(130)
    assert page.locator('#model').bounding_box() == old
    page.click('[data-mode=follow]')
    page.locator('#position-speed').fill('720')
    bind('leftDown','meow')
    bind('stop','')
    page.select_option('#cursor','crosshair')
    page.fill('#title','我的第一个作品')
    expected = recipe()
    assert expected['position']['speed'] == 720 and expected['cursor'] == 'crosshair'
    assert expected['events']['leftDown'] == 'meow' and 'stop' not in expected['events']
    manifest, model = download('#save'), download('#download')
    assert json.loads(manifest['buffer']) == expected
    assert model['buffer'] == (root / 'examples/midnight/model.glb').read_bytes()
    preset('work')
    assert recipe()['position']['mode'] == 'fixed'
    page.click('#presetTab')
    assert page.locator('#list-gesture').is_visible()
    if os.getenv('SCREENSHOT_DIR'):
        page.screenshot(path=str(Path(os.environ['SCREENSHOT_DIR'])/'gestures.png'))
    page.mouse.click(x, y)
    playing('leftClick')
    page.mouse.dblclick(x, y)
    playing('leftDoubleClick')
    page.mouse.down()
    playing('leftLongPress')
    page.mouse.up()
    playing('idle')
    page.mouse.down()
    page.mouse.move(x-90, y-20)
    playing('dragStart')
    playing('drag')
    page.mouse.move(rect['x'] + rect['width'] + 2, y)
    page.mouse.up()
    playing('dragEnd')
    page.mouse.click(x, y, button='right')
    playing('rightUp')
    page.mouse.click(x, y, button='middle')
    playing('middleDown')
    playing('idle')
    page.mouse.wheel(0, -20)
    playing('wheelUp')
    page.mouse.wheel(0, 20)
    playing('wheelDown')
    bind('middleUp','leftPaw')
    bind('leftUp','rightPaw')
    page.mouse.move(x, y)
    page.mouse.down(button='middle')
    playing('middleDown')
    page.mouse.up(button='middle')
    playing('middleUp')
    page.mouse.down()
    playing('leftLongPress')
    page.mouse.up()
    playing('leftUp')
    page.keyboard.down('Space')
    page.keyboard.press('ArrowRight')
    playing('drag')
    page.keyboard.up('Space')
    playing('dragEnd')
    page.mouse.down()
    page.mouse.move(x+70, y)
    playing('drag')
    page.evaluate("window.dispatchEvent(new Event('blur'))")
    page.mouse.up()
    playing('idle')
    page.click('#reset')
    assert 'middleUp' not in recipe()['events']
    print('All 12 added bindings, pointer capture, keyboard, cancellation and reset passed')
    old = dict(manifest,buffer=json.dumps({**expected,'spec':'a2c/0.2'}).encode())
    upload(model,old)
    assert recipe() == expected
    assert '旧清单' in page.locator('#message').inner_text()
    print('0.2 import and upgrade passed')
    upload(model)
    assert recipe()['events'] == {'idle':'idle'}
    upload(manifest, model)
    assert recipe() == expected
    assert page.locator('#map-leftDown').input_value() == 'meow'
    assert stage.evaluate("el=>getComputedStyle(el).cursor") == 'crosshair'
    page.mouse.click(x,y)
    playing('leftDown')
    assert 'meow' in page.locator('#action').inner_text()
    print('Position modes, mapping edits, GLB and JSON export/import passed')
    broken = dict(manifest,buffer=manifest['buffer'].replace(b'meow', b'missing'))
    for files in [(model,broken), (dict(model,buffer=b'invalid'),), (manifest,)]:
        upload(*files)
        assert page.locator('#message.error').count() == 1
        assert recipe() == expected
    print('Bad file and missing clip rollback passed')
    upload(model)
    page.click('#companion')
    for key, clip in [('Run','run'),('Touch','meow'),('Wave','leftPaw'),('Rest','stretch')]:
        page.select_option('#pick'+key, clip)
    page.fill('#pickRestMs', '3200')
    apply()
    quick = recipe()
    assert quick['events']=={'idle':'idle','middleDown':'leftPaw'}
    assert [r['clip'] for r in quick['rules']]==['run','meow','stretch']
    assert quick['rules'][2]['when']['all'][1]['value']==3200
    assert quick['clipOptions']['meow']['interrupt']=='chase'
    page.click('#clipSettings')
    page.select_option('#optionClip','leftPaw')
    page.fill('#optionHint','移动时按一下中键')
    page.select_option('#soundWave','triangle')
    page.fill('#notes','440，660')
    page.fill('#noteMs','85')
    apply()
    customized=recipe()
    sound=customized['clipOptions']['leftPaw']['sound']
    assert sound['notes']==[440,660] and sound['noteMs']==85 and sound['wave']=='triangle'
    assert customized['clipOptions']['leftPaw']['hint']=='移动时按一下中键'
    upload(download('#save'),model)
    assert recipe()==customized
    print('Bare GLB companion actions, sound, hint and rule re-import passed')
    for env, names in [('SAMPLE_FOX', ['Survey','Walk','Run']), ('SAMPLE_CESIUM', ['@0'])]:
        if not os.getenv(env):
            continue
        asset = Path(os.environ[env])
        upload(dict(name=asset.name, buffer=asset.read_bytes(), mimeType='model/gltf-binary'))
        assert recipe()['events'] == {'idle':names[0]}, page.locator('#message').inner_text()
        assert page.locator('#map-idle option').evaluate_all("els => els.map(e=>e.value)") == names
        bind('leftDown', names[-1])
        page.mouse.click(x, y)
        playing('leftDown')
        assert names[-1] in page.locator('#action').inner_text()
        if os.getenv('SCREENSHOT_DIR'):
            stage.screenshot(path=str(Path(os.environ['SCREENSHOT_DIR'])/(env+'.png')))
        print('External GLB passed', asset.name, names)
    preset('work')
    page.locator('#orbitTools').wait_for(state='visible')
    for width in [1280,1024,900,768,425,390,360,320]:
        page.set_viewport_size({'width':width,'height':900})
        page.wait_for_timeout(90)
        assert page.evaluate('document.documentElement.scrollWidth') <= width, width
    print('Eight viewport widths passed')
    page.click('#ruleTab')
    open_template('near')
    page.fill('#ruleId','嵌套规则')
    page.select_option('#when-0-type','not')
    page.select_option('#when-0-sub-type','hold')
    page.select_option('#when-0-sub-sub-type','pressed')
    page.select_option('#when-0-sub-sub-pressed','middle')
    page.fill('#when-0-sub-ms','600')
    page.select_option('#when-1-type','orbit')
    page.fill('#when-1-degrees','450')
    page.select_option('#ruleClip','')
    page.click('#applyEditor')
    page.locator('#editError').filter(has_text='填写').wait_for(timeout=1500)
    page.fill('#ruleState','快乐')
    for width in [320,390,768,1280]:
        page.set_viewport_size({'width':width,'height':750})
        assert page.locator('#editBody').evaluate('e=>e.scrollWidth<=e.clientWidth+1')
        assert page.locator('#applyEditor').is_visible()
    apply()
    tree=recipe()['rules'][-1]['when']['all']
    assert tree[0]=={'not':{'hold':{'ms':600,'when':{'pressed':'middle'}}}}
    assert tree[1]['orbit']['degrees']==450
    print('Deep editing, intentional validation errors and four dialog sizes passed')


if __name__ == '__main__':
    with sync_playwright() as pw:
        # Leave WebGL available, but avoid making software compositing
        # compete with a short-lived animation for the same GPU process.
        browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'),
                                     args=['--disable-gpu-compositing','--use-angle=swiftshader',
                                           '--enable-unsafe-swiftshader'])
        tab = browser.new_page(viewport={'width':1400,'height':1040}, offline=True)
        tab.on('pageerror', lambda e: errors.append(str(e)))
        tab.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
        tab.on('request', lambda r: errors.append(r.url[:80]) if r.url.startswith(('http:', 'https:')) else None)
        check(tab)
        browser.close()
        assert not errors, errors
        print('No browser errors or external requests')

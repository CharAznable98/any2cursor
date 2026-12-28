"""Print a one-page illustrated Chinese guide using actual rendered views."""
from base64 import b64encode
from pathlib import Path
import os
from playwright.sync_api import sync_playwright
here=Path(__file__).resolve().parent
out=here/'build'
# Use the scene written by the corresponding turntable job. Picking a
# folder by modification time can silently mix two different clip tables.
frames=out/(os.getenv('TURN_FRAMES') or (out/'turntable-frames.txt').read_text().strip())
def url(p):return 'data:image/png;base64,'+b64encode(p.read_bytes()).decode()
items=[
    (10,'左拳','punchLeft','左键点角色外'),
    (29,'右拳','punchRight','按下右键'),
    (245,'招手','wave','按下中键'),
    (289,'摸头','pat','左键点她的头'),
    (348,'抱币','lucky','左键点黄衫'),
    (42,'待机','idle','停下脚步，呼吸眨眼'),
    (161,'跑步','follow','追着鼠标跑'),
    (191,'摔倒','fall','追得太急，向前扑'),
    (429,'转晕','dizzy','2.4 秒内绕两圈'),
    (501,'打盹','doze','静置约 26 秒'),
]
photo=url(out/'Kotone-Nunu-views.png')
cards=''.join(f"""<article>
    <img alt="{label}" src="{url(frames/f'{i:04}.png')}">
    <h3>{label} <span>{clip}</span></h3><p>{cue}</p></article>""" for i,label,clip,cue in items)
page="""<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<title>琴音努努 · 造型与动作图鉴</title>
<style>
@page{size:210mm 297mm;margin:0}
*{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}
body{margin:0;font:10pt/1.55 'Noto Sans CJK SC',sans-serif;color:#412e27;background:#fffcf6;}
main{width:210mm;height:297mm;padding:10.5mm 12mm 8mm;position:relative}
header,.line,footer,.by{display:flex;align-items:center;justify-content:space-between}
header{margin-bottom:5mm}
h1,h2,h3,p{margin:0}
h1{font-size:26pt;line-height:1.11;font-weight:900;letter-spacing:.06em}
small{letter-spacing:.17em;font:700 8pt/1.3 'DejaVu Sans Mono',monospace;color:#916348}
.tag{font:700 10pt/1.5 'DejaVu Sans Mono',monospace;padding:2mm 3.2mm;border:1pt dashed #ad8157;border-radius:6mm;color:#82522f;letter-spacing:.04em}
.titles{display:flex;align-items:center;gap:3.6mm}
#mark{align-self:center;transform:rotate(-9deg)}
.meta{text-align:right;color:#6f5648;font-size:9pt;line-height:1.8}
.meta strong{font-weight:700;letter-spacing:.045em}
#views{display:block;width:100%;border-radius:5mm}
.by{justify-content:space-around;color:#816657;font-size:8.4pt;letter-spacing:.06em;margin-top:1.7mm}
.line{margin:4.6mm 0 3.5mm;border-top:.8pt dashed #d3b99f;padding-top:3.5mm}
h2{font-size:15pt;font-weight:800;line-height:1.35}
.line p{font-size:8.6pt;color:#796053}
.grid{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:2.5mm}
article{text-align:center;border:1px solid #ecdfd0;background:#fffdfa;border-radius:4mm;overflow:hidden;padding-bottom:2.6mm}
article img{width:100%;height:39.5mm;display:block;object-fit:contain;background:#f9f0e6}
h3{font-size:11.6pt;margin:1.4mm 0 .28mm}
h3 span{display:block;font:600 7.5pt/1.5 'DejaVu Sans Mono',monospace;color:#855b40;margin:0 0 1.1mm}
article p{font-size:8pt;color:#715648;white-space:nowrap}
footer{font-size:8.4pt;margin-top:4.3mm;padding:3.3mm 4.2mm;background:#f6ecd8;border-radius:3.4mm;line-height:1.85;color:#604636}
strong{font-weight:700}
code{font:700 8.5pt/1 'DejaVu Sans Mono',monospace;color:#443026}
.fineprint{display:flex;justify-content:space-between;align-items:center;font-size:7.6pt;color:#907766;margin-top:3.8mm}
</style>
</head><body><main>
<header><div class="titles"><svg id="mark" width="48" height="48" viewBox="0 0 54 50">
<path d="M9 36C3 34 1 30 2 25 1 19 4 14 8 12 11 3 20 2 26 4 33 1 41 4 45 11 49 12 54 19 51 26 53 33 46 38 42 38 39 47 29 48 24 45 17 48 10 43 9 36Z" fill="#f6c759"/>
<path d="M11 34C7 32 4 28 5 24 4 18 8 15 11 14 13 7 19 6 26 7 33 5 39 7 42 14 47 16 50 20 48 26 49 31 45 35 40 36 37 43 31 45 24 42 17 45 12 39 11 34Z" fill="none" stroke="#fff6da" stroke-width="1.6" stroke-linecap="round" stroke-dasharray="2 3.4"/>
<path d="M17 22v4m20-4v4m-15 1q1 2 5 1 4 1 5-1" stroke="#4a3028" stroke-width="2.7" fill="none" stroke-linecap="round"/>
</svg><h1>琴音努努</h1><span class="tag">Kotone Nunu</span></div>
<div class="meta"><strong>三维毛绒布偶　／　造型与动作图鉴</strong><br>约 16 厘米　·　24 根骨骼　·　17 段动作</div></header>
<img id="views" alt="正侧背面" src="PHOTO">
<div class="by"><span>正面　·　黑金绣眼</span><span>侧面　·　三股麻花辫</span><span>背面　·　拼色外套</span></div>
<div class="line"><h2>和琴音努努玩 · 动作选摘</h2><p>左右以角色自身为准，正面看时左拳在画面右侧。</p></div>
<div class="grid">CARDS</div>
<footer><div><strong>观察模型</strong>　打开 <code>Kotone-Nunu.html</code>，拖动旋转，滚轮放大看绣线。<br>
<strong>桌面使用</strong>　打开 Any2Cursor，导入 <code>Kotone-Nunu-Cursor.zip</code>。点击会穿透，请在空白处试。</div></footer>
<div class="fineprint"><span>造型依据所提供的毛绒娃娃照片与《努努图鉴》　·　设定图署名 ひかく</span>
<small>ANY2CURSOR</small></div></main></body></html>""".replace('PHOTO',photo).replace('CARDS',cards)

with sync_playwright() as pw:
    b=pw.chromium.launch(executable_path=os.getenv('CHROMIUM','/usr/bin/chromium'),headless=True)
    p=b.new_page()
    p.set_content(page,timeout=90000)
    p.evaluate('document.fonts.ready')
    p.emulate_media(media='print')
    status=p.evaluate("""()=>({overflow:[...document.querySelectorAll('article p,footer,.line,header')].some(i=>i.scrollWidth>i.clientWidth+1),complete:[...document.images].every(i=>i.complete && i.naturalWidth>0),remaining:document.querySelector('main').getBoundingClientRect().bottom-document.querySelector('.fineprint').getBoundingClientRect().bottom})""")
    print(status)
    assert status['complete'] and not status['overflow'] and status['remaining']>0
    p.pdf(path=str(out/'Kotone-Nunu-Guide.pdf'),prefer_css_page_size=True,print_background=True)
    b.close()

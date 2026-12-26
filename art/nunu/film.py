"""Capture real WebGL frames for a portable proof of the embedded model.
Run after 'node bundle.mjs --film'. No other servers or downloads are used.
"""
import base64
from pathlib import Path
import os
import hashlib
import math
import time
import subprocess
from playwright.sync_api import sync_playwright

base=Path(__file__).resolve().parent/'build'
# Only resume a partial capture if the exact GLB, renderer and camera
# script match. An edited action must invalidate the old frame sequence.
native_gl=os.getenv("NUNU_RENDER")=="gl"
key=hashlib.sha256(bytes([native_gl])+(base/'film.html').read_bytes()+Path(__file__).read_bytes()).hexdigest()[:16]
dest=base/('frames-'+key)
dest.mkdir(exist_ok=True)
W,H=800,912
fps=24
lead_frames=42
N=509+lead_frames
def ease(t):
    k=min(1,max(t,0))
    return k*k*(3-2*k)
def pose(t):
    # Give each jab its native 0.6 s timing and a short rest between
    # clicks. The main turntable then starts from the same neutral pose.
    if t<lead_frames/fps:
        left=t<1
        elapsed=t-(5/fps if left else 1)
        return ['punchLeft' if left else 'punchRight',min(.6,max(0,elapsed)),-6,4.1,1,1]
    t-=lead_frames/fps
    trip=t-5.6
    if trip>=0:t-=min(trip,2.2)
    k=ease((t-.23)/5.64)
    # Hold a three-quarter view through the landing, then return to the
    # front for the wave. This shows the hands and both trailing feet.
    profile=ease((t-3.2)/2.4)*(1-ease((t-5.6)/1.55))
    az=-6+360*k-50*profile
    tilt=4.1+3.6*math.sin(k*math.pi)+5.2*profile
    if t>=5.87:
        az+=11*math.sin((t-5.87)*math.pi*2/(19-5.87))**3
    gain=1
    if 0<=trip<2.2:
        clip='fall';v=trip
    elif t<2.4:
        clip='idle';v=t
    elif t<5.6:
        clip='follow';v=t-2.4
        gain=min(ease(v/.16),ease((5.6-t)/.16))
    elif t<7.6:
        clip='wave';v=t-5.6
    elif t<9.5:
        clip='pat';v=t-7.6
    elif t<12.7:
        clip='lucky';v=t-9.5
    elif t<15.5:
        clip='dizzy';v=t-12.7
    elif t<18.7:
        clip='doze';v=t-15.5
        gain=min(ease(v/.123),ease((18.7-t)/.123))
    else:
        clip='idle';v=4.8+t-19
    zoom=1+.031*math.sin(k*math.pi)-.048*math.sin(math.pi*ease((t-12.4)/3.4))+.044*math.sin(math.pi*ease((t-15.8)/3.2))
    return [clip,v,az,tilt,zoom,gain]

with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM','/usr/bin/chromium'),
            args=(['--use-gl=angle','--use-angle=gl','--ignore-gpu-blocklist','--enable-webgl']
                  if native_gl else ['--use-angle=swiftshader','--enable-unsafe-swiftshader']),
            headless=not native_gl)
    page=browser.new_page(viewport={'width':W,'height':H},device_scale_factor=1)
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.set_content((base/'film.html').read_text(),timeout=95000)
    page.wait_for_selector('#doll[data-ready="true"]',timeout=150000)
    assert page.evaluate('typeof window.drawPose')=='function'
    start=time.time()
    # Proof each pose before the uninterrupted turntable.
    previews=[0,10,29]+[lead_frames+i for i in (0,42,64,96,119,149,163,203,247,306,387,459,507)]
    for n,i in enumerate(previews+list(range(N))):
        out=dest/f'{i:04}.png'
        if out.is_file() and out.stat().st_size>5000:continue
        data=page.evaluate('args => window.drawPose(...args)',pose(i/fps))
        assert data.startswith('data:image/png;base64,') and not errors,errors
        out.write_bytes(base64.b64decode(data.split(',',1)[1]))
        if i in previews or i%16==0:print('frame',i,'time',round(time.time()-start,2),flush=True)
    browser.close()
(base/'turntable-frames.txt').write_text(dest.name)
subprocess.run(['ffmpeg','-loglevel','error','-y','-framerate',str(fps),'-i',str(dest/'%04d.png'),
                '-c:v','libx264','-threads','3','-preset','medium','-crf','15','-pix_fmt','yuv420p',
                '-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709',
                '-vf','scale=out_color_matrix=bt709','-movflags','+faststart',str(base/'Kotone-Nunu.mp4')],check=True)

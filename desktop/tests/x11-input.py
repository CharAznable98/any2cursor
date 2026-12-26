"""Isolated X11 integration fixture. This file never ships inside an app."""
import ctypes as C
import os
import select
import sys
import time

if os.getenv('A2C_ISOLATED_DISPLAY') != os.getenv('DISPLAY') or not os.getenv('DISPLAY'):
    raise SystemExit('Run only on a dedicated X11 test display.')
x = C.CDLL('libX11.so.6')
x.XOpenDisplay.restype = C.c_void_p
display = C.c_void_p(x.XOpenDisplay(None))
if not display:
    raise SystemExit('Test display unavailable.')
x.XDefaultRootWindow.restype = C.c_ulong
root = C.c_ulong(x.XDefaultRootWindow(display))
r, child, px, py, wx, wy, mask = C.c_ulong(), C.c_ulong(), *[C.c_int() for _ in range(4)], C.c_uint()
args = [C.byref(v) for v in (r,child,px,py,wx,wy,mask)]
last = None
buttons = wheel = 0

def send(kind, dy=0):
    print(kind,px.value,py.value,buttons,dy,round(time.monotonic()*1000),flush=True)

print('ready',flush=True)
while True:
    if select.select([sys.stdin],[],[],.005)[0]:
        cmd = os.read(0,128)
        if not cmd or b'Q' in cmd:
            break
        if b'A' in cmd or b'X' in cmd:
            print('blocked',flush=True)
        if b'S' in cmd:
            print('system',flush=True)
    if not x.XQueryPointer(display,root,*args):
        continue
    point = (px.value,py.value)
    if point != last:
        send('motion')
        last = point
    for raw,bit,key in [(256,1,'left'),(512,4,'middle'),(1024,2,'right')]:
        down = bool(mask.value & raw)
        if bool(buttons & bit) != down:
            buttons ^= bit
            send(key+('Down' if down else 'Up'))
    if mask.value & 6144 and not wheel:
        send('wheel',-120 if mask.value & 2048 else 120)
    wheel = mask.value & 6144

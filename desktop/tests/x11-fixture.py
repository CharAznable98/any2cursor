"""Send XTest events only to an isolated display, or listen in a separate Tk window."""
import ctypes as C
import math
import os
import sys
import time

if os.getenv('A2C_ISOLATED_DISPLAY') != os.getenv('DISPLAY') or not os.getenv('DISPLAY'):
    raise SystemExit('A dedicated test display is required.')
name = sys.argv[1]
if name == 'receiver':
    import tkinter as tk
    root = tk.Tk()
    root.title('Click-through receiver')
    root.configure(bg='#dceae5')
    w, h = root.winfo_screenwidth(), root.winfo_screenheight()
    root.geometry(f'{w-20}x{h-60}+0+0')
    heading = tk.Label(root,text='Any2Cursor  /  Input check',font=('sans',21,'bold'),bg='#dceae5',fg='#1c4741')
    heading.place(x=54,y=50)
    info = tk.StringVar(value='Click through the character')
    tk.Label(root,textvariable=info,font=('sans',14),bg='#dceae5',fg='#326b62').place(x=56,y=101)
    hits = []
    def handle(e):
        hits.append(e.num)
        info.set(f'{len(hits)} clicks received by this window')
        print(f'input {e.num} {e.x_root} {e.y_root}',flush=True)
    root.bind('<ButtonPress>',handle)
    root.after(100,lambda:print('ready',flush=True))
    root.mainloop()
    raise SystemExit(0)

x = C.CDLL('libX11.so.6')
test = C.CDLL('libXtst.so.6')
x.XOpenDisplay.restype=C.c_void_p
d=C.c_void_p(x.XOpenDisplay(None))
assert d
def move(a,b):
    assert test.XTestFakeMotionEvent(d,-1,round(a),round(b),0)
    x.XSync(d,0)
def click(button):
    for down in (1,0):
        assert test.XTestFakeButtonEvent(d,button,down,0)
        x.XSync(d,0)
        time.sleep(.045)
a,b=map(int,sys.argv[2:4])
if name=='crawl':
    # Integer samples at 40 DIP/s leave empty frames on a 60 Hz desktop.
    start=time.monotonic()
    for i in range(1,61):
        time.sleep(max(0,start+i/40-time.monotonic()))
        move(a+i,b)
elif name=='orbit':
    turns=float(sys.argv[4])
    steps=round(60*turns)
    for i in range(steps+1):
        t=i*math.tau/60
        move(a+61*math.cos(t),b+61*math.sin(t))
        time.sleep(.011)
else:
    move(a,b)
    if name=='left':click(1)
    if name=='double':click(1);click(1)
    if name=='middle':click(2)
    if name=='right':click(3)
    if name=='wheel':click(4)
x.XCloseDisplay(d)

"""Kotone Nunu sewing pattern and rig. The pose is sewn from the supplied two-view design."""
import numpy as np
from sewing import *


V='Velour';F='Fleece';K='Jersey';E='Floss';B='Braid';T='Topstitch'
H='Head';C='Coat'
skin='ffdcbd';hair='ffdf84';honey='f1b951'
brown='31222e';dark='261d28';gold='fcd780'; lip='a34946'
ivory='fffbf5';mint='96e4d2';lilac='cd8bc4';maize='ffdb83'
pipingcolor='664461';plum='835581'
def side(s):return 'L' if s>0 else 'R'
def smoothpos(a,e=.02):return .5*(a+sqrt(a*a+e*e))
def face_z(x,y):
    return 5+106*smoothpos(1-np.abs(x/135)**2.58-np.abs((y-151)/119)**2.68)**(1/2.58)
def skin_color(p):
    x,y,z=p.transpose(-1,*range(p.ndim-1))
    a=gaussian(abs(x),y,76,226,23,15)*smooth((z-5)/65)
    a+=.13*gaussian(x,y,0,230,18,8)
    a+=.12*gaussian(abs(x),y,55,216,27,16)
    return mix(rgb(skin),rgb('fa8385'),.697*a)
def face():
    t=np.linspace(-pi/2+.0003,pi/2-.0003,94)
    y=151+119*sp(sin(t),2/2.68)
    r=cos(t)**(2/2.58)
    def tuck(p,t):
        # Tuck the back of the face panel under the folded nape.
        x,y,z=p[...,0],p[...,1],p[...,2]
        p[...,1]=y-49*smooth((y-166)/92)*smooth((33-z)/88)
        return p
    ring('01  /  Face • peach mochi',V,np.stack([y,135*r,106*r,np.full_like(y,5)],1),
         skin_color,H,152,shape=2/2.58,deform=tuck)
    for s in (-1,1):
        ball('02  /  Ears',V,(s*131,207,18),(18,21,17),'ffcea8',H,32,22,tilt=s*.18)
        ball('02  /  Ears',V,(s*132,208,30),(11,14,5.9),'f6ab91',H,22,15,tilt=s*.18)

# Cap seam allowances and front and back profiles.
CAPX=151
CAPZ=132
CAPCY=130
CAP_P=2.16
def cap_z(x,y):
    return -4+CAPZ*smoothpos(1-np.abs(x/CAPX)**CAP_P-np.abs((y-CAPCY)/CAPCY)**CAP_P)**(1/CAP_P)
def blonde(p):
    x,y,z=p[...,0],p[...,1],p[...,2]
    color=mix(rgb('ffe897'),rgb('ffd574'),smooth((y-12)/238))
    return color
def crown():
    nx=180
    phi=np.linspace(-pi,pi,nx+1)[None,:]
    v=np.linspace(0,1,69)[:,None]
    a=abs(phi)
    end=102+113*smooth((a-.72)/.65)+32*smooth((a-1.26)/.73)
    end+=4*sin(phi*5.5)*smooth((a-1.3)/.9)*smooth((pi-a)*1.5)
    alpha=np.arcsin(sp((end-CAPCY)/CAPCY,CAP_P/2))
    lat=-pi/2+.0002+v*(alpha+pi/2-.0002)
    u=sp(sin(phi),2/CAP_P)
    z=sp(cos(phi),2/CAP_P)
    r=cos(lat)**(2/CAP_P)
    # Slight compression around the cut edge, softly stuffed crown.
    inset=1-.014*smooth((v-.96)/.04)
    xyz=vec(CAPX*r*u*inset,CAPCY+CAPCY*sp(sin(lat),2/CAP_P),-4+CAPZ*r*z*inset)
    # Across the crown the two sides of a turned seam rise very slightly.
    def ridge(x):return 16.3+1.9*sin(x*.042)+.016*x
    def crown_press(x,y,z):
        r=z-ridge(x)
        return (1.35*np.exp(-(r/3.55)**2)-.55*np.exp(-((np.abs(r)-6.4)/3.7)**2))*smooth((98-y)/51)
    xyz[...,1]+=crown_press(*xyz.transpose(2,0,1))
    hem=xyz[-1:]
    fold=vec(0,0,-4)
    lower=[(hem-fold)*vec(ss,1,ss)+fold+vec(0,dy,0) for ss,dy in
           ((.986,1.7),(.948,2.8),(.886,2),(.786,-1),(.64,-5),(.2,-13),(.025,-16))]
    grid('03  /  Crown • back and lining',F,np.vstack([xyz,*lower]),blonde,H,wrap=True)
    x=np.linspace(-132,132,124)
    z=ridge(x)
    y=CAPCY*(1-(1-abs(x/CAPX)**CAP_P-abs((z+4)/CAPZ)**CAP_P)**(1/CAP_P))
    y+=crown_press(x,y,z)
    seam('04  /  Dart lines',T,vec(x,y-.79,z),.36,'dea954',H,3.04)
    # Stitched darts on the nape curve around the plait roots.
    def back(x,y):return -8-cap_z(x,y)
    for s in [-1,1]:
        tracks=[[(66,76),(84,96),(91,120),(92,141)],[(68,83),(55,95),(38,101)],
                [(88,118),(77,128),(64,131)],[(93,153),(85,159),(74,160)],
                [(109,146),(106,162),(99,178),(90,187)],[(100,179),(90,182),(76,182)],
                [(112,181),(109,194),(101,204)],[(101,203),(91,205),(80,204)]]
        for line in tracks:
            q=path([(s*x,y) for x,y in line],18)
            x,y=q.T
            tubing('04  /  Dart lines',T,vec(x,y,back(x,y)-.05),.66,'e5b35a',H,6)
            tubing('04  /  Dart lines',T,vec(x*.99,y+.95,back(x*.99,y+.95)-.05),.45,'ffe697',H,5)
    tuft_seam=path([(0,4),(0,16),(-.6,51),(-.8,89),(.3,125),(-.3,171),(.3,211),(0,243)],92)
    x,y=tuft_seam.T
    seam('04  /  Dart lines',T,vec(x,y,back(x,y)-.03),.29,'ebbf67',H,3.2)
    # One padded felt piece with the asymmetrical saw-tooth fringe in the design.
    fringe=[(-128,124),(-125,74,-86,34,-26,30),(26,25,105,43,122,105),
            (128,126,125,165,105,185),(97,182,85,174,78,162),
            (78,166,80,172,82,176),(74,174,61,164,54,154),
            (54,157,55,163,56,165),(43,166,18,151,5,134),
            (5,146,10,156,17,165),(1,166,-24,155,-36,139),
            (-35,148,-29,156,-26,159),(-40,162,-57,155,-70,143),
            (-69,151,-64,160,-57,166),(-75,163,-90,145,-93,123),
            (-96,138,-104,162,-110,175),(-118,168,-127,151,-128,124)]
    def surface(x,y):
        return cap_z(x,y)-2.3+3*smooth((y-42)/88)
    def loft(x,y):return .52*sin(x*.063-y*.012)*smooth((y-60)/50)
    panel('05  /  Fringe • scalloped felt',F,fringe,surface,blonde,H,depth=4.35,pitch=2.45,roundedge=5.8,extra=loft)
    for s in [-1,1]:
        # Turned side-lock ends curve forward over the cheeks, then curl back.
        outline=[(54,41),(92,48,130,79,136,122),
             (140,161,129,220,105,248),(95,260,86,269,67,274),
             (78,259,89,247,94,229),(105,195,108,153,98,126),
             (89,99,81,74,54,41)]
        def surf(x,y):
            u=abs(x)
            q=smooth((y-126)/83)
            wrap=101-.50*(u-100)-.40*(y-166)-.0021*(y-193)**2
            return (cap_z(x,y)+.9)*(1-q)+q*wrap
        def padding(x,y):return 3.2*smooth((y-135)/50)+.6*sin(y*.05)
        panel('06  /  Temple curl.'+side(s),F,outline,surf,blonde,H,s,6.4,2.1,5,extra=padding)
        marker=path([(s*92,57),(s*111,72),(s*125,94),(s*135,125)],35)
        x,y=marker.T
        seam('04  /  Dart lines',T,vec(x,y,cap_z(x,y)+.02),.46,'e5b254',H,3.25)

def plaits():
    for s in [-1,1]:
        name='07  /  Plait.'+side(s)
        bone='Plait.'+side(s)
        t=np.linspace(0,1,96)
        cx=121-10*sin(pi*t)+9*t+2.9*sin(t*8.8)
        cy=193+141*t
        cz=-7+13*sin(t*2.65)+4*t
        r=(1-.36*smooth((t-.15)/.9))*(1-.39*smooth((t-.92)/.08))
        for k in range(3):
            a=2*pi*(1.19*t+.11+k/3.)
            x=s*(cx+12.3*r*cos(a))
            y=cy+2*r*sin(a)
            z=cz+7.6*r*sin(2*a)
            flow=vec(x,y,z)
            tubing(name,B,flow,10.9*r,['ffe087','ffdb79','ffdf7f'][k],bone,14,depth=11.6*r)
        ball(name,B,(s*130,332,3),(10.4,8,11),'fed171',bone,26,16)
        # A small gathered tail and golden thread wound around the end.
        piping(name,B,[(s*130,332,3,6),(s*131,338,6,10),(s*133,347,7,11.4),
                      (s*139,355,8,6.5),(s*145,361,9,.85)],None,hair,bone,25,16)
        for d in [-1.7,0,1.7]:
            a=np.linspace(-pi,pi,30)
            tubing('08  /  Braid tie.'+side(s),T,vec(s*(130+10.15*sin(a)),330+d,3+11.4*cos(a)),1.18,'e9ac4b',bone,6,caps=False)


def expression():
    for s in [-1,1]:
        bx=s*51.7;by=201.8
        matname='09  /  Satin gaze.'+side(s)
        bone='Eyes.'+side(s)
        # Two-tone eye, inset satin with an overcast brown outline.
        def eye(x,y):return face_z(x,y)+.55
        puff(matname,E,(bx,by),(22.5,25.35,1.4),eye,'301f2e',bone,n=64,m=10,power=.85)
        def fill(x,y):return eye(x,y)+1.47
        def iris(p):
            x=p[...,0];y=p[...,1]
            level=smooth((y-(206.8+.65*sin((x-bx)*.09)))/.93)
            return mix(rgb('241929'),rgb('ffdc81'),level)
        puff(matname,E,(bx,by-.05),(19.45,22.15,.98),fill,iris,bone,n=64,m=36,power=.85)
        # Laid rows of embroidery thread. The paired highlights remain cloth.
        for j in range(42):
            yy=-21.0+1.024*j
            de=yy/22.2
            w=19.35*(1-abs(de)**(2/.85))**(.85/2)
            u=np.linspace(-.98,.98,9)
            x=bx+w*u
            y=by+yy+.58*sin(u*1.14)*s+.075*sin(11*u+yy)
            z=fill(x,y)+.91*clamp(1-(abs((x-bx)/19.45)**(2/.85)+abs((y-by)/22.15)**(2/.85)))**.27
            c=('322538' if j%3 else '281d2c') if yy<5.1 else ['ffe098','f2ce7c','eeb563'][j%3]
            tubing(matname,E,vec(x,y,z),.36,c,bone,5)
        eyelid=[(-26.8,-8,.45),(-21,-15.7,1.36),(-10,-21.9,2.48),
                (4,-24.3,2.96),(16.2,-21.3,3.25),(25,-14.9,3.2),
                (29.15,-5.9,2.67),(28.8,3.6,1.6),(25.4,8,.55)]
        lash1=[(12,-21.8,2.36),(16,-25.8,2.06),(19.3,-30.5,.34)]
        lash2=[(23.8,-13.2,2.32),(28.2,-14.4,1.92),(32.85,-17.4,.38)]
        for i,points in enumerate([eyelid,lash1,lash2]):
            stitch_line(matname,E,[(bx+s*a,by+b,r) for a,b,r in points],face_z,None,dark,bone,52 if i==0 else 20,10,2.)
        def sheen(x,y):return face_z(x,y)+3.02
        puff(matname,E,(bx+7.1,by-10.2),(5.63,5.97,1.09),sheen,'fffdf7',bone,34,9,power=.92)
        # Concealed under the normal catchlight until the lucky-coin action.
        star='Gleam.'+side(s)
        sx=bx-6.3;sy=by+4
        for a in (0,pi/2):
            puff('10  /  Star.'+side(s),E,(sx,sy),(3.1,9,1.4),lambda x,y:sheen(x,y)+.55,'fff5bf',star,24,7,power=1.4,angle=a)
    stitch_line('11  /  Embroidered smile',E,[(-18,234.1,.63),(-16.25,237.13,1.58),(-12.5,238.34,1.29),
            (-6.35,237.15,1.15),(-.65,236.8,1.29),(6.1,237.64,1.15),(12,238.04,1.28),
            (16.25,236.47,1.55),(17.65,233.93,.54)],face_z,None,lip,'Mouth',55,10,.41)

def shirt_z(x,y):
    return 6+48*smoothpos(1-abs(x/52)**2.6)**(1/2.6)+1.4*sin((y-280)*.054)
def knit_color(x,y,z):
    y=y-3.4*cos(x*.043)+1.8*sin(.072*z)
    col=mix(rgb('fffaf4'),rgb(lilac),smooth((y-298)/1.8))
    col=mix(col,rgb(mint),smooth((y-333)/1.7))
    return col

def clothes():
    ball('12  /  Underbody',K,(0,316,-2),(48,65,41),maize,C,40,36,.68)
    # Fine horizontal warp of the butter-yellow woven top.
    y=np.linspace(250,369,38)
    xw=52+0*y
    values=np.stack([y,xw,(48+1.4*sin((y-280)*.054))*axis(y,[(249,.8),(264,1),(357,1),(369,.88)])[...,0],6+0*y],1)
    ring('13  /  Yellow tee',K,values,maize,C,80,shape=2/2.6)
    # Scoop collar and parallel contrast binding, separately sewn to the tee.
    for offset,r,c in [(0,4.1,'fff9ef'),(3.7,.85,pipingcolor),(-3,.95,'835868')]:
        x=np.linspace(-40,40,48); y=277-8.7*(x/40)**2+offset
        tubing('14  /  Neck ribbing',T,vec(x,y,shirt_z(x,y)+.7),r,c,C,8)
    # Hand-stitched wordmark from individual curved strokes.
    strokes=[
        [(-13.8,289.3),(-16,287.2),(-20,287.4),(-23,290.8),(-21.3,293.4),(-16.7,295),
         (-16.6,298.3),(-20.4,300.8),(-24.2,299.9),(-23.5,297.2)],
        [(-13.15,291),(-15.2,299.9),(-16.2,305)],
        [(-14,295.85),(-10.2,291.8),(-8.22,293.52),(-10.3,298.2),(-13.2,298.3),
         (-10,299.1),(-6.4,296),(-5.1,292.6),(-6.6,291.9),(-5.2,293.5),(-2.6,293.3),(-3.8,298.4),(-1.45,298.6),(1.19,295)],
        [(1.92,291.55),(.9,296.55),(1.4,298.7),(4.46,297.5),(6.62,292),(5,299),(8.9,293.14),
         (11.15,292.1),(10.05,298.6),(14,297.4)],
        [(2.7,288.33),(2.58,289.3)],
        [(20.4,293.6),(18.17,291.86),(14.55,295.8),(15.16,298.66),(18.63,296.7),(20.74,292.25),(18.3,301.4),
         (15.7,304.25),(13.5,303.69),(15.4,301.66),(20.11,299.43),(24.02,295.1)],
        [(-12.2,303.3),(-2.86,302.1),(10.3,302.15)]
    ]
    for pts in strokes:
        pts=[(x*1.1,y+3.2-.045*x) for x,y in pts]
        stitch_line('15  /  Spring embroidery',E,pts,shirt_z,.89,'e78362',C,max(16,len(pts)*5),6,.5)
    for y0,w,c in [(355,1.1,'9f673a'),(358,.5,'fff3b1')]:
        x=np.linspace(-40,40,36);y=y0+1.1*cos(x*.07)
        tubing('15  /  Spring embroidery',E,vec(x,y,shirt_z(x,y)+.47),w,c,C,6)

    # Curved shell cut open down the front, lined rolled seams on the opening.
    t=np.linspace(0,1,78)[:,None]
    u=np.linspace(0,1,113)[None,:]
    y0=249+119*t
    xrad=axis(y0,[(249,54),(272,61),(294,61.5),(322,62),(343,66),(365,70),(368,68)])[...,0]
    zrad=axis(y0,[(249,42),(267,55),(289,57),(316,56),(331,57),(357,60),(365,60),(368,58.5)])[...,0]
    gap=axis(y0,[(249,47),(270,38),(282,32),(306,29),(336,30),(368,32)])[...,0]
    opening=np.arcsin((gap/xrad)**1.21)
    a=opening+(2*pi-2*opening)*u
    y=y0+smooth(t)*(-2.5*cos(a*2)+1.1*sin(3*a+.3))+.54*cos(a*4+t*11)
    d=smooth((y0-260)/16)*smooth((366-y0)/11)
    wrinkle=(.85*sin(a*6.3-t*2.23)+.42*cos(a*17+3.7*t)
             -1.41*np.exp(-((y-318+5*sin(2*a))/3)**2))*d
    x=(xrad+wrinkle)*sp(sin(a),1/1.21)
    z=(zrad+wrinkle)*sp(cos(a),1/1.21)+4.45
    cloth=vec(x,y,z)
    cols=knit_color(x,y,z)
    grid('16  /  Pastel cardigan',V,cloth,cols,C)
    trim='17  /  Cardigan binding'
    for idx,s in [(0,1),(-1,-1)]:
        edge=cloth[:,idx].copy()
        tubing(trim,T,edge,2.45,'5e3f62',C,9,depth=2.65,roll=.18*s)
        tubing(trim,T,edge+vec(s*2.12,.05,1.13),.65,'fff2df',C,6)
        seam(trim,T,edge+vec(s*4.1,.05,1.14),.35,'735775',C,2.7)
    for idx,w,c in [(-1,1.55,'634161'),(-4,.66,'5e5a78')]:
        edge=cloth[idx]*vec(1.004,1,1.007)
        tubing(trim,T,edge,w,c,C,8,guide=(0,1,0))
    # Hoodie facing at the shoulders and the back.
    a=np.linspace(-.56,.56,67)
    def hood(t,rad,yy,off):
        return vec(rad*sin(t*pi),yy+9*cos(t*pi),-off*cos(t*pi))
    hoodp=hood(a,60,256,57)
    tubing('18  /  Hood piping',K,hoodp,9.0,'91dcca',C,12,guide=(0,1,0))
    tubing('18  /  Hood piping',K,hood(a,65,264,63),1.09,'745269',C,7,guide=(0,1,0))
    for s in (-1,1):
        points=[(s*59,257,16),(s*49,273,39),(s*36,282,51)]
        piping(trim,T,points,1.11,pipingcolor,C,20,7)
        piping(trim,T,[(x,y+3,z) for x,y,z in points],.64,'8d6982',C,20,6)

    # Purple checked hem. Plaid is woven into the UV-mapped base fabric.
    y=np.r_[np.linspace(345,382,19),385,387.3,388.1,388.8,389,388,382,378][:,None]
    width=axis(y,[(345,53),(355,58),(364,64),(370,72),(380,73),(389,74)])[...,0]
    width[-5:,0]=[72,70,57,32,1]
    a=np.linspace(-pi,pi,109)[None,:]
    folds=1.15*sin(11*a-.55)+.45*sin(21*a+.2)
    xx=(width+folds)*sp(sin(a),.81)
    zz=(.707*width+folds+5*smooth((y-362)/11))*sp(cos(a),.81)+.25
    yy=y+1.45*sin(a*3+.76)-.68*cos(a*7.2)
    uv=vec(a*5/pi+xx*.001,(yy-350)/25,0)[...,:2]
    grid('19  /  Lavender plaid', 'Plaid',vec(xx,yy,zz),'fffaff',C,uv=uv,wrap=True)
    edge=vec(xx[-6]*1.005,yy[-6],zz[-6]*1.01)
    tubing('20  /  Skirt hem',K,edge,.93,'654365',C,6,guide=(0,1,0),caps=False)
    for s in [-1,1]:
        bone='Foot.'+side(s)
        ball('21  /  Feet',V,(s*40.5,386,3),(21,16.7,28),'ffdda4',bone,33,20,.82,tilt=-s*.12)
        # An off-white toe cap with a pale butter sole.
        ball('21  /  Feet',V,(s*40.5,384.3,5.3),(20.4,15.5,27.3),'fff0d7',bone,31,19,.88,tilt=-s*.1)

    for s in [-1,1]:
        bone='Sleeve.'+side(s)
        sleeve='22  /  Puff sleeve.'+side(s)
        centers=path([(s*45,282,2,21),(s*52,280,5,25),(s*68,277,9,24.8),
                      (s*78,274,11,22.5),(s*90,271,13,20.9),(s*94,270,14,19.8),
                      (s*96,269.5,15,14),(s*97,269,15,5)],49)
        def sleeve_color(p):
            a=abs(p[...,0])
            u=mix(rgb(ivory),rgb(lilac),smooth((a-66)/1.5))
            return mix(u,rgb(mint),smooth((a-82)/1.35))
        tubing(sleeve,V,centers[:,:3],centers[:,3],sleeve_color,bone,36,depth=centers[:,3]*1.2,caps=False)
        for i,width,col in [(38,1.18,pipingcolor),(34,.73,pipingcolor)]:
            x,y,z,r=centers[i]
            a=np.linspace(-pi,pi,40)
            seamline=vec(x+s*r*.222*sin(a),y+r*.982*sin(a),z+r*1.21*cos(a))
            tubing('23  /  Cuff trim',T,seamline,width,col,bone,7,guide=(s,0,0),caps=False)
        ball('24  /  Mitts',V,(s*94,269.5,16),(15.5,15.4,18.2),skin,'Mitt.'+side(s),29,20,.94,tilt=s*.13)



def keepsake():
    # Optional padded 500 coin from the character sheet. Its joint is stowed
    # inside the shirt at rest. Nothing is drawn on the face in its place.
    name='25  /  Lucky cushion'
    bone='Coin'
    t=np.linspace(.0001,pi-.0001,30)[:,None]
    a=np.linspace(-pi,pi,77)[None,:]
    r=39.2*sp(sin(t),.68)
    zz=82+9.6*sp(cos(t),.68)
    g=vec(r*sin(a),315-r*cos(a),zz)
    grid(name,V,g,'f7b346',bone,uv=g[...,:2]/PITCH,invert=True,wrap=True)
    for rad,d,w,c in [(35.3,89.1,2.28,'ffd96f'),(32.1,90,.84,'ca6a33'),(39,82,.68,'be612f')]:
        a=np.linspace(-pi,pi,82)
        tubing('26  /  Coin piping',T,vec(rad*sin(a),315-rad*cos(a),d),w,c,bone,7,caps=False)
    a=np.linspace(-pi,pi,128)
    seam('26  /  Coin piping',T,vec(30*sin(a),315-30*cos(a),90.84),.49,'ffeb9d',bone,3)
    def raised(x,y):return 82+9.6*smoothpos(1-((x/39.2)**2+((y-315)/39.2)**2)**(1/.68))**.34
    def number(pts,r=2.15,c='9d4f2e',n=50):
        stitch_line('27  /  500',E,[(x,315+y) for x,y in pts],raised,r,c,bone,n,9,.61)
    number([(-8,-10),(-14,-10),(-19.8,-9.7),(-20.6,-4),(-21,0),
            (-16.2,-1),(-10,1),(-9.8,7.1),(-15,10.4),(-21.7,8.7)])
    for x in (1,16.5):
        a=np.linspace(0,2*pi,26)
        number(list(zip(x+5.55*sp(sin(a),.82),9.9*sp(cos(a),.82))))
    for y in (295,335):
        for a in (0,pi/2):
            puff('27  /  500',E,(0,y),(2.2,5.4,1.21),lambda x,y:raised(x,y)+.44,'fff2ae',bone,22,6,1.5,a)
        for x in (-9,9):
            puff('27  /  500',E,(x,y),(1.14,1.1,1.18),raised,'fff0a0',bone,12,5)



def alternate_stitches():
    # Actual raised substitute patches. Tucked into the stuffing when hidden.
    for s in (-1,1):
        bx,by=s*51.7,201.8
        def stitch(bone,points,n=34,thickness=None):
            stitch_line('28  /  '+bone+' stitch',E,[(bx+s*x,by+y,r) for x,y,r in points],
                        face_z,thickness,dark,bone,n,9,1.65)
        stitch('Happy',[(-22,5,.42),(-17,-1,1.7),(-7,-7.1,2.36),
                         (2,-8.9,2.9),(11,-7.2,2.94),(19,-2.2,2.46),(24,4.4,.62)])
        stitch('Happy',[(12,-6.4,2.43),(16,-10.4,1.7),(17.4,-14.7,.27)],20)
        stitch('Happy',[(20,-1.7,1.85),(24,-3.3,1.4),(28,-6,.3)],20)
        stitch('Rest',[(-23,-1,.4),(-17,3.5,1.26),(-7,6.12,2.2),(4,6.28,2.7),(14,4.1,2.83),
                        (22,-.25,1.76),(26,-3.9,.38)])
        stitch('Rest',[(13,4.9,1.9),(17,8.4,1.6),(22,11.3,.4)],20)
        stitch('Rest',[(20,1.5,1.6),(24,3.3,1.48),(28,4,.31)],20)
        a=np.linspace(-.28,3.98*pi,105)
        r=np.linspace(1.4,21,len(a))
        x=bx+s*(r*cos(a));y=by+r*sin(a)
        tubing('28  /  Swirl stitch',E,vec(x,y,face_z(x,y)+1.69),
               2.57-.58*smooth((a-3.4*pi)/1.51),dark,'Swirl',9)


def sew():
    pieces.clear()
    face()
    crown()
    plaits()
    expression()
    clothes()
    keepsake()
    alternate_stitches()
    # Very low frequency volume variations run continuously across the felt
    # panels and their seams. The profile keeps a soft, slightly off-axis crown.
    for p in pieces:
        x,y,z=p.p.copy().T
        k=smooth((180-y)/76)
        squash=2.7*np.exp(-((x+18)/42)**2)*smooth((47-y)/40)
        dx=1.8*np.sin(y*.047+.29)+.81*sin(.064*z-.27)
        dy=.61*sin(x*.098+z*.037)+.39*sin(x*.147+z*.017)
        dz=.96*sin(x*.056-y*.042)+.45*cos(y*.091+.1*x)
        p.p+=vec(k*dx,k*dy-squash,k*dz)
        if p.bone.startswith('Plait.'):
            sign=1 if p.bone.endswith('R') else -1
            p.p+=vec(3.1,sign*2.7,-sign*5.1)*smooth((y-257)/107)[:,None]
    return pieces

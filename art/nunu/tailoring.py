"""Rest pivots and reversible motion for a soft toy. Metres, Y up, +Z forward.
Local joint transforms stay independent of Any2Cursor's screen coordinates.
"""
import numpy as np
from functools import lru_cache
from numpy import sin,cos,pi
from scipy.interpolate import PchipInterpolator
from scipy.spatial.transform import Rotation
from sewing import clamp,smooth,unit
from nunu import side,face_z

def world(p):
    return (np.asarray(p)*[1,-1,1]+[0,403,0])*unit

def joints():
    tree={}
    def add(key,parent,x,y,z):
        tree[key]=(parent,world([x,y,z]))
    add('Root',None,0,403,0)
    add('Coat','Root',0,371,0)
    add('Head','Coat',0,253,0)
    add('Mouth','Head',0,237,face_z(0,237)+.7)
    for s in [-1,1]:
        end='.'+side(s)
        add('Foot'+end,'Root',s*40,381,3)
        add('Sleeve'+end,'Coat',s*49,281,6)
        add('Plait'+end,'Head',s*122,198,-6)
        add('Weave'+end,'Plait'+end,s*113,251,4)
        add('Tip'+end,'Weave'+end,s*118,302,4)
        add('Eyes'+end,'Head',s*51.7,201.8,face_z(s*51.7,201.8)+2.8)
        add('Gleam'+end,'Head',s*51.7-6.3,205.8,face_z(s*51.7-6.3,205.8)+3.97)
    for name in ('Happy','Swirl','Rest'):
        add(name,'Head',0,202,100)
    add('Coin','Coat',0,315,82)
    # Keep the cuffs and mitts connected but let the stuffed hand compress
    # separately. Appending these leaves the first 22 joint indices intact.
    for s in (-1,1):
        end='.'+side(s)
        add('Mitt'+end,'Sleeve'+end,s*94,269.5,16)
    return tree
TREE=joints()
IDS={n:i for i,n in enumerate(TREE)}
def stacks(n):
    result=np.zeros((n,4),dtype=np.uint8)
    weights=np.zeros((n,4),dtype=float)
    return result,weights
def influences(p):
    out,w=stacks(len(p.p))
    if p.bone.startswith('Plait.'):
        y=p.p[:,1]
        end=p.bone[-2:]
        a=smooth((y-222)/58)
        b=smooth((y-279)/47)
        w[:,:3]=np.stack([1-a,a*(1-b),a*b],1)
        out[:,:3]=[IDS[prefix+end] for prefix in ('Plait','Weave','Tip')]
        # Place the strongest joint first. Do not leave ids on zero weights.
        order=np.argsort(-w,axis=1)
        w=np.take_along_axis(w,order,axis=1)
        out=np.take_along_axis(out,order,axis=1)
        out[w==0]=0
    else:
        out[:,0]=IDS[p.bone]
        w[:,0]=1
    return out,w

def relative(name):
    parent,pivot=TREE[name]
    return pivot if parent is None else pivot-TREE[parent][1]
# Just below the cloth. Both stitched expressions remain legible while
# an external mixer interpolates the translation across its cross-fade.
TUCK=5.75
def hidden(name):
    if name=='Coin':return np.array([0.,0.,-82.])
    if name.startswith('Gleam.'):return np.array([0.,0.,-18.])
    if name in ('Happy','Swirl','Rest'):return np.array([0.,0.,-TUCK])
    return np.zeros(3)
def rest(name):
    return relative(name)+hidden(name)*unit

# All one-shots return to the same neutral pose. Cyclic poses close on
# themselves. A cubic step is used to hold a shape without visible jitter.
lengths={'idle':4.8,'follow':14/30,'pat':1.9,'wave':2.0,'lucky':3.2,'dizzy':2.8,'doze':4.8,'fall':2.2,
         'punchLeft':18/30,'punchRight':18/30,'walk':24/30,'brake':14/30,
         'turn':12/30,'polish':4.2,'stash':.9,'stretch':2.4,'wake':.8}

# Frame, forward pitch, head pitch relative to the neck, arm extension,
# splay and delayed plait swing. +X pitches the local +Z face into the
# ground. The parent can aim the entire action along the current run.
trip=PchipInterpolator([0,3,6,9,12,14,15,18,22,26,32,37,41,44,49,53,57,60,63,66],[
    [ 0,  0,  0.,  0,  0], [ 5,  6, .12, -9,  6], [15, -6, .47,  5, 12],
    [31,-11, .76, 12, 23], [58,-10, .95,  9, 34], [77, -5,  1.,  4, 29],
    [86,  4, .93,  1, 13], [74, -3, .93,  3, -5], [79,  5, .92,  6,  7],
    [69, 10, .87, 10,  1], [70, 10, .87, 10,  0], [68, -8, .92,  7, -3],
    [65,-37,  1., -3, -9], [70,-16, .88,  5,  3], [57,-37,  1., -5,-14],
    [29,-15, .76,-14,-19], [-5, -4, .18,  8,-13], [ 3,  2, .11,  3,  7],
    [-1, -1, .03, -2, -3], [ 0,  0,  0.,  0,  0]],axis=0)

# Horizontal travel of the stuffing centre in pattern units. As the neck
# straightens, the torso can come back under the head without sliding it.
lunge=PchipInterpolator(trip.x,[0,6,15,36,64,79,84,88,91,92,92,91,85,88,68,38,-5,3,-1,0])

@lru_cache(maxsize=1)
def contact_patches():
    # Use the actual uncut pattern for both LODs. Include the braids' blended
    # weights: the lowest point changes from a toe to a mitt to the face.
    from sewing import pieces
    from nunu import sew
    patches=[]
    for p in (pieces or sew()):
        if p.bone.startswith('Plait.'):
            joint,weight=influences(p)
            patches.append((world(p.p),joint[:,:3],weight[:,:3]))
        elif p.bone.startswith(('Coat','Foot.','Sleeve.','Mitt.','Head')):
            pos=world(p.p)
            patches.append((pos,IDS[p.bone],None))
    return patches

def floor_height(pose):
    # Evaluate just the vertical component of each skinned point, before the
    # final vertical root offset. No per-frame correction in the renderer.
    transforms={}
    rows=[]
    for joint,(parent,pivot) in TREE.items():
        mat=np.eye(4)
        rot=Rotation.from_quat(pose.get((joint,'rotation'),[0,0,0,1])).as_matrix()
        mat[:3,:3]=rot*np.asarray(pose.get((joint,'scale'),[1.,1.,1.]))
        mat[:3,3]=pose.get((joint,'translation'),rest(joint))
        if parent:mat=transforms[parent]@mat
        transforms[joint]=mat
        row=mat[1].copy()
        row[3]-=row[:3]@pivot
        rows.append(row)
    rows=np.array(rows)
    low=1.
    for points,joints,weights in contact_patches():
        if weights is None:
            row=rows[joints]
            height=points@row[:3]+row[3]
        else:
            row=np.einsum('ij,ijk->ik',weights,rows[joints])
            height=np.einsum('ij,ij->i',points,row[:,:3])+row[:,3]
        low=min(low,height.min())
    return low
# Frame, gather, reach, contact, counter-swing. Both authored punches use
# local joint motion, so the hair, embroidery and lettering stay unmirrored.
jab=PchipInterpolator([0,2,3,5,6,7,8,10,13,15,18],[
    [ 0., 0.,   0.,  0.], [ .96,.04, 0., -.25], [1., .16, 0., -.47],
    [ .1, .94, .15, -.09], [0., 1., 1., .62], [0., .98,.65, 1.],
    [ 0., .91, .18,  .74], [.1,.46, 0., -.07], [.29,.04,0.,-.46],
    [ .07, .09, 0.,  .15], [ 0., 0., 0.,  0.]],axis=0)

# At the normal follow yaw, an authored Z displacement projects to
# sin(yaw) times that distance on screen. During contact, cancel the root's
# lateral sway and travel backwards at the work's exact cycle distance.
# Both contacts centre on phases 0 (R) and 0.5 (L), also in the airier run.
def step_foot(s,phase,running,sway):
    offset=(phase/(2*pi)+(0 if s>0 else .5))%1-.5
    half_contact=1/14 if running else .25
    distance=(1.75 if running else .44)*406.4/sin(.94)
    if abs(offset)<=half_contact:
        z=-offset*distance
        lift=0.
    else:
        progress=(abs(offset)-half_contact)/(.5-half_contact)
        z=-np.sign(offset)*half_contact*distance*cos(progress*pi/2)
        lift=sin(progress*pi/2)**2
    return [-sway+1.5*s*lift,(17 if running else 12)*lift,z]

def cycle(clip,t):
    d=lengths[clip]
    phase=2*pi*t/d
    def up(a,b):return smooth((t-a)/(b-a))
    def window(a,b,c,d):return up(a,b)*(1-up(c,d))
    def gauss(a,width):return np.exp(-((t-a)/width)**2)
    def blink(a,width=.103):return smooth((width-abs(t-a))/(width-.026))
    out={}
    def move(name,x=0,y=0,z=0):out[name,'translation']=relative(name)+np.array([x,y,z])*unit
    def size(name,x=1,y=1,z=1):out[name,'scale']=np.array([x,y,z])
    def turn(name,x=0,y=0,z=0,custom=False):
        v=[z,y,x] if custom else [x,y,z]
        out[name,'rotation']=Rotation.from_euler('zyx' if custom else 'xyz',v,degrees=True).as_quat()
    hide={'Rest':0,'Happy':0,'Swirl':0}
    close=glow=coin=blinked=lift=squash=roll=yaw=nod=bob=lean=sway=swish=breath=mouth=0.
    twist=pitch=0.
    arms={s:[0,0,0] for s in (-1,1)}
    feet={s:[0.,0.,0.] for s in (-1,1)}
    if clip=='idle':
        breath=.5-.5*cos(phase*2)
        roll=1.8*sin(phase)
        yaw=3.3*(window(.45,1.24,1.86,2.5)-window(2.56,3.34,4,4.67))
        nod=1.26*sin(2*phase)
        sway=.68*sin(phase)
        swish=1.25*sin(phase-.3)
        blinked=max(blink(1.45),blink(3.66),blink(3.95,.085))
        mouth=.1*breath
    elif clip=='walk':
        # Left toe at its forward extreme one quarter of the way through
        # both gaits. Only the swing foot lifts. There is no flight phase.
        stride=sin(phase)
        stamp=cos(phase)
        sway=6.5*stamp
        lean=-2.7*stamp
        roll=2.1*cos(phase-.63)
        yaw=-3.8*stride
        nod=.8+1.75*cos(phase*2-.54)
        bob=-1.9*cos(phase*2-.8)
        swish=5.1*sin(phase-.9)
        breath=-.21*cos(phase*2-.34)
        pitch=2.3
        twist=4.4*stride
        for s in (-1,1):
            feet[s]=step_foot(s,phase,False,sway)
            arms[s]=[3,-20+26*s*stride,-12-10*s*cos(phase-.65)]
            move('Sleeve.'+side(s),0,0,6-6*s*stride)
    elif clip=='follow':
        # Two alternating foot contacts and two suspension phases. Sleeves
        # counter-swing against the leading foot. The head and plaits lag.
        stride=sin(phase)
        stamp=cos(phase)
        sway=5.6*cos(phase-.2)
        lean=-3.1*cos(phase-.3)
        roll=2.6*cos(phase-.76)
        yaw=-5.2*stride
        nod=-3.4+2.6*cos(phase*2-.72)
        bob=-3.4*cos(phase*2-.81)
        swish=10.5*sin(phase-.76)
        breath=-.28*cos(phase*2-.31)
        squash=.19*(.5+.5*cos(phase*2-.34))
        mouth=.42
        turn('Coat',6.5,6.8*stride,lean)
        for s in (-1,1):
            feet[s]=step_foot(s,phase,True,sway)
            arms[s]=[8,-16+45*s*stride,-14-22*s*cos(phase-.65)]
            move('Sleeve.'+side(s),0,0,10-10*s*stride)
    elif clip=='brake':
        # Both feet land. The heavy head keeps going and the plaits swing
        # back only after the shoulders have started straightening.
        r=window(0,.10,.12,.43)
        catch=window(.14,.27,.29,d)
        pitch=10*r-5*catch
        nod=7*r-8*catch
        bob=-6*r
        squash=.82*r
        swish=-19*window(.045,.18,.2,d)+6*catch
        mouth=-.28*r
        for s in (-1,1):
            feet[s]=[3*s*r,0,17*s*r]
            arms[s]=[0,-50*r,14*r-8*catch]
    elif clip=='turn':
        r=window(0,.11,.18,d)
        # Author the glance in character space. The engine turns the parent.
        nod=3*r
        yaw=10*r
        roll=-6*r
        twist=-5*r
        swish=12*window(.04,.18,.22,d)
        squash=.35*r
        feet[1]=[0,5*r,12*r]
        arms[1]=[2*r,-30*r,8*r]
        arms[-1]=[0,-16*r,-7*r]
    elif clip=='fall':
        angle,nod,reach,splay,swish=trip(t*30)
        lying=window(.29,.49,1.49,1.77)
        bracing=window(.11,.38,1.65,1.95)
        impact=gauss(.504,.054)+.44*gauss(.737,.056)+.32*gauss(1.47,.076)
        r=window(0,.09,2.10,2.20)
        # The toes stall first. The head overtakes them while the feet
        # swing up behind the body. Keep the side-to-side axis centred.
        depth=lunge(t*30)-150*sin(angle*pi/180)-117*sin((angle+nod)*pi/180)
        turn('Root',angle)
        bob=(-4.7*impact+4.3*gauss(1.31,.13))*r
        squash=.26*gauss(.112,.046)*r
        mouth=.75*window(.07,.2,.36,.48)-.64*lying+.69*window(1.77,1.95,2.03,2.18)
        close=window(.318,.418,.966,1.116)
        hide['Rest']=window(.36,.42,.974,1.049)
        blinked=max(blink(1.472,.089),blink(1.94,.094))
        for s in (-1,1):
            kick=sin(t*18.1+s*1.39)*window(.35,.56,1.0,1.26)
            stumble=gauss(.172,.096)*r*s
            feet[s]=[s*4*bracing,4*stumble+6*kick-10*lying,23*stumble+23*kick-15*gauss(.54,.18)*r]
            size('Foot.'+side(s),1+.09*lying,1+.11*lying,1+.12*lying)
            arms[s]=[0,-59*reach,splay]
            move('Sleeve.'+side(s),s*10*reach,-4*reach,27*reach)
            size('Sleeve.'+side(s),1+.39*reach,1,1)
        # Yield along the face normal, then spring back off both mitts.
        compression=.06*lying+.091*impact*r
        size('Head',1+.36*compression,1+.29*compression,1-compression)
    elif clip in ('punchLeft','punchRight'):
        # +X is the doll's own left. A little dip, a step on the punching
        # side, shoulder turn and forward thrust, then a soft recoil.
        s=1 if clip=='punchLeft' else -1
        end='.'+side(s)
        pull,reach,hit,lag=jab(30*t)
        guard=window(0,.105,.33,.58)
        twist=s*(12*pull-16*reach)
        pitch=4*reach-2*pull
        lean=s*(2.8*pull-4.6*reach)
        yaw=-.67*twist
        nod=6*pull-2*reach+5*hit
        roll=s*(4.2*pull-2.3*reach+3.1*lag)
        squash=.63*pull+.3*hit
        bob=-3.6*pull-2.4*hit
        mouth=-.84*guard+.38*hit
        swish=-s*16*lag
        # Guard hand draws in. Extend the active sleeve from its shoulder
        # and round the mitt independently, with a small squash at contact.
        arms[-s]=[6*guard,-69*guard,-31*guard]
        move('Sleeve.'+side(-s),s*5*guard,-2*guard,15*guard)
        arms[s]=[6*guard,-57*pull-27*reach,-33*pull-13*reach]
        move('Sleeve'+end,s*(9*reach-4*pull),-4*reach,18*reach+8*pull)
        stretch=1+.82*reach-.12*pull
        size('Sleeve'+end,stretch,1+.05*reach,1+.05*reach)
        move('Mitt'+end,s*(5*pull+6*reach),0,0)
        size('Mitt'+end,(1+.65*reach-.14*hit)/stretch,1+.54*reach+.12*hit,1+.51*reach+.1*hit)
        feet[s]=[s*10*reach,6*window(.032,.102,.12,.177)+3*window(.324,.36,.4,.49),17*reach]
        feet[-s]=[0,0,0]
    elif clip=='pat':
        r=window(.0,.29,1.34,1.90)
        hide['Happy']=window(.111,.178,1.555,1.629)
        close=window(.05,.161,1.565,1.729)
        pressure=gauss(.29,.126)+.92*gauss(.83,.134)+.68*gauss(1.307,.12)
        squash=pressure*r
        nod=(-4.5+6.6*pressure)*r
        roll=-8.1*r+2*r*sin(phase*2-.6)
        yaw=-4*r
        bob=-4.5*r-3*pressure*r
        mouth=.86*r
        swish=r*5.8*sin(phase*2.7-1.3)
        for s in (-1,1):arms[s]=[0,-16*r,6*r]
    elif clip=='wave':
        r=window(0,.37,1.54,2)
        shake=sin((t-.39)*pi*4.45)*window(.2,.42,1.36,1.67)
        roll=7.8*r-1.94*shake
        yaw=-5.15*r
        nod=1.5*shake
        swish=-5*shake
        lift=6.5*(.5+.5*sin((t-.18)*pi*4.45))*r
        lean=1.7*r
        blinked=blink(1.54)
        mouth=r*(.67+.41*shake)
        arms[1]=[8*r,-54*r,3*r+20*shake]
        move('Sleeve.L',13*r,-4*r,28*r)
        size('Sleeve.L',1+.22*r,1+.04*r,1+.04*r)
        arms[-1]=[0,-17*r,-12*r]
    elif clip=='lucky':
        r=window(.24,.79,2.58,3.13)
        coin=window(.13,.54,2.78,3.14)
        glow=window(.32,.53,2.65,2.83)
        blinked=max(blink(.19,.125),blink(2.86,.12))
        hop=(gauss(.72,.161)+.59*gauss(1.2,.13)+.35*gauss(1.61,.14))*r
        lift=14.8*hop
        nod=3.8*r-6*hop
        roll=4.7*r*sin((t-.27)*pi*1.24)
        yaw=4*r*sin((t-.51)*pi*1.24)
        swish=3.5*r*sin(phase*3-.4)
        mouth=1.15*r
        for s in (-1,1):
            arms[s]=[5*r,-72*r,(-35+1.6*sin(phase*3))*r]
            move('Sleeve.'+side(s),-s*6*r,0,14*r)
            size('Sleeve.'+side(s),1+.24*r,1,1)
        # Spring out of the front of the coat, settle into a two-arm hug.
        k=window(.095,.42,2.89,3.18)
        move('Coin',0,-26*(1-coin)*k+3.3*sin(phase*3)*r,-82*(1-k))
        turn('Coin',-3*r,3.7*sin(phase*2)*r,-10*coin+5*sin(phase*2)*r)
        scale=.12+.88*coin+.105*gauss(.526,.092)
        size('Coin',scale,scale,scale)
    elif clip=='polish':
        # A felt coin, supported in the left sleeve. The other mitt rubs
        # it in little arcs, then she holds it up to inspect the shine.
        r=window(.09,.61,3.45,4.15)
        rub=window(.63,.87,2.41,2.66)
        show=window(2.57,2.93,3.30,3.73)
        wipe=2*pi*(t-.63)*1.85
        glow=window(2.64,2.91,3.41,3.64)
        blinked=max(blink(.43),blink(1.77),blink(3.82))
        nod=9*r-12*show+1.65*sin(wipe)*rub
        yaw=7*r-13*show
        roll=-5*r+8*show
        mouth=.55*r+.6*show
        swish=-3*r+3*sin(wipe-.56)*rub
        bob=-3*r+3.5*show
        for s in (-1,1):
            moving=rub if s<0 else 0
            arms[s]=[6*r,-72*r+13*cos(wipe)*moving,-38*r+18*sin(wipe)*moving+11*show]
            move('Sleeve.'+side(s),-s*5*r+7*sin(wipe)*moving,-2*r+9*show,16*r+8*moving)
            size('Sleeve.'+side(s),1+.23*r+.11*moving,1,1)
        move('Coin',7*r-9*show,-19*r+19*show+1.7*cos(wipe)*rub,-82*(1-r))
        turn('Coin',-4*r,8*r-15*show,-14*r+26*show+5*cos(wipe)*rub)
        size('Coin',*([.12+.75*r+.11*show]*3))
    elif clip=='stash':
        # Sweep the coin around the side before tucking it behind the coat.
        r=window(0,.085,.63,d)
        grab=window(0,.067,.24,.58)
        sideward=window(.07,.235,.34,.55)
        back=window(.22,.48,.53,d)
        blinked=blink(.44,.09)
        yaw=-17*sideward+12*back
        roll=-10*sideward+7*back
        twist=-17*sideward
        nod=-6*r+10*back
        mouth=-.68*r
        swish=17*sideward-14*back
        for s in (-1,1):
            arms[s]=[3*r,-70*grab+60*back,-34*r+22*sideward]
            move('Sleeve.'+side(s),4*r,-6*back,14*grab-23*back)
        move('Coin',9*grab+105*sideward,-14*r,-82+82*grab-66*back)
        turn('Coin',-7*r,55*sideward,-13*grab+38*sideward)
        size('Coin',*([.12+.76*window(0,.07,.40,.51)]*3))
    elif clip=='stretch':
        r=window(0,.7,1.5,2.38)
        close=window(.26,.46,1.54,1.86)
        hide['Rest']=window(.36,.45,1.56,1.74)
        lean=5*sin(phase)*r
        nod=-11*r+7*window(1.52,1.98,2.04,d)
        roll=6*sin(phase-.35)*r
        yaw=3*r
        breath=1.4*r
        mouth=1.7*r
        swish=4*sin(phase*2)*r
        for s in (-1,1):
            arms[s]=[8*r,-38*r,42*r+6*sin(phase*2)*r]
            move('Sleeve.'+side(s),3*s*r,13*r,24*r)
    elif clip=='wake':
        r=window(0,.14,.32,d)
        blinked=max(blink(.15,.13),blink(.39,.084))
        nod=9*r-11*window(.20,.35,.4,.72)
        roll=4*sin(phase)*r
        swish=-6*sin(phase-.61)*r
        mouth=.48*r
        for s in (-1,1):arms[s]=[3*r,-37*r,-14*r]
    elif clip=='dizzy':
        r=window(0,.23,2.05,2.76)
        hide['Swirl']=window(.101,.166,2.265,2.335)
        close=window(.036,.155,2.26,2.425)
        angle=2*pi*(1.86*t-.19*t*t)
        energy=r*(1-.42*t/d)
        sway=5.6*cos(angle)*energy
        bob=2.45*sin(angle)*energy
        lean=3*sin(angle+.4)*energy
        roll=-12.8*cos(angle-.45)*energy
        yaw=12.1*sin(angle-.44)*energy
        nod=6.6*sin(angle+.9)*energy
        swish=-12.35*sin(angle-.58)*energy
        mouth=-.45*energy
        for s in (-1,1):arms[s]=[-6*r,-24*r+12*s*sin(angle)*r,-8*r+13*s*cos(angle)*r]
    elif clip=='doze':
        hide['Rest']=1
        close=1
        breath=.62-.62*cos(phase)
        roll=7.65+1.86*sin(phase)
        nod=9.6-2.24*breath
        bob=-3.7+2.46*breath
        yaw=-4
        swish=1.6*sin(phase-.53)
        mouth=-.4
        for s in (-1,1):arms[s]=[0,-41,-36+1.6*sin(phase)]


    hide['Rest']=max(hide['Rest'],smooth((blinked-.51)/.34))
    close=max(blinked,close)
    move('Root',sway,lift,depth if clip=='fall' else 0)
    move('Coat',0,1.85*breath-4*squash+(9 if clip=='follow' else 0))
    if clip!='follow':turn('Coat',pitch,twist,lean)
    size('Coat',1+.007*breath+.019*squash,1+.012*breath-.036*squash,1+.016*breath)
    turn('Head',nod,yaw,roll)
    move('Head',0,bob)
    if clip!='fall':size('Head',1+.031*squash,1-.073*squash,1+.018*squash)
    size('Mouth',1+.14*mouth,1+.44*mouth,1)
    move('Mouth',0,0,.64*max(mouth,0))
    for s in (-1,1):
        end='.'+side(s)
        x,y,z=arms[s]
        turn('Sleeve'+end,x,s*y,s*(z+1.62*breath),True)
        move('Foot'+end,*feet[s])
        toe=feet[s][2]*(-.032*feet[s][1] if clip in ('walk','follow') else .91)
        turn('Foot'+end,toe,0,s*feet[s][1]*.25)
        if clip=='follow':size('Foot'+end,1.09,1.13,1.11)
        # Counter-rotate with the head, retaining the weight of the braid.
        trail=(13+6*sin(phase*2-.7)) if clip=='follow' else 0
        if clip=='fall':
            settle=window(.53,.86,1.13,1.32)
            turn('Plait'+end,swish*.71-17*settle,0,s*(20*bracing+swish*.19))
            turn('Weave'+end,swish*.44-16*settle,0,s*(7*bracing+swish*.13))
            turn('Tip'+end,swish*.5-12*settle,0,-s*swish*.28)
        else:
            turn('Plait'+end,-nod*.63+trail,-yaw*.48,-roll*.71-lean*.34+swish*.28)
            turn('Weave'+end,-nod*.28+s*swish*.27,-yaw*.27,-roll*.21+swish*.62)
            turn('Tip'+end,-swish*.4,swish*.9,swish*.9+s*1.2*breath)
        k=max(close,blinked)
        size('Eyes'+end,1-.12*k,1-.956*k,1-.86*k)
        move('Eyes'+end,0,-3.4*k,-17*upgate(close)+1.28*k)
        star=1+.153*sin(phase*6+s*.37)
        move('Gleam'+end,0,0,-18*(1-glow))
        size('Gleam'+end,*([.1+(star-.1)*glow]*3))
        turn('Gleam'+end,0,0,s*19*sin(phase*4)*glow)
    for key,f in hide.items():move(key,0,0,-TUCK*(1-f))
    if clip not in ('lucky','polish','stash'):
        move('Coin',0,0,-82)
        size('Coin',.12,.12,.12)
    if clip=='fall':
        bounce=12*gauss(.61,.057)+4*gauss(.81,.046)+8*gauss(1.88,.078)
        displacement=window(0,.08,2.08,2.2)*(bounce*unit-floor_height(out))
        out['Root','translation'][1]+=displacement
    elif clip=='follow':
        flight=max(0,(abs(stride)-sin(pi/7))/(1-sin(pi/7)))
        out['Root','translation'][1]+=12*flight*unit-floor_height(out)
    elif clip=='walk':
        out['Root','translation'][1]-=floor_height(out)
    return out

def upgate(n):
    return smooth((n-.88)/.12)

def clips(fps=30):
    # Reuse the common time sampler, and reduce constant curves to the two
    # end keys. Each clip restores all expression switches on its first key.
    for clip,d in lengths.items():
        times=np.linspace(0,d,round(d*fps)+1)
        frames=[cycle(clip,t) for t in times]
        data={}
        for bone,prop in [(b,p) for b in TREE for p in ('rotation','translation','scale')]:
            default={'translation':rest(bone),'rotation':[0,0,0,1],'scale':[1,1,1]}[prop]
            if bone=='Coin' and prop=='scale':default=[.12]*3
            if bone.startswith('Gleam.') and prop=='scale':default=[.1]*3
            values=np.array([f.get((bone,prop),default) for f in frames])
            if prop=='rotation':
                for k in range(1,len(values)):
                    if np.dot(values[k-1],values[k])<0:values[k]*=-1
            if np.ptp(values,axis=0).max()<1e-7:
                # Reset all transforms on every action, including the arm
                # offsets. This also supports direct Blender Action swapping.
                values=values[[0,-1]]
            data[bone,prop]=values.astype('<f4')
        yield clip,times.astype('<f4'),data

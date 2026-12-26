"""Parametric cut pieces for a 16 cm cloth doll. Pattern units are 0.4 mm.
+x to the viewer's right, +y down from the crown, +z toward the viewer.
This module does not read or project reference photographs.
"""
from dataclasses import dataclass
import numpy as np
from scipy.interpolate import CubicSpline, PchipInterpolator

pi=np.pi
cos=np.cos
sin=np.sin
sqrt=np.sqrt
ar=np.asarray
unit=.0004
PITCH=44
PANEL_STEP=1.0
pieces=[]
def clamp(v,a=0,b=1):
    return np.minimum(np.maximum(v,a),b)
def smooth(v):
    t=clamp(v)
    return t*t*(3-2*t)
def mix(a,b,t):
    return a+(b-a)*ar(t)[...,None]
def sp(v,p):
    return np.sign(v)*np.abs(v)**p
def vec(x,y,z):
    return np.stack(np.broadcast_arrays(x,y,z),-1).astype(float)
def normalize(x):
    return x/np.maximum(np.linalg.norm(x,axis=-1,keepdims=True),1.e-12)
def axis(t,knots,kind='smooth'):
    c=ar(knots,dtype=float)
    q=np.clip(t,c[0,0],c[-1,0])
    if kind=='smooth':
        return PchipInterpolator(c[:,0],c[:,1:])(q)
    if kind=='line':
        return np.stack([np.interp(q,c[:,0],p) for p in c[:,1:].T],-1)
    return CubicSpline(c[:,0],c[:,1:],bc_type='natural')(q)
def path(knots,n):
    p=ar(knots,dtype=float)
    d=np.linalg.norm(p[1:,:2]-p[:-1,:2],axis=1)
    t=np.r_[0,np.cumsum(np.maximum(d,1e-5))];t/=t[-1]
    return CubicSpline(t,p,bc_type='natural')(np.linspace(0,1,n))
def rgb(hexcolor):
    if type(hexcolor)==str:
        return ar(list(bytes.fromhex(hexcolor.replace('#',''))),float)
    return ar(hexcolor,float)
def linear(c):
    a=clamp(c/255)
    return np.where(a>.04045,((a+.055)/1.055)**2.4,a/12.92)
def colored(x,c):
    return np.broadcast_to(rgb(c),x.shape).copy()
def scale(c,k):
    return rgb(c)*ar(k)[...,None]
def gaussian(x,y,xc,yc,sx,sy):
    return np.exp(-((x-xc)/sx)**2-((y-yc)/sy)**2)

@dataclass
class Piece:
    name:str
    mat:str
    p:np.ndarray
    n:np.ndarray
    uv:np.ndarray
    c:np.ndarray
    tris:np.ndarray
    bone:object

def grid(name,mat,xyz,color,bone,uv=None,wrap=False,invert=False):
    # Consecutive rows correspond to increasing V, columns to increasing U.
    p=ar(xyz,float).copy()
    ny,nx=p.shape[:2]
    i=np.arange(nx*ny,dtype=np.int32).reshape(ny,nx)
    a,b,c,d=[k.reshape(-1) for k in (i[:-1,:-1],i[:-1,1:],i[1:,1:],i[1:,:-1])]
    faces=np.vstack([np.stack([a,b,c],1),np.stack([a,c,d],1)])
    su=np.gradient(p,axis=1)
    sv=np.gradient(p,axis=0)
    if wrap:
        su[:,0]=su[:,-1]=p[:,1]-p[:,-2]
    normal=normalize(np.cross(su,sv))
    if invert:
        normal*=-1
        faces=faces[:,[0,2,1]]
    if uv is None:
        u=np.r_[0,np.cumsum(np.median(np.linalg.norm(np.diff(p,axis=1),axis=2),axis=0))]
        v=np.r_[0,np.cumsum(np.median(np.linalg.norm(np.diff(p,axis=0),axis=2),axis=1))]
        uv=np.stack(np.meshgrid(u,v),-1)/PITCH
    if callable(uv):
        uv=uv(p)
    if callable(color):
        color=color(p)
    f=p.reshape(-1,3)
    q=normal.reshape(-1,3)
    miss=np.linalg.norm(q,axis=1)<.8
    if miss.any():
        from scipy.spatial import cKDTree
        q[miss]=q[~miss][cKDTree(f[~miss]).query(f[miss])[1]]
    assert np.isfinite(f).all() and np.isfinite(q).all(),name
    piece=Piece(name,mat,f,q,np.broadcast_to(uv,(ny,nx,2)).copy().reshape(-1,2),
                colored(p,color).reshape(-1,3),faces,bone)
    piece.grid_shape=(ny,nx)
    pieces.append(piece)
    return piece

def ring(name,mat,params,c,bone,n=64,shape=1.0,deform=None):
    # y, radius x, radius z, offset z, offset x. Seam is at the back.
    params=ar(params,float)
    y,rx,rz=[params[:,k,None] for k in range(3)]
    z=params[:,3,None] if params.shape[1]>3 else 0
    x=params[:,4,None] if params.shape[1]>4 else 0
    t=np.linspace(-pi,pi,n+1)[None,:]
    p=vec(x+rx*sp(sin(t),shape),y,z+rz*sp(cos(t),shape))
    if deform:p=deform(p,t)
    return grid(name,mat,p,c,bone,wrap=True)
def ball(name,mat,center,radii,c,bone,n=32,v=18,squareness=1,tilt=0,deform=None):
    x,y,z=center;w,h,d=radii
    t=np.linspace(-pi/2+.0002,pi/2-.0002,v)
    params=np.stack([y+h*sp(sin(t),squareness),w*cos(t)**squareness,d*cos(t)**squareness,
              np.full(v,z),np.full(v,x)],1)
    def warp(p,t):
        if tilt:
            a=p[...,0].copy()-x;b=p[...,1].copy()-y
            p[...,0]=x+a*cos(tilt)-b*sin(tilt);p[...,1]=y+b*cos(tilt)+a*sin(tilt)
        if deform:p=deform(p,t)
        return p
    return ring(name,mat,params,c,bone,n,squareness,warp)
def tubing(name,mat,points,r,c,bone,sides=8,depth=None,roll=0,guide=(0,0,1),caps=True):
    p=ar(points,float)
    if len(p)<2:return None
    tangent=normalize(np.gradient(p,axis=0))
    k=ar(guide)
    a=np.cross(tangent,k)
    for j in np.where(np.linalg.norm(a,axis=1)<.0001)[0]:
        a[j]=a[j-1] if j else np.cross(tangent[j],[1,0,0])
    a=normalize(a)
    b=normalize(np.cross(a,tangent))
    angle=ar(roll)
    a,b=(a*cos(angle)[...,None]+b*sin(angle)[...,None],-a*sin(angle)[...,None]+b*cos(angle)[...,None])
    s=ar(r)+np.zeros(len(p));d=ar(depth if depth is not None else s)+np.zeros(len(p))
    if caps:
        s=s.copy();d=d.copy()
        s[[0,-1]]*=.08;d[[0,-1]]*=.08
    theta=np.linspace(-pi,pi,sides+1)[None,:,None]
    xyz=p[:,None]+a[:,None]*sin(theta)*s[:,None,None]+b[:,None]*cos(theta)*d[:,None,None]
    return grid(name,mat,xyz,c,bone,wrap=True)
def piping(name,mat,points,r,c,bone,n=40,sides=8,**kw):
    curve=path(points,n)
    if r is None:r=curve[:,3]
    return tubing(name,mat,curve[:,:3],r,c,bone,sides,**kw)
def seam(name,mat,points,w,c,bone,step=3.4,frac=.69,sides=5):
    # Individual short top stitches with a shallow arch.
    p=ar(points,float)
    u=np.r_[0,np.cumsum(np.linalg.norm(np.diff(p,axis=0),axis=1))]
    n=int(u[-1]/step)
    if n<1:return
    for i in range(n):
        t=u[-1]*(i+np.array([.5-frac/2,.5-frac*.36,.5,.5+frac*.36,.5+frac/2]))/n
        q=np.stack([np.interp(t,u,a) for a in p.T],1)
        tubing(name,mat,q,w,c,bone,sides)
def puff(name,mat,center,radii,surface,c,bone,n=48,m=9,power=1,angle=0):
    # A padded embroidered patch following a curved base cloth.
    x,y=center;w,h,d=radii
    phi=np.linspace(-pi,pi,n+1)[None,:]
    r=np.linspace(.002,pi/2,m)[:,None]
    a=w*sin(r)*sp(sin(phi),power)
    b=-h*sin(r)*sp(cos(phi),power)
    xx=x+a*cos(angle)-b*sin(angle);yy=y+b*cos(angle)+a*sin(angle)
    p=vec(xx,yy,surface(xx,yy)+d*cos(r)**.59)
    return grid(name,mat,p,c,bone,uv=lambda p:p[...,:2]/PITCH,wrap=True,invert=True)
def stitch_line(name,mat,xy,surface,r,c,bone,n=36,sides=7,offset=.1):
    q=path(xy,n)
    x,y=q[:,0],q[:,1]
    if r is None:r=q[:,2]
    return tubing(name,mat,vec(x,y,surface(x,y)+offset),r,c,bone,sides)


def boundary(knots,spacing):
    # Piecewise cubic Bezier outline. Each next set is (ctrl1, ctrl2, end).
    last=ar(knots[0],float)
    allpoints=[last[None]]
    for args in knots[1:]:
        a,b,end=ar(args,float).reshape(3,2)
        u=np.linspace(0,1,81)[1:,None]
        allpoints.append((1-u)**3*last+3*u*(1-u)**2*a+3*u*u*(1-u)*b+u**3*end)
        last=end
    q=np.concatenate(allpoints)
    if np.linalg.norm(q[-1]-q[0])>.00001:q=np.vstack((q,q[0]))
    d=np.r_[0,np.cumsum(np.linalg.norm(np.diff(q,axis=0),axis=1))]
    t=np.linspace(0,d[-1],int(np.ceil(d[-1]/spacing))+1)[:-1]
    return np.stack([np.interp(t,d,c) for c in q.T],1)
def panel(name,mat,outline,surface,c,bone,side=1,depth=3,pitch=3.5,roundedge=3,extra=None):
    # A shaped cut-out with a turned edge. Direction-independent face winding.
    from scipy.spatial import Delaunay,cKDTree
    from matplotlib.path import Path
    pitch*=PANEL_STEP
    poly=boundary(outline,pitch*.47)
    poly[:,0]*=side
    n=len(poly); approx=Path(poly)
    a,b=poly.min(axis=0);m,h=poly.max(axis=0)
    X,Y=np.meshgrid(np.arange(a,m+pitch,pitch),np.arange(b,h+pitch,pitch*.88))
    X[1::2]+=pitch*.5
    internal=np.stack([X.ravel(),Y.ravel()],1)
    internal=internal[approx.contains_points(internal)]
    internal=internal[cKDTree(poly).query(internal)[0]>.58*pitch]
    pts=np.vstack([poly,internal])
    tris=Delaunay(pts).simplices
    center=np.mean(pts[tris],axis=1)
    keep=approx.contains_points(center)
    for edge in [[0,1],[1,2],[0,2]]:
        test=tris[:,edge]
        adjacent=(np.abs(test[:,0]-test[:,1])==1)|(np.abs(test[:,0]-test[:,1])==n-1)
        keep&=(adjacent&np.all(test<n,axis=1))|approx.contains_points(np.mean(pts[test],axis=1))
    tris=tris[keep]
    dist=cKDTree(poly).query(pts)[0]
    x,y=pts.T
    z=surface(x,y)
    bulge=(1-(1-clamp(dist/roundedge))**2)**.55
    thickness=depth*(.18+.82*bulge)
    if extra:thickness+=extra(x,y)*bulge
    p=vec(x,y,z+thickness)
    c0=colored(p,c(p) if callable(c) else c)
    c0*= (.85+.15*bulge)[:,None]
    back=vec(x,y,z-depth*(.1+.45*bulge))
    count=len(pts)
    f=np.arange(n)
    nxt=(f+1)%n
    edge=np.vstack([np.stack([f,f+count,nxt],1),np.stack([f+count,nxt+count,nxt],1)])
    if np.sum(poly[:,0]*np.roll(poly[:,1],-1)-np.roll(poly[:,0],-1)*poly[:,1])<0:
        edge=edge[:,[1,0,2]]
    faces=np.vstack([tris,tris[:,[0,2,1]]+count,edge])
    pp=np.vstack([p,back])
    norms=np.zeros_like(pp)
    i,j,k=faces.T
    nn=normalize(np.cross(pp[j]-pp[i],pp[k]-pp[i]))
    for index in [i,j,k]:np.add.at(norms,index,nn)
    norms=normalize(norms)
    norms[np.linalg.norm(norms,axis=1)<.1]=[0,0,1]
    # A slight bias toward the edge normal makes a small rolled rim.
    pp_uv=pp[:,:2].copy()/PITCH
    pp_uv[count:]+=[.0025,.003]
    piece=Piece(name,mat,pp,norms,pp_uv,np.vstack([c0,c0*.88]),faces,bone)
    pieces.append(piece)
    return piece

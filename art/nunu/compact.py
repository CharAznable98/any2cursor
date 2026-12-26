"""Lighter version for the cursor. Preserve the sewing pattern, UVs, colours
and joint layout. Resample along the cloth grid, not across a sewn boundary.
"""
from pathlib import Path
import numpy as np
import sewing
from sewing import Piece
from nunu import sew
from pack import File,CACHE,occlusion
from collections import defaultdict

def sample(n,m,anchors=()):
    return np.unique(np.r_[np.rint(np.linspace(0,n-1,min(n,m))).astype(int),
                           np.array([i for i in anchors if i<n],dtype=int)])
def shape(p):
    h,w=p.grid_shape
    k=int(p.name[:2])
    # Features narrower than one screen pixel are represented by the fabric
    # and overall shape. Retain full colour breaks at the iris and cuffs.
    if k==1:return 33,61
    if k==2:return 9,15
    if k==3:return 28,69,range(h-10,h)
    if k==4:return None if h==5 else (10,5)
    if k==7:
        if h==96:return 39,9
        if h==16:return 7,13
        return 11,9
    if k==8:return 13,5
    if k==9:
        if (h,w)==(9,6):return None  # horizontal iris stitch
        if w==65:return (25,47) if h>15 else (4,31)
        if w==35:return 5,17
        return (21 if h>35 else 9),6
    if k==10:return 4,13
    if k==11:return 25,7
    if k==12:return 10,17
    if k==13:return 12,33
    if k==14:return 18,6
    if k==15:return max(7,round(h*.59)),5
    if k==16:return 23,39,(*range(30,39),*range(53,60),75,76)
    if k==17:
        if h==5:return None
        return (46 if h>85 else 21 if h>30 else 9),5
    if k==18:return 25,7
    if k==19:return 10,48,(*range(7,13),19,21,22)
    if k==20:return 48,5
    if k==21:return 8,17
    if k==22:return 15,15,(18,19,20,21,22,32,33,34,35,36,37,38,39,40)
    if k==23:return 19,5
    if k==24:return 9,15
    if k==25:return 10,35
    if k==26:return None if h==5 else (34,5)
    if k==27:return (29 if h==50 else 5),(6 if h==50 else 14)
    if k==28:return (52 if h==105 else 14 if h==34 else 8),6
    raise ValueError(p.name)

def cut(p):
    if not hasattr(p,'grid_shape'):return p
    r=shape(p)
    if r is None:return
    ny,nx=p.grid_shape
    cond=r[2] if len(r)>2 else ()
    rows=sample(ny,r[0],cond)
    columns=sample(nx,r[1])
    subset=(rows[:,None]*nx+columns[None,:]).ravel()
    t=np.arange(len(subset)).reshape(len(rows),len(columns))
    a,b,c,d=[q.ravel() for q in (t[:-1,:-1],t[:-1,1:],t[1:,1:],t[1:,:-1])]
    f=np.vstack([np.stack((a,b,c),1),np.stack((a,c,d),1)])
    if p.tris[0,1]!=1:f=f[:,[0,2,1]]
    return Piece(p.name,p.mat,p.p[subset],p.n[subset],p.uv[subset],p.c[subset],f,p.bone)

def export():
    out=Path('../../examples/nunu-desktop')
    out.mkdir(exist_ok=True,parents=True)
    # Use the same control paths but fewer subdivisions on curved felt cuts.
    sewing.PANEL_STEP=2.35
    parts=[q for p in sew() if (q:=cut(p)) is not None]
    ao=occlusion(parts)
    groups=defaultdict(list)
    for p,a in zip(parts,ao):groups[p.mat].append((p,a))
    model=File()
    model.fabric(False,CACHE/'compact')
    model.skeleton()
    for mat,group in groups.items():
        model.mesh('Kotone Nunu • '+mat,mat,group,True)
    model.motion()
    model.write(out/'model.glb')
    print('Compact mesh',sum(len(p.p) for p in parts),'vertices',
          sum(len(p.tris) for p in parts),'triangles',len(groups),'draw groups')
    # File names and contents of the behaviour manifest stay identical.
    (out/'manifest.json').write_bytes(Path('../../examples/nunu/manifest.json').read_bytes())
if __name__=='__main__':export()

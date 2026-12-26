"""Numerically check the aperture of the stitched eyes during animation.
Coordinates are local to the head. Parent rotations and scale cancel out.
"""
import numpy as np
from nunu import sew,face_z
from sewing import vec,unit
from tailoring import cycle,TREE,relative,clips
from compact import cut
import sewing

def inspect(parts):
    # Use each patch's visible surface at the current bone transform.
    names=['Eyes.L','Rest','Swirl','Happy']
    space=vec(1,-1,1)
    points={}
    for n in names:
        pos=np.vstack([p.p for p in parts if p.bone==n])
        pos=pos[pos[:,0]>0]
        # Subsample the satin rows, retaining all outline extrema.
        if n=='Eyes.L' and len(pos)>4000:
            pos=pos[::3]
        points[n]=pos
    origin={n:TREE[n][1]*space/unit+vec(0,403,0) for n in names}
    def span(n,move,sc):
        q=(points[n]-origin[n])*sc+origin[n]+(move-relative(n))*space/unit
        x,y,z=q.T
        mask=z>face_z(x,y)+.17
        return np.ptp(x[mask]) if mask.any() else 0
    def interpolate(a,b,f):
        widths={}
        for key in names:
            def curve(k,default):return a.get((key,k),default)*(1-f)+b.get((key,k),default)*f
            widths[key]=span(key,curve('translation',relative(key)),curve('scale',np.ones(3)))
        return widths
    idle,doze=[cycle(clip,0) for clip in ('idle','doze')]
    first=interpolate(idle,doze,0)
    last=interpolate(idle,doze,1)
    assert all(first[n]==0 for n in names[1:]) and first[names[0]]>50,first
    assert last[names[0]]==0 and last['Rest']>40,last
    blend_min=min(max(interpolate(idle,doze,f).values()) for f in np.linspace(0,1,121))
    print('idle-to-doze minimum span:',round(blend_min,2))
    assert blend_min>14
    for name,times,data in clips():
        poses=[{attr:v[min(i,len(v)-1)] for attr,v in data.items() if attr[0] in names} for i in range(len(times))]
        worst=100
        for j in range(1,len(times)):
            if all(np.array_equal(poses[j-1][k],poses[j][k]) for k in poses[j]):continue
            for f in np.linspace(0,1,11):
                w=max(interpolate(poses[j-1],poses[j],f).values())
                if w<worst:worst,t=w,times[j-1]+f/30
        if worst<100:
            print(f'  {name:8}: {worst:5.1f} at {t:.3f}')
            assert worst>5, (name,t,worst)
if __name__=='__main__':
    inspect(sew())
    sewing.PANEL_STEP=2.35
    inspect([p for q in sew() if (p:=cut(q)) is not None])

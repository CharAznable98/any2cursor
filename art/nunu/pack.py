"""Build two self-contained glTF files from Kotone Nunu's pattern.

The desktop work receives contact shade, tangent-space velour maps and a
small number of silhouette fibres. Blender receives the clean base cloth so
Cycles can compute lighting and grow the much denser full groom itself.
"""
from pathlib import Path
import json,os,struct,subprocess,hashlib
from collections import defaultdict
import numpy as np
from nunu import sew,V,F,K,E,B,T
from sewing import normalize,linear,clamp,Piece
CACHE=Path("build")
CACHE.mkdir(exist_ok=True)
OUT=CACHE/'detail'

def occlusion(pieces):
    xyz=np.vstack([p.p for p in pieces])
    normal=np.vstack([p.n for p in pieces])
    offsets=np.cumsum([0]+[len(p.p) for p in pieces])
    faces=np.vstack([p.tris+offset for p,offset in zip(pieces,offsets)
                     if not p.name.startswith('04 ') and not p.bone.startswith(('Gleam','Coin','Eyes','Mouth','Rest','Happy','Swirl'))])
    rays=int(os.getenv('RAYS',96))
    data=struct.pack('<ii',len(xyz),len(faces))+xyz.astype('<f4').tobytes()+normal.astype('<f4').tobytes()+faces.astype('<i4').tobytes()
    h=hashlib.sha256(data+Path('occlude.cpp').read_bytes()).hexdigest()[:10]
    cache=CACHE/f'contact-{h}-{rays}.f32'
    if not cache.is_file():
        print('Baking',rays,'rays at',len(xyz),'vertices',flush=True)
        env={**os.environ,'OMP_NUM_THREADS':os.getenv('OMP_NUM_THREADS','4')}
        result=subprocess.run([str(CACHE/'occlude'),str(rays)],input=data,capture_output=True,check=True,env=env)
        cache.write_bytes(result.stdout)
    shade=np.fromfile(cache,dtype='<f4')
    assert len(shade)==len(xyz)
    return [shade[a:b] for a,b in zip(offsets,offsets[1:])]


import tailoring as rig

def tangents(x,n,uv,f):
    a,b,c=f.T
    e,fwd=x[b]-x[a],x[c]-x[a]
    s,t=(uv[b]-uv[a]),(uv[c]-uv[a])
    det=s[:,0]*t[:,1]-s[:,1]*t[:,0]
    tn=normalize((e*t[:,1:2]-fwd*s[:,1:2])*np.sign(det)[:,None])
    bn=normalize((fwd*s[:,:1]-e*t[:,:1])*np.sign(det)[:,None])
    t0=np.zeros_like(x)
    b0=np.zeros_like(x)
    for k in [a,b,c]:
        np.add.at(t0,k,tn)
        np.add.at(b0,k,bn)
    tang=t0-n*np.sum(n*t0,axis=1)[:,None]
    bad=np.linalg.norm(tang,axis=1)<1.e-4
    tang[bad]=np.cross(n[bad],np.eye(3)[np.argmin(abs(n[bad]),axis=1)])
    tang=normalize(tang)
    w=np.where(np.sum(np.cross(n,tang)*b0,axis=1)<0,-1,1)
    return np.c_[tang,w]

def fibres(p,contact,number,gen):
    # Tiny, softly shaded cards with zero-width tips. Full grooming is kept
    # out of the desktop skin. A single card is one triangle, not a quad.
    t=p.tris
    a,b,c=p.p[t].transpose(1,0,2)
    area=np.linalg.norm(np.cross(b-a,c-a),axis=1)
    idx=gen.choice(len(t),number,p=area/area.sum())
    tri=t[idx]
    bary=gen.dirichlet(np.ones(3),number)
    def interp(q):return (bary[:,:,None]*q[tri]).sum(axis=1)
    root=interp(p.p)
    n=normalize(interp(p.n))
    colors=interp(p.c)
    occ=interp(contact[:,None])
    uv=interp(p.uv)
    tangent=normalize(np.cross(gen.normal(size=root.shape),n))
    width=gen.uniform(.08,.205,(number,1))
    length=gen.uniform(.64,1.9,(number,1))*(1 if p.mat in (F,B) else .63)
    d=normalize(n+gen.normal(size=n.shape)*.26+[.05,.24,.0])
    triple=lambda a,b,c:np.stack([a,b,c],axis=1).reshape(number*3,-1)
    base=root-n*.19
    pos=triple(base+tangent*width,base-tangent*width,base+length*d)
    col=colors*gen.uniform(.9,1.045,(number,1))
    f=Piece('29  /  Nap.'+p.bone,'Nap',pos,n.repeat(3,axis=0),uv.repeat(3,axis=0),
            triple(col,col,col*1.095),np.arange(number*3).reshape(number,3),p.bone)
    return f,occ[:,0].repeat(3)

def with_pile(pieces,occ):
    gen=np.random.default_rng(3703)
    patch={1:3200,2:240,3:8350,5:3550,6:2200,7:1980,16:975,21:170,22:700,24:190}
    initial=list(zip(pieces,occ))
    for k,count in patch.items():
        candidates=[(p,a) for p,a in initial if int(p.name[:2])==k]
        w=np.array([len(p.p) for p,a in candidates])
        for (p,a),m in zip(candidates,np.rint(w/w.sum()*count).astype(int)):
            if m:initial.append(fibres(p,a,m,gen))
    return initial

class File:
    def __init__(self):
        self.bin=bytearray()
        self.model={'asset':{'version':'2.0','generator':'Any2Cursor / Kotone Nunu sewing pattern'},
                    'scene':0,'scenes':[{'name':'Kotone Nunu','nodes':[0]}],
                    'buffers':[],'bufferViews':[],'accessors':[],'meshes':[],'nodes':[],
                    'skins':[],'animations':[],'images':[],'textures':[],'materials':[],
                    'samplers':[{'magFilter':9729,'minFilter':9987,'wrapS':10497,'wrapT':10497}]}
    def add(self,key,value):
        group=self.model[key]
        group.append(value)
        return len(group)-1
    def view(self,data,target=None):
        b=self.bin
        b.extend(bytes(-len(b)%4))
        params={'buffer':0,'byteOffset':len(b),'byteLength':len(data)}
        if target:params['target']=target
        b.extend(data)
        return self.add('bufferViews',params)
    def access(self,values,dtype,target=None,normalized=False,limits=False):
        data=np.asarray(values,dtype=dtype).reshape(len(values),-1)
        kind={1:'SCALAR',2:'VEC2',3:'VEC3',4:'VEC4',16:'MAT4'}[data.shape[1]]
        assert np.all(np.isfinite(data))
        view=self.view(data.tobytes(),target)
        a={'bufferView':view,'componentType':{'<f4':5126,'<u4':5125,'<u2':5123,'u1':5121}[dtype],
           'count':len(data),'type':kind}
        if normalized:a['normalized']=True
        if limits:
            a['min']=data.min(axis=0).tolist()
            a['max']=data.max(axis=0).tolist()
        return self.add('accessors',a)
    def fabric(self,desktop,tiles=CACHE):
        tex={}
        for name in ['nap','nap-n','knit','knit-n','plaid']:
            idx=self.add('images',{'bufferView':self.view((tiles/(name+'.png')).read_bytes()),
                                   'name':name,'mimeType':'image/png'})
            tex[name]=self.add('textures',{'sampler':0,'source':idx})
        self.mats={}
        params={V:('nap','nap-n',.72,.92),F:('nap','nap-n',.9,.94),B:('nap','nap-n',.92,.92),
                E:('knit','knit-n',.4,.56),K:('knit','knit-n',.61,.89),T:('knit','knit-n',.45,.73),
                'Plaid':('plaid','knit-n',.48,.81)}
        if desktop:params['Nap']=(None,None,0,1.)
        for name,(base,normal,strength,rough) in params.items():
            cloth={'name':name,'doubleSided':True,'pbrMetallicRoughness':{'roughnessFactor':rough,'metallicFactor':0.0}}
            if base:
                cloth['pbrMetallicRoughness']['baseColorTexture']={'index':tex[base]}
                cloth['normalTexture']={'index':tex[normal],'scale':strength}
            self.mats[name]=self.add('materials',cloth)

    def skeleton(self):
        ibm=[]
        for name,(parent,pos) in rig.TREE.items():
            node={'name':name,'translation':rig.rest(name).tolist()}
            if name=='Coin':node['scale']=[.12]*3
            if name.startswith('Gleam.'):node['scale']=[.1]*3
            kids=[rig.IDS[k] for k,(p,c) in rig.TREE.items() if p==name]
            if kids:node['children']=kids
            self.add('nodes',node)
            m=np.eye(4)
            m[:3,3]=-pos
            ibm.append(m.T.ravel())
        self.add('skins',dict(name='Kotone Nunu • cotton rig',joints=list(rig.IDS.values()),
              inverseBindMatrices=self.access(ibm,'<f4'),skeleton=rig.IDS['Root']))

    def mesh(self,name,material,group,desktop):
        p=np.vstack([q.p for q,h in group])
        x=rig.world(p)
        n=normalize(np.vstack([q.n for q,h in group])*[1,-1,1])
        uv=np.vstack([q.uv for q,h in group])
        f=np.vstack([q.tris+off for (q,h),off in zip(group,np.cumsum([0]+[len(q.p) for q,h in group]))])[:,[0,2,1]]
        c=linear(np.vstack([q.c for q,h in group]))
        if desktop:
            # Warm coloured contact shadows. The armature and embroidery
            # move independently, so limit darkness on mobile small parts.
            occ=np.hstack([h for q,h in group])
            power=.29 if material in (E,T) else .52
            shade=1-power*occ[:,None]*[.84,1,1.06]
            c=c*shade
        if material not in ('Plaid','Nap'):c*=1.078
        color=np.rint(clamp(np.c_[c,np.ones(len(p))])*65535)
        ids,ws=zip(*(rig.influences(q) for q,h in group))
        attrs={'POSITION':self.access(x,'<f4',34962,limits=True),
               'NORMAL':self.access(n,'<f4',34962),
               'COLOR_0':self.access(color,'<u2',34962,normalized=True),
               'JOINTS_0':self.access(np.vstack(ids),'u1',34962),
               'WEIGHTS_0':self.access(np.vstack(ws),'<f4',34962)}
        if material!='Nap':
            attrs['TEXCOORD_0']=self.access(uv,'<f4',34962)
            attrs['TANGENT']=self.access(tangents(x,n,uv,f),'<f4',34962)
        prim={'attributes':attrs,'indices':self.access(f.ravel(),'<u2' if np.max(f)<65535 else '<u4',34963),
              'material':self.mats[material]}
        mesh=self.add('meshes',{'name':name,'primitives':[prim]})
        self.model['scenes'][0]['nodes'].append(self.add('nodes',{'name':name,'mesh':mesh,'skin':0}))

    def motion(self):
        for name,times,data in rig.clips():
            samplers=[]
            channels=[]
            inputs={}
            for (node,path),values in data.items():
                if len(values) not in inputs:
                    timeline=times if len(values)==len(times) else times[[0,-1]]
                    inputs[len(values)]=self.access(timeline,'<f4',limits=True)
                channels.append({'sampler':len(samplers),'target':{'node':rig.IDS[node],'path':path}})
                samplers.append({'input':inputs[len(values)],'output':self.access(values,'<f4')})
            self.add('animations',dict(name=name,samplers=samplers,channels=channels))

    def write(self,out):
        self.model['buffers']=[{'byteLength':len(self.bin)}]
        body=json.dumps(self.model,separators=(',',':'),ensure_ascii=False).encode()
        body+=b' '*(-len(body)%4)
        self.bin.extend(bytes(-len(self.bin)%4))
        header=struct.pack('<4sIIII',b'glTF',2,28+len(body)+len(self.bin),len(body),0x4e4f534a)
        out.write_bytes(header+body+struct.pack('<II',len(self.bin),0x004e4942)+self.bin)
        print(out,out.stat().st_size,'bytes',len(self.model['meshes']),'meshes',
              sum(a['count'] for a in self.model['accessors']),'accessor elements')

def export(desktop,pieces,ao):
    model=File()
    model.fabric(desktop)
    model.skeleton()
    groups=defaultdict(list)
    for p,a in (with_pile(pieces,ao) if desktop else zip(pieces,ao)):
        groups[p.name,p.mat].append((p,a))
    for (name,material),parts in groups.items():model.mesh(name,material,parts,desktop)
    model.motion()
    model.write((OUT/'model.glb') if desktop else (CACHE/'tailor.glb'))

if __name__=='__main__':
    OUT.mkdir(exist_ok=True,parents=True)
    pieces=sew()
    ao=occlusion(pieces)
    export(False,pieces,ao)
    export(True,pieces,ao)
    (OUT/'manifest.json').write_bytes(Path('../../examples/nunu-desktop/manifest.json').read_bytes())

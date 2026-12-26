"""Optional walnut board for a photo lying down. No image dependencies."""
import bpy,math

def walnut(studio,active=False):
    # Plane tangent to both the back of the stuffed head and skirt hem.
    angle=math.pi*.5-math.atan(.329)
    bpy.ops.mesh.primitive_plane_add(size=1,location=(0,.02270,0),rotation=(angle,0,0))
    panel=bpy.context.object
    for c in list(panel.users_collection):c.objects.unlink(panel)
    studio.objects.link(panel)
    panel.name='Walnut    /    Flat lay'
    panel.hide_render=not active
    panel.hide_set(not active)
    mat=bpy.data.materials.new('Walnut    /    Cut along grain')
    panel.data.materials.append(mat)
    mat.use_nodes=True
    n=mat.node_tree.nodes
    l=mat.node_tree.links
    def node(t,x,y):
        o=n.new('ShaderNode'+t)
        o.location=x,y
        return o
    def wire(a,p,b,q):l.new(a.outputs[p],b.inputs[q])
    def scale(x,y,z,co):
        o=node('VectorMath',x,y)
        o.operation='MULTIPLY'
        o.inputs[1].default_value=z
        wire(co,'Vector' if co.type=='VECT_MATH' else 'Object',o,0)
        return o
    def noise(x,y,inp,k,detail=4,rough=.6,warp=0):
        o=node('TexNoise',x,y)
        o.inputs['Scale'].default_value=k
        o.inputs['Detail'].default_value=detail
        o.inputs['Roughness'].default_value=rough
        o.inputs['Distortion'].default_value=warp
        wire(inp,0,o,'Vector')
        return o
    co=node('TexCoord',-1930,250)
    large=scale(-1710,285,(4.3,8.2,1),co)
    soft=noise(-1470,360,large,2.55,3.1,.48)
    drift=node('VectorMath',-1230,315)
    drift.operation='SCALE'
    drift.inputs['Scale'].default_value=.0067
    wire(soft,'Color',drift,0)
    src=node('VectorMath',-1020,110)
    src.operation='ADD'
    wire(co,'Object',src,0)
    wire(drift,0,src,1)
    v=scale(-790,210,(2.17,56.,.1),src)
    w=scale(-790,-150,(8.8,155.,.24),src)
    slow=noise(-550,254,v,3.74,4.1,.54,.036)
    thin=noise(-550,-107,w,5.31,4.26,.54,.04)
    pores=noise(-550,-498,w,19.6,2.4,.45,.04)
    def add(x,y,a,b,f):
        o=node('MixRGB',x,y)
        o.inputs[0].default_value=f
        wire(a,0,o,1)
        wire(b,0,o,2)
        return o
    blend=add(-326,300,slow,thin,.57)
    mix=add(-120,270,blend,pores,.295)
    ramp=node('ValToRGB',92,240)
    cr=ramp.color_ramp
    cr.elements[0].position=.238
    cr.elements[0].color=(.045,.012,.008,1)
    cr.elements[1].position=.76
    cr.elements[1].color=(.52,.254,.127,1)
    for at,c in [(.395,(.095,.032,.021,1)),(.49,(.191,.073,.044,1)),
                 (.618,(.34,.148,.079,1))]:
        cr.elements.new(at).color=c
    wire(mix,0,ramp,0)
    bump=node('Bump',142,-97)
    bump.inputs['Strength'].default_value=.21
    bump.inputs['Distance'].default_value=.00022
    wire(mix,0,bump,'Height')
    bs=n.get('Principled BSDF')
    bs.location=460,235
    n.get('Material Output').location=796,235
    bs.inputs['Roughness'].default_value=.66
    bs.inputs['Specular IOR Level'].default_value=.205
    wire(ramp,0,bs,0)
    wire(bump,0,bs,'Normal')
    return panel

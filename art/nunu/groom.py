"""Editable short-pile groom with the colour of each fabric underneath."""
import bpy,os

def yarn():
    m=bpy.data.materials.new('Down    /    Fibre')
    m.use_nodes=True
    nt=m.node_tree
    p=nt.nodes.get('Principled BSDF')
    p.inputs['Roughness'].default_value=.86
    p.inputs['Sheen Weight'].default_value=.24
    p.inputs['Sheen Roughness'].default_value=.72
    p.inputs['Specular IOR Level'].default_value=.18
    attr=nt.nodes.new('ShaderNodeAttribute')
    attr.attribute_name='nap_color'
    attr.location=(-650,300)
    tint=nt.nodes.new('ShaderNodeMixRGB')
    tint.blend_type='MULTIPLY'
    tint.inputs[0].default_value=1
    tint.inputs[2].default_value=(1.07,1.055,1.045,1)
    tint.location=(-360,300)
    nt.links.new(attr.outputs[0],tint.inputs[1])
    nt.links.new(tint.outputs[0],p.inputs[0])
    return m
def brush():
    mat=yarn()
    g=bpy.data.node_groups.new('Kotone Nunu    /    Brushed velour','GeometryNodeTree')
    g.interface.new_socket(name='Geometry',in_out='INPUT',socket_type='NodeSocketGeometry')
    inputs={}
    for name,val,hi in [('Hairs per m²',6500000.,46000000.),('Length in mm',.68,3.),('Radius in mm',.022,.09)]:
        st=g.interface.new_socket(name=name,in_out='INPUT',socket_type='NodeSocketFloat')
        st.max_value=hi
        st.min_value=0
        st.default_value=val
        inputs[name]=st.identifier
    cloth=g.interface.new_socket(name='Cloth',in_out='INPUT',socket_type='NodeSocketObject')
    inputs['Source']=cloth.identifier
    g.interface.new_socket(name='Geometry',in_out='OUTPUT',socket_type='NodeSocketGeometry')
    def node(t,x,y,label=''):
        n=g.nodes.new(t)
        n.location=x,y
        n.label=label
        return n
    def wire(o,op,i,ip):g.links.new(o.outputs[op],i.inputs[ip])
    entry=node('NodeGroupInput',-1270,400)
    exit=node('NodeGroupOutput',1580,520)
    dist=node('GeometryNodeDistributePointsOnFaces',-950,300,'Random fibre roots')
    source=node('GeometryNodeObjectInfo',-1220,60,'Deformed cloth')
    source.transform_space='RELATIVE'
    wire(entry,4,source,'Object')
    wire(source,'Geometry',dist,'Mesh')
    wire(entry,1,dist,'Density')
    col=node('GeometryNodeInputNamedAttribute',-1000,570,'Stitch colours')
    col.data_type='FLOAT_COLOR'
    col.inputs['Name'].default_value='Color'
    store=node('GeometryNodeStoreNamedAttribute',-665,485,'Inherit the cloth colour')
    store.data_type='FLOAT_COLOR'
    store.domain='POINT'
    store.inputs['Name'].default_value='nap_color'
    wire(dist,'Points',store,'Geometry')
    wire(col,'Attribute',store,'Value')
    curve=node('GeometryNodeCurveQuadraticBezier',-910,-94,'A single curved fibre')
    curve.inputs['Resolution'].default_value=3
    curve.inputs['Start'].default_value=(0,0,-.08)
    curve.inputs['Middle'].default_value=(.046,-.021,.54)
    curve.inputs['End'].default_value=(.271,.032,1)
    taper=node('GeometryNodeSplineParameter',-920,-595)
    thin=node('ShaderNodeMapRange',-677,-455,'Taper')
    thin.inputs['To Min'].default_value=1.
    thin.inputs['To Max'].default_value=.14
    wire(taper,'Factor',thin,'Value')
    scale=node('ShaderNodeMath',-435,-570,'Radius in metres')
    scale.operation='DIVIDE'
    wire(entry,3,scale,0)
    scale.inputs[1].default_value=1000.
    thickness=node('ShaderNodeMath',-225,-512)
    thickness.operation='MULTIPLY'
    wire(thin,'Result',thickness,0)
    wire(scale,0,thickness,1)
    radius=node('GeometryNodeSetCurveRadius',-23,-179)
    wire(curve,0,radius,0)
    wire(thickness,0,radius,'Radius')

    # All instances receive an isotropic mm→m transform before realisation.
    var=node('FunctionNodeRandomValue',-520,24,'Length variation')
    var.data_type='FLOAT'
    var.inputs[2].default_value=.63
    var.inputs[3].default_value=1.39
    var.inputs['Seed'].default_value=17
    length=node('ShaderNodeMath',-280,160,'To metres')
    length.operation='MULTIPLY'
    wire(entry,2,length,0)
    length.inputs[1].default_value=.001
    vary=node('ShaderNodeMath',-42,165)
    vary.operation='MULTIPLY'
    wire(var,1,vary,0)
    wire(length,0,vary,1)
    inst=node('GeometryNodeInstanceOnPoints',200,260)
    wire(store,'Geometry',inst,'Points')
    wire(dist,'Rotation',inst,'Rotation')
    wire(radius,0,inst,'Instance')
    wire(vary,0,inst,'Scale')
    wind=node('FunctionNodeRandomValue',214,-161,'Tilt & twist')
    wind.data_type='FLOAT_VECTOR'
    wind.inputs[0].default_value=(-.66,-.52,-3.1)
    wind.inputs[1].default_value=(.8,.63,3.14)
    wind.inputs['Seed'].default_value=892
    bend=node('GeometryNodeRotateInstances',440,270)
    bend.inputs['Local Space'].default_value=True
    wire(inst,0,bend,0)
    wire(wind,0,bend,'Rotation')
    actual=node('GeometryNodeRealizeInstances',671,287)
    wire(bend,0,actual,0)
    shade=node('GeometryNodeSetMaterial',903,305)
    shade.inputs['Material'].default_value=mat
    wire(actual,0,shade,0)
    wire(shade,0,exit,0)
    return g,list(inputs.values()),mat

def groom(objects):
    g,keys,mat=brush()
    group=bpy.data.collections.new('06    /    Short pile · Cycles')
    bpy.context.scene.collection.children.link(group)
    # density in millions per m², mean length (mm), root radius (mm)
    styles={1:(6.2,.36,.017),2:(5.7,.39,.017),3:(7.3,.69,.0215),
            5:(8.2,.605,.0205),6:(7.5,.65,.021),7:(8.3,.715,.022),
            13:(4.5,.27,.017),16:(5.6,.406,.018),18:(5.8,.411,.018),
            19:(3.9,.232,.015),21:(5,.435,.02),22:(5.5,.402,.0175),
            24:(5.3,.371,.017),25:(5.1,.285,.017)}
    for ob in objects:
        k=int(ob.name[:2])
        if k not in styles:continue
        hair=bpy.data.hair_curves.new(ob.name+' • Down')
        hair.materials.append(mat)
        target=bpy.data.objects.new(hair.name,hair)
        group.objects.link(target)
        target.parent=ob
        mod=target.modifiers.new('Velour    /    Render fibres','NODES')
        mod.node_group=g
        density,length,radius=styles[k]
        mod[keys[0]]=float(1.e6*density*float(os.environ.get('DENSITY','1')))
        mod[keys[1]]=length*float(os.environ.get('FUR_LENGTH','1'))
        mod[keys[2]]=radius*float(os.environ.get('FUR_RADIUS','1'))
        mod[keys[3]]=ob
        mod.show_viewport=False
        mod.show_render=True

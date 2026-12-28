"""Assemble Kotone Nunu's editable sewing studio and render directly from the actual rig.
Run from art/nunu with Blender 4.3 or later. No third-party add-ons or textures.
"""
from pathlib import Path
import math,os,sys
from math import sin,cos,radians
import bpy
from mathutils import Vector
basedir=Path(__file__).resolve().parent
os.chdir(basedir)
sys.path.insert(0,str(basedir))
out=(basedir/'build').resolve()
def env(key,default):return os.environ.get(key,str(default))
def switch(key,default=False):return env(key,int(default))=='1'
def copy_object(o,collection):
    for c in list(o.users_collection):c.objects.unlink(o)
    collection.objects.link(o)

bpy.ops.wm.read_factory_settings(use_empty=True)
s=bpy.context.scene
s.name='NU NU    /    Softbox'
s.unit_settings.system='METRIC'
s.unit_settings.length_unit='CENTIMETERS'
s.render.fps=30
s.render.engine='CYCLES'
s.cycles.device='CPU'
s.cycles.samples=int(env('SPP',64))
s.cycles.use_denoising=False
s.cycles.use_adaptive_sampling=True
s.cycles.adaptive_threshold=.024
s.cycles.adaptive_min_samples=min(s.cycles.samples,12)
s.cycles.max_bounces=4
s.cycles.diffuse_bounces=2
s.cycles.glossy_bounces=2
s.cycles.sample_clamp_indirect=2.5
s.cycles.pixel_filter_type='BLACKMAN_HARRIS'
s.cycles.filter_width=1.36
s.render.image_settings.file_format='PNG'
s.render.image_settings.color_mode='RGBA'
s.render.film_transparent=switch('ALPHA')
s.render.resolution_percentage=100
s.render.resolution_x=int(env('W',1152))
s.render.resolution_y=int(env('H',1320))
s.view_settings.view_transform=env('VIEW','Khronos PBR Neutral')
s.view_settings.exposure=float(env('EV','0'))
if s.view_settings.view_transform=='AgX':s.view_settings.look='AgX - Medium High Contrast'
s.render.filepath='//Kotone-Nunu-'
s.frame_start=1
s.frame_end=145
s.frame_set(1)
bpy.ops.import_scene.gltf(filepath=str(out/'tailor.glb'),bone_heuristic='BLENDER',merge_vertices=False)
arm=next(a for a in s.objects if a.type=='ARMATURE')
arm.name='Kotone Nunu'
arm.data.name='Kotone Nunu    /    24 pivots'
arm.data.display_type='STICK'
arm.show_in_front=False
arm['source']='Any2Cursor   /   User-supplied plush photo and Kotone Nunu character sheet'
arm['scale']='1 unit = 1 metre • approx. 16 cm tall'
for a in bpy.data.actions:
    a.name=a.name.split('_')[0]
    a.use_fake_user=True
    # glTF's absolute origin is zero. Keep both the action editor and the
    # imported muted tracks on the 1-based frames of the Blender timeline.
    offset=1-float(a.frame_range[0])
    if offset:
        for curve in a.fcurves:
            for key in curve.keyframe_points:
                key.co.x+=offset
                key.handle_left.x+=offset
                key.handle_right.x+=offset
            curve.update()
for tr in arm.animation_data.nla_tracks:
    tr.mute=True
    for strip in tr.strips:
        end=round(strip.action.frame_range[1])
        strip.action_frame_start=1
        strip.action_frame_end=end
        strip.frame_start=1
        strip.frame_end=end

def collection(name):
    c=bpy.data.collections.new(name)
    s.collection.children.link(c)
    return c
groups=[collection(n) for n in ('00    /    Kotone Nunu · Pose','01    /    Stuffing & felt','02    /    Embroidery',
                                '03    /    Cardigan & clothes','04    /    Lucky coin','05    /    Photo studio')]
copy_object(arm,groups[0])
meshes=[o for o in s.objects if o.type=='MESH' and o.name[:2].isnumeric()]
for ob in meshes:
    k=int(ob.name[:2])
    ob.data.name=ob.name
    copy_object(ob,groups[1 if k<=8 else 2 if k<=11 or k==28 else 3 if k<=24 else 4])
    ob.color=([1,.74,.26,1] if k in range(3,9) else [.25,.11,.16,1] if (9<=k<=11 or k==28)
              else [1,.78,.66,1] if k in [1,2,21,24] else [.61,.75,.95,1])
for c in list(bpy.data.collections):
    if c not in groups and not c.objects and not c.children:bpy.data.collections.remove(c)
for mat in list(bpy.data.materials):
    if not mat.use_nodes:continue
    tree=mat.node_tree
    p=tree.nodes.get('Principled BSDF')
    if not p:continue
    thread=mat.name in ('Floss','Topstitch')
    soft=mat.name in ('Velour','Fleece','Braid')
    p.inputs['Sheen Weight'].default_value=.16 if soft else .07 if thread else .12
    p.inputs['Sheen Roughness'].default_value=.62
    p.inputs['Specular IOR Level'].default_value=.21 if thread else .13
    p.inputs['IOR'].default_value=1.45
    if 'Normal Map' in tree.nodes:
        tree.nodes['Normal Map'].inputs['Strength'].default_value*=1.15
    # Image data and UV tiling are preserved for editing and isometric views.
    for node in tree.nodes:
        if node.type=='TEX_IMAGE':node.interpolation='Linear'
def aim(o,point):o.rotation_euler=(Vector(point)-o.location).to_track_quat('-Z','Y').to_euler()
centre=(0,0,.08055)
def lamp(name,p,power,r,tint):
    data=bpy.data.lights.new(name,'AREA')
    data.shape='DISK'
    data.size=r
    data.energy=power
    data.color=tint
    ob=bpy.data.objects.new(name,data)
    groups[5].objects.link(ob)
    ob.location=p
    aim(ob,centre)
    return ob
lamp('01    /    Window',(-.172,-.205,.302),.675,.197,(1,.90,.81))
lamp('02    /    Bounce',(.15,-.144,.135),.278,.154,(.85,.92,1))
lamp('03    /    Rim',(.043,.145,.234),.59,.118,(1,.924,.82))
lamp('04    /    Catchlight',(-.022,-.168,.059),.108,.116,(1,.94,.916))
s.world=bpy.data.worlds.new('Dove grey')
s.world.use_nodes=True
bg=s.world.node_tree.nodes['Background']
bg.inputs[0].default_value=(.77,.785,.84,1)
bg.inputs[1].default_value=.54
def stage():
    bpy.ops.mesh.primitive_plane_add(size=60,location=(0,0,.00019))
    floor=bpy.context.object
    floor.name='Paper    /    Biscuit'
    copy_object(floor,groups[5])
    ma=bpy.data.materials.new('Biscuit    /    Matte')
    ma.use_nodes=True
    bs=ma.node_tree.nodes['Principled BSDF']
    bs.inputs['Base Color'].default_value=(.31,.26,.225,1)
    bs.inputs['Roughness'].default_value=.91
    bs.inputs["Emission Color"].default_value=(.726,.659,.576,1)
    bs.inputs["Emission Strength"].default_value=.84
    if env('PAPER','biscuit')=='mint':
        floor.name='Paper    /    Spearmint'
        ma.name='Spearmint    /    Matte'
        bs.inputs['Base Color'].default_value=(.206,.345,.298,1)
        bs.inputs['Emission Color'].default_value=(.56,.704,.634,1)
    floor.data.materials.append(ma)
    floor.visible_shadow=False
    floor.visible_diffuse=False
    if s.render.film_transparent:floor.hide_render=True
    return floor
floor=stage()
from table import walnut
flat=switch('WOOD')
board=walnut(groups[5],flat)
if flat:
    floor.hide_render=True
    floor.hide_set(True)
    # The flat-lay light comes from above and to the right, clear of the board.
    for light in groups[5].objects:
        if light.type!='LIGHT':continue
        if light.name.startswith('03'):light.hide_render=True
        if light.name.startswith('01'):
            light.location=(.14,-.167,.267)
            light.data.energy=.747
        if light.name.startswith('02'):
            light.location=(-.157,-.18,.146)
            light.data.energy=.245
        aim(light,centre)

if not flat:
    lamp('05    /    Reflector',(.026,-.096,.012),.027,.096,(1,.898,.813))
def camera():
    d=bpy.data.cameras.new('90 mm    /    Portrait')
    cam=bpy.data.objects.new('Kotone Nunu    /    Camera',d)
    groups[5].objects.link(cam)
    d.type='ORTHO'
    d.ortho_scale=float(env('SPAN',.187))
    d.clip_start=.001
    d.clip_end=12
    s.camera=cam
    return cam
cam=camera()
def frame(angle=0,tilt=6,point=centre,radius=.65):
    a,b=radians(angle),radians(tilt)
    cam.location=Vector(point)+Vector((-sin(a)*cos(b),-cos(a)*cos(b),sin(b)))*radius
    aim(cam,point)
def pose(action,t):
    arm.animation_data.action=None
    for bone in arm.pose.bones:bone.matrix_basis.identity()
    arm.animation_data.action=bpy.data.actions[action]
    fr=1+30*float(t)
    s.frame_set(int(fr),subframe=fr-int(fr))
    bpy.context.view_layer.update()
def contact_sheet():
    # One studio exposure. The three angles are true collection instances
    # sharing the skinned meshes, materials, pose, and curve grooming.
    pose('idle',0)
    group=bpy.data.collections.new('Kotone Nunu    /    Instances')
    for child in tuple(s.collection.children):
        if child==groups[5]:continue
        group.children.link(child)
        s.collection.children.unlink(child)
    for i,theta in enumerate((0,-90,180)):
        instance=bpy.data.objects.new('Study %d'%(i+1),None)
        instance.instance_type='COLLECTION'
        instance.instance_collection=group
        instance.location.x=.152*(i-1)
        instance.rotation_euler.z=radians(theta)
        s.collection.objects.link(instance)
    cam.data.ortho_scale=.467
    frame(0,3.3,centre,.8)
    for light in groups[5].objects:
        if light.type!='LIGHT':continue
        dist=2.55
        light.location=Vector(centre)+(light.location-Vector(centre))*dist
        light.data.size*=dist
        light.data.energy*=dist*dist
        aim(light,centre)
    bpy.context.view_layer.update()
    s.render.filepath=str(out/(env('SHEETNAME','Kotone-Nunu-views')+'.png'))
    bpy.ops.render.render(write_still=True)

def studio():
    if switch("SHEET"):return contact_sheet()
    frame(float(env('ANGLE',-19)),float(env('TILT',6)))
    pose('idle',0)
    if switch('SAVE'):
        save()
    for job in env('SHOTS','still,idle,0,-19,6').split(';'):
        if not job:continue
        name,clip,t,angle,tilt=job.split(',')
        frame(float(angle),float(tilt))
        pose(clip,t)
        s.render.filepath=str(out/(name+'.png'))
        bpy.ops.render.render(write_still=True)

def save():
    # Ensure that opening the project on another machine needs no rebuild.
    bpy.ops.object.select_all(action='DESELECT')
    bpy.context.view_layer.objects.active=arm
    arm.select_set(True)
    looks=[('01    Body','THEME03'),('02    Face','THEME02'),
           ('03    Braids','THEME09'),('04    Coin and twinkles','THEME04')]
    slots=[arm.data.collections.new(n) for n,_ in looks]
    for b in arm.pose.bones:
        idx=3 if b.name.startswith(('Gleam','Coin')) else (
            2 if b.name.startswith(('Plait','Weave','Tip')) else (
            1 if b.name.startswith(('Mouth','Eyes','Happy','Rest','Swirl')) else 0))
        slots[idx].assign(b.bone)
        b.bone.color.palette=looks[idx][1]
        b.custom_shape=None
    # Solid preview uses painted vertex colours. The plaid has a separate
    # viewport swatch so its real texture and original colour layer stay intact.
    for o in meshes:
        if not o.name.startswith('19 '):continue
        mesh=o.data
        violet=mesh.color_attributes.new(name='Solid preview',type='FLOAT_COLOR',domain='POINT')
        for v in violet.data:v.color=(.231,.113,.416,1)
        mesh.color_attributes.active_color=violet
        for n in o.active_material.node_tree.nodes:
            if n.type=='VERTEX_COLOR':n.layer_name='Color'
    note=bpy.data.texts.new('START HERE    /    琴音努努')
    note.write("""琴音努努    /    Kotone Nunu    /    No. 03
工作单位为米。连同小脚约 16 cm，时间轴为 30 fps。

F12 渲染当前姿势。快速预览使用顶点色。按 Z 选材质预览可看格纹和布面。
短绒在渲染时由「06 / Short pile」里的曲线对象长出，视图默认关闭。
选中带 Down 后缀的曲线，在修改器里调密度、平均长度和根部半径。
需要更快的测试渲染时，关闭集合 06 的渲染图标即可。

骨架对象名为 Kotone Nunu。在动画工作区的动作编辑器里切换动作。
idle     待机      1–145        follow   跑步      1–15
pat      摸头      1–58         wave     招手      1–61
lucky    抱币      1–97         dizzy    转晕      1–85
doze     打盹      1–145        fall     摔倒起身  1–67
punchLeft 左拳     1–19         punchRight 右拳   1–19
walk     走路      1–25         brake    急停      1–15
turn     回头      1–13         polish   擦币      1–127
stash    藏币      1–28         stretch  伸懒腰    1–73
wake     睡醒      1–25
左和右以角色自身为准。第 7 帧出拳最远，袖子和拳头分别用 Sleeve 与 Mitt 控制。
末帧与首帧衔接。替换动作后可按上表调整播放区间。
闭眼、笑眼、螺旋眼和布币有各自的控制骨。休息姿势下它们藏在填充物内。
切换到骨架的静置位置会同时显示所有表情裁片，正常预览请使用姿势位置。

05 / Photo studio 是摄影棚。默认使用浅色地面。
想拍木桌俯视图，可隐藏 Paper，打开 Walnut 的视图与渲染开关。
实时 GLB 在作品目录内。它使用更轻的短绒和接缝阴影，不依赖这个摄影棚。
""")
    for screen in bpy.data.screens:
        for a in screen.areas:
            if a.type=='VIEW_3D':
                sp=a.spaces.active
                sp.clip_start=.0005
                sp.clip_end=45
                sp.overlay.show_floor=False
                sp.overlay.show_axis_x=False
                sp.overlay.show_axis_y=False
                sp.overlay.show_extras=False
                sp.overlay.show_cursor=False
                sp.overlay.show_relationship_lines=False
                sp.region_3d.view_location=centre
                sp.region_3d.view_distance=.267
                sp.region_3d.view_rotation=cam.rotation_euler.to_quaternion()
                sp.region_3d.view_perspective='ORTHO'
                sp.shading.type='SOLID'
                sp.shading.color_type='VERTEX'
                sp.shading.show_cavity=True
                sp.shading.cavity_type='WORLD'
                sp.shading.curvature_ridge_factor=.7
                sp.shading.curvature_valley_factor=.8
                if screen.name=='Layout':
                    sp.overlay.show_overlays=False
                    sp.region_3d.view_perspective='CAMERA'
                    sp.region_3d.view_camera_zoom=10
            if a.type=='DOPESHEET_EDITOR' and screen.name.startswith('Animation') and a.ui_type!='TIMELINE':
                a.ui_type='DOPESHEET'
                a.spaces.active.mode='ACTION'
            if a.type=='TEXT_EDITOR':a.spaces.active.text=note
    bpy.ops.file.pack_all()
    assert all(im.packed_file for im in bpy.data.images if im.type=='IMAGE' and im.source=='FILE')
    bpy.ops.wm.save_as_mainfile(filepath=str(out/'Kotone-Nunu.blend'),compress=True)

if switch("FUR",True):
    from groom import groom
    groom(meshes)
if __name__=='__main__':studio()

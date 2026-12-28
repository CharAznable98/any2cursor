"""Invoke after reopening the exported blend, without any build-time files open."""
import bpy
import os, math
from pathlib import Path
scene=bpy.context.scene
obj=scene.objects['Kotone Nunu']
actions={'idle':145,'follow':15,'pat':58,'wave':61,'lucky':97,'dizzy':85,'doze':145,'fall':67,'punchLeft':19,'punchRight':19,
         'walk':25,'brake':15,'turn':13,'polish':127,'stash':28,'stretch':73,'wake':25}
assert obj.type=='ARMATURE' and len(obj.pose.bones)==24
assert set(bpy.data.actions.keys())==set(actions)
assert scene.camera and all(im.packed_file for im in bpy.data.images if im.source=='FILE')
assert sum(1 for im in bpy.data.images if im.packed_file)>=5
hairs=[o for o in scene.objects if o.type=='CURVES']
assert len(hairs)>=15 and all(o.modifiers[-1].show_render for o in hairs)
assert len([o for o in scene.objects if o.type=='MESH' and o.parent==obj])==36
print('CHECK • Packed',[(i.name,len(i.packed_file.data)) for i in bpy.data.images if i.packed_file])
print('CHECK • Bones, cloth parts, grooms',len(obj.pose.bones),len(obj.children),len(hairs))
for name,end in actions.items():
    a=bpy.data.actions[name]
    assert tuple(round(x) for x in a.frame_range)==(1,end),a.name
    obj.animation_data.action=a
    scene.frame_set(max(1,end//2))
    assert all(math.isfinite(value) for b in obj.pose.bones for row in b.matrix for value in row)
    print('CHECK •',a.name,end)
    if name in ('lucky','polish'):
        assert abs(obj.pose.bones['Coin'].head.y)>.025
    elif name=='stash':
        scene.frame_set(9)
        assert abs(obj.pose.bones['Coin'].head.x)>.032
    elif name in ('punchLeft','punchRight'):
        scene.frame_set(7)
        lead,guard=('L','R') if name=='punchLeft' else ('R','L')
        fist=obj.pose.bones['Mitt.'+lead].head
        assert (fist.x if lead=='L' else -fist.x)>.04 and fist.y<-.032,tuple(fist)
        assert fist.y<obj.pose.bones['Mitt.'+guard].head.y-.012
    elif name=='fall':
        # glTF +Z (the direction of the face) maps to Blender -Y.
        root=obj.pose.bones['Root'].head
        assert abs(root.x)<.0001 and root.y>.055 and root.z>.016,tuple(root)
        head=obj.pose.bones['Head'].head
        assert head.y<root.y-.05 and abs(head.x)<.0001,tuple(head)
    else:
        assert abs(obj.pose.bones['Coin'].head.y)<.012
obj.animation_data.action=bpy.data.actions['idle']
scene.frame_set(1)
assert all(abs(obj.pose.bones['Sleeve.L'].scale[i]-1)<.0001 for i in range(3))
if os.getenv('TEST_FRAME'):
    scene.render.filepath=str(Path(os.environ['TEST_FRAME']).resolve())
    scene.render.resolution_percentage=int(os.getenv('PERCENT','32'))
    scene.cycles.samples=int(os.getenv('SPP','9'))
    bpy.ops.render.render(write_still=True)
print('Reopen test passed')

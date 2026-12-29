"""Optional Blender helper for a new mesh with vertex groups, in mesh-local space."""

import math

import bpy
from mathutils import Matrix, Vector


def bind(mesh, joints):
    """Bind an unparented rest mesh. joints maps name -> (parent or None, head, tail)."""
    if bpy.context.mode != "OBJECT" or mesh.type != "MESH" or mesh.parent is not None:
        raise ValueError("在对象模式提供一个独立的网格副本。")
    if mesh.animation_data or any(m.type == "ARMATURE" for m in mesh.modifiers):
        raise ValueError("已有动画或蒙皮，请保留原绑定，勿在原件上重绑。")
    bpy.context.view_layer.update()
    if mesh.matrix_world != Matrix.Identity(4):
        raise ValueError("请先在工作副本上应用位置、旋转与缩放，骨骼端点用同一坐标系。")
    if not 1 <= len(joints) <= 128:
        raise ValueError("单套蒙皮需要 1–128 个关节。")
    known = set()
    for name, (parent, head, tail) in joints.items():
        if (
            not name
            or "\x00" in name
            or len(name.encode()) > 63
            or (parent is not None and parent not in known)
        ):
            raise ValueError(f"检查关节名及顺序，父骨应排在子骨之前 · {name}")
        a, b = Vector(head), Vector(tail)
        if len(a) != 3 or len(b) != 3 or not math.isfinite((a - b).length) or (a - b).length < 1e-5:
            raise ValueError(f"检查关节头尾坐标 · {name}")
        known.add(name)
    deform = {group.index for group in mesh.vertex_groups if group.name in joints}
    for vertex in mesh.data.vertices:
        weights = [g.weight for g in vertex.groups if g.group in deform and g.weight > 0]
        if len(weights) > 4 or not math.isclose(sum(weights), 1, abs_tol=1e-4):
            raise ValueError(
                f"顶点 {vertex.index} 应有 1–4 个有效骨骼权重且总和为 1，实际为 {weights}"
            )

    data = bpy.data.armatures.new(mesh.name + " Rig")
    rig = bpy.data.objects.new(data.name, data)
    bpy.context.scene.collection.objects.link(rig)
    bpy.ops.object.select_all(action="DESELECT")
    rig.select_set(True)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode="EDIT")
    try:
        for name, (parent, head, tail) in joints.items():
            bone = data.edit_bones.new(name)
            bone.head, bone.tail = head, tail
            if parent is not None:
                bone.parent = data.edit_bones[parent]
    finally:
        bpy.ops.object.mode_set(mode="OBJECT")
    for bone in rig.pose.bones:
        bone.rotation_mode = "XYZ"
    mesh.modifiers.new("Skin", "ARMATURE").object = rig
    mesh.parent = rig
    return rig


def animate(rig, name, intervals, pose):
    """Add an Action from a function pose(bone, phase) with local XYZ rotation in radians."""
    rate = bpy.context.scene.render
    if not isinstance(intervals, int) or not 0 < intervals <= 30 * rate.fps / rate.fps_base:
        raise ValueError("请给出正整数帧间隔数，动作时长不超过 30 秒。")
    if (
        not name
        or "\x00" in name
        or len(name.encode()) > 63
        or bpy.data.actions.get(name) is not None
    ):
        raise ValueError(f"请给动作一个新名称 · {name}")
    if any(b.rotation_mode != "XYZ" for b in rig.pose.bones):
        raise ValueError("此函数只为 XYZ 欧拉旋转骨架写入曲线，请保留已有骨架的旋转模式。")
    anim = rig.animation_data_create()
    prior = anim.action
    basis = [(b, b.matrix_basis.copy()) for b in rig.pose.bones]
    action = bpy.data.actions.new(name)
    action.use_fake_user = True
    anim.action = action
    try:
        for frame in range(intervals + 1):
            for bone in rig.pose.bones:
                bone.location = bone.rotation_euler = (0, 0, 0)
                bone.scale = (1, 1, 1)
                pose(bone, frame / intervals)
                for prop in ("location", "rotation_euler", "scale"):
                    bone.keyframe_insert(data_path=prop, frame=frame, group=bone.name)
    finally:
        anim.action = prior
        for bone, matrix in basis:
            bone.matrix_basis = matrix
    return action

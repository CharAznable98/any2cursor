"""Optional Blender helpers. Each primitive is an editable mesh, with no implicit rig or actions."""

import math

import bmesh
import bpy


def material(name, rgb, *, roughness=0.84, metallic=0.0):
    """Create an opaque material from six sRGB hex digits."""
    value = rgb.removeprefix("#")
    if len(value) != 6 or not 0 <= roughness <= 1 or not 0 <= metallic <= 1:
        raise ValueError("颜色需要六位 RGB 十六进制，粗糙度与金属度需在 0 到 1 之间")
    channels = [int(value[i : i + 2], 16) / 255 for i in (0, 2, 4)]
    m = bpy.data.materials.new(name)
    m.diffuse_color = [
        c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in channels
    ] + [1]
    m.metallic = metallic
    m.roughness = roughness
    return m


def _check(size):
    if bpy.context.mode != "OBJECT":
        raise ValueError("请先回到对象模式")
    if len(size) != 3 or not all(math.isfinite(v) and v > 0 for v in size):
        raise ValueError("大小需要三个正数")


def _decorate(obj, name, mat, group, smooth):
    obj.name = name
    obj.data.materials.append(mat)
    if group is not None:
        if not group or len(group.encode()) > 63 or "\x00" in group:
            raise ValueError("请检查顶点组名称")
        g = obj.vertex_groups.new(name=group)
        g.add(list(range(len(obj.data.vertices))), 1.0, "REPLACE")
    for poly in obj.data.polygons:
        poly.use_smooth = smooth
    return obj


def ellipsoid(name, center, radii, mat, *, group=None, segments=24, rings=14):
    """radii are half-extents in Blender XYZ."""
    _check(radii)
    if not 3 <= segments <= 256 or not 3 <= rings <= 256:
        raise ValueError("请使用 3–256 段和环")
    bpy.ops.mesh.primitive_uv_sphere_add(segments=segments, ring_count=rings, location=center)
    obj = bpy.context.object
    obj.scale = radii
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    return _decorate(obj, name, mat, group, True)


def box(name, center, size, mat, *, bevel=0, group=None):
    """size is the full width, depth and height."""
    _check(size)
    if not 0 <= bevel < min(size) / 2:
        raise ValueError("圆角半径应非负且小于最短边的一半")
    bpy.ops.mesh.primitive_cube_add(location=center, size=1)
    obj = bpy.context.object
    obj.scale = size
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    if bevel:
        edge = obj.modifiers.new("Bevel", "BEVEL")
        edge.width = bevel
        edge.segments = 4
        bpy.ops.object.modifier_apply(modifier=edge.name)
    return _decorate(obj, name, mat, group, bool(bevel))


def loft(name, rings, mat, *, group=None, caps=True, smooth=True):
    """Connect equal-length cross sections. Start each ring at the same seam, no duplicate end."""
    if bpy.context.mode != "OBJECT":
        raise ValueError("请先回到对象模式")
    rings = [list(row) for row in rings]
    if len(rings) < 2 or len(rings[0]) < 3 or any(len(row) != len(rings[0]) for row in rings):
        raise ValueError("需要至少两个截面，每个截面至少三个点且点数一致")
    n = len(rings[0])
    vertices = [p for row in rings for p in row]
    if any(len(p) != 3 or not all(map(math.isfinite, p)) for p in vertices):
        raise ValueError("截面中的点使用有限的 XYZ 坐标")
    faces = []
    for i in range(len(rings) - 1):
        for j in range(n):
            a = i * n + j
            b = i * n + (j + 1) % n
            faces.append((a, b, b + n, a + n))
    if caps:
        faces.extend([tuple(reversed(range(n))), tuple(range(len(vertices) - n, len(vertices)))])
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(vertices, [], faces)
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    return _decorate(obj, name, mat, group, smooth)


def join_parts(parts, name):
    """Join new, unparented components for skinning. Consumes those objects; preserves groups."""
    parts = list(parts)
    if not parts or len(set(parts)) != len(parts) or bpy.context.mode != "OBJECT":
        raise ValueError("在对象模式下提供不重复的部件")
    view = bpy.context.view_layer
    for obj in parts:
        if (
            obj.type != "MESH"
            or obj.parent
            or obj.animation_data
            or obj.modifiers
            or obj.constraints
            or obj.data.shape_keys
            or obj.data.users != 1
            or not obj.visible_get()
            or obj.hide_select
        ):
            raise ValueError("合并只用于独立、可见、可选、无绑定和动画的新网格")
    bpy.ops.object.select_all(action="DESELECT")
    for obj in parts:
        obj.select_set(True)
    view.objects.active = parts[0]
    if len(parts) > 1 and "FINISHED" not in bpy.ops.object.join():
        raise ValueError("部件未能合并")
    obj = parts[0]
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    obj.name = name
    # Stabilise polygon order on repeated procedural builds.
    bm = bmesh.new()
    try:
        bm.from_mesh(obj.data)
        bm.verts.index_update()
        ordered = sorted(bm.faces, key=lambda f: tuple(v.index for v in f.verts))
        for i, face in enumerate(ordered):
            face.index = i
        bm.faces.sort()
        bm.normal_update()
        bm.to_mesh(obj.data)
    finally:
        bm.free()
    view.update()
    return obj

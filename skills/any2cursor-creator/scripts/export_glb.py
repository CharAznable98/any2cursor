"""Run in Blender on a working copy. See references/animation.md."""

import argparse
import json
import shutil
import struct
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

import bpy


def export(target, mode):
    target = Path(target).expanduser().absolute()
    if target.suffix.lower() != ".glb" or target.exists():
        raise ValueError("指定一个尚不存在的 .glb 文件，保留源文件和上次导出。")
    target.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=target.parent) as tmp:
        path = Path(tmp) / "model.glb"
        options = {
            "filepath": str(path),
            "export_format": "GLB",
            "use_active_scene": True,
            "export_animations": True,
            "export_animation_mode": mode,
            "export_frame_range": mode == "SCENE",
            "export_anim_slide_to_zero": True,
            "export_force_sampling": True,
            "export_frame_step": 1,
            "export_yup": True,
            "export_skins": True,
            "export_all_influences": False,
            "export_morph": True,
            "export_morph_animation": True,
            "export_try_sparse_sk": False,
            "export_apply": False,
            "export_cameras": False,
            "export_lights": False,
            "export_draco_mesh_compression_enable": False,
            "export_use_gltfpack": False,
        }
        # Blender releases expose different optional controls.
        supported = bpy.ops.export_scene.gltf.get_rna_type().properties.keys()
        if not {"use_active_scene", "export_animation_mode"}.issubset(supported):
            raise RuntimeError(
                "需要支持按活动场景、按动画模式导出的 glTF 插件，已验证 Blender 4.3。"
            )
        result = bpy.ops.export_scene.gltf(**{k: v for k, v in options.items() if k in supported})
        if "FINISHED" not in result:
            raise RuntimeError("Blender 未完成 GLB 导出")
        with path.open("rb") as f:
            _, _, _, size, _ = struct.unpack("<4sIII4s", f.read(20))
            data = json.loads(f.read(size))
        clips = [a.get("name", f"@{i}") for i, a in enumerate(data.get("animations", []))]
        extensions = sorted(
            set(data.get("extensionsUsed", []) + data.get("extensionsRequired", []))
        )
        if not clips:
            raise ValueError("没有导出片段。检查活动场景、Action 归属、NLA 轨道和导出模式。")
        if extensions:
            raise ValueError(f"请先烘焙或转换这些 glTF 扩展，再导出 {extensions}")
        if any("sparse" in a for a in data.get("accessors", [])):
            raise ValueError("请改用非稀疏形态键或展开稀疏数据后导出。")
        with path.open("rb") as src, target.open("xb") as dst:
            shutil.copyfileobj(src, dst)
        print(json.dumps({"output": str(target), "clips": clips}, ensure_ascii=False))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(
        description="将活动场景导出到新文件，随后仍须用 Any2Cursor 复查。"
    )
    parser.add_argument("output")
    parser.add_argument("--mode", choices=["ACTIONS", "NLA_TRACKS", "SCENE"], default="ACTIONS")
    options = parser.parse_args(sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else [])
    export(options.output, options.mode)

"""Boss fallback: export the cleaned, decimated boss mesh for Mixamo's auto-rigger.

  Blender -b --factory-startup --python tools/boss_mixamo_export.py -- \
      --mesh assets/raw/zombie/boss/work/s40.glb --out-dir assets/raw/zombie/boss/mixamo

Writes boss_for_mixamo.fbx (single mesh, texture embedded, Y up, faces +Z, metres) and the same as
boss_for_mixamo.obj/.mtl/.png (zip these three if you upload the OBJ instead). Upload, rig, download
"FBX Binary, T-pose, With Skin" to assets/raw/zombie/boss/boss_mixamo.fbx and run
tools/boss_rig.py with --skin-fbx (see tools/README.md).
"""
import bpy, sys, os, argparse

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
ap = argparse.ArgumentParser()
ap.add_argument("--mesh", required=True)
ap.add_argument("--out-dir", required=True)
args = ap.parse_args(argv)

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=os.path.abspath(args.mesh))
mesh = next(o for o in bpy.data.objects if o.type == "MESH")
bpy.ops.object.select_all(action="DESELECT")
mesh.select_set(True)
bpy.context.view_layer.objects.active = mesh
bpy.ops.object.parent_clear(type="CLEAR_KEEP_TRANSFORM")
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
for o in [o for o in bpy.data.objects if o.type == "EMPTY"]:
    bpy.data.objects.remove(o)
mesh.name = mesh.data.name = "boss"
out = os.path.abspath(args.out_dir)
os.makedirs(out, exist_ok=True)
img = next(n.image for m in mesh.data.materials for n in m.node_tree.nodes if n.type == "TEX_IMAGE")
img.filepath_raw = os.path.join(out, "boss_for_mixamo.png")
img.file_format = "PNG"
img.save()
bpy.ops.export_scene.fbx(filepath=os.path.join(out, "boss_for_mixamo.fbx"), use_selection=False,
                         object_types={"MESH"}, path_mode="COPY", embed_textures=True,
                         apply_unit_scale=True, add_leaf_bones=False, bake_anim=False)
bpy.ops.wm.obj_export(filepath=os.path.join(out, "boss_for_mixamo.obj"), export_materials=True,
                      path_mode="STRIP", forward_axis="NEGATIVE_Z", up_axis="Y")
tris = sum(len(p.vertices) - 2 for p in mesh.data.polygons)
print("[boss_mixamo_export] wrote", out, "triangles", tris)

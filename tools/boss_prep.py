"""Boss step 1: clean the Sketchfab "Bloodthirsty Zombie Monster" scan into a single welded mesh.

  Blender -b --factory-startup --python tools/boss_prep.py -- \
      --src assets/raw/zombie/boss/bloodthirsty_zombie_monster.glb \
      --out assets/raw/zombie/boss/work/boss_clean.glb

The download is one ~454k-triangle shell split into 5 primitives of <=65532 vertices (Object_4..8),
with quantized positions under a 1.16e-4 node scale, an unlit material and a KHR_texture_transform
(scale 16) on the base colour. This script:
  * joins the 5 chunks and welds the chunk seams (one connected shell, ~227k verts),
  * bakes the texture transform into UVMap and drops the two unused UV sets,
  * replaces the unlit material by a plain lit one (metallic 0, roughness 0.85),
  * clears custom normals (smooth shading, so the export only splits at UV seams),
  * puts the feet at z = 0 and centres the body over the origin (Blender: Z up, faces -Y),
  * writes a plain GLB in native size (~1.9 m tall in its sculpted crouching stride).
Decimation happens next with `npx @gltf-transform/cli simplify` (see tools/README.md).
"""
import bpy, bmesh, sys, os, argparse
from mathutils import Vector, Matrix

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
ap = argparse.ArgumentParser()
ap.add_argument("--src", required=True)
ap.add_argument("--out", required=True)
ap.add_argument("--obj", default=None, help="optional: also write a Wavefront OBJ (Mixamo upload)")
args = ap.parse_args(argv)

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=args.src)
meshes = [o for o in bpy.data.objects if o.type == "MESH"]
print("[boss_prep] chunks", [o.name for o in meshes])

# read the texture transform the importer turned into a Mapping node
mat = meshes[0].data.materials[0]
img = next(n.image for n in mat.node_tree.nodes if n.type == "TEX_IMAGE")
mapping = next((n for n in mat.node_tree.nodes if n.type == "MAPPING"), None)
sx, sy = 1.0, 1.0
if mapping is not None:
    sx, sy = mapping.inputs["Scale"].default_value[0], mapping.inputs["Scale"].default_value[1]
print("[boss_prep] texture scale", sx, sy)

# bake the full world transform into the vertices, join
bpy.ops.object.select_all(action="DESELECT")
for o in meshes:
    o.select_set(True)
bpy.context.view_layer.objects.active = meshes[0]
bpy.ops.object.parent_clear(type="CLEAR_KEEP_TRANSFORM")
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
bpy.ops.object.join()
o = bpy.context.object
o.name = o.data.name = "boss"
for e in [x for x in bpy.data.objects if x.type == "EMPTY"]:
    bpy.data.objects.remove(e)

me = o.data
# UVs: keep the first (the one the material uses), bake the transform in.
# Blender UV = (u, 1 - v_gltf); texture lookup in glTF space = (u*sx, v_gltf*sy).
keep = me.uv_layers[0].name
for u in [u for u in me.uv_layers if u.name != keep]:
    me.uv_layers.remove(u)
uv = me.uv_layers[0]
for d in uv.data:
    u, vb = d.uv
    d.uv = (u * sx, 1.0 - (1.0 - vb) * sy)

bm = bmesh.new()
bm.from_mesh(me)
nv = len(bm.verts)
bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=2e-6)
print("[boss_prep] weld", nv, "->", len(bm.verts), "verts;", len(bm.faces), "faces")
bm.to_mesh(me)
bm.free()
if me.has_custom_normals:
    with bpy.context.temp_override(object=o, active_object=o):
        bpy.ops.mesh.customdata_custom_splitnormals_clear()
for p in me.polygons:
    p.use_smooth = True

# placement: feet (lowest point) at z=0, centre of the bbox footprint at the origin
pts = [v.co for v in me.vertices]
mn = Vector([min(p[i] for p in pts) for i in range(3)])
mx = Vector([max(p[i] for p in pts) for i in range(3)])
off = Vector((-(mn.x + mx.x) / 2, -(mn.y + mx.y) / 2, -mn.z))
me.transform(Matrix.Translation(off))
print("[boss_prep] size", tuple(round(x, 3) for x in (mx - mn)))

# plain lit material
nt = mat.node_tree
for n in list(nt.nodes):
    nt.nodes.remove(n)
out = nt.nodes.new("ShaderNodeOutputMaterial")
b = nt.nodes.new("ShaderNodeBsdfPrincipled")
t = nt.nodes.new("ShaderNodeTexImage")
t.image = img
nt.links.new(t.outputs["Color"], b.inputs["Base Color"])
nt.links.new(b.outputs["BSDF"], out.inputs["Surface"])
b.inputs["Metallic"].default_value = 0.0
b.inputs["Roughness"].default_value = 0.85
mat.name = "boss"
mat.use_backface_culling = False
o.data.materials.clear()
o.data.materials.append(mat)

os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
bpy.ops.export_scene.gltf(filepath=args.out, export_format="GLB", export_yup=True,
                          export_animations=False, export_image_format="AUTO",
                          export_normals=True, export_texcoords=True, export_materials="EXPORT",
                          export_extras=False, use_selection=False)
print("[boss_prep] wrote", args.out)
if args.obj:
    bpy.ops.wm.obj_export(filepath=args.obj, export_materials=True, path_mode="COPY",
                          forward_axis="NEGATIVE_Z", up_axis="Y")
    print("[boss_prep] wrote", args.obj)

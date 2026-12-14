"""Create the editable copy in a fresh background Blender session."""

import json
import struct
import tempfile
from pathlib import Path

import bmesh
import bpy
from mathutils import Quaternion

root = Path(__file__).resolve().parents[2]
dest = root / "assets/characters/hollow-fitted.blend"
dest.parent.mkdir(exist_ok=True, parents=True)
if dest.exists():
    raise FileExistsError(f"Preserve artist edits by moving {dest} before rebuilding")

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.fps = 30
# The game draws only visible skin. Import the whole body for tailoring,
# and preserve the visibility decision as a non-destructive mask modifier.
data = bytearray((root / "public/models/characters/hollow.glb").read_bytes())
end = 20 + struct.unpack_from("<I", data, 12)[0]
doc = json.loads(data[20:end])
skin = doc["meshes"][0]["primitives"][0]
visible = doc["accessors"][skin["indices"]]
start = end + 8 + doc["bufferViews"][visible["bufferView"]]["byteOffset"]
indices = set(struct.unpack_from(f"<{visible['count']}H", data, start))
pos = doc["accessors"][skin["attributes"]["POSITION"]]
start = end + 8 + doc["bufferViews"][pos["bufferView"]]["byteOffset"]


def key(v):
    return tuple(round(axis * 10000) for axis in v)


exposed = {key(struct.unpack_from("<3f", data, start + 12 * i)) for i in indices}
skin["indices"] = skin["extras"].pop("fullIndex")
data[20:end] = json.dumps(doc, separators=(",", ":")).encode().ljust(end - 20)
with tempfile.TemporaryDirectory() as tmp:
    src = Path(tmp) / "hollow.glb"
    src.write_bytes(data)
    bpy.ops.import_scene.gltf(merge_vertices=True, filepath=str(src))
body = bpy.data.objects["Hollow"]
rig = body.find_armature()
rig.data.pose_position = "REST"
rig.hide_set(True)
rig.name = "Hollow rig"
mesh = body.data

# human_rig.obj triangulates each quad with a fan. Remove exactly the
# diagonals added there, retaining the original edge loops and UV islands.
bm = bmesh.new()
bm.from_mesh(mesh)
bm.faces.ensure_lookup_table()
faces = [f for f in bm.faces if f.material_index in (0, 1)]
assert len(faces) == 26756
diagonals = []
for a, b in zip(faces[::2], faces[1::2], strict=True):
    (diagonal,) = set(a.edges) & set(b.edges)
    diagonals.append(diagonal)
bmesh.ops.dissolve_edges(bm, edges=diagonals, use_verts=False)
assert all(len(f.verts) == 4 for f in bm.faces if f.material_index in (0, 1))
bm.to_mesh(mesh)
bm.free()
mesh.update()
bpy.context.view_layer.objects.active = body
body.select_set(True)
bpy.ops.mesh.customdata_custom_splitnormals_clear()
for m in mesh.materials:
    group = body.vertex_groups.new(name="Select " + m.name)
    verts = set()
    for f in mesh.polygons:
        if mesh.materials[f.material_index] == m:
            verts.update(f.vertices)
    group.add(list(verts), 1, "REPLACE")
# Separate disconnected shirt, denim and shoe islands by component so
# artists can select each piece on the same rig and sculpt its build keys.
covered = body.vertex_groups.new(name="Covered by Trail Crew")
skin_ids = {v for f in mesh.polygons if f.material_index == 0 for v in f.vertices}
hidden = [i for i in skin_ids if key(mesh.vertices[i].co * 0.01) not in exposed]
assert 2000 < len(hidden) < 9000, len(hidden)
covered.add(hidden, 1, "REPLACE")
modifier = body.modifiers.new("Hide covered skin", "MASK")
modifier.vertex_group = covered.name
modifier.invert_vertex_group = True
garment = {v for f in mesh.polygons if f.material_index == 4 for v in f.vertices}
adj = {i: set() for i in garment}
for e in mesh.edges:
    a, b = e.vertices
    if a in garment:
        adj[a].add(b)
        adj[b].add(a)
groups = {name: body.vertex_groups.new(name="Select " + name) for name in ["Shirt", "Jeans", "Lace-ups"]}
while garment:
    ids = set()
    todo = [garment.pop()]
    while todo:
        i = todo.pop()
        ids.add(i)
        for k in adj[i]:
            if k in garment:
                garment.remove(k)
                todo.append(k)
    height = max(mesh.vertices[i].co.y for i in ids)
    groups["Shirt" if height > 125 else "Jeans" if height > 50 else "Lace-ups"].add(list(ids), 1, "REPLACE")
for area in bpy.context.screen.areas:
    if area.type == "VIEW_3D":
        space = area.spaces.active
        space.region_3d.view_rotation = Quaternion((1, 0, 0), 1.5707963)
        space.region_3d.view_perspective = "ORTHO"
        space.region_3d.view_location = (0, 0, 0.87)
        space.region_3d.view_distance = 3.1
        space.overlay.show_overlays = False
        space.shading.type = "MATERIAL"
# Keep every material available in the slot picker as well as glTF variants.
for mat in bpy.data.materials:
    mat.use_fake_user = True
assert all(name in bpy.data.materials for name in ("Body", "Rime", "Cinder"))
assert set(mesh.shape_keys.key_blocks.keys()) == {
    "Basis",
    "Medium",
    "Stocky",
    "Bloated",
    "Gaunt",
    "Clench",
    "Gape",
    "Brow",
    "Torn ear",
}
for action in bpy.data.actions:
    action.use_fake_user = True
scene.frame_start = 0
scene.frame_end = int(rig.animation_data.action.frame_range[1])
scene.frame_set(0)
bpy.ops.file.pack_all()
bpy.ops.wm.save_as_mainfile(filepath=str(dest), compress=True)

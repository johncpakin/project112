# Blender headless: textured preview render of a weapon GLB (right side + 3/4 view).
# Usage: Blender -b --python tools/weapons_preview.py -- <in.glb> <out_prefix>
import bpy, sys, math
from mathutils import Vector

argv = sys.argv[sys.argv.index("--") + 1:]
src, prefix = argv[0], argv[1]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)
bpy.context.view_layer.update()
pts = [o.matrix_world @ Vector(c) for o in bpy.data.objects if o.type == 'MESH' for c in o.bound_box]
mn = Vector([min(p[i] for p in pts) for i in range(3)])
mx = Vector([max(p[i] for p in pts) for i in range(3)])
centre, size = (mn + mx) / 2, max(mx - mn)
sc = bpy.context.scene
sc.render.engine = 'BLENDER_EEVEE' if 'BLENDER_EEVEE' in [e.identifier for e in bpy.types.RenderSettings.bl_rna.properties['engine'].enum_items] else 'BLENDER_EEVEE_NEXT'
sc.render.resolution_x, sc.render.resolution_y = 1200, 800
world = bpy.data.worlds.new('w'); sc.world = world
world.use_nodes = True
world.node_tree.nodes['Background'].inputs[0].default_value = (0.25, 0.25, 0.28, 1)
world.node_tree.nodes['Background'].inputs[1].default_value = 1.0
for loc, e in [((1, -1, 1.5), 3.0), ((-1, 1, 0.5), 1.5)]:
    l = bpy.data.lights.new('sun', 'SUN'); l.energy = e
    o = bpy.data.objects.new('sun', l); bpy.context.collection.objects.link(o)
    o.rotation_euler = (Vector((0, 0, 0)) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler()
cd = bpy.data.cameras.new('c'); cd.type = 'ORTHO'; cd.ortho_scale = size * 1.25
cam = bpy.data.objects.new('c', cd); bpy.context.collection.objects.link(cam); sc.camera = cam
for name, d in [('right', Vector((1, 0, 0))), ('threequarter', Vector((0.7, 0.6, 0.35)))]:
    cam.location = centre + d.normalized() * size * 3
    cam.rotation_euler = (centre - cam.location).to_track_quat('-Z', 'Y').to_euler()
    sc.render.filepath = f"{prefix}_{name}.png"
    bpy.ops.render.render(write_still=True)

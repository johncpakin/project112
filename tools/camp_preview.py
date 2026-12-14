"""Render check images for the camp assets built by tools/camp_build.py.

  Blender -b --factory-startup --python tools/camp_preview.py -- --dir public/models/camp

Writes into <dir>/_preview/:
  top.png        orthographic top-down, collider circles in red, entrance directions in cyan,
                 the 3 m clear circle around the fire in yellow
  eye_<n>.png    eye level (1.7 m) from each entrance, looking at the fire; 1.8 m red reference
                 boxes stand by the fire and in Tent_B's doorway
  overview.png   3/4 aerial view
  campfire.png   close-up of campfire.glb with a 1.8 m reference box
"""
import bpy, sys, os, json, math, argparse
from mathutils import Vector

argv = sys.argv[sys.argv.index('--') + 1:]
ap = argparse.ArgumentParser()
ap.add_argument('--dir', required=True)
ap.add_argument('--size', type=int, default=1400)
args = ap.parse_args(argv)
D = os.path.abspath(args.dir)
P = os.path.join(D, '_preview')
os.makedirs(P, exist_ok=True)
info = json.load(open(os.path.join(D, 'camp.json')))

bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
bpy.ops.import_scene.gltf(filepath=os.path.join(D, 'camp.glb'))
before = set(bpy.data.objects)
bpy.ops.import_scene.gltf(filepath=os.path.join(D, 'campfire.glb'))
f = info['fire']
fire_objs = set(bpy.data.objects) - before
for o in fire_objs:
    if o.parent is None:
        o.location += Vector((f['x'], -f['z'], f['y']))


def flat_mat(name, rgba):
    m = bpy.data.materials.new(name)
    m.diffuse_color = rgba
    m.use_nodes = True
    bsdf = m.node_tree.nodes['Principled BSDF']
    bsdf.inputs['Base Color'].default_value = rgba
    return m


RED = flat_mat('red', (0.9, 0.05, 0.05, 1))
CYAN = flat_mat('cyan', (0.1, 0.8, 0.9, 1))
YEL = flat_mat('yellow', (0.95, 0.8, 0.1, 1))
GROUND = flat_mat('ground', (0.12, 0.16, 0.08, 1))
overlay = []


def ring(x, y, r, mat, z=0.02, w=0.06, h=0.04):
    bpy.ops.mesh.primitive_cylinder_add(vertices=48, radius=r, depth=h, location=(x, y, z))
    outer = bpy.context.object
    mod = outer.modifiers.new('s', 'SOLIDIFY')
    mod.thickness = w
    # turn the disc into an outline: delete caps
    me = outer.data
    import bmesh
    bm = bmesh.new(); bm.from_mesh(me)
    for fc in [fc for fc in bm.faces if len(fc.verts) > 4]:
        bm.faces.remove(fc)
    bm.to_mesh(me); bm.free()
    me.materials.append(mat)
    overlay.append(outer)
    return outer


def box(x, y, sx, sy, sz, mat, z0=0.0):
    bpy.ops.mesh.primitive_cube_add(size=1, location=(x, y, z0 + sz / 2))
    o = bpy.context.object
    o.scale = (sx, sy, sz)
    o.data.materials.append(mat)
    return o


# ground plane so the scene reads like a forest floor
bpy.ops.mesh.primitive_plane_add(size=60, location=(0, 0, -0.005))
bpy.context.object.data.materials.append(GROUND)

cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
sc.collection.objects.link(cam)
sc.camera = cam
cam.data.clip_end = 500
cam.data.clip_start = 0.05
sc.render.engine = 'BLENDER_WORKBENCH'
sc.display.shading.light = 'STUDIO'
sc.display.shading.color_type = 'TEXTURE'
sc.display.shading.show_shadows = True
sc.display.shading.show_cavity = True
sc.render.resolution_x = args.size
sc.render.resolution_y = int(args.size * 0.72)
sc.world = bpy.data.worlds.new('w')
sc.world.color = (0.02, 0.025, 0.04)


def shot(name):
    sc.render.filepath = os.path.join(P, name)
    bpy.ops.render.render(write_still=True)


def look(loc, tgt, lens=24):
    cam.data.type = 'PERSP'
    cam.data.lens = lens
    cam.location = loc
    cam.rotation_euler = (Vector(tgt) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler()


# ---- top-down with colliders
for c in info['colliders']:
    ring(c['x'], -c['z'], c['radius'], RED, z=1.2 if c['radius'] > 0 else 0.02)
ring(f['x'], -f['z'], 3.0, YEL, z=0.05, w=0.08)
ring(0, 0, info['radius'], YEL, z=0.05, w=0.08)
for e in info['entrances']:
    u = Vector((e['x'], -e['z'], 0)).normalized()
    for k in range(6):
        p = u * (4 + k * 1.4)
        bpy.ops.mesh.primitive_uv_sphere_add(radius=0.22, location=(p.x, p.y, 3.4))
        bpy.context.object.data.materials.append(CYAN)
        overlay.append(bpy.context.object)
R = info['radius']
cam.data.type = 'ORTHO'
cam.data.ortho_scale = 2 * R + 3
cam.location = (0, 0, 40)
cam.rotation_euler = (0, 0, 0)
sc.render.resolution_y = args.size
shot('top.png')
# section cut: clip everything above 1.4 m so the props inside the tents show under their colliders
cam.data.clip_start = 40 - 1.4
shot('top_cut.png')
cam.data.clip_start = 0.05
for o in overlay:
    bpy.data.objects.remove(o)
sc.render.resolution_y = int(args.size * 0.72)

# ---- reference boxes (1.8 m) by the fire and in Tent_B's doorway
box(1.2, -1.2, 0.4, 0.25, 1.8, RED)
tb = bpy.data.objects.get('Tent_B')
if tb:
    # Tent_B's door faces the fire: stand the box just inside the door opening on the fire axis
    d = Vector((tb.location.x, tb.location.y, 0))
    door = d - d.normalized() * 2.6
    box(door.x, door.y, 0.4, 0.25, 1.8, RED)

for i, e in enumerate(info['entrances']):
    u = Vector((e['x'], -e['z'], 0)).normalized()
    p = u * (R + 1.5)
    look((p.x, p.y, 1.7), (0, 0, 1.0), lens=20)
    shot(f'eye_{i}.png')

look((R * 0.9, -R * 1.2, R * 0.9), (0, 0, 0.5), lens=24)
shot('overview.png')

# Tent_B doorway close-up from the fire side at eye level
if tb:
    look((0.0, 0.0, 1.7), (door.x, door.y, 1.5), lens=22)
    shot('door_tent_b.png')
ta = bpy.data.objects.get('Tent_A')
if ta:
    d = Vector((ta.location.x, ta.location.y, 0))
    look(d * 0.45 + Vector((0, 0, 1.7)), d + Vector((0, 0, 0.6)), lens=22)
    shot('door_tent_a.png')

# ---- campfire close-up
for o in list(bpy.data.objects):
    o.hide_render = True
for o in fire_objs:
    o.hide_render = False
fb = box(1.2, 0.3, 0.25, 0.25, 1.8, RED)
fb.hide_render = False
look((2.2, -3.0, 1.6), (0.2, 0, 0.6), lens=35)
shot('campfire.png')

# Blender headless: normalise the CC0 loafbrr "Pistol" (OpenGameArt) into a fallback
# view-model GLB with the same conventions as pistol.glb:
#   glTF space: barrel -Z, up +Y, right +X, metres, root "Pistol" origin = grip centre.
#   Children: Frame, Slide, Barrel, Magazine, Trigger, Hammer (meshes) + Muzzle, Ejection, Grip.
# Usage: Blender -b --python tools/weapons_build_fallback.py -- <Pistol.gltf> <out.glb>
import bpy, sys, json, math
from mathutils import Vector, Matrix

argv = sys.argv[sys.argv.index("--") + 1:]
SRC, OUT = argv[0], argv[1]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=SRC)
bpy.context.view_layer.update()

objs = {o.name: o for o in bpy.data.objects}
# Spare loose magazine sitting beside the gun (unparented) -> drop.
spare = objs.get('Pistol_Magazine')
if spare and spare.parent is None:
    bpy.data.objects.remove(spare)

rename = {'Pistol_Frame': 'Frame', 'Pistol_Slide': 'Slide', 'Pistol_Slide4': 'SlideDetail',
          'Pistol_Barrel': 'Barrel', 'Pistol_Magazine.001': 'Magazine',
          'Pistol_Trigger': 'Trigger', 'Pistol_Hammer': 'Hammer'}
meshes = {}
for o in list(bpy.data.objects):
    if o.type != 'MESH':
        continue
    W = o.matrix_world.copy()
    o.parent = None
    o.matrix_world = W
    meshes[rename.get(o.name, o.name)] = o
bpy.context.view_layer.update()

# Source (Blender space after import): muzzle +X, up +Z. Target: muzzle +Y (-> glTF -Z).
R = Matrix.Rotation(math.pi / 2, 4, 'Z')
for name, o in meshes.items():
    W = o.matrix_world.copy()
    t, q, s = W.decompose()
    lin = R @ Matrix.LocRotScale(None, q, s)
    o.data.transform(lin)
    o.matrix_world = Matrix.Translation(R @ t)
    o.name = name
    o.data.name = name
bpy.context.view_layer.update()

# Merge the small slide detail mesh into the slide.
if 'SlideDetail' in meshes:
    bpy.ops.object.select_all(action='DESELECT')
    meshes['SlideDetail'].select_set(True)
    meshes['Slide'].select_set(True)
    bpy.context.view_layer.objects.active = meshes['Slide']
    bpy.ops.object.join()
    del meshes['SlideDetail']
    meshes['Slide'] = bpy.context.view_layer.objects.active
    meshes['Slide'].name = 'Slide'


def wbbox(o):
    ps = [o.matrix_world @ v.co for v in o.data.vertices]
    return (Vector([min(p[i] for p in ps) for i in range(3)]),
            Vector([max(p[i] for p in ps) for i in range(3)]), ps)


mmn, mmx, _ = wbbox(meshes['Magazine'])
grip = (mmn + mmx) / 2
# Recentre everything on the grip.
for o in meshes.values():
    o.location -= grip
bpy.context.view_layer.update()

# Magazine & slide pivots -> own bbox centre (pure translations, so pivot just helps tooling).
for n in ('Magazine', 'Slide'):
    o = meshes[n]
    mn, mx, _ = wbbox(o)
    c = (mn + mx) / 2
    o.data.transform(Matrix.Translation(-(c - o.location)))
    o.location = c
bpy.context.view_layer.update()

root = bpy.data.objects.new('Pistol', None)
bpy.context.collection.objects.link(root)
for o in meshes.values():
    o.parent = root
bpy.context.view_layer.update()

bmn, bmx, bps = wbbox(meshes['Barrel'])
tip = [p for p in bps if p.y > bmx.y - 0.0005]
muzzle = Vector((sum(p.x for p in tip) / len(tip), bmx.y, sum(p.z for p in tip) / len(tip)))
smn, smx, _ = wbbox(meshes['Slide'])
markers = {'Muzzle': muzzle, 'Grip': Vector(),
           'Ejection': Vector((smx.x * 0.5, bmn.y + 0.012, smx.z - 0.003))}
for n, p in markers.items():
    e = bpy.data.objects.new(n, None)
    bpy.context.collection.objects.link(e)
    e.location = p
    e.parent = root
bpy.context.view_layer.update()


def b2g(p):
    return [round(p.x, 5), round(p.z, 5), round(-p.y, 5)]


info = {'nodes': {}}
amn = Vector((1e9,) * 3); amx = Vector((-1e9,) * 3)
for n, o in meshes.items():
    mn, mx, _ = wbbox(o)
    amn = Vector([min(amn[i], mn[i]) for i in range(3)]); amx = Vector([max(amx[i], mx[i]) for i in range(3)])
    info['nodes'][n] = dict(origin=b2g(o.location), tris=sum(len(p.vertices) - 2 for p in o.data.polygons),
                            world_bbox_min=[min(a, b) for a, b in zip(b2g(mn), b2g(mx))],
                            world_bbox_max=[max(a, b) for a, b in zip(b2g(mn), b2g(mx))])
for n, p in markers.items():
    info['nodes'][n] = dict(origin=b2g(p))
info['overall_bbox_min'] = [min(a, b) for a, b in zip(b2g(amn), b2g(amx))]
info['overall_bbox_max'] = [max(a, b) for a, b in zip(b2g(amn), b2g(amx))]
bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', export_yup=True, export_animations=False)
json.dump(info, open(OUT + '.json', 'w'), indent=1)
print("BUILD_OK", json.dumps(info))

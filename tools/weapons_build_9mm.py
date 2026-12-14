# Blender headless: split the Sketchfab "9mm pistol" GLB into animatable parts and
# re-export a normalised view-model GLB.
#
# Usage:
#   Blender -b --python tools/weapons_build_9mm.py -- <in.glb> <out.glb> [render_dir]
#
# Output conventions (glTF space): barrel/fire direction -Z, up +Y, right +X,
# metres, root origin = centre of the grip. Children of root "Pistol":
#   Frame, Slide, Barrel, Magazine, Trigger, SlideStop (meshes; Glock-style, no hammer)
#   Muzzle, Ejection, Grip (empties)
import bpy, bmesh, sys, json, math
from mathutils import Vector, Matrix

argv = sys.argv[sys.argv.index("--") + 1:]
SRC, OUT = argv[0], argv[1]
RENDER_DIR = argv[2] if len(argv) > 2 else None

TARGET_LEN = 0.19  # metres, muzzle to rear of slide/frame

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=SRC)
src_objs = [o for o in bpy.data.objects if o.type == 'MESH']

# Bake world transforms into mesh data, detach from the Sketchfab node chain.
for o in src_objs:
    mw = o.matrix_world.copy()
    o.parent = None
    o.data.transform(mw)
    o.matrix_world = Matrix.Identity(4)
for o in list(bpy.data.objects):
    if o.type != 'MESH':
        bpy.data.objects.remove(o)

# Keep only the UV map the material uses (first); drop TEXCOORD_1..9 junk.
for o in src_objs:
    uvs = o.data.uv_layers
    while len(uvs) > 1:
        uvs.remove(uvs[-1])


def islands(me):
    """Connectivity islands with coincident vertices welded (seams ignored)."""
    parent = list(range(len(me.vertices)))

    def find(a):
        while parent[a] != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a

    key = {}
    for i, v in enumerate(me.vertices):
        k = (round(v.co.x, 4), round(v.co.y, 4), round(v.co.z, 4))
        if k in key:
            a, b = find(key[k]), find(i)
            if a != b:
                parent[b] = a
        else:
            key[k] = i
    for p in me.polygons:
        r0 = find(p.vertices[0])
        for v in p.vertices[1:]:
            r = find(v)
            if r != r0:
                parent[r] = r0
    groups = {}
    for p in me.polygons:
        groups.setdefault(find(p.vertices[0]), []).append(p.index)
    out = []
    for faces in groups.values():
        vids = {v for f in faces for v in me.polygons[f].vertices}
        cs = [me.vertices[v].co for v in vids]
        mn = Vector([min(c[i] for c in cs) for i in range(3)])
        mx = Vector([max(c[i] for c in cs) for i in range(3)])
        out.append((faces, mn, mx))
    return out


def classify(objname, mn, mx, nfaces):
    """Source space: muzzle -X, rear +X, up +Z, right +Y (Sketchfab units)."""
    sz = mx - mn
    mat1 = objname.endswith('9m1_0')
    if mat1 and sz.x > 2.0:
        return 'Frame'
    if mat1 and mn.z < -0.72 and mn.x > 0.3:
        return 'Magazine'                       # magazine body + top round
    if mx.z < -0.7:
        return 'Magazine'                       # base plate
    if mn.x < -1.2:
        return 'Barrel'
    if mn.z > 0.38 and sz.x > 2.0:
        return 'Slide'
    if mn.z > 0.75:
        return 'Slide'                          # front + rear sights
    if mn.y > 0.11 and mn.z > 0.65:
        return 'Slide'                          # extractor
    if mn.x > 0.89 and mn.z > 0.48 and mx.x < 1.035:
        return 'Slide'                          # striker / rear slide plate + firing-pin bits
                                                # (Glock-style: striker-fired, NO hammer)
    if -0.06 < mn.x < 0.0 and mx.z < 0.4 and sz.y < 0.1:
        return 'Trigger'                        # trigger shoe + safety blade
    if mn.y < -0.13 and mn.z > 0.40 and 0.3 < mn.x < 0.35:
        return 'SlideStop'
    return 'Frame'


report = {'islands': []}
parts = {}
for o in src_objs:
    isl = islands(o.data)
    cls_of_face = {}
    for faces, mn, mx in isl:
        c = classify(o.name, mn, mx, len(faces))
        report['islands'].append(dict(src=o.name, cls=c, faces=len(faces),
                                      min=[round(x, 3) for x in mn], max=[round(x, 3) for x in mx]))
        for f in faces:
            cls_of_face[f] = c
    for c in sorted(set(cls_of_face.values())):
        dup = o.copy()
        dup.data = o.data.copy()
        bpy.context.collection.objects.link(dup)
        bm = bmesh.new()
        bm.from_mesh(dup.data)
        bm.faces.ensure_lookup_table()
        kill = [f for f in bm.faces if cls_of_face[f.index] != c]
        bmesh.ops.delete(bm, geom=kill, context='FACES')
        loose = [v for v in bm.verts if not v.link_faces]
        bmesh.ops.delete(bm, geom=loose, context='VERTS')
        bm.to_mesh(dup.data)
        bm.free()
        parts.setdefault(c, []).append(dup)
    bpy.data.objects.remove(o)

# Join per class.
final = {}
for c, objs in parts.items():
    bpy.ops.object.select_all(action='DESELECT')
    for ob in objs:
        ob.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    if len(objs) > 1:
        bpy.ops.object.join()
    ob = bpy.context.view_layer.objects.active
    ob.name = c
    ob.data.name = c
    final[c] = ob


def bbox(ob):
    cs = [v.co for v in ob.data.vertices]
    mn = Vector([min(c[i] for c in cs) for i in range(3)])
    mx = Vector([max(c[i] for c in cs) for i in range(3)])
    return mn, mx


# ---- Normalise: source (muzzle -X, up +Z) -> Blender (muzzle +Y, up +Z) which the
# glTF exporter writes as muzzle -Z, up +Y.  Rotate -90deg about Z, scale, recentre.
allmn = Vector((1e9,) * 3); allmx = Vector((-1e9,) * 3)
for ob in final.values():
    mn, mx = bbox(ob)
    allmn = Vector([min(allmn[i], mn[i]) for i in range(3)])
    allmx = Vector([max(allmx[i], mx[i]) for i in range(3)])
src_len = allmx.x - allmn.x
S = TARGET_LEN / src_len

# Grip centre (source space): centre of the grip panels region.
gmn, gmx = None, None
for isl in report['islands']:
    pass
grip_src = Vector((0.68, 0.0, -0.12))
R = Matrix.Rotation(-math.pi / 2, 4, 'Z')
M = Matrix.Scale(S, 4) @ R @ Matrix.Translation(-grip_src)
for ob in final.values():
    ob.data.transform(M)


def to_out(p_src):
    return M @ Vector(p_src)


def set_origin(ob, pivot):
    ob.data.transform(Matrix.Translation(-pivot))
    ob.location = pivot


# Pivots (computed in source space, mapped).
pivots = {}
for c, ob in final.items():
    mn, mx = bbox(ob)
    pivots[c] = (mn + mx) / 2
# Trigger rotates around its pin (source island x .067-.096, z .160-.189).
pivots['Trigger'] = to_out((0.0815, 0.0, 0.1745))
# Hammer pivots at its lower front corner (pin inside frame).
if 'Hammer' in final:
    mn, mx = bbox(final['Hammer'])
    # in output space: rear is -Y (Blender), up +Z. Base of hammer, front-most.
    pivots['Hammer'] = Vector(((mn.x + mx.x) / 2, mx.y, mn.z))
for c, ob in final.items():
    set_origin(ob, pivots[c].copy())

# Root.
root = bpy.data.objects.new('Pistol', None)
bpy.context.collection.objects.link(root)
for ob in final.values():
    ob.parent = root
bpy.context.view_layer.update()

# Markers.
bmn, bmx = bbox(final['Barrel'])
bm_world = [final['Barrel'].matrix_world @ v.co for v in final['Barrel'].data.vertices]
ymax = max(v.y for v in bm_world)
tip = [v for v in bm_world if v.y > ymax - 0.0005]
# bore centre: midpoint of the tip ring
tipc = Vector((sum(v.x for v in tip) / len(tip), ymax, sum(v.z for v in tip) / len(tip)))
markers = {
    'Muzzle': tipc,
    'Grip': Vector((0, 0, 0)),
}
# Ejection port: right side (+X) of slide, above the barrel chamber hood.
barrel_world_rear = min(v.y for v in bm_world)
sl = [final['Slide'].matrix_world @ v.co for v in final['Slide'].data.vertices]
slide_top = max(v.z for v in sl)
slide_right = max(v.x for v in sl)
markers['Ejection'] = Vector((slide_right * 0.5, barrel_world_rear + 0.012, slide_top - 0.004))
for name, p in markers.items():
    e = bpy.data.objects.new(name, None)
    e.empty_display_type = 'ARROWS'
    e.empty_display_size = 0.01
    bpy.context.collection.objects.link(e)
    e.location = p
    e.parent = root
bpy.context.view_layer.update()

# Magazine drop axis = principal axis of the magazine (direction base->top).
mag = final['Magazine']
pts = [mag.matrix_world @ v.co for v in mag.data.vertices]
cen = sum(pts, Vector()) / len(pts)
cov = [[sum((p[i] - cen[i]) * (p[j] - cen[j]) for p in pts) for j in range(3)] for i in range(3)]
v = Vector((0, 0.3, 1)).normalized()
for _ in range(50):
    v = Vector([sum(cov[i][j] * v[j] for j in range(3)) for i in range(3)]).normalized()
if v.z > 0:
    v = -v  # point downwards (drop direction)


def b2g(p):  # Blender Z-up -> glTF Y-up
    return [round(p.x, 5), round(p.z, 5), round(-p.y, 5)]


info = {'scale_factor': S, 'source_length_units': src_len}
info['nodes'] = {}
for c, ob in list(final.items()):
    mn, mx = bbox(ob)
    info['nodes'][c] = dict(origin=b2g(ob.location), tris=sum(len(p.vertices) - 2 for p in ob.data.polygons),
                            local_bbox_min=[min(a, b) for a, b in zip(b2g(mn), b2g(mx))],
                            local_bbox_max=[max(a, b) for a, b in zip(b2g(mn), b2g(mx))])
for n, p in markers.items():
    info['nodes'][n] = dict(origin=b2g(p))
info['magazine_drop_dir'] = b2g(v)
w = [o for o in final.values()]
amn = Vector((1e9,) * 3); amx = Vector((-1e9,) * 3)
for ob in w:
    for vv in ob.data.vertices:
        p = ob.matrix_world @ vv.co
        amn = Vector([min(amn[i], p[i]) for i in range(3)]); amx = Vector([max(amx[i], p[i]) for i in range(3)])
info['overall_bbox_min'] = [min(a, b) for a, b in zip(b2g(amn), b2g(amx))]
info['overall_bbox_max'] = [max(a, b) for a, b in zip(b2g(amn), b2g(amx))]
slmn, slmx = bbox(final['Slide'])
info['slide_length_m'] = round(slmx.y - slmn.y, 4)
info['islands'] = report['islands']

bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', use_selection=False,
                          export_yup=True, export_apply=False, export_animations=False,
                          export_texcoords=True, export_normals=True, export_tangents=False)
json.dump(info, open(OUT + '.json', 'w'), indent=1)
print("BUILD_OK", json.dumps({k: info[k] for k in ('scale_factor', 'magazine_drop_dir', 'overall_bbox_min', 'overall_bbox_max', 'slide_length_m')}))
for c, d in info['nodes'].items():
    print("NODE", c, json.dumps(d))

if RENDER_DIR:
    import os
    os.makedirs(RENDER_DIR, exist_ok=True)
    sc = bpy.context.scene
    sc.render.engine = 'BLENDER_WORKBENCH'
    sc.display.shading.color_type = 'OBJECT'
    sc.render.resolution_x = 1200; sc.render.resolution_y = 800
    cols = {'Frame': (0.5, 0.5, 0.5, 1), 'Slide': (0.2, 0.4, 1, 1), 'Barrel': (1, 0.6, 0, 1),
            'Magazine': (0.1, 0.9, 0.2, 1), 'Trigger': (1, 0.1, 0.1, 1), 'Hammer': (1, 0, 1, 1),
            'SlideStop': (1, 1, 0, 1)}
    for c, ob in final.items():
        ob.color = cols.get(c, (1, 1, 1, 1))
    cam_d = bpy.data.cameras.new('cam'); cam_d.type = 'ORTHO'; cam_d.ortho_scale = 0.26
    cam = bpy.data.objects.new('cam', cam_d); bpy.context.collection.objects.link(cam)
    sc.camera = cam
    centre = (amn + amx) / 2

    def shot(name, loc, look_up=Vector((0, 0, 1))):
        cam.location = centre + loc
        d = (centre - cam.location)
        cam.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()
        sc.render.filepath = os.path.join(RENDER_DIR, name + '.png')
        bpy.ops.render.render(write_still=True)

    shot('right', Vector((0.5, 0, 0)))
    shot('left', Vector((-0.5, 0, 0)))
    shot('top', Vector((0, 0, 0.5)))
    shot('rear3q', Vector((0.3, -0.4, 0.25)))
    # exploded: slide back 25mm, magazine dropped 60mm, trigger 20deg, hammer 40deg
    final['Slide'].location.y -= 0.025
    final['Barrel'].location.y -= 0.004
    final['Magazine'].location += v * 0.06
    final['Trigger'].rotation_euler.x += math.radians(-20)
    if 'Hammer' in final:
        final['Hammer'].rotation_euler.x += math.radians(-45)
    shot('right_exploded', Vector((0.5, 0, 0)))

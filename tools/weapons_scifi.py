# Blender headless: clean up the Sketchfab "Sci-fi pistol" (Russian part names) into an
# animatable FPS view-model GLB.
#
# Usage:
#   Blender -b --python tools/weapons_scifi.py -- <in.glb> <out_raw.glb> <build_dir>
#   then: gltf-transform webp <out_raw.glb> public/models/weapons/scifi_pistol.glb
#
# Source (after Blender import, Sketchfab root scale already applied): metres, muzzle +X,
# up +Z, gun's right side = -Y. Length ~0.212 m, frame width 0.032 m -> kept at scale 1.0.
#
# Output conventions (glTF): muzzle -Z, up +Y, right +X, metres, root origin = grip centre.
# Root "Pistol" children:
#   Frame, Slide(+ Sight_1..5, Button_3, PortWalls), Barrel, Chamber, Trigger,
#   Magazine, Button_1, Button_2, Rocket_1, Rocket_2, Muzzle/Ejection/Grip (empties)
import bpy, sys, json, math, os
import numpy as np
from mathutils import Vector, Matrix
from mathutils.bvhtree import BVHTree

argv = sys.argv[sys.argv.index("--") + 1:]
SRC, OUT, BUILD = argv[0], argv[1], argv[2]
os.makedirs(BUILD, exist_ok=True)

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=SRC)
bpy.context.view_layer.update()

# ---- part map: source mesh-object prefix -> (new name, parent, what it is)
PARTS = {
    'lozha_low.004':     ('Frame',       None,    'frame / lower receiver incl. grip, trigger guard, front rocket tubes'),
    'zatvor_low.004':    ('Slide',       None,    'slide (upper), moves along -Z/+Z'),
    'stvol_low.004':     ('Barrel',      None,    'barrel tube, front visible below slide nose; static'),
    'patronnik_low.004': ('Chamber',     None,    'chamber block visible through slide top port; static'),
    'kurok_low.004':     ('Trigger',     None,    'trigger (kurok); no exposed hammer on this model'),
    'Magazin_low.005':   ('Magazine',    None,    'seated magazine (only baseplate visible below grip), empty: no rounds modelled inside'),
    'knopka1_low.004':   ('Button_1',    None,    'small red square button on frame (above trigger guard)'),
    'knopka2_low.004':   ('Button_2',    None,    'three round gold buttons on frame front (both sides)'),
    'knopka3_low.004':   ('Button_3',    'Slide', 'light-green bar on slide side (rides with slide)'),
    'stenka_low.004':    ('PortWalls',   'Slide', 'inner side walls of the top ejection port (rides with slide)'),
    'picel1_low.004':    ('Sight_1',     'Slide', 'rear sight body'),
    'picel2_low.004':    ('Sight_2',     'Slide', 'sight rail bar'),
    'picel3_low.004':    ('Sight_3',     'Slide', 'sight post base'),
    'picel4_low.004':    ('Sight_4',     'Slide', 'tall antenna sight post with ball'),
    'picel5_low.004':    ('Sight_5',     'Slide', 'holo-sight glass pane between the antenna posts (alpha-blended)'),
    'raketa_low.006':    ('Rocket_1',    None,    'upper mini-rocket in frame tube (tip pokes out of frame front)'),
    'raketa_low.007':    ('Rocket_2',    None,    'lower mini-rocket in frame tube'),
}
DROP = {
    'Magazin_low.004': 'second magazine, exploded-view display copy standing 0.11 m behind the gun',
    'patron_low.005':  'stack of 6 cartridges inside that display magazine (3996 tris)',
    'patron_low.004':  'loose display cartridge in front of the muzzle',
    'raketa_low.005':  'loose full-size display rocket in front of the muzzle',
}

objs = {}
dropped = {}
for o in list(bpy.data.objects):
    if o.type != 'MESH':
        continue
    key = next((k for k in list(PARTS) + list(DROP) if o.name.startswith(k)), None)
    if key is None:
        raise SystemExit('unmapped mesh ' + o.name)
    tris = sum(len(p.vertices) - 2 for p in o.data.polygons)
    if key in DROP:
        dropped[key] = dict(reason=DROP[key], tris=tris)
        bpy.data.objects.remove(o)
        continue
    mw = o.matrix_world.copy()
    o.parent = None
    o.data.transform(mw)
    o.matrix_world = Matrix.Identity(4)
    objs[key] = o
for o in list(bpy.data.objects):
    if o.type != 'MESH':
        bpy.data.objects.remove(o)   # Sketchfab node chain + 4 "Spot" light nodes
for o in objs.values():
    uvs = o.data.uv_layers
    while len(uvs) > 1:
        uvs.remove(uvs[-1])

# ---- materials: "Pistol" was alphaMode BLEND for the whole gun. Only the slide window
# uses texture alpha (measured: only picel5 = holo-sight glass samples alpha < 1).
# Make Pistol OPAQUE and give the glass its own BLEND material.
pm = bpy.data.materials['Pistol']
glass = pm.copy(); glass.name = 'PistolGlass'
bsdf = next(n for n in pm.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
for l in list(bsdf.inputs['Alpha'].links):
    pm.node_tree.links.remove(l)
bsdf.inputs['Alpha'].default_value = 1.0
pm.surface_render_method = 'DITHERED'
glass.surface_render_method = 'BLENDED'
objs['picel5_low.004'].data.materials[0] = glass
mm = bpy.data.materials['Magazin']
mm.surface_render_method = 'DITHERED'

# alpha diagnostic: min base-colour alpha sampled at each Pistol-material object's UVs
img = next(n.image for n in glass.node_tree.nodes if n.type == 'TEX_IMAGE' and n.outputs['Alpha'].links)
W, H = img.size
A = np.array(img.pixels[:]).reshape(H, W, 4)[:, :, 3]
alpha_diag = {}
for k, o in objs.items():
    if o.data.materials[0].name not in ('Pistol', 'PistolGlass'):
        continue
    uv = np.array([d.uv[:] for d in o.data.uv_layers[0].data])
    if not len(uv):
        continue
    px = np.clip((uv[:, 0] % 1) * W, 0, W - 1).astype(int)
    py = np.clip((uv[:, 1] % 1) * H, 0, H - 1).astype(int)
    alpha_diag[PARTS[k][0]] = round(float(A[py, px].min()), 3)


def pts_of(o):
    return np.array([o.matrix_world @ v.co for v in o.data.vertices])


# ---- grip measurement (source space) by ray casting frame+magazine at y=0
def bvh_of(keys):
    verts, polys, off = [], [], 0
    for k in keys:
        o = objs[k]
        verts += [o.matrix_world @ v.co for v in o.data.vertices]
        polys += [[i + off for i in p.vertices] for p in o.data.polygons]
        off += len(o.data.vertices)
    return BVHTree.FromPolygons(verts, polys)


gbvh = bvh_of(['lozha_low.004', 'Magazin_low.005'])
slabs = []
for z in np.arange(0.030, 0.0901, 0.005):
    r = gbvh.ray_cast(Vector((-0.2, 0, z)), Vector((1, 0, 0)))
    f = gbvh.ray_cast(Vector((0.025, 0, z)), Vector((-1, 0, 0)))  # below the trigger guard
    if r[0] is None or f[0] is None:
        continue
    rear, front = r[0].x, f[0].x
    mid = (rear + front) / 2
    wl = gbvh.ray_cast(Vector((mid, -0.1, z)), Vector((0, 1, 0)))
    wr = gbvh.ray_cast(Vector((mid, 0.1, z)), Vector((0, -1, 0)))
    width = (wr[0].y - wl[0].y) if wl[0] and wr[0] else None
    slabs.append(dict(z=round(float(z), 4), rear=round(rear, 4), front=round(front, 4),
                      depth=round(front - rear, 4), mid=round(mid, 4), width=round(width, 4) if width else None))
print("SLABS", json.dumps(slabs))
# rake: least-squares line through mid points, x = a*z + b
zs = np.array([s['z'] for s in slabs]); ms = np.array([s['mid'] for s in slabs])
a, b = np.polyfit(zs, ms, 1)
rake_deg = math.degrees(math.atan(a))   # positive: grip top is further forward than bottom
zc = float((zs.min() + zs.max()) / 2)
grip_src = Vector((a * zc + b, 0.0, zc))

# ---- normalise: rotate +90deg about Z (muzzle +X -> +Y), recentre on grip; scale 1.0
S = 1.0
R = Matrix.Rotation(math.pi / 2, 4, 'Z')
M = Matrix.Scale(S, 4) @ R @ Matrix.Translation(-grip_src)
for o in objs.values():
    o.data.transform(M)


def bbox_local(o):
    cs = np.array([v.co[:] for v in o.data.vertices])
    return Vector(cs.min(0)), Vector(cs.max(0))


def set_origin(o, pivot):
    o.data.transform(Matrix.Translation(-pivot))
    o.location = pivot


final = {}
for k, o in objs.items():
    name = PARTS[k][0]
    o.name = name; o.data.name = name
    final[name] = o
    mn, mx = bbox_local(o)
    piv = (mn + mx) / 2
    if name == 'Trigger':
        # pivot pin: top of the trigger shoe. Use the centroid of the top 5 mm of verts,
        # 3.5 mm below the top surface, on the centre plane.
        P = np.array([v.co[:] for v in o.data.vertices])
        top = P[P[:, 2] > mx.z - 0.005]
        piv = Vector((0.0, float(top[:, 1].mean()), mx.z - 0.0035))
    set_origin(o, piv)

root = bpy.data.objects.new('Pistol', None)
bpy.context.collection.objects.link(root)
for k, o in objs.items():
    par = PARTS[k][1]
    if par:
        pivot = o.location.copy()          # world pivot (no parent yet)
        o.parent = final[par]
        o.matrix_parent_inverse = Matrix.Identity(4)
        o.location = pivot - final[par].location
    else:
        o.parent = root
bpy.context.view_layer.update()


def wpts(name):
    o = final[name]
    return np.array([o.matrix_world @ v.co for v in o.data.vertices])


# ---- markers
B = wpts('Barrel')
ymax = B[:, 1].max()
tip = B[B[:, 1] > ymax - 0.0008]
muzzle = Vector(((tip[:, 0].min() + tip[:, 0].max()) / 2, ymax, (tip[:, 2].min() + tip[:, 2].max()) / 2))
C = wpts('Chamber'); SL = wpts('Slide')
ejection = Vector((0.0, float((C[:, 1].min() + C[:, 1].max()) / 2), float(C[:, 2].max())))
markers = {'Muzzle': muzzle, 'Ejection': ejection, 'Grip': Vector((0, 0, 0))}
for n, p in markers.items():
    e = bpy.data.objects.new(n, None)
    e.empty_display_type = 'ARROWS'; e.empty_display_size = 0.01
    bpy.context.collection.objects.link(e)
    e.location = p; e.parent = root
bpy.context.view_layer.update()

# ---- magazine drop axis = principal axis of magazine, pointing down
MG = wpts('Magazine')
cen = MG.mean(0)
w_, V_ = np.linalg.eigh(np.cov((MG - cen).T))
v = Vector(V_[:, -1])
if v.z > 0:
    v = -v


def b2g(p):  # Blender Z-up -> glTF Y-up
    return [round(float(p[0]), 5), round(float(p[2]), 5), round(float(-p[1]), 5)]


def b2g_box(mn, mx):
    a_, b_ = b2g(mn), b2g(mx)
    return [min(x, y) for x, y in zip(a_, b_)], [max(x, y) for x, y in zip(a_, b_)]


info = dict(source=os.path.basename(SRC), scale_factor=S,
            conventions='glTF: muzzle -Z, up +Y, right +X, metres, Pistol origin = grip centre',
            dropped=dropped, alpha_min_at_uvs=alpha_diag, nodes={})
for k, o in objs.items():
    mn, mx = bbox_local(o)
    lmn, lmx = b2g_box(mn, mx)
    info['nodes'][o.name] = dict(parent=o.parent.name, what=PARTS[k][2], source=k,
                                 origin_world=b2g(o.matrix_world.translation), translation_local=b2g(o.location),
                                 tris=sum(len(p.vertices) - 2 for p in o.data.polygons),
                                 local_bbox_min=lmn, local_bbox_max=lmx, material=o.data.materials[0].name)
for n, p in markers.items():
    info['nodes'][n] = dict(parent='Pistol', what='marker (empty)', origin_world=b2g(p))
info['total_tris'] = sum(d.get('tris', 0) for d in info['nodes'].values())
allp = np.vstack([wpts(n) for n in final])
info['overall_bbox_min'], info['overall_bbox_max'] = b2g_box(allp.min(0), allp.max(0))
info['overall_length_m'] = round(float(allp[:, 1].max() - allp[:, 1].min()), 4)
info['magazine_drop_dir'] = [round(x, 4) for x in b2g(v)]
info['magazine_axis_angle_from_vertical_deg'] = round(math.degrees(math.acos(abs(v.z))), 2)
info['grip'] = dict(
    centre_src=[round(x, 4) for x in grip_src],
    rake_deg_from_vertical=round(rake_deg, 2),
    slabs_src=slabs,
    width_x_m=round(float(np.median([s['width'] for s in slabs if s['width']])), 4),
    depth_z_horizontal_m_median=round(float(np.median([s['depth'] for s in slabs])), 4),
    depth_perp_to_grip_axis_m=round(float(np.median([s['depth'] for s in slabs])) * math.cos(math.radians(rake_deg)), 4),
    height_m=round(float(zs.max() - zs.min()), 4),
)
info['slide'] = dict(axis_gltf=[0, 0, 1], note='slide recoils toward +Z (rearward)',
                     length_m=round(float(SL[:, 1].max() - SL[:, 1].min()), 4))
print("INFO", json.dumps({k: info[k] for k in ('overall_length_m', 'magazine_drop_dir', 'grip', 'slide', 'total_tris', 'alpha_min_at_uvs')}))

bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', use_selection=False,
                          export_yup=True, export_apply=False, export_animations=False,
                          export_texcoords=True, export_normals=True, export_tangents=False,
                          export_lights=False, export_cameras=False)
json.dump(info, open(os.path.join(BUILD, 'build_report.json'), 'w'), indent=1)
for n, d in info['nodes'].items():
    print("NODE", n, json.dumps(d))

# ---- diagnostic renders (flat colours): right side, 3/4, exploded
sc = bpy.context.scene
sc.render.engine = 'BLENDER_WORKBENCH'
sc.display.shading.color_type = 'OBJECT'
sc.render.resolution_x, sc.render.resolution_y = 1200, 900
cols = {'Frame': (0.5, 0.5, 0.5, 1), 'Slide': (0.2, 0.4, 1, 1), 'Barrel': (1, 0.6, 0, 1), 'Chamber': (1, 1, 0, 1),
        'Magazine': (0.1, 0.9, 0.2, 1), 'Trigger': (1, 0.1, 0.1, 1)}
for n, o in final.items():
    o.color = cols.get(n, (0.6, 0.3, 1, 1) if o.parent and o.parent.name == 'Slide' else (1, 0.5, 0.8, 1))
# marker spheres for visualisation only (not exported: export already done)
for n, p in markers.items():
    bpy.ops.mesh.primitive_uv_sphere_add(radius=0.003, location=p)
    bpy.context.active_object.color = (1, 0, 0, 1) if n == 'Muzzle' else (0, 1, 1, 1)
cd = bpy.data.cameras.new('cam'); cd.type = 'ORTHO'; cd.ortho_scale = 0.32
cam = bpy.data.objects.new('cam', cd); bpy.context.collection.objects.link(cam); sc.camera = cam
centre = Vector(((allp[:, 0].min() + allp[:, 0].max()) / 2, (allp[:, 1].min() + allp[:, 1].max()) / 2,
                 (allp[:, 2].min() + allp[:, 2].max()) / 2))


def shot(name, d):
    cam.location = centre + d
    cam.rotation_euler = (centre - cam.location).to_track_quat('-Z', 'Y').to_euler()
    sc.render.filepath = os.path.join(BUILD, name + '.png')
    bpy.ops.render.render(write_still=True)


shot('parts_right', Vector((0.5, 0, 0)))
shot('parts_3q', Vector((0.35, 0.35, 0.2)))
TRAVEL = float(argv[3]) if len(argv) > 3 else 0.025
final['Slide'].location.y -= TRAVEL
final['Magazine'].location += v * 0.10
t = final['Trigger']   # glTF importer leaves objects in QUATERNION mode
t.rotation_mode = 'XYZ'
t.rotation_euler = (math.radians(-20), 0, 0)   # trigger pull: blade bottom moves rearward
shot('parts_right_exploded', Vector((0.5, 0, 0)))
shot('parts_3q_exploded', Vector((0.35, 0.35, 0.2)))

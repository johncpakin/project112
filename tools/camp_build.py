"""Build the survivor camp from the two Sketchfab sources.

  Blender -b --factory-startup --python tools/camp_build.py -- \
      --props assets/raw/camp/camp_props.glb --fire assets/raw/camp/camp_fire.glb \
      --out public/models/camp

Writes camp.glb, campfire.glb and camp.json into --out.

camp_props.glb is an arranged scene of TWO furnished tents side by side (an A-frame plank tent and
a green canvas tent). It already uses metres at real scale, so it is not rescaled. This script:
  * drops the bed "webbing" meshes: five flat sheets of about 127k tris each under the bed cloth
  * splits the shared Crates / Chests / Tent poles meshes into single props by loose parts
  * decimates each prop to its own triangle budget (cloth loses the most, hard props keep detail);
    cloth goes through meshoptimizer (npx @gltf-transform/cli simplify), hard props through
    Blender's collapse decimate
  * joins each prop into one node with an English name, origin at the bottom centre of its bounds
  * places tents A and B and a linked copy of B (Tent_C) in an arc facing a clear fire spot at the
    origin, then adds a few outdoor crates, a chest and a table in the gaps between the tents
  * drops metal/rough maps and the specular/transmission extensions, shrinks textures to 1024
    (tents) or 512 (small props) and writes them as WebP
Blender is Z-up. The exporter writes +Y up, so a Blender point (x, y, z) is glTF (x, z, -y).
camp.json uses glTF/three coordinates.
"""
import bpy, sys, os, json, math, argparse, subprocess, tempfile
from mathutils import Vector, Matrix

argv = sys.argv[sys.argv.index('--') + 1:]
ap = argparse.ArgumentParser()
ap.add_argument('--props', required=True)
ap.add_argument('--fire', required=True)
ap.add_argument('--out', required=True)
ap.add_argument('--webp-quality', type=int, default=82)
args = ap.parse_args(argv)
OUT = os.path.abspath(args.out)
os.makedirs(OUT, exist_ok=True)
TMP = tempfile.mkdtemp(prefix='camp_build_')

# ---------------------------------------------------------------- helpers

def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def import_flat(path):
    """Import a GLB and bake every mesh into world space. Empties are deleted."""
    bpy.ops.import_scene.gltf(filepath=os.path.abspath(path))
    meshes = [o for o in bpy.data.objects if o.type == 'MESH']
    for o in meshes:
        mw = o.matrix_world.copy()
        o.parent = None
        o.data.transform(mw)
        o.matrix_world = Matrix.Identity(4)
    for o in list(bpy.data.objects):
        if o.type != 'MESH':
            bpy.data.objects.remove(o)
    return {o.name: o for o in meshes}


def tris(o):
    return sum(len(p.vertices) - 2 for p in o.data.polygons)


def select_only(objs, active=None):
    for o in bpy.data.objects:
        o.select_set(False)
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = active or objs[0]


def separate_loose(o):
    select_only([o])
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.mesh.separate(type='LOOSE')
    bpy.ops.object.mode_set(mode='OBJECT')
    return [x for x in bpy.context.selected_objects]


def world_bounds(objs):
    lo = Vector((1e9,) * 3); hi = Vector((-1e9,) * 3)
    for o in objs:
        mw = o.matrix_world
        for v in o.data.vertices:
            p = mw @ v.co
            for i in range(3):
                lo[i] = min(lo[i], p[i]); hi[i] = max(hi[i], p[i])
    return lo, hi


def cluster(parts, tol=0.03):
    """Union-find loose parts whose bounding boxes touch, so a crate made of boards stays one crate."""
    bb = [world_bounds([p]) for p in parts]
    par = list(range(len(parts)))

    def f(i):
        while par[i] != i:
            par[i] = par[par[i]]; i = par[i]
        return i
    for i in range(len(parts)):
        for j in range(i + 1, len(parts)):
            a, b = bb[i], bb[j]
            if all(a[0][k] - tol <= b[1][k] and b[0][k] - tol <= a[1][k] for k in range(3)):
                par[f(i)] = f(j)
    groups = {}
    for i, p in enumerate(parts):
        groups.setdefault(f(i), []).append(p)
    return list(groups.values())


def join(objs, name):
    if len(objs) > 1:
        select_only(objs)
        bpy.ops.object.join()
    o = bpy.context.view_layer.objects.active if len(objs) > 1 else objs[0]
    o.name = name; o.data.name = name
    return o


def simplify_meshopt(o, target, error=0.02):
    """Cloth: Blender's collapse decimate tears the layered folds, so round-trip the mesh through
    meshoptimizer (gltf-transform simplify). Cloth meshes here have a single UV set and material."""
    n = tris(o)
    if n <= target:
        return
    a = os.path.join(TMP, o.name + '_in.glb'); b = os.path.join(TMP, o.name + '_out.glb')
    mats = list(o.data.materials)
    select_only([o])
    bpy.ops.export_scene.gltf(filepath=a, export_format='GLB', use_selection=True,
                              export_materials='NONE', export_animations=False, export_extras=False)
    subprocess.run(['npx', '-y', '@gltf-transform/cli', 'simplify', a, b,
                    '--ratio', f'{target / n:.5f}', '--error', str(error)],
                   check=True, stdout=subprocess.DEVNULL, cwd=TMP)
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=b)
    new = [x for x in set(bpy.data.objects) - before if x.type == 'MESH'][0]
    me = new.data
    me.transform(new.matrix_world)
    for x in set(bpy.data.objects) - before:
        bpy.data.objects.remove(x)
    me.materials.clear()
    for m in mats:
        me.materials.append(m)
    old = o.data; o.data = me; bpy.data.meshes.remove(old)
    print('SIMPLIFY', o.name, n, '->', tris(o))


def decimate(o, target, sharp_deg=40):
    n = tris(o)
    if n <= target:
        return
    with bpy.context.temp_override(object=o, active_object=o, selected_objects=[o]):
        bpy.ops.mesh.customdata_custom_splitnormals_clear()
    m = o.modifiers.new('dec', 'DECIMATE')
    m.decimate_type = 'COLLAPSE'
    m.ratio = target / n
    m.use_collapse_triangulate = True
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(o.evaluated_get(dg))
    o.modifiers.remove(m)
    old = o.data; o.data = me; bpy.data.meshes.remove(old)
    me.shade_smooth()
    if sharp_deg < 180:  # cloth stays fully smooth; hard props keep crisp edges
        me.set_sharp_from_angle(angle=math.radians(sharp_deg))


def origin_bottom_centre(o):
    lo, hi = world_bounds([o])
    c = Vector(((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, lo.z))
    o.data.transform(Matrix.Translation(-c))
    o.matrix_world = Matrix.Translation(c) @ o.matrix_world
    return o


def simplify_materials(small_size, big_size, big_mats, metal=()):
    """Base colour + normal only; plain PBR factors; textures scaled down."""
    img_size = {}
    for mat in bpy.data.materials:
        if not mat.use_nodes:
            continue
        nt = mat.node_tree
        bsdf = next((n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED'), None)
        if not bsdf:
            continue
        for key in ('Metallic', 'Roughness', 'Specular IOR Level', 'Specular Tint', 'Transmission Weight'):
            for l in list(bsdf.inputs[key].links):
                nt.links.remove(l)
        bsdf.inputs['Metallic'].default_value = 0.35 if mat.name in metal else 0.0
        bsdf.inputs['Roughness'].default_value = 0.55 if mat.name in metal else 0.85
        bsdf.inputs['Specular IOR Level'].default_value = 0.5
        bsdf.inputs['Specular Tint'].default_value = (1, 1, 1, 1)
        bsdf.inputs['Transmission Weight'].default_value = 0.0
        changed = True
        while changed:  # drop now-dangling MR/specular image, separate and UV nodes
            changed = False
            for n in list(nt.nodes):
                if n.type != 'OUTPUT_MATERIAL' and n.outputs and not any(l for out in n.outputs for l in out.links):
                    nt.nodes.remove(n); changed = True
        for n in nt.nodes:
            if n.type == 'TEX_IMAGE' and n.image:
                size = big_size if mat.name in big_mats else small_size
                img = n.image
                if img not in img_size:  # name images after material + slot so the GLB is readable
                    slot = 'normal' if any(l.to_node.type == 'NORMAL_MAP' for l in n.outputs[0].links) else 'color'
                    img.name = f'{mat.name}_{slot}'
                img_size[img] = max(img_size.get(img, 0), size)
    for img, s in img_size.items():
        w, h = img.size
        if max(w, h) > s:
            k = s / max(w, h)
            img.scale(max(1, round(w * k)), max(1, round(h * k)))
    for img in list(bpy.data.images):
        if img.users == 0:
            bpy.data.images.remove(img)


def prune_uvs(objs):
    """Keep only UV layers a material still samples (first layer + explicit UV Map nodes)."""
    for me in {o.data for o in objs}:
        keep = {me.uv_layers[0].name} if me.uv_layers else set()
        for m in me.materials:
            if m and m.node_tree:
                keep |= {n.uv_map for n in m.node_tree.nodes if n.type == 'UVMAP'}
                keep |= {n.uv_map for n in m.node_tree.nodes if n.type == 'NORMAL_MAP' and n.uv_map}
        for uv in [u for u in me.uv_layers if u.name not in keep]:
            me.uv_layers.remove(uv)


def export(path, objs):
    prune_uvs(objs)
    select_only(objs)
    bpy.ops.export_scene.gltf(
        filepath=path, export_format='GLB', use_selection=True, export_apply=True,
        export_yup=True, export_lights=False, export_cameras=False, export_extras=False,
        export_image_format='WEBP', export_image_quality=args.webp_quality,
        export_draco_mesh_compression_enable=False, export_tangents=False,
        export_animations=False, export_morph=False, export_skins=False,
        export_attributes=False, export_unused_images=False)


def to_gltf(p):  # Blender (x, y, z) -> glTF (x, z, -y)
    return [round(p[0], 3), round(p[2], 3), round(-p[1], 3)]


# ---------------------------------------------------------------- camp

reset()
src = import_flat(args.props)
src_tris = sum(tris(o) for o in src.values())

# five flat ~127k-tri sheets of bed webbing; the bed cloth covers them
for n in ('Object_25', 'Object_26', 'Object_28', 'Object_29', 'Object_30'):
    bpy.data.objects.remove(src[n])

# the two door-curtain materials are near-identical; share one texture set
doors1 = bpy.data.materials['Tent_doors_1']
src['Object_38'].data.materials[0] = doors1

# triangle budgets per source mesh (source count in comments)
BUDGET = {
    'Object_4': 6000,    # A-frame planks/frame 10956
    'Object_7': 6000,    # A-frame canvas 34844
    'Object_42': 11000,  # green tent canvas 103200
    'Object_34': 2600,   # front curtains 27648
    'Object_38': 2600,   # middle curtains 27648
    'Object_23': 1200,   # mattress 118560
    'Object_17': 1400,   # blanket 3 11152
    'Object_19': 700, 'Object_21': 700,  # cushions 5808
    'Object_27': 2500,   # bed frame tubes 124600
    'Object_44': 700,    # bed cloth 16632
    'Object_46': 1400,   # blanket 2 10600
    'Object_48': 500,    # pillow 15984
    'Object_40': 2200,   # table 4132
}
HARD = {'Object_4', 'Object_27', 'Object_40'}
for n, t in BUDGET.items():
    if n in HARD:
        decimate(src[n], t, 40)
    else:
        simplify_meshopt(src[n], t)

# split shared meshes into single props
crates = cluster(separate_loose(src['Object_50']))
chests = cluster(separate_loose(src['Object_32']))
poles = separate_loose(src['Object_52'])


def cx(objs):
    lo, hi = world_bounds(objs)
    return (lo + hi) / 2


# tent A sits around x=-6.7, tent B around x=0 in the source
A_X = -3.4
pA = [p for p in poles if cx([p]).x < A_X]
pB = [p for p in poles if cx([p]).x >= A_X]

tentA = join([src[n] for n in ('Object_4', 'Object_5', 'Object_7', 'Object_9', 'Object_13', 'Object_15')] + pA, 'Tent_A')
tentB = join([src[n] for n in ('Object_42', 'Object_36', 'Object_34', 'Object_38')] + pB, 'Tent_B')

propsA, propsB = [], []
propsA.append(join([src['Object_11']], 'Rug_1'))
propsA.append(join([src['Object_23'], src['Object_17']], 'Mattress_1'))
propsA.append(join([src['Object_19']], 'Cushion_1'))
propsA.append(join([src['Object_21']], 'Cushion_2'))
propsB.append(join([src[n] for n in ('Object_27', 'Object_44', 'Object_46', 'Object_48')], 'Bed_1'))
propsB.append(join([src['Object_40']], 'Table_1'))
crate_objs = []
for g in sorted(crates, key=lambda g: (cx(g).x, cx(g).y)):
    crate_objs.append(join(g, 'Crate_tmp'))
chest_objs = [join(g, 'Chest_tmp') for g in sorted(chests, key=lambda g: cx(g).x)]
for o in crate_objs:
    (propsA if cx([o]).x < A_X else propsB).append(o)
propsB += chest_objs
print('CRATES', len(crate_objs), [tuple(round(v, 2) for v in cx([o])) for o in crate_objs])
print('CHESTS', len(chest_objs), [tuple(round(v, 2) for v in cx([o])) for o in chest_objs])

# tent footprints in source coords: (pivot xy, ground z). Ground = bottom of the tent floor.
loA, hiA = world_bounds([tentA]); loB, hiB = world_bounds([tentB])
lo_floorA = -0.13   # A-frame plank floor bottom (canvas skirt and stakes may go a bit lower)
lo_floorB = -0.09   # ground sheet bottom
pivA = Vector(((loA.x + hiA.x) / 2, (loA.y + hiA.y) / 2, lo_floorA))
pivB = Vector(((loB.x + hiB.x) / 2, (loB.y + hiB.y) / 2, lo_floorB))
print('TENT A bounds', loA, hiA, 'TENT B bounds', loB, hiB)
halfA = (Vector(((hiA.x - loA.x) / 2, (hiA.y - loA.y) / 2)))
halfB = (Vector(((hiB.x - loB.x) / 2, (hiB.y - loB.y) / 2)))

for o in [tentA, tentB] + propsA + propsB:
    origin_bottom_centre(o)

# ---- layout: tents on an arc, doors (source -Y) facing the fire at the origin
FRONT_GAP = 4.2   # distance from the fire to each tent's front edge (3 m clear + a walkway)
LAYOUT = [  # name, source tent, angle around the fire (deg, Blender XY)
    ('Tent_B', 'B', 90.0),
    ('Tent_A', 'A', 210.0),
    ('Tent_C', 'B', 330.0),
]


def tent_frame(kind, ang):
    half = halfA if kind == 'A' else halfB
    rc = FRONT_GAP + half.y
    a = math.radians(ang)
    return (Matrix.Translation((rc * math.cos(a), rc * math.sin(a), 0))
            @ Matrix.Rotation(a - math.pi / 2, 4, 'Z'))


def place_from_source(o, kind, frame):
    piv = pivA if kind == 'A' else pivB
    o.matrix_world = frame @ Matrix.Translation(-piv) @ o.matrix_world


def linked_copy(o, name):
    c = o.copy()  # shares mesh data -> one mesh in the GLB
    c.name = name
    bpy.context.scene.collection.objects.link(c)
    return c


frames = {n: tent_frame(k, a) for n, k, a in LAYOUT}
counters = {}


def nm(base):
    counters[base] = counters.get(base, 0) + 1
    return f'{base}_{counters[base]}'


final = []      # (object, collider kind)
srcB_props = list(propsB)
srcB_tent = tentB
tentC = linked_copy(tentB, 'Tent_C')
copiesC = [linked_copy(o, o.name + '_c') for o in srcB_props if not o.name.startswith('Table')]

place_from_source(tentA, 'A', frames['Tent_A'])
place_from_source(tentB, 'B', frames['Tent_B'])
place_from_source(tentC, 'B', frames['Tent_C'])
for o in propsA:
    place_from_source(o, 'A', frames['Tent_A'])
for o in srcB_props:
    place_from_source(o, 'B', frames['Tent_B'])
for o in copiesC:
    place_from_source(o, 'B', frames['Tent_C'])

# final names
for o in propsA + srcB_props + copiesC:
    base = o.name.split('_')[0]
    if base in ('Crate', 'Chest', 'Bed', 'Table', 'Mattress', 'Rug', 'Cushion'):
        o.name = '~' + o.name  # free the name first
for o in propsA + srcB_props + copiesC:
    base = o.name.lstrip('~').split('_')[0]
    o.name = nm(base)

for o in propsA + srcB_props:
    o.data.name = o.name   # mesh names follow the first node that uses them
if bpy.data.materials.get('material'):
    bpy.data.materials['material'].name = 'Rug'

# outdoor props, placed in a tent's local frame (x across, y depth, tent front at -half.y)
crate_proto = min((o for o in srcB_props if o.name.startswith('Crate')), key=lambda o: o.matrix_world.translation.x)
chest_proto = next(o for o in srcB_props if o.name.startswith('Chest'))
table_proto = next(o for o in srcB_props if o.name.startswith('Table'))
crate_h = world_bounds([crate_proto])[1].z - world_bounds([crate_proto])[0].z


def outdoor(proto, base, tent, lx, ly, rot_deg, z=0.0):
    o = linked_copy(proto, nm(base))
    o.matrix_world = (frames[tent] @ Matrix.Translation((lx, ly, z))
                      @ Matrix.Rotation(math.radians(rot_deg), 4, 'Z'))
    return o


outside = []
hB, hA = halfB, halfA
# crate pile against Tent_B's outer wall (local +x side), back half
outside.append(outdoor(crate_proto, 'Crate', 'Tent_B', hB.x + 0.45, 1.0, 5))
outside.append(outdoor(crate_proto, 'Crate', 'Tent_B', hB.x + 0.5, 1.75, -8))
outside.append(outdoor(crate_proto, 'Crate', 'Tent_B', hB.x + 0.47, 1.35, 80, z=crate_h))
# chest + crate beside Tent_A (local +x side), back half
outside.append(outdoor(chest_proto, 'Chest', 'Tent_A', hA.x + 0.55, 1.2, 90))
outside.append(outdoor(crate_proto, 'Crate', 'Tent_A', hA.x + 0.45, 2.3, 20))
# work table with two crate stools beside Tent_C (local -x side)
outside.append(outdoor(table_proto, 'Table', 'Tent_C', -hB.x - 1.0, 0.6, 0))
outside.append(outdoor(crate_proto, 'Crate', 'Tent_C', -hB.x - 1.9, 0.4, 0))
outside.append(outdoor(crate_proto, 'Crate', 'Tent_C', -hB.x - 1.85, 1.1, 15))

tents = {'Tent_A': tentA, 'Tent_B': tentB, 'Tent_C': tentC}
props = propsA + srcB_props + copiesC + outside
all_objs = list(tents.values()) + props

simplify_materials(512, 1024,
                   big_mats={'Tent_1', 'Tent_2', 'Tent_wood', 'Tent_doors_1', 'Ground_sheet'},
                   metal={'Corrugated_metal', 'Bedframes', 'Tent_poles'})
g = bpy.data.materials.get('Glass')
if g:
    bsdf = next(n for n in g.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    bsdf.inputs['Alpha'].default_value = 0.35
    bsdf.inputs['Roughness'].default_value = 0.1
    g.surface_render_method = 'BLENDED'

bpy.context.view_layer.update()

# ---------------------------------------------------------------- colliders


def circles_on_segment(a, b, r):
    d = (b - a).length
    n = max(1, math.ceil(d / (r * 1.6)))
    return [a.lerp(b, i / n) for i in range(n + 1)] if d > 1e-6 else [a]


def rect_circles(o, pad=0.05):
    """Cover the object's oriented footprint with up to-1.2 m circles."""
    me = o.data
    xs = [v.co.x for v in me.vertices]; ys = [v.co.y for v in me.vertices]
    w = max(xs) - min(xs) + 2 * pad; d = max(ys) - min(ys) + 2 * pad
    c = Vector(((max(xs) + min(xs)) / 2, (max(ys) + min(ys)) / 2, 0))
    along_x = w >= d
    L, S = (w, d) if along_x else (d, w)
    n = max(1, math.ceil(L / max(S, 0.4)))
    seg = L / n
    r = min(1.2, math.hypot(seg / 2, S / 2))
    out = []
    for i in range(n):
        t = -L / 2 + seg * (i + 0.5)
        local = c + (Vector((t, 0, 0)) if along_x else Vector((0, t, 0)))
        out.append((o.matrix_world @ local, r))
    return out


colliders = []


def add(name, pts_r):
    for p, r in pts_r:
        colliders.append({'x': round(p.x, 3), 'z': round(-p.y, 3), 'radius': round(r, 3), 'name': name})


WALL_R = 0.35


def tent_walls(name, kind):
    fr = frames[name]
    half = halfA if kind == 'A' else halfB
    if kind == 'A':
        # A-frame: canvas meets the ground about 2.3 m either side of the ridge; collide where the
        # roof is ~0.8 m high so the camera does not clip. Back gable is a solid plank wall.
        # the plank "porch" boards carry the roof down to the ground right to the front
        sx = 1.85
        y0, y1 = -half.y + 0.2, half.y - 0.55   # porch front .. back gable
    else:
        sx = half.x - 0.25
        y0, y1 = -half.y + 0.3, half.y - 0.25
    lines = [((-sx, y0), (-sx, y1)), ((sx, y0), (sx, y1)), ((-sx, y1), (sx, y1))]
    pts = []
    for a, b in lines:
        for p in circles_on_segment(Vector((*a, 0)), Vector((*b, 0)), WALL_R):
            q = fr @ p
            if all((q - pp).length > 0.05 for pp, _ in pts):
                pts.append((q, WALL_R))
    add(name, pts)


tent_walls('Tent_A', 'A')
tent_walls('Tent_B', 'B')
tent_walls('Tent_C', 'B')
SOLID = ('Bed', 'Table', 'Chest', 'Crate', 'Mattress')
for o in props:
    if o.name.split('_')[0] in SOLID:
        add(o.name, rect_circles(o))

# ---------------------------------------------------------------- stats + json
radius = 0.0
lo_z = 1e9
for o in all_objs:
    mw = o.matrix_world
    for v in o.data.vertices:
        p = mw @ v.co
        radius = max(radius, math.hypot(p.x, p.y))
        lo_z = min(lo_z, p.z)
total_tris = sum(tris(o) for o in all_objs)

entr = []
for i in range(len(LAYOUT)):
    a0 = LAYOUT[i][2]; a1 = LAYOUT[(i + 1) % len(LAYOUT)][2]
    if a1 < a0:
        a1 += 360
    mid = math.radians((a0 + a1) / 2)
    u = Vector((math.cos(mid), math.sin(mid)))
    # narrowest clearance along the gap centreline, from 3 m out to the rim
    clear = 1e9
    r = 3.0
    while r <= radius:
        p = u * r
        for c in colliders:
            clear = min(clear, math.hypot(p.x - c['x'], -p.y - c['z']) - c['radius'])
        r += 0.1
    entr.append({'x': round(u.x * radius, 2), 'z': round(-u.y * radius, 2),
                 'minWidth': round(2 * clear, 2)})
print('ENTRANCES', entr)

prop_list = []
for o in all_objs:
    lo, hi = world_bounds([o])
    gl_lo = Vector((lo.x, lo.z, -hi.y)); gl_hi = Vector((hi.x, hi.z, -lo.y))
    prop_list.append({'name': o.name, 'size': [round(v, 3) for v in gl_hi - gl_lo],
                      'center': [round(v, 3) for v in (gl_lo + gl_hi) / 2]})

camp_json = {
    'radius': round(radius, 2),
    'fire': {'x': 0, 'y': 0, 'z': 0},
    'entrances': entr,
    'colliders': colliders,
    'props': prop_list,
    'tris': total_tris,
    'notes': (
        'Camp-local metres, glTF/three axes (+Y up), origin = fire spot at ground level. '
        'Three tents (Tent_A plank A-frame, Tent_B green canvas, Tent_C = Tent_B copy) face the fire; '
        f'their front edges are {FRONT_GAP} m from it, so a 3 m radius around the origin is clear. '
        'Tents are enterable: the colliders are rows of circles along the side and back walls only, '
        'so the doors facing the fire are open. Entrances are points on the rim (direction * radius) '
        'in the middle of each gap between tents; minWidth is twice the narrowest clearance from colliders '
        'along that gap centreline. Bottoms rest at y=0 (tent stakes and pole ends reach a few cm below). '
        'Flat things (rugs, ground sheet) and soft cushions have no colliders.'),
}
print('CAMP tris', total_tris, 'radius', radius, 'lowest z', lo_z, 'colliders', len(colliders))

for o in list(bpy.data.objects):
    if o not in all_objs:
        bpy.data.objects.remove(o)
export(os.path.join(OUT, 'camp.glb'), all_objs)
with open(os.path.join(OUT, 'camp.json'), 'w') as f:
    json.dump(camp_json, f, indent=1)
print('SRC_TRIS', src_tris)

# ---------------------------------------------------------------- campfire
reset()
fsrc = import_flat(args.fire)
by_mat = {o.data.materials[0].name: o for o in fsrc.values()}
stones = join([by_mat['kaya']], 'Stones')
logs = join([by_mat['odun']], 'Logs')
pot = join([by_mat['material']], 'Pot')
lo, hi = world_bounds([stones])
RING_D = 1.5   # outer diameter of the stone ring in metres
s = RING_D / max(hi.x - lo.x, hi.y - lo.y)
llo, lhi = world_bounds([logs])
centre = Vector(((llo.x + lhi.x) / 2, (llo.y + lhi.y) / 2, lo.z))   # logs sit at the ring centre
M = Matrix.Scale(s, 4) @ Matrix.Translation(-centre)
for o in (stones, logs, pot):
    o.data.transform(M)
    origin_bottom_centre(o)   # scene origin stays at the ring centre; nodes carry the offset
for old_name, new_name in (('kaya', 'Stone'), ('odun', 'Wood'), ('material', 'Pot_iron')):
    bpy.data.materials[old_name].name = new_name   # Turkish source names: kaya = rock, odun = firewood
simplify_materials(1024, 1024, big_mats=set(), metal={'Pot_iron'})
fire_objs = [stones, logs, pot]
flo, fhi = world_bounds(fire_objs)
print('FIRE bounds m', flo, fhi, 'scale', s, 'tris', sum(tris(o) for o in fire_objs))
export(os.path.join(OUT, 'campfire.glb'), fire_objs)

"""Original props for the Blackwood shooting range.

Blender -b --factory-startup --python-exit-code 1 -P tools/range/build_range.py
Optional arguments after --: --proof <folder>  render checks    --draft  skip the export

Everything is modelled here: no imported meshes or image files. Artist space matches
src/range/layout.json: +X right, +Y downrange, +Z up, metres. The exporter turns
downrange into glTF -Z. Repeated props share one mesh, and the game merges them by finish.
Nodes whose names start with "Live_" move in play and stay separate.
"""
from pathlib import Path
from math import pi, sin, cos, radians, atan2, hypot
import argparse
import json
import random
import sys

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector as V, noise
from mathutils.bvhtree import BVHTree

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / 'public/models/range'
LAYOUT = json.loads((ROOT / 'src/range/layout.json').read_text())
ap = argparse.ArgumentParser()
ap.add_argument('--proof', type=Path)
ap.add_argument('--draft', action='store_true')
opt = ap.parse_args(sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else [])

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
rng = random.Random(1120)
nr = np.random.default_rng(1120)

# ------------------------------------------------------------------ surfaces
N = 512
YY, XX = np.mgrid[:N, :N]


def cells(nx, ny, x=XX, y=YY):
    """Smooth value noise that tiles at the image edge."""
    t = nr.standard_normal((ny, nx))
    x, y = x * nx / N, y * ny / N
    i, j = np.floor(x).astype(int), np.floor(y).astype(int)
    u, v = x - i, y - j
    u, v = u * u * (3 - 2 * u), v * v * (3 - 2 * v)
    a, b, c, d = i % nx, (i + 1) % nx, j % ny, (j + 1) % ny
    return (t[c, a] * (1 - u) + t[c, b] * u) * (1 - v) + (t[d, a] * (1 - u) + t[d, b] * u) * v


def picture(name, rgb, data=False):
    img = bpy.data.images.new('range ' + name, N, N, alpha=False, is_data=data)
    px = np.ones((N, N, 4), np.float32)
    px[..., :3] = np.clip(np.broadcast_to(rgb, (N, N, 3)), 0, 1)
    img.pixels.foreach_set(px.ravel())
    img.pack()
    return img


def surface(kind):
    """Neutral pigment, roughness and relief. Colour itself lives in the vertex paint."""
    cloud = cells(5, 5) * .5 + cells(13, 13) * .3 + cells(37, 37) * .2
    grit = nr.standard_normal((N, N))
    if kind == 'timber':
        # Grain runs along U. Fibres wander together, then split into dry checks.
        warp = YY + 5 * cells(3, 4) + 1.6 * cells(7, 9)
        ring = np.sin(warp * 2 * pi * 21 / N + 1.3 * cells(4, 18))
        fibre = cells(9, 240, XX, warp) * .6 + cells(24, 420, XX, warp) * .4
        check = np.clip(cells(5, 95, XX, warp) - 1.25, 0, 1)
        lum = .8 + .07 * ring + .075 * fibre + .06 * cloud - .5 * check + .02 * grit
        rough = .8 - .05 * ring + .06 * fibre + .1 * check
        height = .5 * ring + .8 * fibre - 4 * check
        tone = np.stack([lum + .015 * cloud, lum, lum - .02 * cloud], -1)
        depth = .55
    elif kind == 'steel':
        blotch = np.clip(cloud * 1.6 + cells(70, 70) * .3, -1, 1)
        streak = cells(90, 5) * .5 + cells(200, 9) * .5
        pits = np.clip(cells(150, 150) - 1.5, 0, 1)
        lum = .8 + .1 * blotch + .055 * streak - .4 * pits + .025 * grit
        rough = .56 - .15 * blotch + .05 * streak + .3 * pits + .03 * grit
        height = .4 * blotch - 2.2 * pits + .12 * grit
        # Rust lifts in the matte patches.
        tone = np.stack([lum + .05 * np.maximum(0, -blotch), lum, lum - .07 * np.maximum(0, -blotch)], -1)
        depth = .4
    else:
        weave = np.sin(XX * 2 * pi * 64 / N) * np.sin(YY * 2 * pi * 64 / N)
        lum = .8 + .09 * weave + .08 * cloud + .05 * cells(64, 200) + .03 * grit
        rough = .92 + .04 * cloud
        height = weave + .3 * cells(64, 200)
        tone = np.stack([lum, lum, lum - .02 * cloud], -1)
        depth = .6
    gx = (np.roll(height, 1, 1) - np.roll(height, -1, 1)) * depth
    gy = (np.roll(height, 1, 0) - np.roll(height, -1, 0)) * depth
    inv = 1 / np.sqrt(gx ** 2 + gy ** 2 + 1)
    bump = np.stack([gx * inv, gy * inv, inv], -1) * .5 + .5
    orm = np.stack([np.ones((N, N)), np.clip(rough, .25, 1), np.ones((N, N))], -1)
    return picture(kind, tone), picture(kind + ' finish', orm, True), picture(kind + ' relief', bump, True)


maps = {k: surface(k) for k in ('timber', 'steel', 'burlap')}


def finish(name, kind, metal, glow=None):
    m = bpy.data.materials.new(name)
    m.use_backface_culling = True
    if not m.node_tree:
        m.use_nodes = True
    nodes, link = m.node_tree.nodes, m.node_tree.links.new
    b = nodes.get('Principled BSDF')
    b.inputs['Metallic'].default_value = metal
    if glow:
        b.inputs['Base Color'].default_value = (*glow, 1)
        b.inputs['Emission Color'].default_value = (*glow, 1)
        b.inputs['Emission Strength'].default_value = 5
        return m
    colour, orm, bump = maps[kind]
    paint = nodes.new('ShaderNodeVertexColor')
    paint.layer_name = 'Paint'
    mix = nodes.new('ShaderNodeMix')
    mix.data_type, mix.blend_type = 'RGBA', 'MULTIPLY'
    mix.inputs[0].default_value = 1

    def tex(image):
        t = nodes.new('ShaderNodeTexImage')
        t.image = image
        return t.outputs[0]
    link(tex(colour), mix.inputs[6])
    link(paint.outputs[0], mix.inputs[7])
    link(mix.outputs[2], b.inputs['Base Color'])
    sep = nodes.new('ShaderNodeSeparateColor')
    link(tex(orm), sep.inputs[0])
    link(sep.outputs['Green'], b.inputs['Roughness'])
    nm = nodes.new('ShaderNodeNormalMap')
    link(tex(bump), nm.inputs['Color'])
    link(nm.outputs[0], b.inputs['Normal'])
    return m


TIMBER, STEEL, PAINT, BURLAP, LAMP = range(5)
finishes = [finish('Range timber', 'timber', 0), finish('Range steel', 'steel', .42),
            finish('Range enamel', 'steel', .12), finish('Range burlap', 'burlap', 0),
            finish('Range lamp', None, 0, (1, .66, .3))]
TILE = [.8, .7, .9, .42, 1]


def tint(h):
    return V([(int(h[i:i + 2], 16) / 255) ** 2.2 for i in (0, 2, 4)])


GREY, BROWN, DARK, FRESH = tint('8d8275'), tint('7c6249'), tint('4c4136'), tint('b08a5d')
IRON, RUST, GUN = tint('6c7276'), tint('8a4d2c'), tint('43494d')
BONE, RED, MOSS, AMBER, BLACK = tint('d2cbb5'), tint('9c2a20'), tint('55624a'), tint('d39a37'), tint('23262a')
SACK = tint('a08b64')

# ------------------------------------------------------------------ modelling


class Prop:
    """Collect finished parts, then bake contact shade into the paint."""

    def __init__(self, name):
        self.name, self.verts, self.faces, self.mats, self.paint, self.uvs = name, [], [], [], [], []

    def add(self, bm, mat, colour, at=None, worn=(), wear=.4, dirt=.35, patch=.18, chip=None, tile=None, upright=False):
        """bm is in part space. worn holds bevel faces that catch the light."""
        at = at or Matrix()
        base = len(self.verts)
        shift = (rng.random(), rng.random())
        value = 1 + rng.uniform(-.13, .13)
        light = colour * 1.0 + V((.16, .15, .13)) if mat != STEEL else colour * .6 + V((.22, .21, .2))
        light = chip or light
        seed = V((rng.uniform(-50, 50), rng.uniform(-50, 50), 0))
        flip = at.to_3x3().determinant() < 0
        bm.verts.index_update()
        bm.normal_update()
        self.verts += [at @ v.co for v in bm.verts]
        for f in bm.faces:
            loops = list(f.loops)
            if flip:
                loops.reverse()
            n = f.normal
            axis = max(range(3), key=lambda i: abs(n[i]))
            edge = f in worn
            self.faces.append([base + l.vert.index for l in loops])
            self.mats.append(mat)
            for l in loops:
                p = l.vert.co
                w = at @ p
                k = noise.noise(w * 3.1 + seed)
                c = colour * value * (1 + patch * k)
                if edge:
                    # Broken, not uniform, edge wear.
                    c = c.lerp(light, max(0, min(1, wear * (.75 + 1.4 * noise.noise(w * 9 + seed)))))
                low = max(0, 1 - w.z / .45)
                c = c * (1 - dirt * low * (.8 + .5 * k))
                self.paint.append(c)
                # Grain follows local X.
                u, v = (p.x, p.z) if axis == 1 else (p.x, p.y) if axis == 2 else (p.y, p.z)
                if upright:
                    u, v = p.z, atan2(p.y, p.x) * .12
                s = tile or TILE[mat]
                self.uvs.append((u / s + shift[0], v / s + shift[1]))

    def mesh(self, ground=True):
        me = bpy.data.meshes.new(self.name)
        me.from_pydata(self.verts, [], self.faces)
        for m in finishes:
            me.materials.append(m)
        me.polygons.foreach_set('material_index', self.mats)
        uv = me.uv_layers.new(name='UVMap')
        uv.data.foreach_set('uv', [x for p in self.uvs for x in p])
        # Contact shade: short rays against the prop itself and the ground.
        tree = BVHTree.FromPolygons(self.verts, self.faces)
        dirs = []
        for i in range(20):
            z = (i + .5) / 20
            a = i * 2.39996
            dirs.append(V((cos(a) * (1 - z * z) ** .5, sin(a) * (1 - z * z) ** .5, z)))
        paint = me.color_attributes.new('Paint', 'FLOAT_COLOR', 'CORNER')
        me.color_attributes.active_color = paint
        me.color_attributes.render_color_index = 0
        cache, k = {}, 0
        for poly, face in zip(me.polygons, self.faces):
            rot = V((0, 0, 1)).rotation_difference(poly.normal)
            centre = poly.center
            for vi in face:
                key = (vi, tuple(round(x, 1) for x in poly.normal))
                if key not in cache:
                    p = self.verts[vi].lerp(centre, .06) + poly.normal * .004
                    hit = 0
                    for d in dirs:
                        r = rot @ d
                        got = tree.ray_cast(p, r, .55)[3]
                        if got is None and ground and r.z < -.05 and p.z / -r.z < .55:
                            got = p.z / -r.z
                        if got is not None:
                            hit += 1 - got / .55 * .6
                    cache[key] = 1 - .72 * min(1, hit / 20 * 1.25)
                c = self.paint[k] * cache[key]
                paint.data[k].color = (*[max(0, min(1, x)) for x in c], 1)
                k += 1
        me.validate(clean_customdata=False)
        # Bevel faces blend into the flats they border.
        for p in me.polygons:
            p.use_smooth = True
        ob = bpy.data.objects.new('tmp', me)
        scene.collection.objects.link(ob)
        ob.modifiers.new('n', 'WEIGHTED_NORMAL').weight = 90
        done = bpy.data.meshes.new_from_object(ob.evaluated_get(bpy.context.evaluated_depsgraph_get()))
        bpy.data.objects.remove(ob)
        bpy.data.meshes.remove(me)
        done.name = self.name
        # Drop unused finishes so each prop exports only what it needs.
        return done


def place(x=0, y=0, z=0, yaw=0, pitch=0, roll=0, scale=(1, 1, 1)):
    return (Matrix.Translation((x, y, z)) @ Matrix.Rotation(yaw, 4, 'Z') @ Matrix.Rotation(pitch, 4, 'Y')
            @ Matrix.Rotation(roll, 4, 'X') @ Matrix.Diagonal((*scale, 1)))


def along(a, b, roll=0):
    """Frame whose X axis runs from a to b."""
    a, b = V(a), V(b)
    d = b - a
    yaw = atan2(d.y, d.x)
    pitch = -atan2(d.z, hypot(d.x, d.y))
    m = (a + b) / 2
    return place(m.x, m.y, m.z, yaw, pitch, roll), d.length


def soften(bm, width, seg=1, angle=30):
    edges = [e for e in bm.edges if len(e.link_faces) == 2 and e.calc_face_angle(0) > radians(angle)]
    r = bmesh.ops.bevel(bm, geom=edges, offset=width, segments=seg, affect='EDGES', profile=.6, clamp_overlap=True)
    return set(r['faces'])


def plank(prop, size, at, colour=GREY, mat=TIMBER, bevel=.008, cuts=0, rough=.0, wear=.5, dirt=.35, **kw):
    """A sawn board: length on X. cuts and rough bend it out of true."""
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1)
    if cuts:
        bmesh.ops.subdivide_edges(bm, edges=[e for e in bm.edges if abs(e.verts[0].co.x - e.verts[1].co.x) > .5], cuts=cuts)
    for v in bm.verts:
        v.co = V((v.co.x * size[0], v.co.y * size[1], v.co.z * size[2]))
        if rough:
            v.co += V((rng.gauss(0, rough * .7), rng.gauss(0, rough), rng.gauss(0, rough)))
    worn = soften(bm, bevel)
    prop.add(bm, mat, colour, at, worn, wear, dirt, **kw)
    bm.free()


def beam(prop, a, b, w, h=None, **kw):
    m, l = along(a, b)
    plank(prop, (l, w, h or w), m, **kw)


def lathe(prop, profile, at, colour, mat=STEEL, sides=14, wear=.5, **kw):
    """Profile of (radius, height) pairs, turned round Z. Steep corners get a worn rim."""
    bm = bmesh.new()
    rings = []
    for r, z in profile:
        if r < 1e-5:
            rings.append([bm.verts.new((0, 0, z))])
        else:
            rings.append([bm.verts.new((r * cos(2 * pi * i / sides), r * sin(2 * pi * i / sides), z)) for i in range(sides)])
    worn = set()
    for q, (a, b) in enumerate(zip(rings, rings[1:])):
        short = abs(profile[q][0] - profile[q + 1][0]) + abs(profile[q][1] - profile[q + 1][1]) < .02
        for i in range(sides):
            j = (i + 1) % sides
            if len(a) == 1 and len(b) == 1:
                continue
            f = [a[0], b[j], b[i]] if len(a) == 1 else [a[i], a[j], b[0]] if len(b) == 1 else [a[i], a[j], b[j], b[i]]
            f = bm.faces.new(f)
            if short:
                worn.add(f)
    prop.add(bm, mat, colour, at, worn, wear, **kw)
    bm.free()


def rod(prop, a, b, r, colour=IRON, mat=STEEL, sides=8, bevel=.004, **kw):
    m, l = along(a, b)
    b_ = min(bevel, r * .4)
    # Thin stock gets plain ends. A bevel there is smaller than a pixel.
    ends = [(0, -l / 2), (r, -l / 2), (r, l / 2), (0, l / 2)] if r < .013 else [
        (0, -l / 2), (r - b_, -l / 2), (r, -l / 2 + b_), (r, l / 2 - b_), (r - b_, l / 2), (0, l / 2)]
    lathe(prop, ends, m @ Matrix.Rotation(pi / 2, 4, 'Y'), colour, mat, sides, **kw)


def bolt(prop, p, normal=(0, -1, 0), r=.016, colour=IRON):
    p, n = V(p), V(normal).normalized()
    m = Matrix.Translation(p) @ V((0, 0, 1)).rotation_difference(n).to_matrix().to_4x4()
    lathe(prop, [(r, 0), (r * .82, r * .7), (0, r * .75)], m, colour, sides=6)


def tube(prop, points, r, colour, mat=STEEL, sides=4):
    """Continuous bent wire or cable."""
    points = [V(q) for q in points]
    bm = bmesh.new()
    rings = []
    for i, q in enumerate(points):
        t = (points[min(i + 1, len(points) - 1)] - points[max(i - 1, 0)]).normalized()
        side = t.cross(V((.31, .2, .93))).normalized()
        up = side.cross(t)
        rings.append([bm.verts.new(q + r * (side * cos(2 * pi * j / sides) + up * sin(2 * pi * j / sides))) for j in range(sides)])
    for a, b in zip(rings, rings[1:]):
        for j in range(sides):
            bm.faces.new([a[j], b[j], b[(j + 1) % sides], a[(j + 1) % sides]])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    prop.add(bm, mat, colour)
    bm.free()


def front_edges(bm):
    return [e for e in bm.edges if len(e.link_faces) == 2 and all(v.co.y < 0 for v in e.verts)]


def sheet(prop, outline, thick, at, colour, mat=PAINT, bevel=.003, **kw):
    """Cut plate: counter-clockwise outline in local XZ, facing local -Y."""
    bm = bmesh.new()
    front = bm.faces.new([bm.verts.new((x, -thick / 2, z)) for x, z in outline])
    r = bmesh.ops.extrude_face_region(bm, geom=[front])
    for v in r['geom']:
        if isinstance(v, bmesh.types.BMVert):
            v.co.y += thick
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    # The back edge is never seen up close, so only the front one is broken.
    edges = [e for e in front_edges(bm) if e.calc_face_angle(0) > 1]
    worn = set(bmesh.ops.bevel(bm, geom=edges, offset=bevel, segments=1, affect='EDGES', profile=.6, clamp_overlap=True)['faces'])
    bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 4])
    worn = {f for f in worn if f.is_valid}
    prop.add(bm, mat, colour, at, worn, **kw)
    bm.free()


def disc(prop, cx, cz, rx, rz, y, at, colour, mat=PAINT, inner=0, sides=28, **kw):
    """Painted mark laid just proud of a plate, facing local -Y."""
    bm = bmesh.new()
    outer = [bm.verts.new((cx + rx * cos(2 * pi * i / sides), y, cz + rz * sin(2 * pi * i / sides))) for i in range(sides)]
    if inner:
        hole = [bm.verts.new((cx + rx * inner * cos(2 * pi * i / sides), y, cz + rz * inner * sin(2 * pi * i / sides))) for i in range(sides)]
        for i in range(sides):
            j = (i + 1) % sides
            bm.faces.new([outer[i], outer[j], hole[j], hole[i]])
    else:
        mid = bm.verts.new((cx, y, cz))
        for i in range(sides):
            bm.faces.new([outer[i], outer[(i + 1) % sides], mid])
    prop.add(bm, mat, colour, at, **kw)
    bm.free()


def letters(prop, text, size, at, colour, y=0, spread=1.0):
    """Stencilled text facing local -Y, centred on the origin."""
    curve = bpy.data.curves.new('t', 'FONT')
    curve.body, curve.size, curve.align_x, curve.align_y = text, size, 'CENTER', 'CENTER'
    curve.resolution_u, curve.space_character, curve.offset = 3 if size > .2 else 1, spread, size * .018
    ob = bpy.data.objects.new('t', curve)
    scene.collection.objects.link(ob)
    bm = bmesh.new()
    me = bpy.data.meshes.new_from_object(ob.evaluated_get(bpy.context.evaluated_depsgraph_get()))
    bm.from_mesh(me)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=size * .004)
    for v in bm.verts:
        v.co = V((v.co.x, y, v.co.y))
    bm.normal_update()
    for f in bm.faces:
        if f.normal.y > 0:
            f.normal_flip()
    prop.add(bm, PAINT, colour, at, patch=.35, dirt=0)
    bm.free()
    bpy.data.objects.remove(ob)
    bpy.data.meshes.remove(me)
    bpy.data.curves.remove(curve)


# ------------------------------------------------------------------ props


def bench():
    p = Prop('Bench')
    for i, (y, w) in enumerate([(-.21, .205), (0, .2), (.205, .195)]):
        plank(p, (1.72 + rng.uniform(-.03, .03), w, .055), place(rng.uniform(-.01, .01), y, .965, roll=rng.uniform(-.012, .012)),
              [GREY, FRESH.lerp(GREY, .6), GREY][i], cuts=1, rough=.0025, bevel=.009, wear=.7)
    for x in (-.66, .66):
        for y in (-.22, .22):
            plank(p, (.95, .092, .092), place(x, y, .475, pitch=pi / 2), BROWN, cuts=1, rough=.002, bevel=.01)
        plank(p, (.56, .045, .1), place(x, 0, .885, yaw=pi / 2), DARK, bevel=.007)
        plank(p, (.5, .045, .085), place(x, 0, .22, yaw=pi / 2), DARK, bevel=.007)
        # Folded strap over the bench corner, held with two coach bolts.
        s = 1 if x > 0 else -1
        for y in (-.21, .21):
            plank(p, (.05, .13, .006), place(s * .83, y, .996), IRON, STEEL, .002, wear=.7)
            plank(p, (.006, .13, .09), place(s * .872, y, .952), IRON, STEEL, .002, wear=.7)
            for q in (-.035, .035):
                bolt(p, (s * .83, y + q, .999), (0, 0, 1), .011)
    beam(p, (-.62, .23, .28), (.62, .23, .82), .035, .085, colour=BROWN, bevel=.006)
    plank(p, (1.3, .035, .12), place(0, -.25, .885), DARK, bevel=.007)
    plank(p, (1.26, .4, .03), place(0, 0, .275), GREY, cuts=2, rough=.003)
    # Padded rifle rest and a steel tray for loose rounds.
    sack(p, place(-.42, .12, 1.04, .08, scale=(.72, .72, .75)))
    plank(p, (.34, .22, .008), place(.5, .06, .998), MOSS, PAINT, .002, wear=.9)
    for a, b in [((.33, -.05), (.67, -.05)), ((.33, .17), (.67, .17)), ((.33, -.05), (.33, .17)), ((.67, -.05), (.67, .17))]:
        beam(p, (*a, 1.015), (*b, 1.015), .008, .036, colour=MOSS, mat=PAINT, bevel=.002, wear=.9)
    for _ in range(9):
        a, x, y = rng.uniform(0, pi), rng.uniform(.39, .61), rng.uniform(.0, .12)
        rod(p, (x, y, 1.008), (x + .028 * cos(a), y + .028 * sin(a), 1.008), .0055, tint('b08a3c'), sides=6, bevel=.001)
    return p


def sack(p, at, colour=SACK):
    """Filled sandbag with a pinched seam and a tied neck. Length on X."""
    bm = bmesh.new()
    nx, ny = 8, 8
    rings = []
    sag = rng.uniform(-.02, .02)
    for i in range(nx):
        t = i / (nx - 1) * 2 - 1
        full = (1 - abs(t) ** 3.4) ** .55 if abs(t) < 1 else 0
        w, h = .115 + .055 * full, .012 + .07 * full
        ring = []
        for j in range(ny):
            a = 2 * pi * j / ny
            c, s = cos(a), sin(a)
            y = w * (abs(c) ** .75) * (1 if c > 0 else -1)
            z = h * (abs(s) ** .8) * (1 if s > 0 else -.82)
            k = noise.noise(V((t * 3, y * 9, z * 9 + sag * 90))) * .012 * full
            ring.append(bm.verts.new((t * .275, y + k, z + k + sag * (1 - t * t))))
        rings.append(ring)
    worn = set()
    for q, (a, b) in enumerate(zip(rings, rings[1:])):
        for j in range(ny):
            f = bm.faces.new([a[j], b[j], b[(j + 1) % ny], a[(j + 1) % ny]])
            if j in (0, 3, 4, 7):
                worn.add(f)
    bm.faces.new(rings[0])
    bm.faces.new(rings[-1][::-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    p.add(bm, BURLAP, colour * rng.uniform(.8, 1.08), at, worn, .3, .25, .3)
    bm.free()


def sandbags(name, rows):
    p = Prop(name)
    z = .072
    for k, n in enumerate(rows):
        for i in range(n):
            sack(p, place((i - (n - 1) / 2) * .5 + rng.uniform(-.02, .02), rng.uniform(-.025, .025), z,
                          rng.uniform(-.09, .09), roll=rng.uniform(-.06, .06)))
        z += .128
    return p


def gantry():
    """Heavy frame just past the benches. The rear stays open so moonlight reaches the shooter's hands."""
    p = Prop('Gantry')
    for x in (-5.6, 5.6):
        plank(p, (3.45, .24, .24), place(x, 0, 1.72, pitch=pi / 2), BROWN, cuts=4, rough=.006, bevel=.022, wear=.45)
        plank(p, (.5, .42, .34), place(x, 0, .13), tint('77787a'), PAINT, .03, cuts=1, rough=.012, patch=.4)
        for z in (.42, .62):
            for y in (-.126, .126):
                plank(p, (.3, .008, .05), place(x, y, z), RUST, STEEL, .002)
                for q in (-.09, .09):
                    bolt(p, (x + q, y * 1.03, z), (0, y, 0), .014)
        s = 1 if x < 0 else -1
        beam(p, (x + s * .08, 0, 2.42), (x + s * .88, 0, 3.2), .13, .13, colour=DARK, bevel=.012)
        beam(p, (x, -.1, .25), (x, -1.15, .02), .12, .12, colour=DARK, bevel=.012)
    for y, z in ((-.13, 3.3), (.13, 3.3)):
        plank(p, (12.1, .1, .26), place(0, y, z), GREY, cuts=9, rough=.006, bevel=.014, wear=.5)
    for x in (-5.6, -2, 2, 5.6):
        plank(p, (.16, .4, .18), place(x, 0, 3.3), DARK, bevel=.012)
        for y in (-.19, .19):
            bolt(p, (x + (0 if abs(x) > 5 else .12), y, 3.33), (0, y, 0), .024, RUST)
    # Rusty corrugated drip cap.
    corrugated(p, 12.3, .52, place(0, 0, 3.47, roll=.1), RUST, .26)
    # Hanging name board. The shooter reads the face on -Y.
    board = place(0, -.06, 2.82)
    for i, z in enumerate((.13, -.1)):
        plank(p, (3.2 + (i * .08), .04, .225), board @ place(0, 0, z), DARK, cuts=4, rough=.003, bevel=.009, wear=.8)
    letters(p, 'BLACKWOOD RANGE', .24, board @ place(0, -.026, .1), BONE, spread=1.12)
    letters(p, 'KEEP MUZZLE DOWNRANGE', .105, board @ place(0, -.026, -.12), AMBER, spread=1.25)
    for x in (-1.35, 1.35):
        rod(p, (x, -.06, 3.02), (x, -.06, 3.2), .009, IRON)
        plank(p, (.05, .012, .4), board @ place(x, -.026, 0), IRON, STEEL, .003)
    for x in (-4.9, -1.75, 1.75, 4.9):
        # Enamel lamp shade: flared, chipped at the lip, white inside.
        at = place(x, .05, 2.72)
        rod(p, (x, .05, 2.9), (x, .05, 3.2), .012, GUN)
        lathe(p, [(.0, .2), (.035, .2), (.045, .17), (.05, .1), (.12, .065), (.225, -.015), (.235, -.03)], at @ place(roll=0), MOSS, PAINT, 18, wear=1, chip=BLACK)
        lathe(p, [(.228, -.03), (.112, .055), (.0, .06)], at, BONE, PAINT, 18, dirt=0)
        lathe(p, [(0, -.045), (.035, -.035), (.05, 0), (.035, .035), (0, .05)], at, V((1, .7, .4)), LAMP, 10)
    for i, x in enumerate(LAYOUT['bays']):
        at = place(x, -.2, 3.29)
        sheet(p, rounded(.28, .32, .045), .012, at, BONE, chip=RUST, wear=1.1)
        letters(p, str(i + 1), .29, at @ place(0, 0, .0), RED, -.0085)
        for q in (-.1, .1):
            bolt(p, (x + q, -.207, 3.41), r=.01, colour=RUST)
    return p


def rounded(w, h, r, n=3):
    pts = []
    for cx, cz, a0 in ((w / 2 - r, h / 2 - r, 0), (-w / 2 + r, h / 2 - r, 90), (-w / 2 + r, -h / 2 + r, 180), (w / 2 - r, -h / 2 + r, 270)):
        for i in range(n + 1):
            a = radians(a0 + 90 * i / n)
            pts.append((cx + r * cos(a), cz + r * sin(a)))
    return pts


def corrugated(p, length, width, at, colour, pitch=.13, both=True):
    """Wavy sheet: ridges run across Y, with torn, uneven ends."""
    bm = bmesh.new()
    n = int(length / pitch) * 4
    rows = []
    for k in range(3):
        y = (k / 2 - .5) * width
        rows.append([bm.verts.new((i / n * length - length / 2, y + (rng.gauss(0, .008) if k != 1 else 0),
                                   .02 * sin(i * pi / 2) + .006 * noise.noise(V((i * .1, y * 3, 5))))) for i in range(n + 1)])
    for a, b in zip(rows, rows[1:]):
        for i in range(n):
            bm.faces.new([a[i], a[i + 1], b[i + 1], b[i]])
    if both:
        back = bmesh.ops.duplicate(bm, geom=list(bm.faces))
        for f in back['geom']:
            if isinstance(f, bmesh.types.BMFace):
                f.normal_flip()
            elif isinstance(f, bmesh.types.BMVert):
                f.co.z -= .003
    p.add(bm, STEEL, colour, at, patch=.65, dirt=.1)
    bm.free()


def divider():
    """Waist-high screen between bays with a hook for ear defenders."""
    p = Prop('Divider')
    for y in (-.75, .55):
        plank(p, (1.62, .1, .1), place(0, y, .8, pitch=pi / 2), BROWN, cuts=2, rough=.003, bevel=.012)
        lathe(p, [(.0, .035), (.04, .02), (.062, 0), (.0, 0)], place(0, y, 1.61), DARK, TIMBER, 4)
    for i in range(6):
        plank(p, (1.42, .028, .165), place((-1) ** i * .012 + .055, -.1, .3 + i * .185, yaw=pi / 2, roll=rng.uniform(-.03, .03)),
              [GREY, BROWN, GREY.lerp(MOSS, .4)][i % 3], cuts=2, rough=.003, bevel=.007, wear=.6)
        for y in (-.72, .52):
            bolt(p, (.072, y, .3 + i * .185), (1, 0, 0), .008, GUN)
    rod(p, (-.05, -.74, 1.3), (-.16, -.74, 1.33), .008, IRON)
    for y in (-.8, -.68):
        lathe(p, [(0, .03), (.034, .026), (.042, .01), (.042, -.012), (0, -.012)], place(-.14, y, 1.17, roll=pi / 2 if y > -.74 else -pi / 2), RED, PAINT, 12, wear=.8)
    beam(p, (-.14, -.8, 1.2), (-.14, -.77, 1.325), .02, .008, colour=BLACK, mat=PAINT, bevel=.002)
    beam(p, (-.14, -.77, 1.325), (-.14, -.71, 1.325), .02, .008, colour=BLACK, mat=PAINT, bevel=.002)
    beam(p, (-.14, -.71, 1.325), (-.14, -.68, 1.2), .02, .008, colour=BLACK, mat=PAINT, bevel=.002)
    return p


def crate():
    p = Prop('Crate')
    w, d, h = .74, .42, .34
    for y in (-d / 2, d / 2):
        for i in range(2):
            plank(p, (w, .022, h / 2 - .006), place(0, y, .03 + h * (.25 + .5 * i)), MOSS.lerp(BROWN, .35), cuts=1, rough=.0015, bevel=.005, wear=1, chip=FRESH)
        for x in (-w / 2 + .05, w / 2 - .05):
            plank(p, (h, .02, .07), place(x, y * 1.09, .03 + h / 2, pitch=pi / 2), MOSS, bevel=.005, wear=1, chip=FRESH)
    for x in (-w / 2, w / 2):
        plank(p, (d - .02, .022, h - .01), place(x, 0, .03 + h / 2, yaw=pi / 2), MOSS.lerp(BROWN, .5), bevel=.005, wear=1, chip=FRESH)
        s = 1 if x > 0 else -1
        # Rope handle.
        pts = [V((s * (w / 2 + .015 + .045 * sin(pi * i / 6)), (i / 6 - .5) * .2, .25 - .05 * sin(pi * i / 6))) for i in range(7)]
        tube(p, pts, .011, SACK, BURLAP, 5)
    for i in range(3):
        plank(p, (w + .03, .148, .022), place(0, (i - 1) * .152, h + .045), MOSS.lerp(BROWN, .3), cuts=1, rough=.0015, bevel=.005, wear=1, chip=FRESH)
    for x in (-.25, .25):
        plank(p, (.03, d + .06, .006), place(x, 0, h + .059), IRON, STEEL, .002)
        plank(p, (.03, .006, .11), place(x, -d / 2 - .03, h - .0), IRON, STEEL, .002)
    letters(p, 'BWR-112', .1, place(0, -d / 2 - .0135, .24), BONE, spread=1.1)
    letters(p, 'PRACTICE  400 RDS', .045, place(0, -d / 2 - .0135, .125), BONE, spread=1.15)
    return p


def drum():
    p = Prop('Drum')
    prof = [(0, 0), (.275, 0), (.29, .012), (.285, .03)]
    for z in (.3, .59):
        prof += [(.28, z - .03), (.297, z), (.28, z + .03)]
    prof += [(.28, .84), (.292, .86), (.29, .878), (.27, .876), (.265, .855), (0, .855)]
    lathe(p, prof, place(), RUST.lerp(RED, .35), STEEL, 16, wear=.6, patch=.7)
    lathe(p, [(.281, .37), (.2835, .375), (.2835, .515), (.281, .52)], place(), BONE, PAINT, 16, patch=.5)
    lathe(p, [(.045, .855), (.045, .872), (.035, .88), (0, .88)], place(.16, .05, 0), IRON, STEEL, 8)
    return p


def fence():
    """Four metres of plank fence with one loose board and a patched gap."""
    p = Prop('Fence')
    for x in (-2, 0):
        plank(p, (2.35, .15, .15), place(x, .1, 1.17, pitch=pi / 2), DARK, bevel=.018)
    for z in (.45, 1.65):
        plank(p, (4.02, .05, .12), place(0, .03, z), BROWN, cuts=3, rough=.003, bevel=.009)
    for i in range(12):
        h = 2.12 + rng.uniform(-.13, .12)
        lean = rng.uniform(-.012, .012) + (.06 if i == 4 else 0)
        plank(p, (h, .03, .315), place(-1.835 + i * .3335, -.015, h / 2 + .03, pitch=pi / 2 + lean),
              [GREY, GREY, BROWN, GREY.lerp(MOSS, .35), DARK.lerp(GREY, .5)][rng.randrange(5)], rough=.004, bevel=.008, wear=.6)
    corrugated(p, .95, 1.25, place(1.2, -.055, .92, roll=pi / 2), RUST.lerp(MOSS, .25), both=False)
    return p


def distance_sign(metres):
    p = Prop(f'Sign_{metres}')
    big = 1 + metres / 90
    top = 1.25 + .5 * big
    for x in (-.34 * big, .34 * big):
        plank(p, (top + .2, .085, .085), place(x, .05, top / 2, pitch=pi / 2), BROWN, cuts=1, rough=.003, bevel=.012)
    at = place(0, -.012, top - .33 * big)
    sheet(p, rounded(1.02 * big, .56 * big, .06), .014, at, BONE, chip=RUST, wear=1.2, bevel=.006, patch=.25)
    sheet(p, rounded(1.02 * big, .1 * big, .02), .004, at @ place(0, -.009, -.2 * big), RED, bevel=.001, patch=.4)
    letters(p, f'{metres} M', .42 * big, at @ place(0, 0, .06 * big), BLACK, -.0095, 1.05)
    for x in (-.34 * big, .34 * big):
        for z in (-.13, .2):
            bolt(p, (x, -.022, at.translation.z + z * big), (0, -1, 0), .018, RUST)
    # Strikes that missed the target.
    for _ in range(4):
        x, z = rng.uniform(-.45, .45) * big, rng.uniform(-.1, .22) * big
        disc(p, x, z, .022, .022, -.0115, at, RUST, sides=9)
        disc(p, x, z, .009, .009, -.0125, at, BLACK, sides=7)
    return p


def stand(far=False):
    """Welded base with a hinge, return spring and a shot-up steel guard. Past 25 m the small parts go."""
    p = Prop('Stand_far' if far else 'Stand')
    for x in (-.27, .27):
        plank(p, (.95, .07, .014), place(x, .08, .012, yaw=pi / 2), RUST, STEEL, .003)
        plank(p, (.95, .012, .06), place(x, .08, .04, yaw=pi / 2), RUST, STEEL, .003)
    for y in (-.32, .5):
        plank(p, (.62, .06, .05), place(0, y, .035), RUST, STEEL, .005)
    hz = LAYOUT['hinge']
    for x in (-.2, .2):
        sheet(p, [(-.09, 0), (.1, 0), (.045, hz), (.02, hz + .035), (-.02, hz + .035), (-.045, hz)], .016,
              place(x, .02, .03, yaw=pi / 2), GUN, STEEL, wear=.7)
    rod(p, (-.24, .02, hz), (.24, .02, hz), .017, IRON)
    # Coil spring and plunger tilt the plate back upright.
    a, b = V((0, .46, .07)), V((0, .07, hz - .05))
    rod(p, a, b, .011, IRON)
    m, l = along(a, b)
    coil = [] if far else [m @ V((-l / 2 + l * (i / 30), .034 * cos(i * pi / 3), .034 * sin(i * pi / 3))) for i in range(31)]
    if coil:
        tube(p, coil, .006, GUN)
    # Front guard with splash dents. A thin top lip shines through.
    at = place(0, -.3, .165, roll=-.22)
    sheet(p, rounded(.86, .27, .025), .02, at, GUN.lerp(RUST, .25), STEEL, .005, wear=1.2, patch=.5)
    for _ in range(0 if far else 7):
        x, z, r = rng.uniform(-.38, .38), rng.uniform(-.09, .1), rng.uniform(.011, .02)
        disc(p, x, z, r * 1.7, r * 1.7, -.0112, at, IRON * 1.6, STEEL, .5, 8)
        disc(p, x, z, r * .85, r * .85, -.0116, at, BLACK, STEEL, sides=7)
    for x in (-.36,) if far else (-.36, .38):
        sack(p, place(x, .42, .1, pi / 2 + rng.uniform(-.2, .2), scale=(.82, .85, .9)))
    return p


FIG = LAYOUT['figure']


def plate(name):
    """Target plate with the hinge at the origin. Head and chest marks match the hit zones."""
    p = Prop(name)
    head = FIG['head']
    body = [tuple(q) for q in FIG['body']]
    # Join the head to the neck points of the authored outline.
    i = body.index((.09, 1.34))
    crown = []
    for k in range(13):
        a = radians(-52 + 284 * k / 12)
        crown.append((head['x'] + head['rx'] * cos(a), head['y'] + head['ry'] * sin(a)))
    outline = body[:i] + crown + body[i + 2:]
    sheet(p, outline, .014, place(), BONE, chip=RUST * .8, wear=1.35, bevel=.004, patch=.3, dirt=.45)
    disc(p, head['x'], head['y'], head['rx'] * .9, head['ry'] * .9, -.0078, place(), RED, patch=.45, dirt=0)
    disc(p, head['x'], head['y'], .032, .032, -.0084, place(), BONE, patch=.4, dirt=0, sides=14)
    c = FIG['chest']
    disc(p, c['x'], c['y'], c['r'], c['r'], -.0078, place(), BLACK, inner=.8, patch=.5, dirt=0, sides=24)
    disc(p, c['x'], c['y'], c['r'] * .45, c['r'] * .45, -.0078, place(), BLACK, inner=.6, patch=.5, dirt=0, sides=20)
    # Dead eyes and slack mouth, stencilled as gaps in the red.
    for x in (-.043, .047):
        disc(p, head['x'] + x, head['y'] + .038, .021, .013, -.0086, place(), BLACK, patch=.3, dirt=0, sides=10)
    disc(p, head['x'], head['y'] - .083, .04, .012, -.0086, place(), BLACK, patch=.3, dirt=0, sides=10)
    # Welded back brace and hinge sleeve.
    for x in (-.09, .09):
        plank(p, (1.05, .035, .035), place(x, .025, .53, pitch=pi / 2), RUST, STEEL, .005)
    for z in (.45, .93):
        plank(p, (.32, .025, .05), place(0, .02, z), RUST, STEEL, .004)
    rod(p, (-.17, .02, 0), (.17, .02, 0), .03, GUN, sides=10)
    return p


def rails(span):
    p = Prop(f'Track_{span}')
    l = span * 2 + 1.6
    n = int(l / .85)
    for i in range(n):
        plank(p, (.86 + rng.uniform(-.05, .05), .17, .09), place((i - (n - 1) / 2) * .85, 0, .035, pi / 2 + rng.uniform(-.05, .05)),
              DARK, bevel=.012, rough=.006)
    for y in (-.24, .24):
        plank(p, (l, .065, .012), place(0, y, .088), RUST, STEEL, .003)
        plank(p, (l, .014, .05), place(0, y, .115), RUST, STEEL, .002)
        plank(p, (l, .036, .022), place(0, y, .148), IRON, STEEL, .006, wear=1.1)
    for x in (-l / 2 + .1, l / 2 - .1):
        beam(p, (x, -.24, .18), (x, .24, .18), .1, .14, colour=AMBER, mat=PAINT, bevel=.012, wear=1, chip=RUST)
        for y in (-.24, .24):
            plank(p, (.012, .09, .24), place(x, y, .13), GUN, STEEL, .003)
    # Winch cable between the rails.
    rod(p, (-l / 2 + .1, 0, .13), (l / 2 - .1, 0, .13), .008, GUN, sides=5, bevel=.001)
    return p


def trolley():
    """Origin sits on the ground below the hinge."""
    p = Prop('Trolley')
    for y in (-.24, .24):
        plank(p, (.92, .05, .07), place(0, y, .25), MOSS, PAINT, .006, wear=1, chip=RUST)
        for x in (-.32, .32):
            s = 1 if y > 0 else -1
            lathe(p, [(0, -.02), (.085, -.02), (.085, -.01), (.064, -.005), (.06, .028), (.02, .028), (.02, .04), (0, .04)],
                  place(x, y, .22, roll=-s * pi / 2), IRON, STEEL, 10, wear=.8)
    for x in (-.4, 0, .4):
        plank(p, (.44, .06, .045), place(x, 0, .25, pi / 2), MOSS, PAINT, .005, wear=1, chip=RUST)
    for x in (-.2, .2):
        sheet(p, [(-.08, 0), (.08, 0), (.03, .22), (-.03, .22)], .014, place(x, .02, .26, yaw=pi / 2), GUN, STEEL, wear=.8)
    rod(p, (-.24, .02, .44), (.24, .02, .44), .017, IRON)
    at = place(0, -.29, .3, roll=-.12)
    sheet(p, rounded(1.0, .24, .03), .014, at, AMBER, chip=RUST, wear=1.2, patch=.4)
    for i in range(5):
        x = -.4 + i * .2
        bm = bmesh.new()
        bm.faces.new([bm.verts.new((x + dx, -.0085, z)) for dx, z in ((-.045, -.105), (.045, -.105), (.09, .105), (0, .105))])
        p.add(bm, PAINT, BLACK, at, patch=.4, dirt=0)
        bm.free()
    return p


def backstop():
    """Stacked sleepers held by driven posts. The middle has taken the most fire."""
    p = Prop('Backstop')
    half = 6.6
    for r in range(9):
        joints = [-half, -half / 3 + (.9 if r % 2 else -.7), half / 3 + (.6 if r % 2 else -1), half]
        for a, b in zip(joints, joints[1:]):
            beam(p, (a + .01, rng.uniform(-.025, .025), .15 + r * .27), (b - .01, rng.uniform(-.025, .025), .15 + r * .27), .24, .262,
                 colour=[BROWN, DARK, GREY.lerp(DARK, .4)][rng.randrange(3)], cuts=2, rough=.012, bevel=.022, wear=.5)
    for x in (-6.2, -3.1, 0, 3.1, 6.2):
        plank(p, (2.95, .2, .2), place(x, .24, 1.45, pitch=pi / 2), DARK, cuts=2, rough=.006, bevel=.02)
        beam(p, (x, .3, 2.0), (x, 1.5, .05), .17, .17, colour=DARK, bevel=.015)
    for _ in range(46):
        x, z = rng.gauss(0, 2.1), .35 + abs(rng.gauss(.9, .5))
        if abs(x) > 6.3 or z > 2.4:
            continue
        r = rng.uniform(.018, .05)
        at = place(x, -.146, z)
        disc(p, 0, 0, r * 1.9, r * 1.3, -.002, at, FRESH, TIMBER, sides=7)
        disc(p, 0, 0, r * .8, r * .7, -.006, at, BLACK, TIMBER, sides=6)
    return p


def lamp_post():
    """Leaning pole with a tin floodlight. The lamp looks downrange so it never dazzles the shooter."""
    p = Prop('LampPost')
    lathe(p, [(.0, -.1), (.105, -.1), (.1, .3), (.092, 1.6), (.08, 3.3), (.07, 3.42), (0, 3.45)], place(), GREY, TIMBER, 9, wear=.2, upright=True)
    beam(p, (0, -.02, 3.15), (.72, .1, 3.32), .07, .09, colour=BROWN, bevel=.008)
    beam(p, (.02, 0, 2.7), (.5, .06, 3.23), .035, .05, colour=IRON, mat=STEEL, bevel=.004)
    at = place(.74, .16, 3.17, yaw=pi / 2, pitch=radians(-118))
    lathe(p, [(0, .17), (.05, .17), (.06, .14), (.07, .08), (.15, .02), (.21, -.075), (.215, -.09)], at, MOSS, PAINT, 16, wear=1, chip=BLACK)
    lathe(p, [(.208, -.088), (.14, .01), (0, .04)], at, BONE, PAINT, 16, dirt=0)
    lathe(p, [(0, -.05), (.05, -.035), (.065, 0), (0, .035)], at, V((1, .7, .4)), LAMP, 10)
    pts = [V((.08, -.05, 3.05 - i * .5 + .02 * sin(i * 2))) for i in range(6)]
    tube(p, pts, .008, BLACK, PAINT)
    plank(p, (.26, .12, .2), place(0, -.13, 1.45, yaw=0), GUN, PAINT, .012, wear=.9)
    return p


def stake():
    p = Prop('Stake')
    lean = rng.uniform(-.05, .05)
    plank(p, (.62, .055, .04), place(0, 0, .3, pitch=pi / 2 + lean), GREY, bevel=.007)
    plank(p, (.16, .058, .043), place(sin(lean) * .3, 0, .545, pitch=pi / 2 + lean), RED, PAINT, .007, wear=1, chip=BONE)
    return p


def tyre():
    p = Prop('Tyre')
    prof = [(.2, .03), (.24, .0), (.31, .0), (.345, .035), (.35, .1), (.345, .165), (.31, .2), (.24, .2), (.2, .17), (.2, .03)]
    lathe(p, prof, place(), tint('303234'), PAINT, 14, patch=.4)
    return p


# ------------------------------------------------------------------ assembly
world_nodes = []
meshes = {}


def put(build, x=0, y=0, z=0, yaw=0, name=None, ground=True, **kw):
    key = build if isinstance(build, str) else build.__name__
    if key not in meshes:
        meshes[key] = build().mesh(ground)
    me = meshes[key]
    ob = bpy.data.objects.new(name or me.name, me)
    ob.matrix_world = place(x, y, z, yaw, **kw)
    scene.collection.objects.link(ob)
    world_nodes.append(ob)
    return ob


def made(key, prop, ground=True):
    meshes[key] = prop.mesh(ground)
    return key


put(gantry, 0, 3.4)
for x in LAYOUT['bays']:
    put(bench, x, 1.0)
for x in (-1.7, 1.7):
    put(divider, x, .1)
far_stand = made('stand_far', stand(True))
low, tall, single = (made(k, sandbags(k, r)) for k, r in (('Bags_low', [3, 2]), ('Bags_tall', [4, 3, 3]), ('Bags_row', [4])))
put(tall, -6.6, 1.0, yaw=.08)
put(tall, 6.7, .95, yaw=pi - .1)
put(low, -7.3, -.9, yaw=pi / 2 + .1)
put(crate, 5.0, -1.2, yaw=-.5)
put(crate, 5.1, -1.24, .425, yaw=-.2)
put(crate, -5.2, -1.1, yaw=.45)
put(drum, -6.3, -2.2, yaw=1)
put(drum, -6.9, -2.75, yaw=2.4)
put(drum, 7.1, 3.6, yaw=.7)
for x in (-4, 0, 4):
    put(fence, x, -5.4, yaw=pi)
for s in (-1, 1):
    for y in (-3.3, .7):
        put(fence, s * 8.35, y, yaw=-s * pi / 2)
for m, side in zip(LAYOUT['distances'], (-1, 1, -1, 1)):
    x = {10: 5.4, 25: 8.2, 50: 8.9, 75: 7.6}[m]
    put(made(f's{m}', distance_sign(m)), side * x, m + .3, yaw=side * -.1)
for t in LAYOUT['targets']:
    put(stand if t['d'] < 40 else far_stand, t['x'], t['d'])
for i, y in enumerate((14, 44)):
    put(lamp_post, -7.6, y)
    put(lamp_post, 7.6, y + 1.5, yaw=.0, scale=(-1, 1, 1))
for m in LAYOUT['movers']:
    put(made('t' + m['id'], rails(m['span'])), 0, m['d'])
put(backstop, 0, 79)
for x in (-3.3, .1, 3.2):
    put(single, x, 78.55, yaw=rng.uniform(-.05, .05))
for y in range(5, 76, 7):
    for x in (-5.1, 5.1):
        if min(abs(y - m['d']) for m in LAYOUT['movers']) > 1.2:
            put(stake, x, y, yaw=rng.uniform(-.3, .3))
for x, y, z in ((-7.2, 9, 0), (-7.15, 9.05, .2), (-6.55, 9.5, 0), (7.1, 20.6, 0), (7.15, 20.5, .2), (7.05, 20.6, .4)):
    put(tyre, x, y, z, yaw=x)

target = made('plate', plate('Live_Plate'), False)
put(target, 0, -12, 0, name='Live_Plate')
put(trolley, 0, -14, 0, name='Live_Trolley')


def count(me):
    return sum(len(f.vertices) - 2 for f in me.polygons)


static = sum(count(o.data) for o in world_nodes if not o.name.startswith('Live_'))
moving = count(meshes['plate']) * (len(LAYOUT['targets']) + 2) + count(meshes['trolley']) * 2
print('TRIANGLES', json.dumps({k: count(m) for k, m in meshes.items()}))
print('TOTAL', static, '+', moving, '=', static + moving)
assert static + moving < 60000

if not opt.draft:
    OUT.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(filepath=str(OUT / 'range.glb'), export_format='GLB', export_image_format='JPEG',
                              export_image_quality=84, export_animations=False, export_extras=False,
                              export_vertex_color='NAME', export_vertex_color_name='Paint', export_all_vertex_colors=False,
                              export_cameras=False, export_lights=False)
    print('SIZE', (OUT / 'range.glb').stat().st_size)

# ------------------------------------------------------------------ proofs
if opt.proof:
    opt.proof.mkdir(parents=True, exist_ok=True)
    for t in LAYOUT['targets']:
        put(target, t['x'], t['d'] + .02 - .02, LAYOUT['hinge'])
    for m in LAYOUT['movers']:
        put('trolley', -1.5, m['d'])
        put(target, -1.5, m['d'], .44)
    bpy.ops.mesh.primitive_plane_add(size=240, location=(0, 40, 0))
    soil = bpy.data.materials.new('soil')
    soil.use_nodes = True
    soil.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (.06, .05, .038, 1)
    soil.node_tree.nodes['Principled BSDF'].inputs['Roughness'].default_value = .95
    bpy.context.object.data.materials.append(soil)
    w = bpy.data.worlds.new('sky')
    scene.world = w
    w.use_nodes = True
    w.node_tree.nodes['Background'].inputs[0].default_value = (.3, .38, .5, 1)
    w.node_tree.nodes['Background'].inputs[1].default_value = .7
    sun = bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN'))
    sun.data.energy, sun.data.angle = 3.4, .03
    sun.rotation_euler = V((-.42, .7, -.58)).to_track_quat('-Z', 'Y').to_euler()
    scene.collection.objects.link(sun)
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    scene.collection.objects.link(cam)
    scene.camera = cam
    scene.render.engine = 'BLENDER_EEVEE'
    scene.render.resolution_x, scene.render.resolution_y = 1200, 750
    scene.view_settings.view_transform = 'AgX'
    for name, eye, look, lens in [
            ('line', (0, -4.6, 1.8), (0, 6, 1.3), 24), ('bench', (1.5, -.7, 1.75), (-.1, 1.05, .8), 32),
            ('target', (-1.2, 7.4, 1.5), (-2.45, 10, .85), 45), ('mover', (.6, 14.2, 1.3), (-1.5, 17, .8), 40),
            ('props', (3.2, 1.1, 1.8), (5.6, -1.7, .4), 34), ('stop', (3, 71, 2.2), (-.6, 79, 1), 30),
            ('sign', (-2.4, 7.4, 1.6), (-5.4, 10.4, 1.1), 40), ('left', (-3, -.6, 1.7), (-7.6, 3, 1), 26)]:
        cam.location = eye
        cam.data.lens = lens
        cam.rotation_euler = (V(look) - V(eye)).to_track_quat('-Z', 'Y').to_euler()
        scene.render.filepath = str(opt.proof / (name + '.png'))
        bpy.ops.render.render(write_still=True)

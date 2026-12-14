"""Fit Exactly's flat, unskinned pair to the zombieForest actor in Blender.
See docs/blackwood/arms.md for the source and texture packing step.
"""

from pathlib import Path

import bmesh
import bpy
from mathutils import Matrix
from mathutils import Vector as V

ROOT = Path(__file__).resolve().parents[2]
RAW = ROOT / "assets/raw/weapons/imports"
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.context.preferences.filepaths.save_version = 0
bpy.ops.import_scene.gltf(filepath=str(ROOT / "public/models/blackwood/arms.glb"))
for obj in list(bpy.context.scene.objects):
    if obj.type == "MESH":
        bpy.data.objects.remove(obj, do_unlink=True)
bpy.ops.import_scene.gltf(filepath=str(RAW / "gloves.glb"))
source = next(o for o in bpy.context.selected_objects if o.type == "MESH")
world = source.matrix_world.copy()
# Landmarks in the source mesh, mirrored at the median plane.
digits = {
    "Index": [(27, 294, 260), (20, 372, 252), (23, 424, 244), (20, 480, 241)],
    "Middle": [(30, 300, 317), (25, 390, 315), (31, 441, 315), (34, 500, 315)],
    "Ring": [(28, 295, 369), (20, 371, 378), (24, 425, 388), (22, 476, 391)],
    "Little": [(24, 279, 414), (10, 337, 432), (5, 377, 443), (10, 419, 447)],
    "Thumb": [(-24, 132, 255), (-64, 205, 201), (-110, 248, 166), (-150, 289, 137)],
}


def smooth(t):
    t = max(0, min(t, 1))
    return t * t * (3 - 2 * t)


def relax_web(mesh, source_positions):
    """Keep the leather pad round where the thumb leaves the palm.

    Fit the web as a sheet with local rigidity. Each iteration aligns the source
    one-ring of every vertex with its neighbours, then solves positions for
    those rotations. Weld UV seams for this calculation only.
    """
    import numpy as np

    src, index, ids = np.unique(np.round(source_positions, 3), axis=0, return_index=True, return_inverse=True)
    ids = ids.ravel()
    raw = np.array([v.co[:] for v in mesh.vertices]) * 1000
    target = raw[index]
    x, h, z = src.T
    radius = ((x + 43) / 95) ** 2 + ((h - 178) / 112) ** 2 + ((z - 224) / 96) ** 2
    inside = radius < 1
    order = np.argsort(~inside)
    rank = order.argsort()
    n = inside.sum()
    edges = np.unique(np.sort(rank[ids[np.array([e.vertices[:] for e in mesh.edges])]], axis=1), axis=0)
    i, j = edges[(edges[:, 0] < n) & (edges[:, 0] != edges[:, 1])].T
    pos = target[order].copy()
    rest = src[order] * 0.397
    # Map source x,h,z to Blender coordinates in the left palm frame.
    rest = rest[:, [1, 2, 0]] * [1, -1, -1]
    d = rest[i] - rest[j]
    weights = 1 / np.maximum(1, np.linalg.norm(d, axis=1) / 5)
    # Constrain the periphery and let the pinched transition relax.
    pin = 0.025 + 1.4 * radius[order[:n]] ** 3
    lhs = np.diag(pin)
    np.add.at(lhs, (i, i), weights)
    inner = j < n
    ii, jj = i[inner], j[inner]
    np.add.at(lhs, (jj, jj), weights[inner])
    lhs[ii, jj] = lhs[jj, ii] = -weights[inner]
    solve = np.linalg.inv(lhs)
    bias = pin[:, None] * pos[:n]
    np.add.at(bias, i[~inner], weights[~inner, None] * pos[j[~inner]])
    for _ in range(12):
        cov = np.zeros((n, 3, 3))
        outer = (pos[i] - pos[j])[:, :, None] * d[:, None, :] * weights[:, None, None]
        np.add.at(cov, i, outer)
        np.add.at(cov, jj, outer[inner])
        u, _, vh = np.linalg.svd(cov)
        u[:, :, 2] *= np.linalg.det(u @ vh)[:, None]
        rot = u @ vh
        avg = rot[i].copy()
        avg[inner] = (avg[inner] + rot[jj]) * 0.5
        delta = (avg @ d[:, :, None])[:, :, 0] * weights[:, None]
        rhs = bias.copy()
        np.add.at(rhs, i, delta)
        np.add.at(rhs, jj, -delta[inner])
        pos[:n] = solve @ rhs
    for k in np.flatnonzero(inside[ids]):
        mesh.vertices[int(k)].co = pos[rank[ids[k]]] * 0.001


def fit(side):
    left = side == "L"
    rig = bpy.data.objects["FieldRig_" + side]
    if left:
        # The imported glove needs an opposed thumb, with its pivots inside
        # the three actual phalanges. Edit the bind pose before assigning skin.
        bpy.context.view_layer.objects.active = rig
        rig.select_set(True)
        bpy.ops.object.mode_set(mode="EDIT")
        trace = [(-41, -27, 8), (-39, -16, -17), (-34, -5, -37), (-22, -5, -58)]
        for i in range(3):
            joint = rig.data.edit_bones["Thumb_0" + str(i + 1) + "_L"]
            joint.head, joint.tail = [V((x, -z, y)) * 0.001 for x, y, z in trace[i : i + 2]]
        bpy.ops.object.mode_set(mode="OBJECT")
    mesh = source.data.copy()
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if ((world @ v.co).y < 0) != left], context="VERTS")
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new("Fingerless_" + side, mesh)
    bpy.context.scene.collection.objects.link(obj)
    obj.parent = rig
    groups = {b.name: obj.vertex_groups.new(name=b.name) for b in rig.data.bones}

    def bone(key):
        return rig.data.bones[key + "_" + side]

    def local(b):
        return V((b.x, b.z, -b.y)) * 1000

    # Straight palm, knuckle row, cuff. The wrist gets its own blend band.
    forward = V((1, 0, 0) if left else (0, 0, -1))
    normal = V((0, 1, 0) if left else (-1, 0, 0))
    # Both source palms run from index to pinky in absolute Z. The right
    # hand has the opposite chirality. Reversing just the palm twists each web.
    across = V((0, 0, 1) if left else (0, -0.982, 0.189))
    sleeve = bone("Sleeve")
    wrist = local(sleeve.head_local)
    if left:
        # Ease the heel down the forearm so the palm flows into the cuff.
        wrist += V((0, -14, 7))
    axis = local(sleeve.tail_local - sleeve.head_local).normalized()
    armrot = (-forward).rotation_difference(axis)
    row = V((8, -40, 0) if left else (30, 0, -2))
    # Build a moving orthogonal frame along each articulated digit.
    thumb_axis = V((-100, 105, -106)).normalized()
    thumb_base = V((-24, 132, 255))

    def station(p):
        return (p - thumb_base).dot(thumb_axis)

    curves = {}
    for name, landmarks in digits.items():
        bones = [bone(name + "_0" + str(i)) for i in (1, 2, 3)]
        target = [local(b.head_local) for b in bones] + [local(bones[-1].tail_local)]
        knots = list(map(V, landmarks))
        if name != "Thumb":
            target[-1] = target[-2].lerp(target[-1], 0.75 if left else 0.83)
        if name == "Thumb" and left:
            # Ring centres along the *diagonal* of the source thumb. Using the
            # fingers' height coordinate here collapses the thumb web.
            knots = list(map(V, [(-31, 124, 248), (-57, 192, 205), (-100, 242, 174), (-149, 285, 124)]))
        elif name == "Index" and not left:
            target[1].z -= 4
            target[2].z -= 3
        frames = []
        for i in range(4):
            tangent = (target[min(3, i + 1)] - target[max(0, i - 1)]).normalized()
            lateral = across if name != "Thumb" else forward
            if name == "Thumb":
                # Carry the same rest-space rotation down the thumb.
                base = Matrix((-normal, forward, across)).transposed()
                src = (knots[min(i + 1, 3)] - knots[max(i - 1, 0)]).normalized()
                frames.append((base @ src).rotation_difference(tangent).to_matrix() @ base)
            else:
                up = lateral.cross(tangent).normalized()
                frames.append(Matrix((-up if left else up, tangent, tangent.cross(up))).transposed())
        curves[name] = (knots, target, frames, bones)
    source_positions = []
    for v in mesh.vertices:
        a = world @ v.co * 1000
        x, h, z = a.x, a.z, abs(a.y)
        source_positions.append((x, h, z))
        p = V((x, h, z))
        wristblend = smooth((h - 15) / 272)
        palm = wrist.lerp(row, wristblend) - normal * ((x - 27) * 0.405) + across * ((z - 333) * 0.387)
        arm = (
            wrist
            + axis * (max(0, 35 - h) * 0.48 + max(0, -h - 185) * 0.57)
            + armrot @ (-normal * ((x - 29) * 0.4) + across * ((z - 333) * 0.4))
        )
        ratio = smooth((h + 19) / 122)
        point = arm.lerp(palm, ratio)
        weights = {bone("Palm"): ratio, sleeve: 1 - ratio}
        # Smooth the web between thumb and index in both the sculpt and the skin.
        web = smooth((-0.83 * x + 0.62 * (260 - z) - 15) / 65) * smooth((h - 70) / 64)
        if left:
            # The thumb fans away from the palm. The radial blend preserves
            # the pad at the base, even on the underside of the hand.
            web = smooth((station(p) + 20) / 101) * smooth((282 - z) / 54) * smooth((22 - x) / 57)
        thumb = web > 0 and z < 282 and h < 325
        if thumb or h > 248:
            name = (
                "Thumb"
                if thumb
                else (
                    "Index"
                    if z < 285 - 0.057 * (h - 305)
                    else "Middle"
                    if z < 344 + 0.046 * (h - 305)
                    else "Ring"
                    if z < 397 + 0.12 * (h - 305)
                    else "Little"
                )
            )
            knots, target, frames, bones = curves[name]
            progress = [q.y for q in knots]
            along = h if not thumb else 132 + (h - 132) * 0.47 + (255 - z) * 0.38 + (-24 - x) * 0.31
            if left and thumb:
                along = station(p)
                progress = [station(q) for q in knots]
            i = 0 if along < progress[1] else 1 if along < progress[2] else 2
            u = (along - progress[i]) / (progress[i + 1] - progress[i])
            t = max(0, min(1, u))
            delta = p - knots[i].lerp(knots[i + 1], u)
            goal = target[i].lerp(target[i + 1], u) + ((frames[i] @ delta).lerp(frames[i + 1] @ delta, t)) * (
                0.40 if thumb else 0.382
            )
            blend = smooth((along - 133) / 81) if thumb else smooth((h - 248) / 82)
            if thumb and left:
                blend = 1
            point = point.lerp(goal, blend * web if thumb else blend)
            b = i + u
            factors = [smooth((b - j + 0.22) / 0.44) for j in range(3)]
            if thumb:
                factors = [w * web for w in factors]
            weights = {
                bone("Palm"): 1 - factors[0],
                bones[0]: factors[0] - factors[1],
                bones[1]: factors[1] - factors[2],
                bones[2]: factors[2],
            }
        v.co = V((point.x, -point.z, point.y)) * 0.001
        for joint, value in weights.items():
            if value > 0:
                groups[joint.name].add([v.index], value, "REPLACE")
    if left:
        relax_web(mesh, source_positions)
    mesh.update()
    mesh.normals_split_custom_set([(0, 0, 0)] * len(mesh.loops))
    obj.modifiers.new("Glove", "ARMATURE").object = rig
    print(side, len(mesh.vertices), len(mesh.polygons))


for side in ["L", "R"]:
    fit(side)
for o in list(bpy.context.scene.objects):
    if o == source or o.type == "EMPTY" and not o.name.startswith("Grip_"):
        bpy.data.objects.remove(o, do_unlink=True)
bpy.ops.export_scene.gltf(
    filepath=str(RAW / "fitted.glb"),
    export_format="GLB",
    export_animations=False,
    export_skins=True,
    export_yup=True,
)

"""Hooded apparition: Sketchfab "Terrifying Hooded Horror Woman" (CC-BY 4.0, PurplePoint) -> runtime GLB.

Run headless with Blender 5.2 from the repo root:

  /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup --python tools/char_hooded.py -- \
      --src assets/raw/characters/hooded_horror_woman/terrifying_hooded_horror_woman.glb \
      --out public/models/characters/hooded_woman.glb

Options: --height 1.75 (m, rest-pose top of hood to sole)
         --simplify 0.5 --simplify-error 0.002  (meshoptimizer via `npx @gltf-transform/cli weld` +
             `simplify` on the exported GLB; 0 = off. Blender's Decimate was tried and rejected: it
             leaves blotchy faceting on the hood; meshopt at 0.5 is visually identical to 40k tris)
         --decimate 1.0 (Blender collapse ratio, kept only for comparison; 1 = off)
         --stats <json path> (clip/rig stats dump)

What it does
  * Bakes the Sketchfab wrapper chain (Sketchfab_model/root/GLTF_SceneRootNode/Armature_25 x0.01) into
    the armature and mesh, scales to --height, puts the soles at z=0. Output: glTF +Y up, metres, feet
    at y=0, faces +Z. Pose-bone translation keys are rescaled with the root (no bone scale anywhere).
  * Drops the unweighted, unanimated helper bones GLTF_created_0_rootJoint (Hips becomes the root) and
    headfront_17; renames the rest to Mixamo-style names the game's hitbox code knows (BONE_MAP).
  * Material: one opaque base-colour PBR material, metallic 0, roughness 0.88, WebP <= 1024 px
    (KHR_materials_specular dropped; texture alpha is fully opaque so no MASK).
  * Mesh: second (unused) UV map dropped, weights limited to 4 per vertex and normalised; after export
    the GLB is welded + simplified with meshoptimizer to ~20k tris.
  * Clips (exported as NLA tracks, 30 fps, every bone keyed):
      run    her own "Armature|RunFast|baselayer", re-grounded (lowest point of the cycle on the floor),
             horizontal hip drift removed (in place). Loop.
      idle   4 s loop: slow breathing, sway, head cocked under the hood, one small neck twitch.
      stare  2 s one-shot, ENDS HELD: head straightens and lifts to look dead ahead, slight cock, tremble.
      glide  2 s loop: legs trailing, toes pointed down, hips lifted 5 cm with a slow hover bob,
             forward lean, arms trailing - floating approach (engine moves the root).
      lunge  1.1 s one-shot: draw back, snap forward 0.3 m with both arms reaching and the head jerking,
             brief hold, settle back to the idle start pose (root returns to origin).
"""
import bpy, sys, os, json, math, argparse
from mathutils import Matrix, Vector, Quaternion

FPS = 30
TEX_SIZE = 1024
WEBP_QUALITY = 85
ROUGHNESS = 0.88

BONE_MAP = {
    "Hips_23": "Hips",
    "Spine02_22": "Spine",      # lowest spine segment (child of Hips)
    "Spine01_21": "Spine1",
    "Spine_20": "Spine2",       # top segment: carries shoulders and neck
    "neck_19": "Neck",
    "Head_18": "Head",
    "head_end_16": "HeadTop_End",
    "LeftShoulder_11": "LeftShoulder", "LeftArm_10": "LeftArm",
    "LeftForeArm_9": "LeftForeArm", "LeftHand_8": "LeftHand",
    "RightShoulder_15": "RightShoulder", "RightArm_14": "RightArm",
    "RightForeArm_13": "RightForeArm", "RightHand_12": "RightHand",
    "LeftUpLeg_3": "LeftUpLeg", "LeftLeg_2": "LeftLeg", "LeftFoot_1": "LeftFoot",
    "LeftToeBase_0": "LeftToeBase",
    "RightUpLeg_7": "RightUpLeg", "RightLeg_6": "RightLeg", "RightFoot_5": "RightFoot",
    "RightToeBase_4": "RightToeBase",
}
DROP_BONES = ("GLTF_created_0_rootJoint", "headfront_17")


def log(*a):
    print("[hooded]", *a, flush=True)


# ----------------------------------------------------------------------------- helpers

def channelbag(action):
    return action.layers[0].strips[0].channelbag(action.slots[0])


def eval_mesh_points(mesh):
    dg = bpy.context.evaluated_depsgraph_get()
    e = mesh.evaluated_get(dg)
    me = e.to_mesh()
    mw = mesh.matrix_world
    pts = [mw @ v.co for v in me.vertices]
    e.to_mesh_clear()
    return pts


def rest_points(arm, mesh):
    arm.data.pose_position = "REST"
    bpy.context.view_layer.update()
    pts = eval_mesh_points(mesh)
    arm.data.pose_position = "POSE"
    bpy.context.view_layer.update()
    return pts


def triangles(mesh):
    return sum(len(p.vertices) - 2 for p in mesh.data.polygons)


def select_only(objs, active):
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = active


# ----------------------------------------------------------------------------- materials

def upstream_image(sock):
    seen, stack = set(), [l.from_node for l in sock.links]
    while stack:
        n = stack.pop()
        if n in seen:
            continue
        seen.add(n)
        if n.type == "TEX_IMAGE" and n.image:
            return n.image
        for i in n.inputs:
            stack.extend(l.from_node for l in i.links)
    return None


def rebuild_materials(mesh):
    import numpy as np
    report = []
    for m in mesh.data.materials:
        nt = m.node_tree
        bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
        base = upstream_image(bsdf.inputs["Base Color"])
        for n in list(nt.nodes):
            nt.nodes.remove(n)
        out = nt.nodes.new("ShaderNodeOutputMaterial")
        b = nt.nodes.new("ShaderNodeBsdfPrincipled")
        nt.links.new(b.outputs["BSDF"], out.inputs["Surface"])
        b.inputs["Metallic"].default_value = 0.0
        b.inputs["Roughness"].default_value = ROUGHNESS
        b.inputs["Specular IOR Level"].default_value = 0.5
        alpha = "OPAQUE"
        if base is not None:
            if base.size[0] > TEX_SIZE or base.size[1] > TEX_SIZE:
                base.scale(TEX_SIZE, TEX_SIZE)
                base.pack()
            base.colorspace_settings.name = "sRGB"
            tn = nt.nodes.new("ShaderNodeTexImage")
            tn.image = base
            nt.links.new(tn.outputs["Color"], b.inputs["Base Color"])
            px = np.empty(base.size[0] * base.size[1] * base.channels, dtype=np.float32)
            base.pixels.foreach_get(px)
            if base.channels == 4 and (px[3::4] < 0.5).mean() > 0.001:
                alpha = "MASK"
                nt.links.new(tn.outputs["Alpha"], b.inputs["Alpha"])
                m.alpha_threshold = 0.5
        m.surface_render_method = "DITHERED"
        m.name = "hooded_woman"
        report.append({"material": m.name, "alpha": alpha, "texture": base and list(base.size),
                       "metallic": 0.0, "roughness": ROUGHNESS})
    for img in list(bpy.data.images):
        if img.users == 0:
            bpy.data.images.remove(img)
    return report


# ----------------------------------------------------------------------------- rig cleanup

def bake_wrapper(arm, mesh, height):
    """Unparent from the Sketchfab empties, scale to `height`, soles to z=0, apply all transforms."""
    pts = rest_points(arm, mesh)
    zmin = min(p.z for p in pts)
    zmax = max(p.z for p in pts)
    k = height / (zmax - zmin)
    aw = arm.matrix_world.copy()
    mw = mesh.matrix_world.copy()
    s_arm = aw.to_scale()
    if max(s_arm) - min(s_arm) > 1e-6:
        raise RuntimeError("non-uniform armature scale %s" % (s_arm,))
    W = Matrix.Translation((0, 0, -zmin * k)) @ Matrix.Scale(k, 4)
    for o in (mesh, arm):
        o.parent = None
    arm.matrix_world = W @ aw
    mesh.matrix_world = W @ mw
    for o in list(bpy.data.objects):
        if o not in (arm, mesh):
            bpy.data.objects.remove(o, do_unlink=True)
    bpy.context.view_layer.update()
    select_only([arm, mesh], arm)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    # pose-bone translations are in (old) armature units: rescale them with the root
    loc_scale = s_arm[0] * k
    for act in bpy.data.actions:
        for fc in channelbag(act).fcurves:
            if fc.data_path.endswith(".location"):
                for kp in fc.keyframe_points:
                    kp.co[1] *= loc_scale
                    kp.handle_left[1] *= loc_scale
                    kp.handle_right[1] *= loc_scale
                fc.update()
    mesh.parent = arm
    mesh.matrix_parent_inverse = Matrix.Identity(4)
    mesh.matrix_world = Matrix.Identity(4)
    for md in mesh.modifiers:
        if md.type == "ARMATURE":
            md.object = arm
    bpy.context.view_layer.update()
    return {"sourceRestHeight": round(zmax - zmin, 4), "scale": round(k, 5), "locScale": loc_scale}


def drop_and_rename_bones(arm, mesh):
    act = arm.animation_data.action
    cb = channelbag(act)
    for fc in list(cb.fcurves):
        if any('"%s"' % b in fc.data_path for b in DROP_BONES):
            cb.fcurves.remove(fc)
    removed_scale = 0
    for fc in list(cb.fcurves):
        if fc.data_path.endswith(".scale"):
            vals = [kp.co[1] for kp in fc.keyframe_points]
            if max(abs(v - 1) for v in vals) > 1e-3:
                raise RuntimeError("non-unit scale key on %s" % fc.data_path)
            cb.fcurves.remove(fc)
            removed_scale += 1
    select_only([arm], arm)
    bpy.ops.object.mode_set(mode="EDIT")
    eb = arm.data.edit_bones
    for n in DROP_BONES:
        if n in eb:
            for c in eb[n].children:
                c.use_connect = False
            eb.remove(eb[n])
    bpy.ops.object.mode_set(mode="OBJECT")
    for n in DROP_BONES:
        vg = mesh.vertex_groups.get(n)
        if vg:
            mesh.vertex_groups.remove(vg)
    for old, new in BONE_MAP.items():
        arm.data.bones[old].name = new  # fixes vertex groups + fcurve paths
    left = [b.name for b in arm.data.bones if b.name not in BONE_MAP.values()]
    if left:
        raise RuntimeError("unmapped bones %s" % left)
    for pb in arm.pose.bones:
        pb.rotation_mode = "QUATERNION"
    arm.name = "hooded_woman"
    arm.data.name = "hooded_woman_rig"
    mesh.name = "hooded_woman_body"
    mesh.data.name = "hooded_woman_body"
    return removed_scale


def decimate(mesh, ratio):
    before = triangles(mesh)
    if ratio < 1.0:
        select_only([mesh], mesh)
        md = mesh.modifiers.new("dec", "DECIMATE")
        md.decimate_type = "COLLAPSE"
        md.ratio = ratio
        md.use_collapse_triangulate = True
        while mesh.modifiers[0] != md:
            bpy.ops.object.modifier_move_up(modifier=md.name)
        bpy.ops.object.modifier_apply(modifier=md.name)
    while len(mesh.data.uv_layers) > 1:
        mesh.data.uv_layers.remove(mesh.data.uv_layers[-1])
    select_only([mesh], mesh)
    bpy.ops.object.vertex_group_clean(group_select_mode="ALL", limit=0.01)
    bpy.ops.object.vertex_group_limit_total(group_select_mode="ALL", limit=4)
    bpy.ops.object.vertex_group_normalize_all(group_select_mode="ALL", lock_active=False)
    return before, triangles(mesh)


# ----------------------------------------------------------------------------- run clip

def fix_run(arm, mesh, act):
    """Re-ground the cycle (lowest mesh point -> z=0) and remove linear horizontal hip drift."""
    sc = bpy.context.scene
    arm.animation_data.action = act
    arm.animation_data.action_slot = act.slots[0]
    f0, f1 = int(act.frame_range[0]), int(act.frame_range[1])
    zmins, hips = [], []
    for f in range(f0, f1 + 1):
        sc.frame_set(f)
        zmins.append(min(p.z for p in eval_mesh_points(mesh)))
        hips.append(arm.pose.bones["Hips"].head.copy())
    ground = min(zmins)
    drift = hips[-1] - hips[0]
    m3i = arm.data.bones["Hips"].matrix_local.to_3x3().inverted()
    cb = channelbag(act)
    fcs = [cb.fcurves.find('pose.bones["Hips"].location', index=i) for i in range(3)]
    keys_t = sorted({kp.co[0] for fc in fcs for kp in fc.keyframe_points})
    if len(keys_t) != f1 - f0 + 1:
        log("WARN hips location keys", len(keys_t), "frames", f1 - f0 + 1)
    for fc in fcs:
        for kp in fc.keyframe_points:
            t = (kp.co[0] - f0) / (f1 - f0)
            dw = Vector((-drift.x * t, -drift.y * t, -ground))
            dl = m3i @ dw
            d = dl[fc.array_index]
            kp.co[1] += d
            kp.handle_left[1] += d
            kp.handle_right[1] += d
        fc.update()
    act.name = "run"
    return {"groundShift": round(-ground, 4), "hipDrift": [round(drift.x, 4), round(drift.y, 4)],
            "frames": [f0, f1]}


# ----------------------------------------------------------------------------- procedural clips

AX = {"X": Vector((1, 0, 0)), "Y": Vector((0, 1, 0)), "Z": Vector((0, 0, 1))}
# Blender world axes for the rig (character faces -Y, her left is +X):
#   X+ : upward bones lean FORWARD, downward bones (arms/legs) swing BACK
#   Y+ : upward bones tilt to HER LEFT, downward bones swing to her RIGHT
#   Z+ : yaw to HER LEFT


def ss(a, b, t):
    """smoothstep 0..1 between a and b"""
    if t <= a:
        return 0.0
    if t >= b:
        return 1.0
    x = (t - a) / (b - a)
    return x * x * (3 - 2 * x)


def lerp_pose(a, b, w):
    out = {}
    for bone in set(a) | set(b):
        ra, rb = a.get(bone, {}), b.get(bone, {})
        out[bone] = {k: ra.get(k, 0.0) * (1 - w) + rb.get(k, 0.0) * w for k in set(ra) | set(rb)}
    return out


def add_pose(a, b, w=1.0):
    out = {k: dict(v) for k, v in a.items()}
    for bone, r in b.items():
        d = out.setdefault(bone, {})
        for k, v in r.items():
            d[k] = d.get(k, 0.0) + v * w
    return out


def idle_pose(t):
    T = 4.0
    w = 2 * math.pi / T
    s = math.sin
    tw = math.exp(-((t - 2.6) / 0.07) ** 2)  # neck twitch at 2.6 s
    return {
        "Hips": {"Y": 1.0 * s(w * t)},
        "LeftUpLeg": {"Y": -1.0 * s(w * t)}, "RightUpLeg": {"Y": -1.0 * s(w * t)},
        "Spine": {"X": 2 + 0.8 * s(w * t), "Y": -0.6 * s(w * t)},
        "Spine1": {"X": 2 + 0.8 * s(w * t + 0.4)},
        "Spine2": {"X": 2 + 0.7 * s(w * t + 0.8), "Y": -0.4 * s(w * t)},
        "LeftShoulder": {"Y": 1.0 + 0.6 * s(w * t + 0.8)},
        "RightShoulder": {"Y": -1.0 - 0.6 * s(w * t + 0.8)},
        "Neck": {"X": 6, "Y": 3 + 1.0 * s(w * t + 1.0)},
        "Head": {"X": 8 + 1.5 * s(w * t + 1.5), "Y": 10 + 2.0 * s(w * t + 1.2) - 4 * tw,
                 "Z": 3.0 * s(w * t) + 6 * tw},
        "LeftArm": {"X": 1.5 * s(w * t + 2.0)}, "RightArm": {"X": 1.5 * s(w * t + 2.3)},
        "LeftForeArm": {"X": -4 + 1.0 * s(w * t + 2.5)}, "RightForeArm": {"X": -4 + 1.0 * s(w * t + 2.8)},
        "LeftHand": {"X": -6}, "RightHand": {"X": -6},
    }, Vector((0, 0, 0))


def stare_pose(t):
    p0, _ = idle_pose(0.0)
    tgt = {
        "Spine": {"X": 0.5}, "Spine1": {"X": 0.5}, "Spine2": {"X": 0.0},
        "LeftShoulder": {"Y": 2.5}, "RightShoulder": {"Y": -2.5},
        "Neck": {"X": 2, "Y": -2},
        "Head": {"X": -5, "Y": -9, "Z": 0},
        "LeftForeArm": {"X": -6}, "RightForeArm": {"X": -6},
        "LeftHand": {"X": -10}, "RightHand": {"X": -10},
    }
    w = ss(0.15, 1.5, t)
    p = lerp_pose(p0, {**p0, **{k: {**p0.get(k, {}), **v} for k, v in tgt.items()}}, w)
    trem = 0.5 * math.sin(2 * math.pi * 7.0 * t) * ss(1.2, 1.6, t)
    p = add_pose(p, {"Head": {"Z": trem, "X": 0.3 * trem}})
    return p, Vector((0, 0, 0))


def glide_pose(t):
    T = 2.0
    w = 2 * math.pi / T
    s = math.sin
    return {
        "Hips": {"X": 6, "Y": 1.0 * s(w * t)},
        "LeftUpLeg": {"X": 8, "Y": -1.0 * s(w * t)}, "RightUpLeg": {"X": 6, "Y": -1.0 * s(w * t)},
        "LeftLeg": {"X": 10 + 1.5 * s(w * t)}, "RightLeg": {"X": 12 + 1.5 * s(w * t + 0.6)},
        "LeftFoot": {"X": 28}, "RightFoot": {"X": 25},
        "Spine": {"X": 3}, "Spine1": {"X": 3}, "Spine2": {"X": 2},
        "Neck": {"X": 0},
        "Head": {"X": -10 + 1.0 * s(w * t + 1.0), "Y": 4 + 2.0 * s(w * t + 0.5)},
        "LeftShoulder": {"Y": 1.5}, "RightShoulder": {"Y": -1.5},
        "LeftArm": {"X": 14 + 2.0 * s(w * t + 1.5), "Y": -7}, "RightArm": {"X": 14 + 2.0 * s(w * t + 1.8), "Y": 7},
        "LeftForeArm": {"X": 8 + 2.0 * s(w * t + 2.0)}, "RightForeArm": {"X": 8 + 2.0 * s(w * t + 2.3)},
        "LeftHand": {"X": 12 + 3 * s(w * t + 2.5)}, "RightHand": {"X": 12 + 3 * s(w * t + 2.8)},
    }, Vector((0, 0, 0.05 + 0.015 * s(w * t)))


LUNGE_BACK = {
    "Spine": {"X": -4}, "Spine1": {"X": -3}, "Spine2": {"X": -2},
    "Neck": {"X": -2}, "Head": {"X": -6, "Y": 4},
    "LeftArm": {"X": 8, "Y": -6}, "RightArm": {"X": 8, "Y": 6},
    "LeftShoulder": {"X": 4}, "RightShoulder": {"X": 4},
}
LUNGE_SNAP = {
    "Hips": {"X": 10},
    "LeftUpLeg": {"X": -6}, "RightUpLeg": {"X": -6},
    "Spine": {"X": 8}, "Spine1": {"X": 7}, "Spine2": {"X": 5},
    "LeftShoulder": {"X": -8}, "RightShoulder": {"X": -8},
    "Neck": {"X": -6},
    "Head": {"X": -22, "Y": -14, "Z": 6},
    "LeftArm": {"X": -70, "Y": -10}, "RightArm": {"X": -78, "Y": 10},
    "LeftForeArm": {"X": -14}, "RightForeArm": {"X": -10},
    "LeftHand": {"X": 22}, "RightHand": {"X": 22},
}


def lunge_pose(t):
    p0, _ = idle_pose(0.0)
    back = ss(0.0, 0.28, t) * (1 - ss(0.28, 0.42, t))
    snap = ss(0.28, 0.45, t) * (1 - ss(0.72, 1.1, t))
    p = add_pose(p0, LUNGE_BACK, back)
    p = add_pose(p, LUNGE_SNAP, snap)
    jit = math.sin(2 * math.pi * 9 * t) * ss(0.45, 0.5, t) * (1 - ss(0.62, 0.72, t))
    p = add_pose(p, {"Head": {"Y": 3 * jit, "Z": 2 * jit}})
    off = Vector((0, 0.05 * back - 0.30 * snap, -0.04 * snap))
    return p, off


def bake_procedural(arm, name, fn, dur):
    act = bpy.data.actions.new(name)
    ad = arm.animation_data
    ad.action = act
    n = int(round(dur * FPS))
    rest3 = {b.name: b.matrix_local.to_3x3().normalized() for b in arm.data.bones}
    for f in range(n + 1):
        t = f / FPS
        pose, hip_off = fn(t)
        for pb in arm.pose.bones:
            r = pose.get(pb.name, {})
            m3i = rest3[pb.name].inverted()
            q = Quaternion()
            for ax in ("X", "Y", "Z"):
                d = r.get(ax, 0.0)
                if d:
                    q = q @ Quaternion(m3i @ AX[ax], math.radians(d))
            pb.rotation_quaternion = q
            pb.location = (m3i @ hip_off) if pb.name == "Hips" else Vector()
            pb.keyframe_insert("rotation_quaternion", frame=f + 1, group=pb.name)
            pb.keyframe_insert("location", frame=f + 1, group=pb.name)
    for fc in channelbag(act).fcurves:
        for kp in fc.keyframe_points:
            kp.interpolation = "LINEAR"
    return act


# ----------------------------------------------------------------------------- stats

def sample(arm, act, bones):
    sc = bpy.context.scene
    arm.animation_data.action = act
    arm.animation_data.action_slot = act.slots[0]
    f0, f1 = int(act.frame_range[0]), int(act.frame_range[1])
    out = []
    for f in range(f0, f1 + 1):
        sc.frame_set(f)
        d = {}
        for b in bones:
            pb = arm.pose.bones[b]
            d[b] = (pb.head.copy(), pb.tail.copy(), pb.matrix.to_quaternion())
        out.append(d)
    return out


def seam_deg(arm, act):
    s = sample(arm, act, [b.name for b in arm.data.bones])
    a, b = s[0], s[-1]
    worst = 0.0
    for bone in a:
        d = math.degrees(a[bone][2].rotation_difference(b[bone][2]).angle)
        worst = max(worst, min(d, 360 - d))
    return round(worst, 2)


def run_speed_estimate(arm, act):
    """In-place run: ground speed ~ backward speed of the planted foot (toe tip) relative to the hips."""
    s = sample(arm, act, ["Hips", "LeftToeBase", "RightToeBase", "LeftFoot", "RightFoot"])
    n = len(s)
    zs = [min(fr["LeftToeBase"][1].z, fr["RightToeBase"][1].z, fr["LeftFoot"][0].z, fr["RightFoot"][0].z)
          for fr in s]
    zmin = min(zs)
    vels, info = [], []
    for i in range(n - 1):
        for side in ("Left", "Right"):
            p0 = s[i][side + "ToeBase"][1]
            p1 = s[i + 1][side + "ToeBase"][1]
            if max(p0.z, p1.z) < zmin + 0.06:
                v = (p1.y - p0.y) * FPS  # +Y = backward
                vels.append(v)
                info.append((i, side, round(v, 2)))
    # stride: max fore-aft separation of the two toes
    sep = max(abs(fr["LeftToeBase"][1].y - fr["RightToeBase"][1].y) for fr in s)
    dur = (n - 1) / FPS
    return {"contactSamples": info, "plantSpeed": round(sum(vels) / len(vels), 2) if vels else None,
            "maxToeSeparation": round(sep, 3), "strideSpeed": round(2 * sep / dur, 2),
            "lowestFootZ": round(zmin, 3)}


def lunge_reach(arm, act):
    s = sample(arm, act, ["Hips", "LeftHand", "RightHand", "Head"])
    h0 = s[0]["Hips"][0]
    best = None
    for i, fr in enumerate(s):
        for hand in ("LeftHand", "RightHand"):
            fwd = -(fr[hand][1].y - h0.y)
            if best is None or fwd > best[0]:
                best = (fwd, i, hand, fr[hand][1].z)
    return {"hitTime": round(best[1] / FPS, 3), "hitReach": round(best[0], 3),
            "note": "%s hand tip furthest forward, %.2f m ahead of the start hips, %.2f m high" % (
                best[2], best[0], best[3])}


def rig_report(arm, mesh):
    b = {x.name: x for x in arm.data.bones}
    pts = rest_points(arm, mesh)
    return {
        "restHeight": round(max(p.z for p in pts) - min(p.z for p in pts), 3),
        "restHeadZ": round(b["Head"].head_local.z, 3),
        "restHeadTopZ": round(b["HeadTop_End"].head_local.z, 3),
        "restNeckZ": round(b["Neck"].head_local.z, 3),
        "restHipsZ": round(b["Hips"].head_local.z, 3),
        "restSpine2Z": round(b["Spine2"].head_local.z, 3),
        "meshMaxZ": round(max(p.z for p in pts), 3),
        "halfWidthX": round(max(abs(p.x) for p in pts), 3),
        "depthY": [round(min(p.y for p in pts), 3), round(max(p.y for p in pts), 3)],
        "headCentre": [round(v, 3) for v in (b["Head"].head_local * 0.58 + b["HeadTop_End"].head_local * 0.42)],
    }


# ----------------------------------------------------------------------------- main

def build_nla(arm, actions):
    ad = arm.animation_data
    ad.action = None
    for tr in list(ad.nla_tracks):
        ad.nla_tracks.remove(tr)
    for act in actions:
        tr = ad.nla_tracks.new()
        tr.name = act.name
        st = tr.strips.new(act.name, int(act.frame_range[0]), act)
        if st.action_slot is None and len(act.slots):
            st.action_slot = act.slots[0]


def export(path):
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=path, export_format="GLB", export_yup=True,
        export_animations=True, export_animation_mode="NLA_TRACKS",
        export_anim_slide_to_zero=True, export_force_sampling=True,
        export_optimize_animation_size=True, export_optimize_animation_keep_anim_armature=True,
        export_reset_pose_bones=True, export_rest_position_armature=True,
        export_skins=True, export_influence_nb=4, export_def_bones=False,
        export_image_format="WEBP", export_image_quality=WEBP_QUALITY,
        export_tangents=False, export_texcoords=True, export_normals=True,
        export_materials="EXPORT", export_cameras=False, export_lights=False,
        export_extras=False, use_selection=False,
    )


def simplify_glb(path, ratio, err):
    """weld + meshoptimizer simplify in place with the repo's gltf-transform CLI; returns triangle count."""
    import subprocess, tempfile, struct
    tmp = tempfile.mkdtemp(prefix="hooded_")
    w = os.path.join(tmp, "weld.glb")
    s = os.path.join(tmp, "simp.glb")
    subprocess.run(["npx", "@gltf-transform/cli", "weld", path, w], check=True)
    subprocess.run(["npx", "@gltf-transform/cli", "simplify", w, s, "--ratio", str(ratio),
                    "--error", str(err)], check=True)
    os.replace(s, path)
    os.remove(w)
    os.rmdir(tmp)
    b = open(path, "rb").read()
    js = json.loads(b[20:20 + struct.unpack("<I", b[12:16])[0]])
    return sum(js["accessors"][p["indices"]]["count"] // 3 for m in js["meshes"] for p in m["primitives"])


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--height", type=float, default=1.75)
    ap.add_argument("--decimate", type=float, default=1.0)
    ap.add_argument("--simplify", type=float, default=0.5)
    ap.add_argument("--simplify-error", type=float, default=0.002)
    ap.add_argument("--stats", default=None)
    a = ap.parse_args(argv)

    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    sc.render.fps, sc.render.fps_base = FPS, 1.0
    bpy.ops.import_scene.gltf(filepath=os.path.abspath(a.src))
    arm = next(o for o in bpy.data.objects if o.type == "ARMATURE")
    mesh = next(o for o in bpy.data.objects if o.type == "MESH"
                and any(m.type == "ARMATURE" for m in o.modifiers))
    stats = {"source": os.path.basename(a.src)}
    stats["bake"] = bake_wrapper(arm, mesh, a.height)
    stats["removedScaleCurves"] = drop_and_rename_bones(arm, mesh)
    run = arm.animation_data.action
    stats["run"] = fix_run(arm, mesh, run)
    stats["tris"] = dict(zip(("before", "after"), decimate(mesh, a.decimate)))
    stats["materials"] = rebuild_materials(mesh)

    acts = [run]
    for name, fn, dur in (("idle", idle_pose, 4.0), ("stare", stare_pose, 2.0),
                          ("glide", glide_pose, 2.0), ("lunge", lunge_pose, 1.1)):
        acts.append(bake_procedural(arm, name, fn, dur))
    clips = {}
    for act in acts:
        f0, f1 = act.frame_range
        clips[act.name] = {"duration": round((f1 - f0) / FPS, 4), "seamDeg": seam_deg(arm, act)}
    clips["run"].update(run_speed_estimate(arm, run))
    clips["lunge"].update(lunge_reach(arm, bpy.data.actions["lunge"]))
    stats["clips"] = clips
    arm.animation_data.action = None
    for pb in arm.pose.bones:
        pb.matrix_basis.identity()
    stats["rig"] = rig_report(arm, mesh)
    stats["bones"] = [b.name for b in arm.data.bones]
    mx = max(len([g for g in v.groups if g.weight > 0]) for v in mesh.data.vertices)
    stats["maxInfluences"] = mx
    build_nla(arm, acts)
    export(a.out)
    if a.simplify > 0:
        stats["tris"]["after"] = simplify_glb(a.out, a.simplify, a.simplify_error)
    stats["fileBytes"] = os.path.getsize(a.out)
    log("STATS", json.dumps(stats))
    if a.stats:
        with open(a.stats, "w") as f:
            json.dump(stats, f, indent=1)


main()

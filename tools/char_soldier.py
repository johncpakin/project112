"""Zombie Soldier Mutation -> public/models/characters/soldier_mutation.glb (encounter / mini-boss).

Source: assets/raw/characters/zombie_soldier_mutation/zombie_solider_mutation.glb
        "Zombie Soldier Mutation" by LostBoyz2078 (Sketchfab), CC-BY-NC 4.0 (NON-COMMERCIAL).

Run headless with Blender 5.2 from the repo root:

  /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup --python tools/char_soldier.py -- \
      --src assets/raw/characters/zombie_soldier_mutation/zombie_solider_mutation.glb \
      --pack assets/raw/zombie/scary-zombie-pack --set2 assets/raw/zombie/mixamo-set2 \
      --out public/models/characters/soldier_mutation.glb \
      --segments convulse:0:3:0,burst:3:6:0 --reveal 0.5:1.5 \
      --retarget all --tentacle-loop 0:6 --report /path/to/soldier_report.json

What it does
  * bones: Sketchfab "_NN" suffixes stripped (b_Hips_9 -> b_Hips; GLTF_created_0_rootJoint -> root,
    mutation_1 -> mutation). The non-joint helper nodes (b_IK_*, b_*Weapon, finger-tip *4 nodes, the
    "NNNN_EDF_zombie_SK_NNN" mesh-group nodes and the Sketchfab wrapper chain) are dropped.
  * scale/orientation: the wrapper transforms are baked into the vertices and bone rest pose (no node
    scale anywhere); +Y up, metres, feet at y=0, faces +Z, top of the head = --height (default 1.80 m).
  * clips: the model's own 6 s clip is resampled onto the normalised rig as `mutate_full` and split by
    time (--segments) into `convulse` (0-3 s) / `burst` (3-6 s); --reveal authors `survivor_idle` (worms
    hidden) and `mutate` (worms erupt, then the full clip) — the source has no worm-free phase. Mixamo zombie clips (Ch10 rig) are
    retargeted by per-bone world-rotation transfer (see tools/convert_zombie.py for the method):
        Tw(b,t) = Sw(b,t) * Sw_rest(b)^-1 * C(b) * Tw_rest(b)
    with C(b) the min-arc rotation taking the target rest bone direction onto the source T-pose bone
    direction, hips translation scaled by the hip-height ratio. Tentacle bones are not driven by Mixamo:
    they get the writhing of the model's own turned-phase loop layered on (cycled), so the worms keep
    moving while he walks / attacks.
  * materials rebuilt: base colour (+ normal, + the small emissive lamp), metallic 0, roughness 0.9;
    alpha MASK where the texture really cuts out, else OPAQUE; WebP <= 1024 px, 4 weights / vertex.
"""
import bpy, sys, os, json, math, re, argparse
from mathutils import Matrix, Vector, Quaternion

FPS = 30
TEX_SIZE = 1024
EMISSIVE_SIZE = 256
WEBP_QUALITY = 85
ROUGHNESS = 0.9
HIDDEN = 0.02   # tentacle scale while the worms are "inside" him


def log(*a):
    print("[soldier]", *a, flush=True)


# ----------------------------------------------------------------------------- generic helpers

def clean(name):
    if name == "GLTF_created_0_rootJoint":
        return "root"
    return re.sub(r"_\d+$", "", name)


def canon_mix(name):
    """'mixamorig5:LeftHand' / 'mixamorig:LeftHand_24' -> 'LeftHand'."""
    return re.sub(r"_\d+$", "", name.split(":")[-1])


def import_any(path):
    before = set(bpy.data.objects)
    if path.lower().endswith(".fbx"):
        bpy.ops.import_scene.fbx(filepath=path)
    else:
        bpy.ops.import_scene.gltf(filepath=path)
    return [o for o in bpy.data.objects if o not in before]


def delete_objects(objs):
    datas = [o.data for o in objs if o.data is not None]
    for o in objs:
        bpy.data.objects.remove(o, do_unlink=True)
    for d in datas:
        try:
            if d.users == 0:
                if isinstance(d, bpy.types.Armature):
                    bpy.data.armatures.remove(d)
                elif isinstance(d, bpy.types.Mesh):
                    bpy.data.meshes.remove(d)
        except ReferenceError:
            pass


def rot(m):
    return m.to_quaternion().normalized() if m.is_orthogonal else m.decompose()[1].normalized()


def qdeg(a, b):
    d = math.degrees(a.rotation_difference(b).angle)
    return min(d, 360 - d)


def to_gltf(v):  # Blender world (Z up, -Y forward) -> glTF (Y up, +Z forward)
    return [round(v[0], 3), round(v[2], 3), round(-v[1], 3)]


def sample_world(arm, frames, namef=lambda n: n):
    sc = bpy.context.scene
    out = []
    for f in frames:
        sc.frame_set(int(math.floor(f)), subframe=f - math.floor(f))
        mw = arm.matrix_world
        out.append({namef(pb.name): (mw @ pb.matrix).copy() for pb in arm.pose.bones})
    return out


def rest_world(arm, namef=lambda n: n):
    mw = arm.matrix_world
    return {namef(b.name): (mw @ b.matrix_local).copy() for b in arm.data.bones}


def triangles(objs):
    return sum(sum(len(p.vertices) - 2 for p in o.data.polygons) for o in objs)


def eval_verts(objs, rest=True):
    """[(object, [world co])] of the evaluated (skinned) meshes."""
    arms = {o.find_armature() for o in objs if o.find_armature()}
    saved = {a: a.data.pose_position for a in arms}
    if rest:
        for a in arms:
            a.data.pose_position = "REST"
    bpy.context.view_layer.update()
    dg = bpy.context.evaluated_depsgraph_get()
    out = []
    for o in objs:
        e = o.evaluated_get(dg)
        me = e.to_mesh()
        out.append((o, [o.matrix_world @ v.co for v in me.vertices]))
        e.to_mesh_clear()
    for a, p in saved.items():
        a.data.pose_position = p
    bpy.context.view_layer.update()
    return out


def channelbag(action):
    return action.layers[0].strips[0].channelbag(action.slots[0])


# ----------------------------------------------------------------------------- action writer

def hitbox(arm, meshes, head_set, rw):
    """Head sphere and torso capsule from the rest-pose vertices (dominant weight > 0.5)."""
    torso_set = {"b_Hips", "b_Spine", "b_Spine2", "b_LeftClav", "b_RightClav", "b_Neck"}
    head, torso = [], []
    for o, pts in eval_verts(meshes):
        gi = {g.index: g.name for g in o.vertex_groups}
        for v, p in zip(o.data.vertices, pts):
            if not v.groups:
                continue
            g = max(v.groups, key=lambda g: g.weight)
            if g.weight <= 0.5:
                continue
            n = gi.get(g.group)
            if n in head_set:
                head.append(p)
            elif n in torso_set:
                torso.append(p)

    def pct(xs, q):
        xs = sorted(xs)
        return xs[min(len(xs) - 1, int(q * len(xs)))]
    c = sum(head, Vector()) / len(head)
    hr = pct([(p - c).length for p in head], 0.9)
    a, b = rw["b_Hips"].translation, rw["b_Neck"].translation
    ab = b - a

    def seg_d(p):
        t = max(0.0, min(1.0, (p - a).dot(ab) / ab.length_squared))
        return (p - (a + ab * t)).length
    tr = pct([seg_d(p) for p in torso], 0.8)
    hb = rw["b_Head"]
    off = hb.inverted() @ c  # head centre in the head bone's local frame
    return {"headBone": "b_Head", "headCentreRest": to_gltf(c), "headBoneRest": to_gltf(hb.translation),
            "headCentreOffsetInBoneLocal": [round(x, 3) for x in off], "headRadius": round(hr, 3),
            "torsoCapsule": {"from": "b_Hips", "to": "b_Neck", "radius": round(tr, 3),
                             "length": round(ab.length, 3)}}


def write_action(arm, frames_world, name, local_override=None, loc_bones=("b_Hips",), scale_env=None):
    """frames_world: [{bone: (world Quaternion, world position or None)}]; bones absent from a frame keep
    their rest pose relative to the parent unless local_override[bone] gives a list of basis
    quaternions (cycled). Keys rotation for every bone, location for loc_bones, and a uniform scale per
    frame for the bones in scale_env ({bone: [s0, s1, ...]}, used to retract / erupt the worms)."""
    scale_env = scale_env or {}
    arm_w = arm.matrix_world
    arm_w_inv = arm_w.inverted()
    arm_rot_inv = rot(arm_w).inverted()
    bones = list(arm.data.bones)  # parents before children
    rest_a = {b.name: b.matrix_local.copy() for b in bones}
    rel_rest = {b.name: (rest_a[b.parent.name].inverted() @ rest_a[b.name]) if b.parent else rest_a[b.name]
                for b in bones}
    local_override = local_override or {}
    act = bpy.data.actions.new(name)
    act.use_fake_user = True
    ad = arm.animation_data or arm.animation_data_create()
    ad.action = act
    keys = {}
    prevq = {}
    for fi, fr in enumerate(frames_world):
        pose_a = {}
        for b in bones:
            pre = (pose_a[b.parent.name] @ rel_rest[b.name]) if b.parent else rel_rest[b.name]
            if b.name in fr:
                qw, pw = fr[b.name]
                ta = arm_rot_inv @ qw
                pa = (arm_w_inv @ pw) if (pw is not None and b.name in loc_bones) else pre.translation
                desired = Matrix.Translation(pa) @ ta.to_matrix().to_4x4()
                basis = pre.inverted() @ desired
                loc, q, _ = basis.decompose()
            elif b.name in local_override:
                seq = local_override[b.name]
                q = seq[fi % len(seq)].copy()
                loc = Vector()
            else:
                q, loc = Quaternion(), Vector()
            if b.name in prevq and prevq[b.name].dot(q) < 0:
                q.negate()
            prevq[b.name] = q
            sc_ = scale_env[b.name][fi] if b.name in scale_env else 1.0
            pose_a[b.name] = pre @ Matrix.Translation(loc) @ q.to_matrix().to_4x4() @ Matrix.Scale(sc_, 4)
            if b.name in scale_env:
                for i in range(3):
                    keys.setdefault((b.name, "scale", i), []).append(sc_)
            if b.name in loc_bones:
                for i in range(3):
                    keys.setdefault((b.name, "location", i), []).append(loc[i])
            for i in range(4):
                keys.setdefault((b.name, "rotation_quaternion", i), []).append(q[i])
    for pb in arm.pose.bones:
        pb.rotation_mode = "QUATERNION"
    for (bname, path, idx), vals in keys.items():
        fc = act.fcurve_ensure_for_datablock(arm, 'pose.bones["%s"].%s' % (bname, path), index=idx,
                                             group_name=bname)
        fc.keyframe_points.clear()
        fc.keyframe_points.add(len(vals))
        co = []
        for i, v in enumerate(vals):
            co += [1 + i, v]
        fc.keyframe_points.foreach_set("co", co)
        fc.keyframe_points.foreach_set("interpolation", [1] * len(vals))  # LINEAR
        fc.update()
    ad.action = None
    return act


def overlay(cyc, n, loop, blend=15):
    """Per-frame tentacle quaternions for an n-frame clip from cyclic sequences. For looping clips the last
    `blend` frames are slerped onto the sequence that leads into frame 0, so the clip loops seamlessly."""
    out = {}
    L = n - 1
    W = min(blend, L // 2)
    for b, seq in cyc.items():
        C = len(seq)
        qs = []
        for i in range(n):
            q = seq[i % C].copy()
            if loop and W > 0 and i > L - W:
                u = (i - (L - W)) / W
                u = u * u * (3 - 2 * u)
                pre = seq[(i - L) % C]
                if q.dot(pre) < 0:
                    pre = -pre
                q = q.slerp(pre, u)
            qs.append(q)
        out[b] = qs
    return out


def local_quats(arm, frame_samples, bone):
    """Basis quaternions of `bone` (relative to its parent's pose) from world samples of the same rig."""
    b = arm.data.bones[bone]
    rel = b.parent.matrix_local.inverted() @ b.matrix_local
    out = []
    for s in frame_samples:
        pre = s[b.parent.name] @ rel
        out.append(rot(pre.inverted() @ s[bone]))
    for i in range(1, len(out)):
        if out[i].dot(out[i - 1]) < 0:
            out[i].negate()
    return out


# ----------------------------------------------------------------------------- analysis / stats

def eval_clip(arm, act, bones):
    """World positions of `bones` at every frame of `act` on the target rig (frame 1..n)."""
    ad = arm.animation_data
    ad.action = act
    ad.action_slot = act.slots[0]
    sc = bpy.context.scene
    fs, fe = act.frame_range
    out = []
    for f in range(int(fs), int(fe) + 1):
        sc.frame_set(f)
        out.append({b: (arm.matrix_world @ arm.pose.bones[b].matrix).copy() for b in bones})
    ad.action = None
    return out


def seam_deg(arm, act, body_only=False):
    cb = channelbag(act)
    worst, wb = 0.0, None
    for pb in arm.pose.bones:
        if body_only and (pb.name.startswith("Tentacle") or any(f in pb.name for f in FINGERS)):
            continue
        fcs = [cb.fcurves.find('pose.bones["%s"].rotation_quaternion' % pb.name, index=i) for i in range(4)]
        if not all(fcs):
            continue
        k0 = Quaternion([fc.keyframe_points[0].co[1] for fc in fcs])
        k1 = Quaternion([fc.keyframe_points[-1].co[1] for fc in fcs])
        d = qdeg(k0, k1)
        if d > worst:
            worst, wb = d, pb.name
    return round(worst, 1), wb


def stats(arm, act, name, attack=False, travel=None):
    w = eval_clip(arm, act, ["b_Hips", "b_LeftHand", "b_RightHand", "b_Head"])
    n = len(w)
    dur = (n - 1) / FPS
    h0, h1 = w[0]["b_Hips"].translation, w[-1]["b_Hips"].translation
    disp = h1 - h0
    st = {"duration": round(dur, 3), "rootDisplacement": to_gltf(disp),
          "horizontalTravel": round(Vector((disp.x, disp.y)).length, 3),
          "hipsHeight": [round(min(s["b_Hips"].translation.z for s in w), 3),
                         round(max(s["b_Hips"].translation.z for s in w), 3)]}
    if travel is not None:
        st["removedTravel"] = round(travel, 3)
        st["speed"] = round(travel / dur, 3)
    if attack:
        best = None
        for i, s in enumerate(w):
            for hand in ("b_LeftHand", "b_RightHand"):
                fwd = -(s[hand].translation.y - h0.y)
                if best is None or fwd > best[0]:
                    best = (fwd, i, hand, s[hand].translation.z)
        st["hitTime"] = round(best[1] / FPS, 3)
        st["hitFrame"] = best[1]
        st["hitReach"] = round(best[0], 3)
        st["hitNote"] = "%s furthest forward, %.2f m ahead of start hips, %.2f m high" % (best[2], best[0], best[3])
    st["loopSeamDeg"], st["loopSeamBone"] = seam_deg(arm, act)
    st["loopSeamBodyDeg"], st["loopSeamBodyBone"] = seam_deg(arm, act, body_only=True)
    return st


def detrend(samples, hips):
    """In-place: remove the linear horizontal drift of the hips (world samples); returns (travel, sway)."""
    n = len(samples)
    p0 = samples[0][hips].translation.copy()
    p1 = samples[-1][hips].translation.copy()
    offs = []
    for i, s in enumerate(samples):
        t = i / (n - 1)
        p = s[hips].translation
        offs.append(Vector((p.x - (p0.x + (p1.x - p0.x) * t), p.y - (p0.y + (p1.y - p0.y) * t))))
    mean = sum(offs, Vector((0, 0))) / n
    sway = 0.0
    for s, o in zip(samples, offs):
        m = s[hips]
        sway = max(sway, (o - mean).length)
        m.translation = Vector((p0.x + o.x - mean.x, p0.y + o.y - mean.y, m.translation.z))
    return Vector((p1.x - p0.x, p1.y - p0.y)).length, sway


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


MAT_NOTES = {
    "Mat.6": "fatigues / under-suit body (grey cloth, orange piping, blood spots)",
    "Mat.5": "armour plates, webbing, pouches (blue-grey), small orange lamp in the emissive map",
    "Mat.4": "skull decal (2 quads, soft-edged)",
    "Mat.3": "head / face skin and eyes",
    "Mat.2": "teeth, gums, mouth interior",
    "Mat.1": "gore: open wound decals over the body + the red/purple worm strands",
    "material": "worm/tentacle skin (suckered, dark red-brown)",
}


def rebuild_materials(meshes):
    import numpy as np
    report = []
    done = set()
    for o in meshes:
        for m in o.data.materials:
            if m is None or m.name in done:
                continue
            done.add(m.name)
            nt = m.node_tree
            bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
            base = upstream_image(bsdf.inputs["Base Color"])
            nrm = upstream_image(bsdf.inputs["Normal"])
            emi = upstream_image(bsdf.inputs["Emission Color"])
            src_alpha = m.blend_method
            for n in list(nt.nodes):
                nt.nodes.remove(n)
            out = nt.nodes.new("ShaderNodeOutputMaterial")
            b = nt.nodes.new("ShaderNodeBsdfPrincipled")
            nt.links.new(b.outputs["BSDF"], out.inputs["Surface"])
            b.inputs["Metallic"].default_value = 0.0
            b.inputs["Roughness"].default_value = ROUGHNESS
            b.inputs["Specular IOR Level"].default_value = 0.5
            alpha_mode, astat = "OPAQUE", None
            sizes = {}
            for img, kind in ((base, "base"), (nrm, "normal"), (emi, "emissive")):
                if img is None:
                    continue
                lim = EMISSIVE_SIZE if kind == "emissive" else TEX_SIZE
                if img.size[0] > lim or img.size[1] > lim:
                    f = lim / max(img.size)
                    img.scale(max(1, int(img.size[0] * f)), max(1, int(img.size[1] * f)))
                    img.pack()
                sizes[kind] = list(img.size)
                img.colorspace_settings.name = "Non-Color" if kind == "normal" else "sRGB"
                tn = nt.nodes.new("ShaderNodeTexImage")
                tn.image = img
                if kind == "base":
                    nt.links.new(tn.outputs["Color"], b.inputs["Base Color"])
                    if img.channels == 4:
                        px = np.empty(img.size[0] * img.size[1] * 4, dtype=np.float32)
                        img.pixels.foreach_get(px)
                        a = px[3::4]
                        astat = {"lt0.5": round(float((a < 0.5).mean()), 4),
                                 "partial0.1-0.9": round(float(((a > 0.1) & (a < 0.9)).mean()), 4)}
                        if astat["lt0.5"] > 0.001:
                            alpha_mode = "MASK"
                            # the glTF exporter writes alphaMode MASK (cutoff 0.5) for alpha -> Math ROUND
                            rnd = nt.nodes.new("ShaderNodeMath")
                            rnd.operation = "ROUND"
                            nt.links.new(tn.outputs["Alpha"], rnd.inputs[0])
                            nt.links.new(rnd.outputs[0], b.inputs["Alpha"])
                elif kind == "normal":
                    nm = nt.nodes.new("ShaderNodeNormalMap")
                    nt.links.new(tn.outputs["Color"], nm.inputs["Color"])
                    nt.links.new(nm.outputs["Normal"], b.inputs["Normal"])
                else:
                    nt.links.new(tn.outputs["Color"], b.inputs["Emission Color"])
                    b.inputs["Emission Strength"].default_value = 1.0
            m.surface_render_method = "DITHERED"
            if alpha_mode == "MASK":
                m.alpha_threshold = 0.5
            else:
                try:
                    m.blend_method = "OPAQUE"
                except Exception:
                    pass
            report.append({"material": m.name, "what": MAT_NOTES.get(m.name, ""), "sourceAlpha": src_alpha,
                           "alpha": alpha_mode, "alphaStats": astat, "textures": sizes,
                           "metallic": 0.0, "roughness": ROUGHNESS})
    for img in list(bpy.data.images):
        if img.users == 0:
            bpy.data.images.remove(img)
    return report


# ----------------------------------------------------------------------------- NLA / export

def build_nla(arm, actions):
    ad = arm.animation_data or arm.animation_data_create()
    ad.action = None
    for tr in list(ad.nla_tracks):
        ad.nla_tracks.remove(tr)
    for name, act in actions:
        tr = ad.nla_tracks.new()
        tr.name = name
        st = tr.strips.new(name, int(act.frame_range[0]), act)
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


# ----------------------------------------------------------------------------- retarget tables

SIDES = ("Left", "Right")
FINGERS = ("Thumb", "Index", "Middle", "Ring", "Pinky")


def bone_map():
    """Mixamo canonical name -> target bone."""
    m = {"Hips": "b_Hips", "Spine": "b_Spine", "Spine2": "b_Spine2", "Neck": "b_Neck", "Head": "b_Head"}
    for s in SIDES:
        m.update({s + "Shoulder": "b_%sClav" % s, s + "Arm": "b_%sArm" % s, s + "ForeArm": "b_%sForeArm" % s,
                  s + "Hand": "b_%sHand" % s, s + "UpLeg": "b_%sLegUpper" % s, s + "Leg": "b_%sLeg" % s,
                  s + "Foot": "b_%sAnkle" % s, s + "ToeBase": "b_%sToe" % s})
        for f in FINGERS:
            for i in (1, 2, 3):
                m["%sHand%s%d" % (s, f, i)] = "b_%s%s%d" % (s, f, i)
    return m


def dir_pairs():
    """(target bone, target child / tip key, mixamo bone, mixamo child) for the rest-direction correction."""
    p = [("b_Spine", "b_Spine2", "Spine", "Spine2"), ("b_Spine2", "b_Neck", "Spine2", "Neck"),
         ("b_Neck", "b_Head", "Neck", "Head")]
    for s in SIDES:
        p += [("b_%sClav" % s, "b_%sArm" % s, s + "Shoulder", s + "Arm"),
              ("b_%sArm" % s, "b_%sForeArm" % s, s + "Arm", s + "ForeArm"),
              ("b_%sForeArm" % s, "b_%sHand" % s, s + "ForeArm", s + "Hand"),
              ("b_%sHand" % s, "b_%sMiddle1" % s, s + "Hand", s + "HandMiddle1"),
              ("b_%sLegUpper" % s, "b_%sLeg" % s, s + "UpLeg", s + "Leg"),
              ("b_%sLeg" % s, "b_%sAnkle" % s, s + "Leg", s + "Foot"),
              ("b_%sAnkle" % s, "b_%sToe" % s, s + "Foot", s + "ToeBase")]
        for f in FINGERS:
            for i in (1, 2, 3):
                p.append(("b_%s%s%d" % (s, f, i), "b_%s%s%d" % (s, f, i + 1),
                          "%sHand%s%d" % (s, f, i), "%sHand%s%d" % (s, f, i + 1)))
    return p


MIX_CLIPS = [  # name, file ("set2:" = --set2 dir), loop, inPlace, attack
    ("idle", "zombie idle.fbx", True, False, False),
    ("walk", "zombie walk.fbx", True, True, False),
    ("run", "zombie run.fbx", True, True, False),
    ("attack", "zombie attack.fbx", False, False, True),
    ("attack_2", "set2:Zombie Attack (1).fbx", False, False, True),
    ("scream", "zombie scream.fbx", False, False, False),
    ("death", "zombie death.fbx", False, False, False),
    ("dying", "zombie dying.fbx", False, False, False),
]


# ----------------------------------------------------------------------------- main

def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--report", required=True)
    ap.add_argument("--pack", default="assets/raw/zombie/scary-zombie-pack")
    ap.add_argument("--set2", default="assets/raw/zombie/mixamo-set2")
    ap.add_argument("--height", type=float, default=1.80, help="top of the head in the rest pose (m)")
    ap.add_argument("--segments", default="",
                    help="name:start:end:loop,...  (seconds into the 6 s source clip; loop = 0/1)")
    ap.add_argument("--retarget", default="", help="comma list of MIX_CLIPS names, or 'all'")
    ap.add_argument("--tentacle-loop", default="", help="start:end (s) of the source clip whose tentacle "
                    "motion is layered (cycled) onto the retargeted clips; empty = tentacles at rest")
    ap.add_argument("--reveal", default="", help="start:end (s): build `mutate` (worms erupt over this window "
                    "of the source clip) and `survivor_idle` (worms hidden)")
    ap.add_argument("--survivor-len", type=float, default=0.5, help="quiet head of the source clip used, "
                    "ping-ponged, for survivor_idle (s)")
    ap.add_argument("--analyse", action="store_true", help="print per-frame metrics of the source clip")
    args = ap.parse_args(argv)
    rep = {"source": args.src, "licence": "CC-BY-NC-4.0 (non-commercial)", "author": "LostBoyz2078 (Sketchfab)"}

    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    sc.render.fps, sc.render.fps_base = FPS, 1.0
    import_any(os.path.abspath(args.src))
    for o in list(bpy.data.objects):
        if o.name.startswith("Icosphere"):
            delete_objects([o])
    arm = next(o for o in bpy.data.objects if o.type == "ARMATURE")
    meshes = [o for o in bpy.data.objects if o.type == "MESH"]
    rep["edfNodes"] = sorted(o.name for o in bpy.data.objects if "EDF" in o.name)
    rep["trianglesSource"] = triangles(meshes)

    # ---- bone names
    for b in arm.data.bones:
        b.name = clean(b.name)
    arm.data.name = arm.name = "soldier_rig"
    names = [b.name for b in arm.data.bones]
    assert len(set(names)) == len(names), "name clash after cleaning"

    # ---- sample the embedded clip (keys at 1/30 s = scene frames) before touching anything
    oact = arm.animation_data.action
    ofs, ofe = oact.frame_range
    orig = sample_world(arm, [ofs + i for i in range(int(round(ofe - ofs)) + 1)])
    # The Sketchfab export keeps a 2.54 node scale on the `mutation` bone (an inch->cm leftover); the
    # importer turns it into pose scale, so the animated skeleton is 2.54x the bind mesh. Undo it about
    # the mutation bone so the clip matches the rest pose / vertex data.
    mut_scale = []
    for fr in orig:
        mm = fr["mutation"]
        sc_ = sum(mm.to_scale()) / 3.0
        mut_scale.append(sc_)
        o_ = mm.translation.copy()
        for bn, m in fr.items():
            if bn not in ("root", "mutation"):
                m.translation = o_ + (m.translation - o_) / sc_
        fr["mutation"] = Matrix.Translation(o_) @ rot(mm).to_matrix().to_4x4()
    rep["sourcePoseScale"] = [round(min(mut_scale), 4), round(max(mut_scale), 4)]
    arm.animation_data.action = None
    bpy.data.actions.remove(oact)
    for pb in arm.pose.bones:
        pb.matrix_basis = Matrix.Identity(4)
    bpy.context.view_layer.update()

    # ---- flatten the hierarchy: drop every empty, armature + meshes at the scene root
    mws = {o: o.matrix_world.copy() for o in [arm] + meshes}
    for o in [arm] + meshes:
        o.parent = None
    for o, mw in mws.items():
        o.matrix_world = mw
    delete_objects([o for o in bpy.data.objects if o.type == "EMPTY"])
    bpy.context.view_layer.update()
    old_arm_w = arm.matrix_world.copy()

    # ---- mesh cleanup: one UV set (the one the textures use)
    for o in meshes:
        used = set()
        for m in o.data.materials:
            if m and m.node_tree:
                used |= {n.uv_map for n in m.node_tree.nodes if n.type == "UV_MAP" and n.uv_map}
        keep = next((u for u in o.data.uv_layers if u.name in used), o.data.uv_layers[0])
        for u in [u for u in o.data.uv_layers if u.name != keep.name]:
            o.data.uv_layers.remove(u)
        o.data.uv_layers[0].name = "UVMap"
    # >4 influences census
    over4 = 0
    for o in meshes:
        for v in o.data.vertices:
            if sum(1 for g in v.groups if g.weight > 1e-4) > 4:
                over4 += 1
    rep["vertsOver4Weights"] = over4

    # ---- scale: top of the head (verts mostly weighted to the head / face bones, not worms) = args.height
    head_set = {b.name for b in arm.data.bones["b_Head"].children_recursive if not b.name.startswith("Tentacle")}
    head_set.add("b_Head")
    vs = eval_verts(meshes)
    zmin = min(p.z for _, pts in vs for p in pts)
    zmax_all = max(p.z for _, pts in vs for p in pts)
    head_top = -1e9
    for o, pts in vs:
        gi = {g.index: g.name for g in o.vertex_groups}
        for v, p in zip(o.data.vertices, pts):
            if not v.groups:
                continue
            g = max(v.groups, key=lambda g: g.weight)
            if gi.get(g.group) in head_set and g.weight > 0.5:
                head_top = max(head_top, p.z)
    native_h = head_top - zmin
    s = args.height / native_h
    rw0 = rest_world(arm)
    hx, hy = rw0["b_Hips"].translation.x, rw0["b_Hips"].translation.y
    T = Matrix.Translation((-s * hx, -s * hy, -s * zmin)) @ Matrix.Scale(s, 4)
    rep["native"] = {"headTop": round(head_top, 3), "feet": round(zmin, 3), "boundsTop": round(zmax_all, 3),
                     "height": round(native_h, 3), "scaleApplied": round(s, 6)}
    log("native head-top height", native_h, "scale", s, "bounds top", zmax_all)

    for o in [arm] + meshes:
        o.matrix_world = T @ o.matrix_world
    bpy.ops.object.select_all(action="DESELECT")
    for o in [arm] + meshes:
        o.select_set(True)
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    for o in meshes:
        o.parent = arm
        o.matrix_parent_inverse = Matrix.Identity(4)
        for md in o.modifiers:
            if md.type == "ARMATURE":
                md.object = arm
    bpy.context.view_layer.update()
    tgt_rest = rest_world(arm)
    Tq = rot(T @ old_arm_w)
    rep["hitbox"] = hitbox(arm, meshes, head_set, tgt_rest)
    log("hitbox", rep["hitbox"])

    # resampled source frames in the new world frame
    def norm(m):
        return (Tq @ rot(m), T @ m.translation)
    orig_n = [{b: norm(m) for b, m in fr.items()} for fr in orig]
    orig_m = [{b: (Matrix.Translation(p) @ q.to_matrix().to_4x4()) for b, (q, p) in fr.items()} for fr in orig_n]

    # ---- per-frame metrics of the source clip (phase finding)
    tent = sorted(b.name for b in arm.data.bones if b.name.startswith("Tentacle"))
    if args.analyse:
        loc_t = {b: local_quats(arm, orig_m, b) for b in tent}
        body = ["b_Hips", "b_Spine2", "b_Head", "b_LeftHand", "b_RightHand", "b_LeftAnkle", "b_RightAnkle"]
        rows = []
        for i, fr in enumerate(orig_m):
            hp = fr["b_Hips"].translation
            tdev = sum(math.degrees(loc_t[b][i].angle) for b in tent) / len(tent)
            sp = 0.0
            if i:
                sp = sum((fr[b].translation - orig_m[i - 1][b].translation).length for b in body) / len(body) * FPS
            hd = fr["b_Head"].translation
            rows.append((i / FPS, hp.x, hp.y, hp.z, hd.z, tdev, sp))
        for r in rows[::3]:
            log("t=%.2f hips=(%.3f,%.3f,%.3f) head_z=%.3f tentacle_dev=%.1f deg body_speed=%.2f m/s" % r)

    actions, clips = [], []

    # ---- the model's own clip
    tent_roots = [b for b in tent if b.endswith("_1")]

    def own_clip(name, i0, i1, loop, frames=None, scale_env=None, note=None):
        fr = frames or [{b: v for b, v in f.items()} for f in orig_n[i0:i1 + 1]]
        a = write_action(arm, fr, name, scale_env=scale_env)
        st = stats(arm, a, name)
        st.update({"name": name, "loop": loop, "inPlace": False,
                   "source": note or "embedded clip %.2f-%.2f s" % (i0 / FPS, i1 / FPS)})
        actions.append((name, a))
        clips.append(st)
        log(name, st)

    own_clip("mutate_full", 0, len(orig_n) - 1, False)
    for seg in [x for x in args.segments.split(",") if x]:
        nm, a0, a1, lp = seg.split(":")
        own_clip(nm, int(round(float(a0) * FPS)), int(round(float(a1) * FPS)), lp == "1")

    # ---- worm reveal (authored here, not in the source): the tentacle chains collapse into their root
    # joint (uniform scale HIDDEN on Tentacle*_1) so he reads as a wounded soldier, then erupt.
    if args.reveal:
        e0, e1 = (float(x) for x in args.reveal.split(":"))
        n = len(orig_n)

        def env(t):
            if t <= e0:
                return HIDDEN
            if t >= e1:
                return 1.0
            u = (t - e0) / (e1 - e0)
            u = u * u * (3 - 2 * u)
            return HIDDEN + (1.0 - HIDDEN) * u
        own_clip("mutate", 0, n - 1, False, scale_env={b: [env(i / FPS) for i in range(n)] for b in tent_roots},
                 note="embedded clip 0-6 s; worms erupt %.2f-%.2f s (authored tentacle scale %.2f -> 1)"
                      % (e0, e1, HIDDEN))
        m = int(round(args.survivor_len * FPS))
        idx = list(range(0, m + 1)) + list(range(m - 1, 0, -1))  # ping-pong of the quiet first frames
        own_clip("survivor_idle", 0, 0, True, frames=[orig_n[i] for i in idx],
                 scale_env={b: [HIDDEN] * len(idx) for b in tent_roots},
                 note="embedded clip 0-%.2f s ping-ponged, worms hidden (tentacle scale %.2f)" % (args.survivor_len, HIDDEN))

    # ---- Mixamo retarget
    wanted = [c for c in MIX_CLIPS if args.retarget == "all" or c[0] in args.retarget.split(",")]
    if wanted:
        ref_objs = import_any(os.path.abspath(os.path.join(args.pack, MIX_CLIPS[0][1])))
        ref = next(o for o in ref_objs if o.type == "ARMATURE")
        ref_rest = rest_world(ref, canon_mix)
        delete_objects(ref_objs)
        for a in list(bpy.data.actions):
            if a.users == 0 and not a.use_fake_user:
                bpy.data.actions.remove(a)
        bmap = bone_map()
        missing = [k for k in bmap if k not in ref_rest]
        if missing:
            log("mixamo bones missing (unmapped):", missing)
        bmap = {k: v for k, v in bmap.items() if k in ref_rest}
        corrections, corr_deg = {}, {}
        for tb, tc, mb, mc in dir_pairs():
            if mb not in ref_rest or mc not in ref_rest:
                continue
            if tc in tgt_rest:
                dt = (tgt_rest[tc].translation - tgt_rest[tb].translation).normalized()
            else:  # finger 3 has no tip joint: continue the finger-2 -> finger-3 line
                pb_ = arm.data.bones[tb].parent.name
                dt = (tgt_rest[tb].translation - tgt_rest[pb_].translation).normalized()
            ds = (ref_rest[mc].translation - ref_rest[mb].translation).normalized()
            q = dt.rotation_difference(ds)
            corrections[tb] = q
            corr_deg[tb] = round(math.degrees(q.angle), 1)
        rep["restCorrectionDeg"] = dict(sorted(corr_deg.items(), key=lambda kv: -kv[1]))
        k = tgt_rest["b_Hips"].translation.z / ref_rest["Hips"].translation.z
        rep["hipHeightRatio"] = round(k, 4)
        log("hip ratio", k, "largest corrections", list(rep["restCorrectionDeg"].items())[:10])
        tq_rest = {b: rot(m) for b, m in tgt_rest.items()}
        tent_over = {}
        if args.tentacle_loop:
            t0, t1 = (int(round(float(x) * FPS)) for x in args.tentacle_loop.split(":"))
            tent_over = {b: local_quats(arm, orig_m[t0:t1 + 1], b) for b in tent}
            seam = max(qdeg(q[0], q[-1]) for q in tent_over.values())
            if seam < 3.0:   # already cyclic: drop the duplicate last frame
                tent_over = {b: q[:-1] for b, q in tent_over.items()}
            else:            # ping-pong so the cycle has no seam
                tent_over = {b: q + q[-2:0:-1] for b, q in tent_over.items()}
            rep["tentacleOverlay"] = {"window": args.tentacle_loop, "seamDeg": round(seam, 2),
                                      "cycleFrames": len(next(iter(tent_over.values())))}
        for name, fn, loop, inplace, attack in wanted:
            path = os.path.join(args.set2, fn[5:]) if fn.startswith("set2:") else os.path.join(args.pack, fn)
            src_objs = import_any(os.path.abspath(path))
            src = next(o for o in src_objs if o.type == "ARMATURE")
            act = src.animation_data.action
            fs, fe = act.frame_range
            samples = sample_world(src, range(int(fs), int(fe) + 1), canon_mix)
            src_rest = rest_world(src, canon_mix)
            delete_objects(src_objs)
            bpy.data.actions.remove(act)
            travel = sway = None
            if inplace:
                travel, sway = detrend(samples, "Hips")
                travel *= k
                sway *= k
            src_rot = {c: rot(m) for c, m in src_rest.items()}
            ref_xy = src_rest["Hips"].translation.copy()
            hips_ref = tgt_rest["b_Hips"].translation
            frames = []
            for smp in samples:
                fr = {}
                for mb, tb in bmap.items():
                    delta = rot(smp[mb]) @ src_rot[mb].inverted()
                    qw = delta @ corrections.get(tb, Quaternion()) @ tq_rest[tb]
                    pw = None
                    if mb == "Hips":
                        sp = smp[mb].translation
                        pw = Vector((hips_ref.x + k * (sp.x - ref_xy.x), hips_ref.y + k * (sp.y - ref_xy.y),
                                     k * sp.z))
                    fr[tb] = (qw, pw)
                frames.append(fr)
            a = write_action(arm, frames, name, local_override=overlay(tent_over, len(frames), loop))
            st = stats(arm, a, name, attack=attack, travel=travel)
            st.update({"name": name, "loop": loop, "inPlace": inplace, "source": fn})
            if sway is not None:
                st["sway"] = round(sway, 3)
            actions.append((name, a))
            clips.append(st)
            log(name, st)

    # ---- materials, NLA, export
    rep["materials"] = rebuild_materials(meshes)
    build_nla(arm, actions)
    for pb in arm.pose.bones:
        pb.matrix_basis = Matrix.Identity(4)
    vs = eval_verts(meshes)
    zs = [p.z for _, pts in vs for p in pts]
    rw = rest_world(arm)
    rep["final"] = {
        "heightHeadTop": args.height, "boundsHeight": round(max(zs) - min(zs), 3), "feetZ": round(min(zs), 4),
        "faces": "+Z" if rw["b_LeftArm"].translation.x > rw["b_RightArm"].translation.x else "-Z",
        "triangles": triangles(meshes), "bones": len(arm.data.bones),
        "hipsHeight": round(rw["b_Hips"].translation.z, 3), "headBonePos": to_gltf(rw["b_Head"].translation),
        "neckPos": to_gltf(rw["b_Neck"].translation), "spine2Pos": to_gltf(rw["b_Spine2"].translation),
    }
    export(args.out)
    rep["fileBytes"] = os.path.getsize(args.out)
    rep["clips"] = clips
    with open(args.report, "w") as f:
        json.dump(rep, f, indent=2)
    log("exported", args.out, rep["fileBytes"], "report", args.report)


main()

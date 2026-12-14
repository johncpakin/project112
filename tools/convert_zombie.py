"""Convert the Mixamo zombie assets into runtime GLBs with named clips.

Run headless with Blender 5.2 (see tools/README.md):

  Blender -b --factory-startup --python tools/convert_zombie.py -- \
      --char ch10 --pack assets/raw/zombie/scary-zombie-pack \
      --skin assets/raw/zombie/scary-zombie-pack/Ch10_nonPBR.fbx \
      --out public/models/zombie.glb --anims public/models/zombie.anims.json

  Blender -b --factory-startup --python tools/convert_zombie.py -- \
      --char deadman --pack assets/raw/zombie/scary-zombie-pack \
      --skin assets/raw/zombie/sketchfab/zombie.glb \
      --out public/models/zombie_deadman.glb --anims public/models/zombie.anims.json

ch10    : the Mixamo character the pack clips were made for; pack actions are applied directly.
deadman : Sketchfab Mixamo-rigged model; pack clips are retargeted by world-space rotation deltas
          from T-pose (rig-axis independent), hips translation scaled by hip-height ratio. Its own
          embedded clip is kept as "original".

Coordinate conventions of the output (three.js / glTF): Y up, metres, feet at y=0, the character
faces +Z. Locomotion clips (inPlace) have the hips' linear horizontal drift removed (periodic sway
and vertical bob kept); the removed travel is recorded as rootDisplacement / speed in the manifest.
"""
import bpy, sys, os, json, math, re, argparse
from mathutils import Matrix, Vector, Quaternion

FPS = 30
TEX_SIZE = 1024
WEBP_QUALITY = 85
ROUGHNESS = 0.9

# name, source file in the pack, loop, inPlace
CLIPS = [
    ("idle",      "zombie idle.fbx",        True,  False),
    ("walk",      "zombie walk.fbx",        True,  True),
    ("run",       "zombie run.fbx",         True,  True),
    ("attack",    "zombie attack.fbx",      False, False),
    ("scream",    "zombie scream.fbx",      False, False),
    ("bite",      "zombie biting.fbx",      False, False),
    ("bite_2",    "zombie biting (2).fbx",  True,  False),
    ("neck_bite", "zombie neck bite.fbx",   False, False),
    ("crawl",     "zombie crawl.fbx",       True,  True),
    ("crawl_run", "running crawl.fbx",      True,  True),
    ("death",     "zombie death.fbx",       False, False),
    ("dying",     "zombie dying.fbx",       False, False),
    # Mixamo "set 2" (assets/raw/zombie/mixamo-set2, same Ch10 rig). Only the genuinely new motions:
    # "Zombie Running/Scream/Dying/Attack.fbx" there are the pack's run/scream/dying/attack again
    # (bones within 1.8 cm frame by frame), so they are not added. "set2:" = path in --set2.
    ("agonize",   "set2:Zombie Agonizing.fbx", True,  False),
    ("attack_2",  "set2:Zombie Attack (1).fbx", False, False),
    ("stand_up",  "set2:Zombie Stand Up.fbx",  False, False),
    ("transition", "set2:Zombie Transition.fbx", False, False),
]
NEW_CLIPS = ("agonize", "attack_2", "stand_up", "transition")
ATTACK_CLIPS = ("attack", "attack_2")


def clip_path(pack, fn, set2=None):
    """Source FBX of a CLIPS entry. 'set2:' entries live in --set2 (default: <pack>/../mixamo-set2)."""
    if fn.startswith("set2:"):
        base = set2 or os.path.join(os.path.dirname(os.path.normpath(pack)), "mixamo-set2")
        return os.path.join(base, fn[5:])
    return os.path.join(pack, fn)

NOTES = {
    "idle": "Standing idle sway. Use when unaware / waiting.",
    "walk": "Shambling walk. Wander and slow chase. Drive position at `speed` m/s to avoid foot sliding.",
    "run": "Fast sprint. Runner variant / late waves.",
    "attack": "Two-handed swipe/lunge. Apply damage at hitTime if the player is still in reach.",
    "scream": "Roar. Play once when the zombie first spots the player (aggro).",
    "bite": "Starts standing, crouches down to bite something low, comes back up. Feeding-on-corpse "
            "set piece or a grab-and-bite on a downed player.",
    "bite_2": "Kneeling, feeding on the ground (hips stay low the whole clip). Loopable ambient "
              "'eating a corpse' state.",
    "neck_bite": "Steps in, grabs and bites at neck height, steps back. Close-range grab attack.",
    "crawl": "Slow belly crawl. Crawler variant or after leg damage.",
    "crawl_run": "Fast scrambling crawl. Fast crawler variant.",
    "death": "Falls backwards (hips travel ~1 m to -Z, i.e. away from facing). One-shot, clamp last frame.",
    "dying": "Collapses forwards (hips travel ~1.3 m to +Z). One-shot, clamp last frame.",
    "original": "deadman only: the model's own Sketchfab clip. A standing idle variant: hunched, "
                "twitches, claws at its head/face, flexes its arms. In place, loops seamlessly. "
                "Good as a second idle to break up repetition.",
    "agonize": "Standing, clutches its head with both hands, doubles over and twists in pain, straightens "
               "back into the idle stance (11.6 s, starts/ends in the idle stance, loops). Fidget / "
               "hesitation pause, or the beat before a collapse. Play a 1-4 s window and cross-fade out.",
    "attack_2": "Overhead two-handed hammer smash: rears up with both arms high (0.8-1.2 s), brings them "
                "down in front (hit), ends doubled over, recovers to the stance by ~2.5 s; the rest is a "
                "standing idle tail (cut it with endTime).",
    "stand_up": "Gets up from lying FACE DOWN: lies still, pushes up on its hands, gets its feet under it, "
                "rises into the hunched stance. Starts with the hips ~1.23 m ahead (+Z) of where it ends, "
                "i.e. exactly where `dying` leaves them: dying -> stand_up keeps the collider in place. "
                "The rest after uprightTime is the stance settling (cut it).",
    "transition": "A person turning: stands upright like a human (first ~0.35 s), then hunches into the "
                  "zombie stance (turnStart..turnEnd) and holds it. Spawn intro / reveal; hold frame 0 "
                  "for a 'survivor' silhouette, then play.",
}


def log(*a):
    print("[convert]", *a, flush=True)


def canon(name):
    """'mixamorig5:LeftHand' / 'mixamorig:LeftHand_24' -> 'LeftHand'."""
    n = name.split(":")[-1]
    return re.sub(r"_\d+$", "", n)


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.scene.render.fps = FPS
    bpy.context.scene.render.fps_base = 1.0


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


def channelbag(action, slot):
    return action.layers[0].strips[0].channelbag(slot)


def action_fcurves(obj):
    ad = obj.animation_data
    return list(channelbag(ad.action, ad.action_slot).fcurves)


def bone_by_canon(arm):
    return {canon(b.name): b.name for b in arm.data.bones}


# ----------------------------------------------------------------------------- sampling

def sample_world(arm, frames, subframes=None):
    """[{canon_bone: world Matrix}] for each frame (pose evaluated through the scene)."""
    sc = bpy.context.scene
    cmap = bone_by_canon(arm)
    out = []
    for i, f in enumerate(frames):
        if subframes is None:
            sc.frame_set(int(f))
        else:
            sc.frame_set(int(math.floor(f)), subframe=f - math.floor(f))
        mw = arm.matrix_world
        out.append({c: (mw @ arm.pose.bones[n].matrix).copy() for c, n in cmap.items()})
    return out


def rest_world(arm):
    mw = arm.matrix_world
    return {canon(b.name): (mw @ b.matrix_local).copy() for b in arm.data.bones}


def rot(m):
    return m.to_quaternion().normalized() if m.is_orthogonal else m.decompose()[1].normalized()


def qdeg(a, b):
    d = math.degrees(a.rotation_difference(b).angle)
    return min(d, 360 - d)


def to_gltf(v):  # Blender world (Z up, -Y forward) -> glTF (Y up, +Z forward)
    return [round(v[0], 3), round(v[2], 3), round(-v[1], 3)]


def clip_stats(samples, name, scale=1.0):
    """Root displacement, loop seam, hit time. samples are Blender-world matrices."""
    n = len(samples)
    dur = (n - 1) / FPS
    h0 = samples[0]["Hips"].translation
    h1 = samples[-1]["Hips"].translation
    disp = (h1 - h0) * scale
    horiz = Vector((disp.x, disp.y, 0)).length
    st = {"duration": round(dur, 4), "rootDisplacement": to_gltf(disp),
          "horizontalTravel": round(horiz, 3)}
    st["speed"] = round(horiz / dur, 3) if dur > 0 else 0
    # hit / reach estimate
    if name in ATTACK_CLIPS:
        best = None
        for i, s in enumerate(samples):
            for hand in ("LeftHand", "RightHand"):
                fwd = -(s[hand].translation.y - h0.y) * scale
                if best is None or fwd > best[0]:
                    best = (fwd, i, hand, s[hand].translation.z * scale)
        st["hitTime"] = round(best[1] / FPS, 3)
        st["hitFrame"] = best[1]
        st["hitReach"] = round(best[0], 3)
        st["hitNote"] = "%s hand furthest forward (%.2f m ahead of start hips, %.2f m high)" % (
            best[2], best[0], best[3])
    elif name in ("bite", "neck_bite"):
        best = None
        for i, s in enumerate(samples):
            fwd = -(s["Head"].translation.y - h0.y) * scale
            if best is None or fwd > best[0]:
                best = (fwd, i, s["Head"].translation.z * scale)
        st["hitTime"] = round(best[1] / FPS, 3)
        st["hitFrame"] = best[1]
        st["hitNote"] = "head furthest forward (%.2f m, head at %.2f m high)" % (best[0], best[2])
    st.update(extra_stats(samples, name, scale, st))
    return st


POSE_BONES = ("Hips", "Spine2", "Head", "LeftHand", "RightHand", "LeftFoot", "RightFoot")


def pose_dist(a, b, scale=1.0, relative=False):
    """Mean distance (m) between key joints of two sampled frames (world, or hips-relative)."""
    ha = a["Hips"].translation if relative else Vector()
    hb = b["Hips"].translation if relative else Vector()
    return sum(((a[k].translation - ha) - (b[k].translation - hb)).length for k in POSE_BONES) / len(POSE_BONES) * scale


def extra_stats(samples, name, scale, st):
    """Gameplay timings for the set-2 clips (seconds at timeScale 1)."""
    out = {}
    n = len(samples)
    if name == "attack_2":
        # back in the stance: first frame after the hit whose hips-relative pose is within 8 cm of frame 0
        f0 = samples[0]
        for i in range(st["hitFrame"] + 10, n):
            if pose_dist(samples[i], f0, scale, relative=True) < 0.08:
                out["endTime"] = round(i / FPS, 3)
                break
    elif name == "stand_up":
        head = [s["Head"].translation.z * scale for s in samples]
        hips0 = samples[0]["Hips"]
        fwd = hips0.to_3x3() @ Vector((0, 0, 1))  # Mixamo hips: local +Z = belly
        out["startFaceDown"] = fwd.normalized().z < 0
        out["startHipsHeight"] = round(hips0.translation.z * scale, 3)
        out["stirTime"] = round(next(i for i, h in enumerate(head) if h > head[0] + 0.05) / FPS, 3)
        top = head[-1]
        out["uprightTime"] = round(next(i for i, h in enumerate(head) if h > 0.92 * top) / FPS, 3)
    elif name == "transition":
        head = [s["Head"].translation.z * scale for s in samples]
        out["turnStart"] = round(next(i for i, h in enumerate(head) if h < head[0] - 0.02) / FPS, 3)
        last = head[-1]
        i = n - 1
        while i > 0 and abs(head[i - 1] - last) < 0.015:
            i -= 1
        out["turnEnd"] = round(i / FPS, 3)
    return out


def loop_seam_deg(samples, parents):
    a, b = samples[0], samples[-1]
    worst = 0.0
    for bone, par in parents.items():
        if bone not in a or par is None or par not in a:
            continue
        la = rot(a[par]).inverted() @ rot(a[bone])
        lb = rot(b[par]).inverted() @ rot(b[bone])
        worst = max(worst, qdeg(la, lb))
    return round(worst, 1)


def detrend_samples(samples):
    """In-place: remove linear horizontal drift of the hips, centre the remaining sway."""
    n = len(samples)
    p0 = samples[0]["Hips"].translation.copy()
    p1 = samples[-1]["Hips"].translation.copy()
    offs = []
    for i, s in enumerate(samples):
        t = i / (n - 1) if n > 1 else 0
        p = s["Hips"].translation
        offs.append(Vector((p.x - (p0.x + (p1.x - p0.x) * t), p.y - (p0.y + (p1.y - p0.y) * t))))
    mean = sum(offs, Vector((0, 0))) / n
    sway = 0.0
    for s, o in zip(samples, offs):
        m = s["Hips"]
        nx, ny = p0.x + o.x - mean.x, p0.y + o.y - mean.y
        sway = max(sway, math.hypot(o.x - mean.x, o.y - mean.y))
        m.translation = Vector((nx, ny, m.translation.z))
    return sway


def detrend_fcurves(arm, action, slot):
    """Same as detrend_samples but on a Ch10 action's hips location F-curves (armature space)."""
    hips = [b for b in arm.data.bones if canon(b.name) == "Hips"][0]
    r = hips.matrix_local.to_3x3()
    # Mixamo FBX: hips rest rotation is identity in armature space, armature space is Y-up,
    # so location[0] (X) and location[2] (Z) are the horizontal axes.
    if not all(abs(r[i][j] - (1 if i == j else 0)) < 1e-4 for i in range(3) for j in range(3)):
        raise RuntimeError("unexpected hips rest orientation; in-place logic assumes identity")
    sway = 0.0
    cb = channelbag(action, slot)
    for idx in (0, 2):
        fc = cb.fcurves.find('pose.bones["%s"].location' % hips.name, index=idx)
        kps = fc.keyframe_points
        t0, v0 = kps[0].co
        t1, v1 = kps[-1].co
        vals = []
        for k in kps:
            t = (k.co[0] - t0) / (t1 - t0)
            vals.append(k.co[1] - (v0 + (v1 - v0) * t))
        mean = sum(vals) / len(vals)
        for k, v in zip(kps, vals):
            nv = v0 + v - mean
            d = nv - k.co[1]
            k.co[1] = nv
            k.handle_left[1] += d
            k.handle_right[1] += d
        fc.update()
        sway = max(sway, max(abs(v - mean) for v in vals) * 0.01)
    return sway


# ----------------------------------------------------------------------------- materials

def upstream_image(sock):
    seen = set()
    stack = [l.from_node for l in sock.links]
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


def rebuild_materials(objs):
    import numpy as np
    report = []
    done = set()
    for o in objs:
        for m in o.data.materials:
            if m is None or m.name in done:
                continue
            done.add(m.name)
            nt = m.node_tree
            bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
            base = upstream_image(bsdf.inputs["Base Color"])
            nrm = upstream_image(bsdf.inputs["Normal"])
            for n in list(nt.nodes):
                nt.nodes.remove(n)
            out = nt.nodes.new("ShaderNodeOutputMaterial")
            b = nt.nodes.new("ShaderNodeBsdfPrincipled")
            nt.links.new(b.outputs["BSDF"], out.inputs["Surface"])
            b.inputs["Metallic"].default_value = 0.0
            b.inputs["Roughness"].default_value = ROUGHNESS
            b.inputs["Specular IOR Level"].default_value = 0.5
            alpha_mode = "OPAQUE"
            for img, is_color in ((base, True), (nrm, False)):
                if img is None:
                    continue
                if img.size[0] > TEX_SIZE or img.size[1] > TEX_SIZE:
                    img.scale(TEX_SIZE, TEX_SIZE)
                    img.pack()  # re-pack the resized buffer so the exporter does not reuse the 4k bytes
                img.colorspace_settings.name = "sRGB" if is_color else "Non-Color"
                tn = nt.nodes.new("ShaderNodeTexImage")
                tn.image = img
                if is_color:
                    nt.links.new(tn.outputs["Color"], b.inputs["Base Color"])
                    px = np.empty(img.size[0] * img.size[1] * img.channels, dtype=np.float32)
                    img.pixels.foreach_get(px)
                    if img.channels == 4 and (px[3::4] < 0.5).mean() > 0.001:
                        alpha_mode = "MASK"
                        nt.links.new(tn.outputs["Alpha"], b.inputs["Alpha"])
                else:
                    nm = nt.nodes.new("ShaderNodeNormalMap")
                    nt.links.new(tn.outputs["Color"], nm.inputs["Color"])
                    nt.links.new(nm.outputs["Normal"], b.inputs["Normal"])
            if alpha_mode == "MASK":
                m.surface_render_method = "DITHERED"
                m.alpha_threshold = 0.5
            else:
                m.surface_render_method = "DITHERED"
                try:
                    m.blend_method = "OPAQUE"
                except Exception:
                    pass
            report.append({"material": m.name, "alpha": alpha_mode, "baseColor": base and base.name,
                           "normal": nrm and nrm.name, "metallic": 0.0, "roughness": ROUGHNESS})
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


def _read_glb(path):
    import struct
    data = open(path, "rb").read()
    magic, ver, total = struct.unpack_from("<III", data, 0)
    if magic != 0x46546C67:
        raise RuntimeError(path + ": not a GLB")
    off, js, bin_ = 12, None, b""
    while off < total:
        ln, typ = struct.unpack_from("<II", data, off)
        chunk = data[off + 8: off + 8 + ln]
        if typ == 0x4E4F534A:
            js = json.loads(chunk.decode("utf-8"))
        elif typ == 0x004E4942:
            bin_ = chunk
        off += 8 + ln
    return js, bytearray(bin_)


def _write_glb(path, js, bin_):
    import struct
    jb = json.dumps(js, separators=(",", ":")).encode("utf-8")
    jb += b" " * (-len(jb) % 4)
    bb = bytes(bin_) + b"\0" * (-len(bin_) % 4)
    total = 12 + 8 + len(jb) + 8 + len(bb)
    with open(path, "wb") as f:
        f.write(struct.pack("<III", 0x46546C67, 2, total))
        f.write(struct.pack("<II", len(jb), 0x4E4F534A) + jb)
        f.write(struct.pack("<II", len(bb), 0x004E4942) + bb)


def merge_animations(base_path, add_path, names, out_path=None, tol=2e-3):
    """Copy the animations `names` from add_path into base_path (replacing same-named ones), mapping
    channel targets by node name. Everything else in base_path (meshes, skins, the other clips) stays
    byte-identical. Both files must share the skeleton: the rest TRS of every animated node (and its
    ancestors) is compared and the merge refuses if it differs by more than `tol`. Returns a report."""
    B, bb = _read_glb(base_path)
    A, ab = _read_glb(add_path)
    bidx = {}
    for i, n in enumerate(B["nodes"]):
        bidx.setdefault(n.get("name"), i)
    bparent = {c: i for i, n in enumerate(B["nodes"]) for c in n.get("children", [])}
    aparent = {c: i for i, n in enumerate(A["nodes"]) for c in n.get("children", [])}

    def trs(n):
        return (n.get("translation", [0, 0, 0]), n.get("rotation", [0, 0, 0, 1]), n.get("scale", [1, 1, 1]))

    worst = 0.0
    anims = [a for a in A.get("animations", []) if a["name"] in names]
    missing = set(names) - {a["name"] for a in anims}
    if missing:
        raise RuntimeError("clips not in %s: %s" % (add_path, sorted(missing)))
    checked = set()
    for a in anims:
        for ch in a["channels"]:
            an = A["nodes"][ch["target"]["node"]]
            if an.get("name") not in bidx:
                raise RuntimeError("node %r missing in %s" % (an.get("name"), base_path))
            bi = bidx[an["name"]]
            # rest transform of the node and its ancestors must match
            ai = ch["target"]["node"]
            while ai is not None and bi is not None and ai not in checked:
                checked.add(ai)
                ta, tb = trs(A["nodes"][ai]), trs(B["nodes"][bi])
                for va, vb in zip(ta, tb):
                    worst = max(worst, max(abs(x - y) for x, y in zip(va, vb)))
                ai, bi = aparent.get(ai), bparent.get(bi)
    if worst > tol:
        raise RuntimeError("rest pose differs between %s and %s (max TRS diff %.4g)" % (base_path, add_path, worst))

    def align():
        while len(bb) % 4:
            bb.append(0)

    acc_map = {}

    def copy_accessor(ai):
        if ai in acc_map:
            return acc_map[ai]
        acc = dict(A["accessors"][ai])
        bv = A["bufferViews"][acc["bufferView"]]
        chunk = ab[bv.get("byteOffset", 0): bv.get("byteOffset", 0) + bv["byteLength"]]
        align()
        nbv = {"buffer": 0, "byteOffset": len(bb), "byteLength": len(chunk)}
        if "byteStride" in bv:
            nbv["byteStride"] = bv["byteStride"]
        bb.extend(chunk)
        B["bufferViews"].append(nbv)
        acc["bufferView"] = len(B["bufferViews"]) - 1
        B["accessors"].append(acc)
        acc_map[ai] = len(B["accessors"]) - 1
        return acc_map[ai]

    B.setdefault("animations", [])
    B["animations"] = [x for x in B["animations"] if x["name"] not in names]
    for a in anims:
        na = {"name": a["name"], "samplers": [], "channels": []}
        for s in a["samplers"]:
            ns = dict(s)
            ns["input"], ns["output"] = copy_accessor(s["input"]), copy_accessor(s["output"])
            na["samplers"].append(ns)
        for ch in a["channels"]:
            na["channels"].append({"sampler": ch["sampler"],
                                   "target": {"node": bidx[A["nodes"][ch["target"]["node"]]["name"]],
                                              "path": ch["target"]["path"]}})
        B["animations"].append(na)
    align()
    B["buffers"][0]["byteLength"] = len(bb)
    _write_glb(out_path or base_path, B, bb)
    return {"merged": [a["name"] for a in anims], "restTrsMaxDiff": worst,
            "bytes": os.path.getsize(out_path or base_path)}


def update_manifest_clips(path, char_key, entries, extra=None):
    """--only mode: replace/append clip entries of one character section, leave everything else."""
    with open(path) as f:
        data = json.load(f)
    sec = data["characters"][char_key]
    by = {c["name"]: c for c in entries}
    sec["clips"] = [by.pop(c["name"], c) for c in sec["clips"]] + list(by.values())
    if extra:
        sec.update(extra)
    if data.get("default") == char_key:
        data["clips"] = sec["clips"]
    with open(path, "w") as f:
        json.dump(data, f, indent=2)


def triangles(objs):
    return sum(sum(len(p.vertices) - 2 for p in o.data.polygons) for o in objs)


def world_mesh_bounds(objs, rest=True):
    arms = {o.find_armature() for o in objs if o.find_armature()}
    saved = {a: a.data.pose_position for a in arms}
    if rest:
        for a in arms:
            a.data.pose_position = "REST"
    bpy.context.view_layer.update()
    dg = bpy.context.evaluated_depsgraph_get()
    pts = []
    for o in objs:
        e = o.evaluated_get(dg)
        me = e.to_mesh()
        mw = o.matrix_world
        pts.extend(mw @ v.co for v in me.vertices)
        e.to_mesh_clear()
    for a, p in saved.items():
        a.data.pose_position = p
    bpy.context.view_layer.update()
    return pts


# ----------------------------------------------------------------------------- retarget

def write_samples_to_action(tgt, samples, name, src_rest_rot, k, src_ref, tgt_rest, tgt_hips_ref,
                            corrections):
    """World-space retarget: Tw(b,t) = Δ(b,t) · C(b) · Tw_rest(b), Δ = Sw(t) · Sw_rest⁻¹."""
    arm_w = tgt.matrix_world
    arm_w_inv = arm_w.inverted()
    arm_rot = rot(arm_w)
    arm_rot_inv = arm_rot.inverted()
    bones = list(tgt.data.bones)  # parents before children
    cname = {b.name: canon(b.name) for b in bones}
    rest_a = {b.name: b.matrix_local.copy() for b in bones}
    rel_rest = {b.name: (rest_a[b.parent.name].inverted() @ rest_a[b.name]) if b.parent else rest_a[b.name]
                for b in bones}
    tgt_rest_rot = {c: rot(m) for c, m in tgt_rest.items()}

    act = bpy.data.actions.new(name)
    act.use_fake_user = True
    ad = tgt.animation_data or tgt.animation_data_create()
    ad.action = act
    keys = {}  # (bone, path, idx) -> list of values
    prevq = {}
    for s in samples:
        pose_a = {}
        for b in bones:
            c = cname[b.name]
            pre = (pose_a[b.parent.name] @ rel_rest[b.name]) if b.parent else rel_rest[b.name]
            if c in s and c in src_rest_rot and c in tgt_rest_rot:
                delta = rot(s[c]) @ src_rest_rot[c].inverted()
                tw = delta @ corrections.get(c, Quaternion()) @ tgt_rest_rot[c]
                ta = arm_rot_inv @ tw
                if c == "Hips":
                    sp = s[c].translation
                    pw = Vector((tgt_hips_ref.x + k * (sp.x - src_ref.x),
                                 tgt_hips_ref.y + k * (sp.y - src_ref.y),
                                 k * (sp.z - src_ref.z)))
                    pa = arm_w_inv @ pw
                else:
                    pa = pre.translation
                desired = Matrix.Translation(pa) @ ta.to_matrix().to_4x4()
            else:
                desired = pre.copy()
            basis = pre.inverted() @ desired
            loc, q, _ = basis.decompose()
            if b.name in prevq and prevq[b.name].dot(q) < 0:
                q.negate()
            prevq[b.name] = q
            pose_a[b.name] = pre @ Matrix.Translation(loc) @ q.to_matrix().to_4x4()
            if c == "Hips":
                for i in range(3):
                    keys.setdefault((b.name, "location", i), []).append(loc[i])
            for i in range(4):
                keys.setdefault((b.name, "rotation_quaternion", i), []).append(q[i])
    for b in bones:
        pb = tgt.pose.bones[b.name]
        pb.rotation_mode = "QUATERNION"
    for (bname, path, idx), vals in keys.items():
        fc = act.fcurve_ensure_for_datablock(tgt, 'pose.bones["%s"].%s' % (bname, path), index=idx,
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


def frame_basis(rw):
    left = (rw["LeftArm"].translation - rw["RightArm"].translation).normalized()
    up = rw["Head"].translation - rw["Hips"].translation
    up = (up - left * up.dot(left)).normalized()
    y = up.cross(left)
    return Matrix((left, y, up)).transposed()  # columns = left, y, up


def bone_dirs(rest, parents):
    kids = {}
    for b, p in parents.items():
        if p:
            kids.setdefault(p, []).append(b)
    pref = ("Spine", "Spine1", "Spine2", "Neck", "Head", "HeadTop_End")
    out = {}
    for b, ch in kids.items():
        ch = [c for c in ch if c in rest]
        if not ch:
            continue
        pick = next((c for c in ch if c in pref or c.endswith("HandMiddle1")), ch[0])
        d = rest[pick].translation - rest[b].translation
        if d.length > 1e-6:
            out[b] = d.normalized()
    return out


# ----------------------------------------------------------------------------- main

EXTRA_KEYS = ("endTime", "stirTime", "uprightTime", "startFaceDown", "startHipsHeight", "startPoseMatch",
              "turnStart", "turnEnd")


def manifest_clip(c, notes=None):
    """Manifest entry of one converted clip (shared with boss_rig.py)."""
    notes = notes or NOTES
    e = {"name": c["name"], "duration": c["duration"], "loop": c["loop"], "inPlace": c["inPlace"],
         "rootDisplacement": c["rootDisplacement"]}
    if c["inPlace"]:
        e["speed"] = c["speed"]
    for kk in ("hitTime", "hitFrame", "hitReach") + EXTRA_KEYS:
        if kk in c:
            e[kk] = c[kk]
    e["loopSeamDeg"] = c["loopSeamDeg"]
    note = notes.get(c["name"], NOTES.get(c["name"], ""))
    if c["inPlace"]:
        note += (" In place: %.2f m of travel removed (%.2f m/s); sway up to %.2f m kept."
                 % (c["horizontalTravel"], c["speed"], c["sway"]))
    elif c["horizontalTravel"] > 0.15:
        note += " Has root motion: hips travel %.2f m horizontally." % c["horizontalTravel"]
    if "hitNote" in c:
        note += " Hit estimate: " + c["hitNote"] + "."
    e["notes"] = note.strip()
    return e


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    ap = argparse.ArgumentParser()
    ap.add_argument("--char", required=True, choices=["ch10", "deadman"])
    ap.add_argument("--pack", required=True)
    ap.add_argument("--skin", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--anims", required=True)
    ap.add_argument("--height", type=float, default=1.8, help="deadman target height (m)")
    ap.add_argument("--decimate", type=float, default=0.2, help="deadman body decimate ratio")
    ap.add_argument("--decimate-small", type=float, default=0.45, help="deadman teeth decimate ratio")
    ap.add_argument("--set2", default=None, help="dir of the Mixamo set-2 FBX (default <pack>/../mixamo-set2)")
    ap.add_argument("--only", default="", help="comma list: convert only these clips and MERGE them into "
                    "--merge-into (default --out); mesh, skin and the other clips stay byte-identical")
    ap.add_argument("--merge-into", default=None)
    args = ap.parse_args(argv)
    only = [c for c in args.only.split(",") if c]
    unknown = set(only) - {c[0] for c in CLIPS}
    if unknown:
        raise SystemExit("unknown clips: %s" % sorted(unknown))

    reset()
    clip_meta = []
    actions = []
    info = {}
    fall_ends = {}   # last frame of death / dying (source samples) -> stand_up start-pose match

    def wanted(name):
        return not only or name in only

    def note_fall(name, samples, scale):
        if name in ("death", "dying"):
            fall_ends[name] = (samples[-1], scale)
        elif name == "stand_up":
            fall_ends["_stand_up0"] = (samples[0], scale)

    if args.char == "ch10":
        objs = import_any(args.skin)
        tgt = next(o for o in objs if o.type == "ARMATURE")
        meshes = [o for o in objs if o.type == "MESH"]
        old = tgt.animation_data.action if tgt.animation_data else None
        tgt.animation_data.action = None
        if old:
            bpy.data.actions.remove(old)
        parents = {canon(b.name): canon(b.parent.name) if b.parent else None for b in tgt.data.bones}
        for name, fn, loop, inplace in CLIPS:
            if not wanted(name) and name not in ("death", "dying"):
                continue
            src_objs = import_any(clip_path(args.pack, fn, args.set2))
            src = next(o for o in src_objs if o.type == "ARMATURE")
            act = src.animation_data.action
            slot = src.animation_data.action_slot
            fs, fe = act.frame_range
            samples = sample_world(src, range(int(fs), int(fe) + 1))
            note_fall(name, samples, 1.0)
            if not wanted(name):
                src.animation_data.action = None
                delete_objects(src_objs)
                bpy.data.actions.remove(act)
                continue
            st = clip_stats(samples, name)
            st["loopSeamDeg"] = loop_seam_deg(samples, parents)
            sway = detrend_fcurves(src, act, slot) if inplace else None
            src.animation_data.action = None
            act.name = name
            act.use_fake_user = True
            delete_objects(src_objs)
            actions.append((name, act))
            clip_meta.append(dict(name=name, loop=loop, inPlace=inplace, sway=sway, **st))
            log(name, st)
        height_pts = world_mesh_bounds(meshes)
        info["sourceFile"] = "assets/raw/zombie/scary-zombie-pack/Ch10_nonPBR.fbx"
    else:
        # reference rig (Ch10) rest frame from any pack FBX
        ref_objs = import_any(os.path.join(args.pack, CLIPS[0][1]))
        ref = next(o for o in ref_objs if o.type == "ARMATURE")
        ref_rest = rest_world(ref)
        ref_frame = frame_basis(ref_rest)
        ref_parents = {canon(b.name): canon(b.parent.name) if b.parent else None for b in ref.data.bones}
        ref_dirs = bone_dirs(ref_rest, ref_parents)
        ref_hip_h = ref_rest["Hips"].translation.z
        delete_objects(ref_objs)

        objs = import_any(args.skin)
        for o in list(objs):
            if o.type == "MESH" and not o.parent and o.find_armature() is None and not o.vertex_groups:
                delete_objects([o]); objs.remove(o)  # importer's bone-shape icosphere
        for o in list(bpy.data.objects):
            if o.name.startswith("Icosphere"):
                delete_objects([o])
        objs = [o for o in bpy.data.objects]
        tgt = next(o for o in objs if o.type == "ARMATURE")
        meshes = [o for o in objs if o.type == "MESH"]
        top = tgt
        while top.parent:
            top = top.parent
        parents = {canon(b.name): canon(b.parent.name) if b.parent else None for b in tgt.data.bones}

        # sample the embedded clip (24 fps scene, keys at 1/30 s steps) before touching anything
        oact = tgt.animation_data.action
        ofs, ofe = oact.frame_range
        step = bpy.context.scene.render.fps / FPS  # importer keyed it at scene fps (= FPS)
        nfr = int(round((ofe - ofs) / step)) + 1
        orig_samples = sample_world(tgt, [ofs + i * step for i in range(nfr)], subframes=True)
        tgt.animation_data.action = None
        bpy.data.actions.remove(oact)
        for pb in tgt.pose.bones:
            pb.matrix_basis = Matrix.Identity(4)
        bpy.context.view_layer.update()

        # mesh cleanup: one UV set, decimate, materials
        for o in meshes:
            used = set()
            for m in o.data.materials:
                if m and m.node_tree:
                    used |= {n.uv_map for n in m.node_tree.nodes if n.type == "UV_MAP" and n.uv_map}
            keep = next((u for u in o.data.uv_layers if u.name in used), o.data.uv_layers[0])
            for u in [u for u in o.data.uv_layers if u.name != keep.name]:
                o.data.uv_layers.remove(u)
        tris_before = triangles(meshes)
        for o in meshes:
            t = triangles([o])
            ratio = args.decimate if t > 20000 else (args.decimate_small if t > 2000 else 1.0)
            if ratio >= 1.0:
                continue
            mod = o.modifiers.new("dec", "DECIMATE")
            mod.decimate_type = "COLLAPSE"
            mod.ratio = ratio
            mod.use_collapse_triangulate = True
            with bpy.context.temp_override(object=o, active_object=o):
                bpy.ops.object.modifier_move_to_index(modifier="dec", index=0)
                bpy.ops.object.modifier_apply(modifier="dec")
        info["trianglesBeforeDecimate"] = tris_before

        # normalise: upright T-pose rest, facing -Y (Blender) / +Z (glTF), feet at 0, args.height tall
        old_rest = rest_world(tgt)
        G = (ref_frame @ frame_basis(old_rest).transposed()).to_4x4()
        pts = [G @ p for p in world_mesh_bounds(meshes)]
        zmin = min(p.z for p in pts)
        H = max(p.z for p in pts) - zmin
        s = args.height / H
        hips_g = G @ old_rest["Hips"].translation
        native_hip_h = hips_g.z - zmin
        T = Matrix.Translation((-s * hips_g.x, -s * hips_g.y, -s * zmin)) @ Matrix.Scale(s, 4) @ G
        top.matrix_world = T @ top.matrix_world
        bpy.context.view_layer.update()
        tgt_rest = rest_world(tgt)
        tgt_hip_h = tgt_rest["Hips"].translation.z
        tgt_hips_ref = tgt_rest["Hips"].translation.copy()
        info["nativeHeight"] = round(H, 3)
        info["scaleApplied"] = round(s, 5)
        log("deadman native height", H, "scale", s, "hip height", tgt_hip_h, "ref hip", ref_hip_h)

        # per-bone direction correction (difference in T-pose between the rigs)
        tgt_dirs = bone_dirs(tgt_rest, parents)
        corrections, corr_deg = {}, {}
        for b, d in tgt_dirs.items():
            if b == "Hips" or b not in ref_dirs:
                continue
            q = d.rotation_difference(ref_dirs[b])
            corrections[b] = q
            corr_deg[b] = round(math.degrees(q.angle), 1)
        info["restPoseCorrectionDeg"] = {k: v for k, v in sorted(corr_deg.items(), key=lambda kv: -kv[1])[:8]}
        log("rest corrections (deg, largest)", info["restPoseCorrectionDeg"])

        k = tgt_hip_h / ref_hip_h
        info["hipHeightRatio"] = round(k, 4)
        for name, fn, loop, inplace in CLIPS:
            if not wanted(name) and name not in ("death", "dying"):
                continue
            src_objs = import_any(clip_path(args.pack, fn, args.set2))
            src = next(o for o in src_objs if o.type == "ARMATURE")
            act = src.animation_data.action
            fs, fe = act.frame_range
            samples = sample_world(src, range(int(fs), int(fe) + 1))
            src_rest = rest_world(src)
            delete_objects(src_objs)
            bpy.data.actions.remove(act)
            note_fall(name, samples, k)
            if not wanted(name):
                continue
            st = clip_stats(samples, name, scale=k)
            st["loopSeamDeg"] = loop_seam_deg(samples, parents)
            sway = detrend_samples(samples) * k if inplace else None
            src_rest_rot = {c: rot(m) for c, m in src_rest.items()}
            ref_xy = src_rest["Hips"].translation.copy()
            ref_xy.z = 0.0
            a = write_samples_to_action(tgt, samples, name, src_rest_rot, k, ref_xy, tgt_rest,
                                        tgt_hips_ref, corrections)
            actions.append((name, a))
            clip_meta.append(dict(name=name, loop=loop, inPlace=inplace, sway=sway, **st))
            log(name, st)

        # the model's own embedded clip, retargeted onto the normalised rig (identity mapping)
        if wanted("original"):
            Gq = rot(G)
            src_rest_rot = {c: Gq @ rot(m) for c, m in old_rest.items()}
            ref0 = orig_samples[0]["Hips"].translation.copy()
            ref0.z = 0.0
            st = clip_stats(orig_samples, "original", scale=s)
            st["loopSeamDeg"] = loop_seam_deg(orig_samples, parents)
            a = write_samples_to_action(tgt, orig_samples, "original", src_rest_rot, s, ref0, tgt_rest,
                                        tgt_hips_ref, {})
            actions.append(("original", a))
            clip_meta.append(dict(name="original", loop=True, inPlace=False, sway=None, **st))
            log("original", st)
        height_pts = world_mesh_bounds(meshes)
        info["sourceFile"] = "assets/raw/zombie/sketchfab/zombie.glb"

    # ---- stand_up start pose vs the end of each fall (same world frame: the zombie root stays put)
    if "_stand_up0" in fall_ends:
        su0, sk = fall_ends["_stand_up0"]
        match = {n: round(pose_dist(fall_ends[n][0], su0, sk), 3) for n in ("dying", "death") if n in fall_ends}
        hips = {n: round((fall_ends[n][0]["Hips"].translation - su0["Hips"].translation).length * sk, 3)
                for n in ("dying", "death") if n in fall_ends}
        for c in clip_meta:
            if c["name"] == "stand_up":
                c["startPoseMatch"] = {"meanJointDist": match, "hipsDist": hips,
                                       "best": min(match, key=match.get) if match else None}
        log("stand_up start-pose match", match, hips)

    # ---- materials, NLA, export
    mats = rebuild_materials(meshes)
    if args.char == "ch10":
        for o in meshes:
            for m in o.data.materials:
                m.use_backface_culling = True
    build_nla(tgt, actions)
    for pb in tgt.pose.bones:
        pb.matrix_basis = Matrix.Identity(4)
    zs = [p.z for p in height_pts]
    # facing check: character's left (+X) with up +Z => faces -Y in Blender => +Z in glTF
    rw = rest_world(tgt)
    faces_neg_y = (rw["LeftArm"].translation.x > rw["RightArm"].translation.x)
    height = max(zs) - min(zs)
    if only:
        # export just the new clips next to the target, then graft them into the existing GLB
        target = args.merge_into or args.out
        tmp = target + ".clips_tmp.glb"
        export(tmp)
        rep = merge_animations(target, tmp, only)
        os.remove(tmp)
        log("merged", rep, "into", target)
        update_manifest_clips(args.anims, args.char, [manifest_clip(c) for c in clip_meta])
        log("manifest (clips only)", args.anims)
        return
    export(args.out)
    log("exported", args.out, os.path.getsize(args.out))

    # ---- manifest
    char = {
        "file": "models/" + os.path.basename(args.out),
        "height": round(height, 3),
        "feetY": round(min(zs), 3),
        "forwardAxis": "+Z" if faces_neg_y else "-Z",
        "triangleCount": triangles(meshes),
        "boneCount": len(tgt.data.bones),
        "materials": mats,
        "fps": FPS,
        **info,
        "clips": [],
    }
    for c in clip_meta:
        char["clips"].append(manifest_clip(c))

    path = args.anims
    data = {}
    if os.path.exists(path):
        try:
            with open(path) as f:
                data = json.load(f)
        except Exception:
            data = {}
    data.setdefault("default", "ch10")
    data["units"] = "metres, Y up, feet at y=0"
    data["clipTimeUnit"] = "seconds"
    data.setdefault("characters", {})[args.char] = char
    if data["default"] == args.char:
        for kk in ("height", "forwardAxis", "triangleCount", "boneCount"):
            data[kk] = char[kk]
        data["file"] = char["file"]
        data["clips"] = char["clips"]
    order = ["default", "file", "height", "forwardAxis", "triangleCount", "boneCount", "units",
             "clipTimeUnit", "clips", "characters"]
    data = {kk: data[kk] for kk in order if kk in data}
    with open(path, "w") as f:
        json.dump(data, f, indent=2)
    log("manifest", path)


if __name__ == "__main__":  # importable as a library (tools/char_mixamo.py reuses the retarget helpers)
    main()

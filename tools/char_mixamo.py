"""Sketchfab / downloaded humanoid character -> regular zombie skin with the game's common clip set.

Run headless with Blender 5.2 from the repo root (see tools/README.md "New characters"):

  Blender -b --factory-startup --python tools/char_mixamo.py -- --key girl \
      --skin assets/raw/characters/zombie_girl/zombie_girl_kurniawan_walk_in_circle.glb \
      --pack assets/raw/zombie/scary-zombie-pack --height 1.68 \
      --out public/models/zombie_girl.glb --anims public/models/zombie.anims.json

Same method as the `deadman` path of tools/convert_zombie.py (whose helpers this imports): the model is
re-oriented so its rest pose is upright, faces +Z (glTF), feet at 0, `--height` tall; every pack / set-2 clip
is retargeted by world-space rotation transfer from the Mixamo Ch10 rig with a per-bone rest-direction
correction, hips translation scaled by the hip-height ratio. In addition:

* bone names are cleaned to plain `mixamorig:<Bone>` (Sketchfab mangles them to `mixamorig:Hips.1_0`, which
  three.js would sanitise to `mixamorigHips1_0` and the game would not recognise);
* `--bonemap file.json` renames a non-Mixamo humanoid rig onto Mixamo names first ({"Arm1.L": "LeftArm", ...};
  bones mapped to null are deleted with their weights merged into the parent; `"+HeadTop_End": "Head"` adds a
  leaf bone above that bone), so the same retarget works on any humanoid whose weights are already good;
* all meshes are joined into one, materials sharing a texture + alpha mode are merged (fewer draw calls per
  zombie); eye meshes keep their own `<key>_eyes` material;
* materials: metallic 0, roughness 0.9, source alpha mode kept (MASK only where the source cut out, e.g.
  hair cards), textures <= 1024 px WebP;
* the model's own clip is kept as `--original-name` (default `original`) or dropped (`--original drop`);
  `--original inplace` removes a curved / circling root path (smoothed path + heading are cancelled).
* a manifest section `<key>` with the same shape as `deadman` plus `hitbox` hints and `licence`.
"""
import bpy, sys, os, json, math, re, argparse
from mathutils import Matrix, Vector, Quaternion

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import convert_zombie as cz  # noqa: E402  (helpers only; its main() is guarded)

FPS = cz.FPS
ROUGHNESS = 0.9


def log(*a):
    print("[char_mixamo]", *a, flush=True)


# ----------------------------------------------------------------------------- rig cleanup

def clean_name(n):
    base = n.split(":")[-1]
    base = re.sub(r"\.\d+_\d+$", "", base)  # Sketchfab: "Hips.1_0"
    base = re.sub(r"_\d+$", "", base)
    return base


def rename_bones(arm, bonemap):
    """Rename to 'mixamorig:<Canon>' (vertex groups follow). bonemap: {sourceCleanName: MixamoName|None}."""
    renamed = {}
    for b in list(arm.data.bones):
        c = clean_name(b.name)
        if bonemap is not None:
            c2 = re.sub(r"_Armature$", "", c)
            if c2 in bonemap:
                if bonemap[c2] is None:
                    continue
                new = "mixamorig:" + bonemap[c2]
            elif c.endswith("rootJoint"):
                new = "rootJoint"
            else:
                continue
        elif b.name.startswith("mixamorig"):
            new = "mixamorig:" + c
        elif c.endswith("rootJoint"):
            new = "rootJoint"
        else:
            new = c
        if new != b.name:
            renamed[b.name] = new
            b.name = new
    return renamed


def delete_bones(arm, meshes, names):
    """Delete bones `names`; their vertex weights go to the nearest surviving ancestor."""
    if not names:
        return
    parent_of = {}
    for b in arm.data.bones:
        p = b.parent
        while p is not None and p.name in names:
            p = p.parent
        parent_of[b.name] = p.name if p else None
    for o in meshes:
        for n in names:
            vg = o.vertex_groups.get(n)
            if vg is None:
                continue
            tgt_name = parent_of.get(n)
            if tgt_name:
                tg = o.vertex_groups.get(tgt_name) or o.vertex_groups.new(name=tgt_name)
                for v in o.data.vertices:
                    for g in v.groups:
                        if g.group == vg.index and g.weight > 0:
                            tg.add([v.index], g.weight, "ADD")
            o.vertex_groups.remove(vg)
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode="EDIT")
    for n in names:
        eb = arm.data.edit_bones.get(n)
        if eb:
            arm.data.edit_bones.remove(eb)
    bpy.ops.object.mode_set(mode="OBJECT")


def add_leaf(arm, name, parent, length_frac=1.0, meshes=()):
    """Leaf bone above `parent`. With meshes: at the furthest vertex weighted (> 0.5) to the parent, measured
    along the parent's axis (e.g. HeadTop_End at the top of the skull, as on a Mixamo rig)."""
    reach = None
    pb = arm.data.bones[parent]
    h0, ax = pb.head_local.copy(), (pb.tail_local - pb.head_local).normalized()
    inv = arm.matrix_world.inverted()
    for o in meshes:
        vg = o.vertex_groups.get(parent)
        if vg is None:
            continue
        M = inv @ o.matrix_world
        for v in o.data.vertices:
            if any(g.group == vg.index and g.weight > 0.5 for g in v.groups):
                d = (M @ v.co - h0).dot(ax)
                reach = d if reach is None else max(reach, d)
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode="EDIT")
    p = arm.data.edit_bones[parent]
    eb = arm.data.edit_bones.new(name)
    d = p.tail - p.head
    eb.head = p.head + ax * reach if reach else p.tail.copy()
    eb.tail = eb.head + d * length_frac
    eb.roll = p.roll
    eb.parent = p
    eb.use_connect = False
    bpy.ops.object.mode_set(mode="OBJECT")


# ----------------------------------------------------------------------------- materials

def tex_of(sock):
    return cz.upstream_image(sock)


def mat_info(m):
    nt = m.node_tree
    b = next((n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"), None) if nt else None
    if b is None:
        return None, None, False
    base = tex_of(b.inputs["Base Color"])
    nrm = tex_of(b.inputs["Normal"])
    mask = bool(b.inputs["Alpha"].links)
    return base, nrm, mask


def dominant(o):
    names = {g.index: clean_name(g.name) for g in o.vertex_groups}
    out = []
    for v in o.data.vertices:
        g = max(v.groups, key=lambda g: g.weight) if v.groups else None
        out.append(names[g.group] if g else None)
    return out


def join_and_merge_materials(meshes, key):
    """Join meshes, merge materials with the same (base texture, alpha) key. Eye meshes keep their own."""
    eye_mats = set()
    for o in meshes:
        gi = {g.index for g in o.vertex_groups if clean_name(g.name) in ("LeftEye", "RightEye")}
        eyes = sum(1 for v in o.data.vertices if any(g.group in gi and g.weight > 0.05 for g in v.groups))
        if o.data.vertices and eyes / len(o.data.vertices) > 0.5:
            eye_mats |= {m.name for m in o.data.materials if m}
    canon_mat, groups = {}, {}
    for o in meshes:
        for m in o.data.materials:
            if m is None or m.name in canon_mat:
                continue
            base, nrm, mask = mat_info(m)
            k = ("eyes",) if m.name in eye_mats else (base and base.name, mask)
            groups.setdefault(k, m)
            canon_mat[m.name] = groups[k]
    if len(meshes) > 1:
        tgt = max(meshes, key=lambda o: len(o.data.vertices))
        for o in bpy.context.view_layer.objects:
            o.select_set(False)
        for o in meshes:
            o.select_set(True)
        bpy.context.view_layer.objects.active = tgt
        bpy.ops.object.join()
        meshes = [tgt]
    o = meshes[0]
    slots = [canon_mat[m.name] if m else None for m in o.data.materials]
    uniq = []
    for m in slots:
        if m is not None and m not in uniq:
            uniq.append(m)
    remap = [uniq.index(m) if m is not None else 0 for m in slots]
    mi = [0] * len(o.data.polygons)
    o.data.polygons.foreach_get("material_index", mi)
    mi = [remap[i] for i in mi]
    o.data.materials.clear()
    for m in uniq:
        o.data.materials.append(m)
    o.data.polygons.foreach_set("material_index", mi)
    o.data.update()
    # names
    for m in uniq:
        base, nrm, mask = mat_info(m)
        k = [kk for kk, v in groups.items() if v is m][0]
        m.name = "%s_%s" % (key, "eyes" if k == ("eyes",) else ("cutout" if mask else "body"))
    o.name = key
    o.data.name = key
    return meshes, [m.name for m in uniq]


def rebuild_materials(o, tex_size=1024):
    import numpy as np
    report = []
    for m in o.data.materials:
        base, nrm, mask = mat_info(m)
        nt = m.node_tree
        for n in list(nt.nodes):
            nt.nodes.remove(n)
        out = nt.nodes.new("ShaderNodeOutputMaterial")
        b = nt.nodes.new("ShaderNodeBsdfPrincipled")
        nt.links.new(b.outputs["BSDF"], out.inputs["Surface"])
        b.inputs["Metallic"].default_value = 0.0
        b.inputs["Roughness"].default_value = ROUGHNESS
        b.inputs["Specular IOR Level"].default_value = 0.5
        for img, is_color in ((base, True), (nrm, False)):
            if img is None:
                continue
            if img.size[0] > tex_size or img.size[1] > tex_size:
                img.scale(min(tex_size, img.size[0]), min(tex_size, img.size[1]))
                img.pack()
            img.colorspace_settings.name = "sRGB" if is_color else "Non-Color"
            tn = nt.nodes.new("ShaderNodeTexImage")
            tn.image = img
            if is_color:
                nt.links.new(tn.outputs["Color"], b.inputs["Base Color"])
                if mask:
                    nt.links.new(tn.outputs["Alpha"], b.inputs["Alpha"])
            else:
                nm = nt.nodes.new("ShaderNodeNormalMap")
                nt.links.new(tn.outputs["Color"], nm.inputs["Color"])
                nt.links.new(nm.outputs["Normal"], b.inputs["Normal"])
        m.surface_render_method = "DITHERED"
        if mask:
            m.alpha_threshold = 0.5
        else:
            try:
                m.blend_method = "OPAQUE"
            except Exception:
                pass
        m.use_backface_culling = False
        report.append({"material": m.name, "alpha": "MASK" if mask else "OPAQUE",
                       "baseColor": base and base.name, "normal": nrm and nrm.name,
                       "metallic": 0.0, "roughness": ROUGHNESS, "doubleSided": True})
    for img in list(bpy.data.images):
        if img.users == 0:
            bpy.data.images.remove(img)
    return report


# ----------------------------------------------------------------------------- original clip in place

def unwind_path(samples, window):
    """Cancel a curved root path: per frame, move + rotate the whole pose so that the smoothed hips path
    stays at its start point with its start heading. Gait sway / bob stay. Returns path length (m, unscaled)."""
    n = len(samples)
    P = [s["Hips"].translation.copy() for s in samples]
    sm = []
    h = window // 2
    for i in range(n):
        a, b = max(0, i - h), min(n, i + h + 1)
        sm.append(sum((Vector((p.x, p.y, 0)) for p in P[a:b]), Vector()) / (b - a))
    yaw = []
    for i in range(n):
        a, b = sm[max(0, i - 3)], sm[min(n - 1, i + 3)]
        d = b - a
        yaw.append(math.atan2(d.y, d.x))
    for i in range(1, n):  # unwrap
        while yaw[i] - yaw[i - 1] > math.pi:
            yaw[i] -= 2 * math.pi
        while yaw[i] - yaw[i - 1] < -math.pi:
            yaw[i] += 2 * math.pi
    length = sum((sm[i] - sm[i - 1]).length for i in range(1, n))
    for i, s in enumerate(samples):
        M = (Matrix.Translation(sm[0]) @ Matrix.Rotation(yaw[0] - yaw[i], 4, "Z") @
             Matrix.Translation(-sm[i]))
        for k in list(s.keys()):
            s[k] = M @ s[k]
    return length, math.degrees(yaw[-1] - yaw[0])


# ----------------------------------------------------------------------------- main

def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    ap = argparse.ArgumentParser()
    ap.add_argument("--key", required=True, help="manifest character key, e.g. girl")
    ap.add_argument("--skin", required=True)
    ap.add_argument("--pack", required=True)
    ap.add_argument("--set2", default=None)
    ap.add_argument("--out", required=True)
    ap.add_argument("--anims", required=True)
    ap.add_argument("--height", type=float, default=1.7)
    ap.add_argument("--decimate", type=float, default=1.0)
    ap.add_argument("--bonemap", default=None, help="json {sourceBone: MixamoName|null, '+Leaf': parent}")
    ap.add_argument("--apply-armature-scale", action="store_true",
                    help="bake a (non-uniform) armature/wrapper scale into the rest pose + mesh before anything else")
    ap.add_argument("--original", default="keep", choices=["keep", "inplace", "drop"])
    ap.add_argument("--original-name", default="original")
    ap.add_argument("--original-note", default="")
    ap.add_argument("--original-loop", default="", help="'min,max' seconds: trim the in-place clip to the best "
                    "loop (pose closest to frame 0) ending in that window")
    ap.add_argument("--licence", default="")
    ap.add_argument("--author", default="")
    ap.add_argument("--source-url", default="")
    ap.add_argument("--manifest-file", default=None, help="file path recorded in the manifest (default models/<out name>)")
    ap.add_argument("--no-manifest", action="store_true")
    args = ap.parse_args(argv)

    cz.reset()
    info = {}
    # reference rig (Ch10) rest frame
    ref_objs = cz.import_any(os.path.join(args.pack, cz.CLIPS[0][1]))
    ref = next(o for o in ref_objs if o.type == "ARMATURE")
    ref_rest = cz.rest_world(ref)
    ref_frame = cz.frame_basis(ref_rest)
    ref_parents = {cz.canon(b.name): cz.canon(b.parent.name) if b.parent else None for b in ref.data.bones}
    ref_dirs = cz.bone_dirs(ref_rest, ref_parents)
    ref_hip_h = ref_rest["Hips"].translation.z
    cz.delete_objects(ref_objs)

    objs = cz.import_any(args.skin)
    for o in list(bpy.data.objects):
        if o.name.startswith("Icosphere") or (o.type == "MESH" and not o.vertex_groups and o.find_armature() is None
                                              and not o.parent):
            cz.delete_objects([o])
    tgt = next(o for o in bpy.data.objects if o.type == "ARMATURE")
    meshes = [o for o in bpy.data.objects if o.type == "MESH"]
    keep = set([tgt] + meshes)
    for o in [tgt] + meshes:
        p = o.parent
        while p:
            keep.add(p)
            p = p.parent
    stray = [o for o in bpy.data.objects if o not in keep]
    for o in stray:
        bpy.data.objects.remove(o, do_unlink=True)
    info["strayNodesRemoved"] = len(stray)
    top = tgt
    while top.parent:
        top = top.parent

    # ---- bones -> mixamorig names
    bonemap = None
    leaves = {}
    if args.bonemap:
        raw = json.load(open(args.bonemap))
        bonemap = {k: v for k, v in raw.items() if not k.startswith("+") and not k.startswith("_")}
        leaves = {k[1:]: v for k, v in raw.items() if k.startswith("+")}
    renamed = rename_bones(tgt, bonemap)
    log("renamed", len(renamed), "bones")

    # sample the embedded clip before touching anything
    orig_samples = None
    if tgt.animation_data and tgt.animation_data.action and args.original != "drop":
        oact = tgt.animation_data.action
        ofs, ofe = oact.frame_range
        nfr = int(round(ofe - ofs)) + 1
        orig_samples = cz.sample_world(tgt, [ofs + i for i in range(nfr)], subframes=True)
        tgt.animation_data.action = None
        for pb in tgt.pose.bones:
            pb.matrix_basis = Matrix.Identity(4)
        bpy.context.view_layer.update()
        orig_rest = cz.rest_world(tgt)  # same (possibly sheared) world frame as the samples
        info["originalSourceClip"] = {"name": oact.name, "frames": nfr}
    if tgt.animation_data:
        for a in list(bpy.data.actions):
            bpy.data.actions.remove(a)
        tgt.animation_data.action = None
    for pb in tgt.pose.bones:
        pb.matrix_basis = Matrix.Identity(4)
    bpy.context.view_layer.update()

    if args.apply_armature_scale:
        sc = tgt.matrix_world.to_scale()
        info["bakedArmatureScale"] = [round(x, 4) for x in sc]
        for o in meshes:
            mw = o.matrix_world.copy()
            o.parent = None
            o.matrix_world = mw
        mw = tgt.matrix_world.copy()
        tgt.parent = None
        tgt.matrix_world = mw
        bpy.context.view_layer.update()
        for o in bpy.context.view_layer.objects:
            o.select_set(False)
        for o in [tgt] + meshes:
            o.select_set(True)
        bpy.context.view_layer.objects.active = tgt
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
        for o in meshes:
            o.parent = tgt
            o.matrix_parent_inverse = Matrix.Identity(4)
        for o in [o for o in bpy.data.objects if o.type == "EMPTY"]:
            bpy.data.objects.remove(o, do_unlink=True)
        top = tgt
        bpy.context.view_layer.update()
        log("baked armature scale", info["bakedArmatureScale"])

    if bonemap is not None:
        drop = [b.name for b in tgt.data.bones if not b.name.startswith("mixamorig:") and b.name != "rootJoint"]
        delete_bones(tgt, meshes, set(drop))
        info["bonesDeleted"] = sorted(clean_name(d) for d in drop)
        for leaf, parent in leaves.items():
            add_leaf(tgt, "mixamorig:" + leaf, "mixamorig:" + parent, 0.8, meshes)

    # ---- mesh: one UV set, optional decimate, join + merge materials
    for o in meshes:
        used = set()
        for m in o.data.materials:
            if m and m.node_tree:
                used |= {n.uv_map for n in m.node_tree.nodes if n.type == "UV_MAP" and n.uv_map}
        keepuv = next((u for u in o.data.uv_layers if u.name in used), o.data.uv_layers[0])
        for u in [u for u in o.data.uv_layers if u.name != keepuv.name]:
            o.data.uv_layers.remove(u)
    info["trianglesSource"] = cz.triangles(meshes)
    if args.decimate < 1.0:
        for o in meshes:
            mod = o.modifiers.new("dec", "DECIMATE")
            mod.decimate_type = "COLLAPSE"
            mod.ratio = args.decimate
            mod.use_collapse_triangulate = True
            with bpy.context.temp_override(object=o, active_object=o):
                bpy.ops.object.modifier_move_to_index(modifier="dec", index=0)
                bpy.ops.object.modifier_apply(modifier="dec")
    meshes, mat_names = join_and_merge_materials(meshes, args.key)
    mesh = meshes[0]
    # weight sanity: unweighted verts, > 4 influences
    unweighted = sum(1 for v in mesh.data.vertices if sum(g.weight for g in v.groups) < 1e-3)
    over4 = sum(1 for v in mesh.data.vertices if len([g for g in v.groups if g.weight > 1e-4]) > 4)
    bone_names = {b.name for b in tgt.data.bones}
    stray_groups = [g.name for g in mesh.vertex_groups if g.name not in bone_names]
    info["weights"] = {"unweightedVerts": unweighted, "vertsOver4Influences": over4,
                       "groupsWithoutBone": stray_groups}
    log("weights", info["weights"])

    # ---- normalise: upright rest, faces -Y (Blender) / +Z (glTF), feet at 0, args.height tall
    parents = {cz.canon(b.name): cz.canon(b.parent.name) if b.parent else None for b in tgt.data.bones}
    old_rest = cz.rest_world(tgt)
    G = (ref_frame @ cz.frame_basis(old_rest).transposed()).to_4x4()
    pts = [G @ p for p in cz.world_mesh_bounds(meshes)]
    zmin = min(p.z for p in pts)
    H = max(p.z for p in pts) - zmin
    s = args.height / H
    hips_g = G @ old_rest["Hips"].translation
    T = Matrix.Translation((-s * hips_g.x, -s * hips_g.y, -s * zmin)) @ Matrix.Scale(s, 4) @ G
    top.matrix_world = T @ top.matrix_world
    bpy.context.view_layer.update()
    tgt_rest = cz.rest_world(tgt)
    tgt_hip_h = tgt_rest["Hips"].translation.z
    tgt_hips_ref = tgt_rest["Hips"].translation.copy()
    info["nativeHeight"] = round(H, 3)
    info["scaleApplied"] = round(s, 5)
    info["restPoseRotationDeg"] = round(math.degrees(cz.rot(G).angle), 1)

    tgt_dirs = cz.bone_dirs(tgt_rest, parents)
    corrections, corr_deg = {}, {}
    for b, d in tgt_dirs.items():
        if b == "Hips" or b not in ref_dirs:
            continue
        q = d.rotation_difference(ref_dirs[b])
        corrections[b] = q
        corr_deg[b] = round(math.degrees(q.angle), 1)
    info["restPoseCorrectionDeg"] = {k: v for k, v in sorted(corr_deg.items(), key=lambda kv: -kv[1])[:8]}
    log("rest corrections (largest)", info["restPoseCorrectionDeg"])
    k = tgt_hip_h / ref_hip_h
    info["hipHeightRatio"] = round(k, 4)

    clip_meta, actions, fall_ends = [], [], {}
    for name, fn, loop, inplace in cz.CLIPS:
        src_objs = cz.import_any(cz.clip_path(args.pack, fn, args.set2))
        src = next(o for o in src_objs if o.type == "ARMATURE")
        act = src.animation_data.action
        fs, fe = act.frame_range
        samples = cz.sample_world(src, range(int(fs), int(fe) + 1))
        src_rest = cz.rest_world(src)
        cz.delete_objects(src_objs)
        bpy.data.actions.remove(act)
        if name in ("death", "dying"):
            fall_ends[name] = samples[-1]
        elif name == "stand_up":
            fall_ends["_su0"] = samples[0]
        st = cz.clip_stats(samples, name, scale=k)
        st["loopSeamDeg"] = cz.loop_seam_deg(samples, parents)
        sway = cz.detrend_samples(samples) * k if inplace else None
        src_rest_rot = {c: cz.rot(m) for c, m in src_rest.items()}
        ref_xy = src_rest["Hips"].translation.copy()
        ref_xy.z = 0.0
        a = cz.write_samples_to_action(tgt, samples, name, src_rest_rot, k, ref_xy, tgt_rest, tgt_hips_ref,
                                       corrections)
        actions.append((name, a))
        clip_meta.append(dict(name=name, loop=loop, inPlace=inplace, sway=sway, **st))
        log(name, {kk: st[kk] for kk in ("duration", "speed", "rootDisplacement") if kk in st})
    if "_su0" in fall_ends:
        su0 = fall_ends["_su0"]
        match = {n: round(cz.pose_dist(fall_ends[n], su0, k), 3) for n in ("dying", "death") if n in fall_ends}
        hips = {n: round((fall_ends[n]["Hips"].translation - su0["Hips"].translation).length * k, 3)
                for n in ("dying", "death") if n in fall_ends}
        for c in clip_meta:
            if c["name"] == "stand_up":
                c["startPoseMatch"] = {"meanJointDist": match, "hipsDist": hips,
                                       "best": min(match, key=match.get) if match else None}

    # ---- the model's own clip
    notes = dict(cz.NOTES)
    if orig_samples is not None:
        Gq = cz.rot(G)
        for smp in orig_samples:
            for kk in smp:
                smp[kk] = G @ smp[kk]
        on = args.original_name
        travel = None
        if args.original == "inplace":
            path_len, turned = unwind_path(orig_samples, window=31)
            travel = path_len * s
            info["originalUnwound"] = {"pathLength": round(travel, 3), "turnedDeg": round(turned, 1)}
            if args.original_loop:
                lo, hi = (int(float(x) * FPS) for x in args.original_loop.split(","))
                best = min(range(lo, min(hi, len(orig_samples) - 1) + 1),
                           key=lambda j: cz.pose_dist(orig_samples[j], orig_samples[0], s, relative=True)
                           + abs(orig_samples[j]["Hips"].translation.z - orig_samples[0]["Hips"].translation.z) * s)
                frac = best / (len(orig_samples) - 1)
                info["originalUnwound"]["loopFrames"] = [0, best]
                info["originalUnwound"]["loopPoseDist"] = round(cz.pose_dist(orig_samples[best], orig_samples[0], s, relative=True), 3)
                orig_samples = orig_samples[:best + 1]
                travel *= frac  # approximately: the path speed is near constant
        st = cz.clip_stats(orig_samples, on, scale=s)
        st["loopSeamDeg"] = cz.loop_seam_deg(orig_samples, parents)
        sway = None
        inplace = args.original == "inplace"
        if inplace:
            sway = cz.detrend_samples(orig_samples) * s
            st["speed"] = round(travel / st["duration"], 3)
            st["horizontalTravel"] = round(travel, 3)
            st["rootDisplacement"] = [0, 0, round(travel, 3)]
        src_rest_rot = {c: Gq @ cz.rot(m) for c, m in orig_rest.items() if c in old_rest}
        ref0 = orig_samples[0]["Hips"].translation.copy()
        ref0.z = 0.0
        # orig samples are in the source scene's world (scale 1 -> s): positions relative to ref0, scaled by s,
        # added onto the target hips reference (the hips' rest height is re-based too)
        a = cz.write_samples_to_action(tgt, orig_samples, on, src_rest_rot, s,
                                       Vector((ref0.x, ref0.y, zmin)), tgt_rest, tgt_hips_ref, {})
        actions.append((on, a))
        clip_meta.append(dict(name=on, loop=True, inPlace=inplace, sway=sway, **st))
        notes[on] = args.original_note or "The model's own clip."
        log(on, st)

    # ---- hitbox hints (rest pose, metres)
    rest_pts = cz.world_mesh_bounds(meshes)
    dom = dominant(mesh)
    rw = cz.rest_world(tgt)
    head_pts = [p for p, g in zip(rest_pts, dom) if g in ("Head", "HeadTop_End", "LeftEye", "RightEye")]
    hc = sum(head_pts, Vector()) / len(head_pts)
    hd = sorted((p - hc).length for p in head_pts)
    head_r = hd[int(len(hd) * 0.8)]
    hbone = next(b for b in tgt.data.bones if cz.canon(b.name) == "Head")
    head_local = hbone.matrix_local.inverted() @ (tgt.matrix_world.inverted() @ hc)
    torso_pts = [p for p, g in zip(rest_pts, dom) if g in ("Spine", "Spine1", "Spine2")]
    a0, a1 = rw["Spine" if "Spine" in rw else "Spine1"].translation, rw["Neck"].translation
    ax = (a1 - a0).normalized()
    td = sorted(((p - a0) - ax * (p - a0).dot(ax)).length for p in torso_pts)
    torso_r = td[int(len(td) * 0.7)]
    head_top = rw.get("HeadTop_End")
    hitbox = {
        "headBone": hbone.name,
        "headRadius": round(head_r, 3),
        "headCenterInHeadBoneSpace": [round(x, 4) for x in head_local],
        "headCenterRest": cz.to_gltf(hc),
        "headLenRest": round((head_top.translation - rw["Head"].translation).length, 3) if head_top else None,
        "torsoRadius": round(torso_r, 3),
        "torsoBones": [b for b in ("Spine", "Spine1", "Spine2") if b in rw],
        "notes": "Hints only: regular skins use the standard proxy table (src/enemies/hitboxes.js PROXIES) and "
                 "headRadius = clamp(0.56 x Head->HeadTop_End, 0.09, 0.15). headRadius here = 80th percentile "
                 "distance of head-weighted vertices from their centroid; torsoRadius = 70th percentile distance "
                 "of spine-weighted vertices from the Spine->Neck axis.",
    }
    log("hitbox", hitbox)

    # ---- materials, NLA, export
    mats = rebuild_materials(mesh)
    cz.build_nla(tgt, actions)
    for pb in tgt.pose.bones:
        pb.matrix_basis = Matrix.Identity(4)
    zs = [p.z for p in rest_pts]
    faces_neg_y = rw["LeftArm"].translation.x > rw["RightArm"].translation.x
    cz.export(args.out)
    log("exported", args.out, os.path.getsize(args.out))
    if args.no_manifest:
        return

    char = {
        "file": args.manifest_file or "models/" + os.path.basename(args.out),
        "height": round(max(zs) - min(zs), 3),
        "feetY": round(min(zs), 3),
        "forwardAxis": "+Z" if faces_neg_y else "-Z",
        "triangleCount": cz.triangles(meshes),
        "boneCount": len(tgt.data.bones),
        "materials": mats,
        "fps": FPS,
        **info,
        "hitbox": hitbox,
        "licence": args.licence,
        "author": args.author,
        "sourceUrl": args.source_url,
        "sourceFile": os.path.relpath(args.skin),
        "clips": [cz.manifest_clip(c, notes) for c in clip_meta],
    }
    with open(args.anims) as f:
        data = json.load(f)
    data.setdefault("characters", {})[args.key] = char  # only this character's section changes
    with open(args.anims, "w") as f:
        json.dump(data, f, indent=2)
    log("manifest section", args.key, "->", args.anims)


if __name__ == "__main__":
    main()

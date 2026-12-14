"""Boss step 2: rig + skin the decimated monster and retarget the Scary Zombie Pack clips onto it.

  Blender -b --factory-startup --python tools/boss_rig.py -- \
      --mesh assets/raw/zombie/boss/work/s40.glb \
      --joints assets/raw/zombie/boss/boss_joints.json \
      --pack assets/raw/zombie/scary-zombie-pack \
      --out public/models/zombie_boss.glb --anims public/models/zombie.anims.json

  Alternative skin source (a Mixamo auto-rigged FBX of the same mesh, see tools/README.md):
      ... --skin-fbx assets/raw/zombie/boss/boss_mixamo.fbx   (instead of --mesh/--joints)

Auto route (default)
  The model is sculpted in a deep lunge (left leg forward, right leg back on its toes), torso pitched
  ~45 deg forward, head thrust out, arms hanging with clawed hands. Its bind pose is kept as the rest
  pose. The rig is the pack's own 65-bone mixamorig skeleton: every bone gets the template (Ch10
  T-pose) orientation pre-rotated by Q(b), the rotation that carries the template bone onto this
  body's limb (Kabsch fit on the child offsets for Hips / Spine2, shortest arc for chain bones), at
  the hand-placed joint centres from boss_joints.json. Because the rest rotation is exactly
  Q(b) * R_template(b), the retarget correction is the exact inverse C(b) = Q(b)^-1 (twist included),
  so each bone ends up with the same world rotation as the Ch10 bone at every frame.
  Skin: bone heat on a voxel-remeshed watertight proxy (the scan's cloth flaps, spikes and chains
  defeat bone heat on the real mesh), then copied to the real mesh with a Data Transfer
  (nearest face, interpolated), smoothed, limited to 4 influences, cleaned, normalised. Finger /
  end bones stay unweighted: the claws follow the Hand bone.
  Hips translation is scaled by k = (T-pose hip height of this body) / (Ch10 hip height), plus a
  ground offset that puts the idle soles at z = 0. Locomotion clips are made in-place like the other
  zombies. The whole rig is finally scaled (root node scale) so the idle pose is --height tall.

Output conventions: glTF Y up, metres, feet at y = 0, faces +Z, plain GLB with a WebP texture.
"""
import bpy, sys, os, re, json, math, argparse
from mathutils import Matrix, Vector, Quaternion

# ---- reuse the shared helpers of the zombie converter (sampling, stats, detrend, retarget, export)
_here = os.path.dirname(os.path.abspath(__file__)) if "__file__" in globals() else "tools"
_src = open(os.path.join(_here, "convert_zombie.py")).read()
_src = re.sub(r"\nmain\(\)\s*$", "\n", _src)
CZ = {"__name__": "convert_zombie"}
exec(compile(_src, os.path.join(_here, "convert_zombie.py"), "exec"), CZ)
canon, import_any, delete_objects = CZ["canon"], CZ["import_any"], CZ["delete_objects"]
sample_world, rest_world, rot = CZ["sample_world"], CZ["rest_world"], CZ["rot"]
clip_stats, loop_seam_deg, detrend_samples = CZ["clip_stats"], CZ["loop_seam_deg"], CZ["detrend_samples"]
write_samples_to_action, build_nla, triangles = CZ["write_samples_to_action"], CZ["build_nla"], CZ["triangles"]
bone_dirs, to_gltf, CLIPS, NOTES, FPS = CZ["bone_dirs"], CZ["to_gltf"], CZ["CLIPS"], CZ["NOTES"], CZ["FPS"]
clip_path, ATTACK_CLIPS = CZ["clip_path"], CZ["ATTACK_CLIPS"]
merge_animations, update_manifest_clips, manifest_clip = (CZ["merge_animations"], CZ["update_manifest_clips"],
                                                          CZ["manifest_clip"])

ROUGHNESS = 0.85
PREFIX = "mixamorig:"
NON_DEFORM = re.compile(r"(Hand(Thumb|Index|Middle|Ring|Pinky)\d|_End$)")

BOSS_NOTES = {
    "idle": "Standing idle sway. The boss's hunch and long arms make it read as a crouching brute.",
    "attack": "Two-handed swipe/lunge with long claws. Apply damage at hitTime if the player is within hitReach.",
    "attack_2": "Overhead two-handed claw smash (rears up, slams down in front). Apply damage at hitTime if "
                "the player is within hitReach; the clip is back in the stance at endTime.",
}


def log(*a):
    print("[boss]", *a, flush=True)


def V(a):
    return Vector((float(a[0]), float(a[1]), float(a[2])))


# ----------------------------------------------------------------------------- template

def load_template(pack):
    objs = import_any(os.path.join(pack, CLIPS[0][1]))
    arm = next(o for o in objs if o.type == "ARMATURE")
    mw = arm.matrix_world
    t = {"order": [], "parent": {}, "head": {}, "tail": {}, "rot": {}, "len": {}}
    for b in arm.data.bones:  # parents before children
        c = canon(b.name)
        t["order"].append(c)
        t["parent"][c] = canon(b.parent.name) if b.parent else None
        h, tl = mw @ b.head_local, mw @ b.tail_local
        t["head"][c], t["tail"][c] = h, tl
        t["len"][c] = (tl - h).length
        t["rot"][c] = rot(mw @ b.matrix_local)
    t["rest"] = rest_world(arm)
    delete_objects(objs)
    return t


# ----------------------------------------------------------------------------- auto rig

def kabsch(pairs):
    """Rotation R minimising sum |R a - b|^2 over (a, b) pairs (direction-weighted)."""
    import numpy as np
    H = np.zeros((3, 3))
    for a, b in pairs:
        H += np.outer(np.array(a.normalized()), np.array(b.normalized()))
    U, S_, Vt = np.linalg.svd(H)
    d = np.sign(np.linalg.det(Vt.T @ U.T))
    R = Vt.T @ np.diag([1, 1, d]) @ U.T
    return Matrix([list(r) for r in R]).to_quaternion()


def fit_skeleton(t, J):
    """Q (rotation template->body) and s (length scale) per bone, and head positions P."""
    kids = {}
    for c in t["order"]:
        p = t["parent"][c]
        if p:
            kids.setdefault(p, []).append(c)
    Q, s, P = {}, {}, {}
    for c in t["order"]:
        pairs = []
        if c.endswith("Hand") and c + "End" in J:
            tip = t["head"].get(c + "Middle4") or t["tail"][c + "Middle3"]
            pairs = [(tip - t["head"][c], J[c + "End"] - J[c])]
        else:
            pairs = [(t["head"][k] - t["head"][c], J[k] - J[c]) for k in kids.get(c, []) if k in J]
        if c in J and pairs:
            if len(pairs) == 1:
                Q[c] = pairs[0][0].rotation_difference(pairs[0][1])
            else:
                Q[c] = kabsch(pairs)
            s[c] = sum(b.length for a, b in pairs) / sum(a.length for a, b in pairs)
        else:
            p = t["parent"][c]
            Q[c] = Q[p].copy() if p else Quaternion()
            s[c] = s[p] if p else 1.0
    for c in t["order"]:
        p = t["parent"][c]
        if c in J:
            P[c] = J[c].copy()
        else:
            P[c] = P[p] + Q[p] @ (t["head"][c] - t["head"][p]) * s[p]
    return Q, s, P


def build_armature(t, Q, s, P):
    ad = bpy.data.armatures.new("boss_rig")
    arm = bpy.data.objects.new("boss_rig", ad)
    bpy.context.scene.collection.objects.link(arm)
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode="EDIT")
    ebs = {}
    for c in t["order"]:
        eb = ad.edit_bones.new(PREFIX + c)
        R = (Q[c] @ t["rot"][c]).to_matrix()
        eb.head = P[c]
        eb.tail = P[c] + R.col[1] * max(t["len"][c] * s[c], 0.005)
        eb.align_roll(R.col[2])
        p = t["parent"][c]
        if p:
            eb.parent = ebs[p]
        eb.use_connect = False
        eb.use_deform = not NON_DEFORM.search(c)
        ebs[c] = eb
    bpy.ops.object.mode_set(mode="OBJECT")
    return arm


def skin_auto(arm, mesh, voxel, sharpen=1.0):
    """Bone heat on a voxel-remeshed proxy, transferred to the real mesh."""
    sc = bpy.context.scene
    proxy = mesh.copy()
    proxy.data = mesh.data.copy()
    proxy.name = "boss_proxy"
    sc.collection.objects.link(proxy)
    proxy.vertex_groups.clear()
    m = proxy.modifiers.new("remesh", "REMESH")
    m.mode = "VOXEL"
    m.voxel_size = voxel
    m.adaptivity = 0.0
    with bpy.context.temp_override(object=proxy, active_object=proxy):
        bpy.ops.object.modifier_apply(modifier="remesh")
    # Bone heat's solver fails for EVERY bone if the proxy has stray islands (the remesh leaves a
    # few voxel crumbs from thin flaps): keep the main shell only, drop degenerates, triangulate.
    import bmesh
    bm = bmesh.new()
    bm.from_mesh(proxy.data)
    seen, islands = set(), []
    for v in bm.verts:
        if v in seen:
            continue
        stack, comp = [v], []
        seen.add(v)
        while stack:
            x = stack.pop()
            comp.append(x)
            for e in x.link_edges:
                y = e.other_vert(x)
                if y not in seen:
                    seen.add(y)
                    stack.append(y)
        islands.append(comp)
    islands.sort(key=len, reverse=True)
    bmesh.ops.delete(bm, geom=[v for c in islands[1:] for v in c], context="VERTS")
    bmesh.ops.dissolve_degenerate(bm, dist=1e-5, edges=bm.edges[:])
    bmesh.ops.triangulate(bm, faces=bm.faces[:])
    bm.to_mesh(proxy.data)
    bm.free()
    log("proxy verts", len(proxy.data.vertices), "islands dropped", len(islands) - 1)
    bpy.ops.object.select_all(action="DESELECT")
    proxy.select_set(True)
    arm.select_set(True)
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.parent_set(type="ARMATURE_AUTO")
    proxy.parent = None
    proxy.matrix_world = Matrix.Identity(4)
    for m in [m for m in proxy.modifiers if m.type == "ARMATURE"]:
        proxy.modifiers.remove(m)
    bpy.context.view_layer.update()
    nz = sum(1 for v in proxy.data.vertices if not any(g.weight > 1e-4 for g in v.groups))
    log("proxy verts without weight", nz)

    mesh.vertex_groups.clear()
    for g in proxy.vertex_groups:
        mesh.vertex_groups.new(name=g.name)
    dt = mesh.modifiers.new("dt", "DATA_TRANSFER")
    dt.object = proxy
    dt.use_vert_data = True
    dt.data_types_verts = {"VGROUP_WEIGHTS"}
    dt.vert_mapping = "POLYINTERP_NEAREST"
    dt.layers_vgroup_select_src = "ALL"
    dt.layers_vgroup_select_dst = "NAME"
    with bpy.context.temp_override(object=mesh, active_object=mesh):
        bpy.ops.object.modifier_apply(modifier="dt")
    finish_weights(mesh, sharpen=sharpen)
    delete_objects([proxy])


def finish_weights(mesh, smooth_iters=2, factor=0.5, limit=4, clean=0.01, sharpen=1.0):
    """Laplacian-smooth all groups over the mesh edges, drop tiny weights, keep the 4 largest,
    normalise; vertices left without weight copy the nearest weighted vertex (numpy, no operators:
    the vertex_group_* operators refuse to run headless in Blender 5.2)."""
    import numpy as np
    me = mesh.data
    nv, ng = len(me.vertices), len(mesh.vertex_groups)
    W = np.zeros((nv, ng), dtype=np.float64)
    for v in me.vertices:
        for g in v.groups:
            W[v.index, g.group] = g.weight
    ev = np.empty(len(me.edges) * 2, dtype=np.int64)
    me.edges.foreach_get("vertices", ev)
    ev = ev.reshape(-1, 2)
    deg = np.bincount(ev.ravel(), minlength=nv).astype(np.float64)
    for _ in range(smooth_iters):
        acc = np.zeros_like(W)
        np.add.at(acc, ev[:, 0], W[ev[:, 1]])
        np.add.at(acc, ev[:, 1], W[ev[:, 0]])
        has = deg > 0
        avg = W.copy()
        avg[has] = acc[has] / deg[has, None]
        W = (1 - factor) * W + factor * avg
    if sharpen != 1.0:  # W^p renormalised: narrower blend zones at elbows / knees
        W = W ** sharpen
        t_ = W.sum(1, keepdims=True)
        W = np.divide(W, t_, out=np.zeros_like(W), where=t_ > 0)
    W[W < clean] = 0.0
    if ng > limit:
        idx = np.argsort(-W, axis=1)[:, limit:]
        np.put_along_axis(W, idx, 0.0, axis=1)
    tot = W.sum(1)
    empty = np.where(tot <= 0)[0]
    log("mesh verts without weight", len(empty))
    if len(empty):
        from mathutils.kdtree import KDTree
        full = np.where(tot > 0)[0]
        kd = KDTree(len(full))
        for i, vi in enumerate(full):
            kd.insert(me.vertices[int(vi)].co, i)
        kd.balance()
        for vi in empty:
            _, j, _ = kd.find(me.vertices[int(vi)].co)
            W[vi] = W[full[j]]
        tot = W.sum(1)
    W /= tot[:, None]
    for g in mesh.vertex_groups:
        g.remove(list(range(nv)))
    for gi, g in enumerate(mesh.vertex_groups):
        nzv = np.nonzero(W[:, gi])[0]
        for vi in nzv:
            g.add([int(vi)], float(W[vi, gi]), "REPLACE")
    log("influences/vertex max", int((W > 0).sum(1).max()))


def attach(arm, mesh):
    mesh.parent = arm
    mesh.matrix_parent_inverse = arm.matrix_world.inverted()
    for m in [m for m in mesh.modifiers if m.type == "ARMATURE"]:
        mesh.modifiers.remove(m)
    am = mesh.modifiers.new("Armature", "ARMATURE")
    am.object = arm


# ----------------------------------------------------------------------------- Mixamo FBX route

def load_mixamo_fbx(path):
    objs = import_any(path)
    arm = next(o for o in objs if o.type == "ARMATURE")
    meshes = [o for o in objs if o.type == "MESH" and o.find_armature() == arm]
    if arm.animation_data and arm.animation_data.action:
        a = arm.animation_data.action
        arm.animation_data.action = None
        bpy.data.actions.remove(a)
    for pb in arm.pose.bones:
        pb.matrix_basis = Matrix.Identity(4)
    if len(meshes) > 1:
        bpy.ops.object.select_all(action="DESELECT")
        for o in meshes:
            o.select_set(True)
        bpy.context.view_layer.objects.active = meshes[0]
        bpy.ops.object.join()
    mesh = meshes[0]
    top = arm
    while top.parent:
        top = top.parent
    return arm, mesh, top


# ----------------------------------------------------------------------------- measurement helpers

def eval_points(mesh, idx=None):
    dg = bpy.context.evaluated_depsgraph_get()
    e = mesh.evaluated_get(dg)
    me = e.to_mesh()
    mw = mesh.matrix_world
    vs = me.vertices
    pts = [mw @ vs[i].co for i in idx] if idx is not None else [mw @ v.co for v in vs]
    e.to_mesh_clear()
    return pts


def dominant_groups(mesh):
    names = {g.index: canon(g.name) for g in mesh.vertex_groups}
    out = []
    for v in mesh.data.vertices:
        g = max(v.groups, key=lambda g: g.weight) if v.groups else None
        out.append(names[g.group] if g else None)
    return out


def set_action(arm, act):
    ad = arm.animation_data or arm.animation_data_create()
    ad.action = act
    if act is not None and act.slots:
        ad.action_slot = act.slots[0]


# ----------------------------------------------------------------------------- main

def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    ap = argparse.ArgumentParser()
    ap.add_argument("--mesh", help="decimated boss GLB (auto route)")
    ap.add_argument("--joints", help="boss_joints.json (auto route)")
    ap.add_argument("--skin-fbx", help="Mixamo auto-rigged FBX of the boss (alternative route)")
    ap.add_argument("--pack", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--anims", required=True)
    ap.add_argument("--char", default="boss")
    ap.add_argument("--height", type=float, default=2.6, help="idle-pose height of the result (m)")
    ap.add_argument("--voxel", type=float, default=0.01, help="proxy voxel size (native units)")
    ap.add_argument("--sharpen", type=float, default=2.0, help="weight sharpening exponent (W^p, renormalised)")
    ap.add_argument("--drop", default="", help="comma-separated clips to leave out")
    ap.add_argument("--save-blend", default=None)
    ap.add_argument("--set2", default=None, help="dir of the Mixamo set-2 FBX (default <pack>/../mixamo-set2)")
    ap.add_argument("--only", default="", help="comma list: retarget only these clips and MERGE them into "
                    "--merge-into (default --out); the existing mesh, skin, hitbox and clips stay untouched")
    ap.add_argument("--merge-into", default=None)
    args = ap.parse_args(argv)
    drop = {c for c in args.drop.split(",") if c}
    only = [c for c in args.only.split(",") if c]

    CZ["reset"]()
    t = load_template(args.pack)
    ref_hip_h = t["rest"]["Hips"].translation.z
    info = {}

    if args.skin_fbx:
        arm, mesh, top = load_mixamo_fbx(args.skin_fbx)
        # normalise: feet at 0, hips over the origin (Mixamo FBX already Y up / faces -Y in Blender)
        bpy.context.view_layer.update()
        pts = eval_points(mesh)
        zmin = min(p.z for p in pts)
        hips = rest_world(arm)["Hips"].translation
        top.matrix_world = Matrix.Translation((-hips.x, -hips.y, -zmin)) @ top.matrix_world
        bpy.context.view_layer.update()
        tgt_rest = rest_world(arm)
        parents = {canon(b.name): canon(b.parent.name) if b.parent else None for b in arm.data.bones}
        ref_dirs = bone_dirs(t["rest"], t["parent"])
        corrections = {}
        for b, d in bone_dirs(tgt_rest, parents).items():
            if b != "Hips" and b in ref_dirs:
                corrections[b] = d.rotation_difference(ref_dirs[b])
        # T-pose hip height of this body: chain lengths along the leg
        legs = []
        for side in ("Left", "Right"):
            ch = [side + n for n in ("UpLeg", "Leg", "Foot", "ToeBase")]
            legs.append(sum((tgt_rest[ch[i + 1]].translation - tgt_rest[ch[i]].translation).length
                            for i in range(3)))
        tmpl_leg = sum((t["head"]["Left" + b] - t["head"]["Left" + a]).length
                       for a, b in (("UpLeg", "Leg"), ("Leg", "Foot"), ("Foot", "ToeBase")))
        k = sum(legs) / 2 / tmpl_leg
        info["skinSource"] = args.skin_fbx
        info["rig"] = "Mixamo auto-rigger (FBX), pack clips retargeted with rest-direction corrections"
    else:
        J = {k_: V(v) for k_, v in json.load(open(args.joints)).items() if not k_.startswith("_")}
        objs = import_any(args.mesh)
        mesh = next(o for o in objs if o.type == "MESH")
        bpy.ops.object.select_all(action="DESELECT")
        mesh.select_set(True)
        bpy.context.view_layer.objects.active = mesh
        bpy.ops.object.parent_clear(type="CLEAR_KEEP_TRANSFORM")
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
        for o in [o for o in bpy.data.objects if o.type == "EMPTY"]:
            bpy.data.objects.remove(o)
        # hips over the origin
        off = Vector((-J["Hips"].x, -J["Hips"].y, 0.0))
        mesh.data.transform(Matrix.Translation(off))
        J = {k_: v + off for k_, v in J.items()}
        Q, s, P = fit_skeleton(t, J)
        arm = build_armature(t, Q, s, P)
        top = arm
        info["restPoseRotationDeg"] = {c: round(math.degrees(Q[c].angle), 1) for c in
                                       ("Hips", "Spine1", "Neck", "Head", "LeftArm", "RightArm",
                                        "LeftUpLeg", "LeftLeg", "RightUpLeg", "RightLeg")}
        log("rest rotations vs T-pose (deg)", info["restPoseRotationDeg"])
        skin_auto(arm, mesh, args.voxel, args.sharpen)
        attach(arm, mesh)
        corrections = {c: Q[c].inverted() for c in t["order"]}
        tgt_rest = rest_world(arm)
        parents = t["parent"]
        # T-pose hip height of this body: FK of the leg with template rotations
        hts = []
        for side in ("Left", "Right"):
            z, c = 0.0, side + "ToeBase"
            while c != "Hips":
                p = t["parent"][c]
                z += (Q[p].inverted() @ (P[c] - P[p])).z
                c = p
            hts.append(-z)
        tmpl_h = t["rest"]["Hips"].translation.z - t["rest"]["LeftToeBase"].translation.z
        k = sum(hts) / 2 / tmpl_h
        info["skinSource"] = "auto: bone heat on a voxel proxy (%.3f) + data transfer" % args.voxel
        info["rig"] = ("mixamorig skeleton fitted to the sculpted pose (boss_joints.json); rest = "
                       "sculpted lunge; pack clips retargeted with exact per-bone rest rotations")

    k = round(k, 4)
    info["hipHeightRatio"] = k
    log("hip height ratio k", k)
    tgt_hips_ref = Vector((0.0, 0.0, 0.0))
    dom = dominant_groups(mesh)
    foot_idx = [i for i, g in enumerate(dom) if g and ("Foot" in g or "Toe" in g)]

    def load_clip(fn):
        src_objs = import_any(clip_path(args.pack, fn, args.set2))
        src = next(o for o in src_objs if o.type == "ARMATURE")
        act = src.animation_data.action
        fs, fe = act.frame_range
        samples = sample_world(src, range(int(fs), int(fe) + 1))
        src_rest = rest_world(src)
        delete_objects(src_objs)
        bpy.data.actions.remove(act)
        return samples, src_rest

    def retarget(name, samples, src_rest, dz):
        src_rest_rot = {c: rot(m) for c, m in src_rest.items()}
        ref = src_rest["Hips"].translation.copy()
        ref.z = -dz / k  # write_samples_to_action: z = k * (src.z - ref.z) -> k*src.z + dz
        return write_samples_to_action(arm, samples, name, src_rest_rot, k, ref, tgt_rest,
                                       tgt_hips_ref, corrections)

    # ---- ground offset from the idle clip: soles at z = 0
    sc = bpy.context.scene
    idle_s, idle_r = load_clip(CLIPS[0][1])
    a = retarget("_probe", idle_s, idle_r, 0.0)
    set_action(arm, a)
    lows = []
    for f in range(1, len(idle_s) + 1, 10):
        sc.frame_set(f)
        lows.append(min(p.z for p in eval_points(mesh, foot_idx)))
    dz = -sum(lows) / len(lows)
    set_action(arm, None)
    bpy.data.actions.remove(a)
    info["groundOffset"] = round(dz, 4)
    log("ground offset", dz, "idle sole z range", min(lows), max(lows))

    # ---- all clips
    actions, clip_meta = [], []
    for name, fn, loop, inplace in CLIPS:
        if name in drop or (only and name not in only and name != "idle"):  # idle: needed for the size
            continue
        samples, src_rest = (idle_s, idle_r) if name == "idle" else load_clip(fn)
        st = clip_stats(samples, name, scale=k)
        st["loopSeamDeg"] = loop_seam_deg(samples, parents)
        sway = detrend_samples(samples) * k if inplace else None
        act = retarget(name, samples, src_rest, dz)
        actions.append((name, act))
        clip_meta.append(dict(name=name, loop=loop, inPlace=inplace, sway=sway, **st))
        log(name, {kk: st[kk] for kk in ("duration", "speed", "rootDisplacement")})

    # ---- final size: idle pose --height tall
    set_action(arm, dict(actions)["idle"])
    hs = []
    for f in range(1, int(clip_meta[0]["duration"] * FPS) + 1, 15):
        sc.frame_set(f)
        zs = [p.z for p in eval_points(mesh)]
        hs.append(max(zs) - min(zs))
    idle_h = sum(hs) / len(hs)
    S = args.height / idle_h
    top.scale = top.scale * S
    top.location = top.location * S
    bpy.context.view_layer.update()
    info["nativeIdleHeight"] = round(idle_h, 3)
    info["scaleApplied"] = round(S, 5)
    log("idle height native", idle_h, "-> scale", S)

    # ---- per-clip measurements on the final rig (claws, head), in metres
    hand_tip = {}
    for side in ("Left", "Right"):
        bones = {canon(b.name): b for b in arm.data.bones}
        hb = bones[side + "Hand"]
        if not args.skin_fbx:
            tip_a = J[side + "HandEnd"]  # armature space (the rig was built at identity)
        else:
            mb = bones.get(side + "HandMiddle4")
            tip_a = mb.head_local if mb else bones[side + "HandMiddle3"].tail_local
        hand_tip[side] = hb.matrix_local.inverted() @ tip_a  # claw tip in hand-bone space
    for (name, act), c in zip(actions, clip_meta):
        scale = k * S
        for kk in ("rootDisplacement",):
            c[kk] = [round(v * S, 3) for v in c[kk]]
        c["horizontalTravel"] = round(c["horizontalTravel"] * S, 3)
        c["speed"] = round(c["speed"] * S, 3)
        if "startHipsHeight" in c:
            c["startHipsHeight"] = round(c["startHipsHeight"] * S, 3)
        if c["sway"] is not None:
            c["sway"] *= S
        if name not in ATTACK_CLIPS + ("bite", "neck_bite"):
            continue
        set_action(arm, act)
        n = int(round(c["duration"] * FPS)) + 1
        best = None
        h0 = None
        for i in range(n):
            sc.frame_set(1 + i)
            mw = arm.matrix_world
            pb = {canon(p.name): p for p in arm.pose.bones}
            hips = mw @ pb["Hips"].matrix.translation
            if h0 is None:
                h0 = hips.copy()
            if name in ATTACK_CLIPS:
                for side in ("Left", "Right"):
                    tip = mw @ (pb[side + "Hand"].matrix @ hand_tip[side])
                    fwd = -(tip.y - h0.y)
                    if best is None or fwd > best[0]:
                        best = (fwd, i, side + " claw tip", tip.z)
            else:
                head = mw @ pb["Head"].matrix.translation
                fwd = -(head.y - h0.y)
                if best is None or fwd > best[0]:
                    best = (fwd, i, "head", head.z)
        c["hitTime"] = round(best[1] / FPS, 3)
        c["hitFrame"] = best[1]
        if name in ATTACK_CLIPS:
            c["hitReach"] = round(best[0], 3)
            c["hitNote"] = "%s furthest forward (%.2f m ahead of start hips, %.2f m high)" % (
                best[2], best[0], best[3])
        else:
            c["hitNote"] = "head furthest forward (%.2f m, head at %.2f m high)" % (best[0], best[3])
        log(name, c["hitNote"], "t=%.3f" % c["hitTime"])
    set_action(arm, None)
    for pb in arm.pose.bones:
        pb.matrix_basis = Matrix.Identity(4)
    bpy.context.view_layer.update()

    # ---- hitbox suggestions (rest pose, metres)
    rest_pts = eval_points(mesh)
    rest_h = max(p.z for p in rest_pts) - min(p.z for p in rest_pts)
    dom = dominant_groups(mesh)
    rw = rest_world(arm)
    head_pts = [p for p, g in zip(rest_pts, dom) if g in ("Head", "HeadTop_End")]
    hc = sum(head_pts, Vector()) / len(head_pts)
    hd = sorted((p - hc).length for p in head_pts)
    head_r = hd[int(len(hd) * 0.8)]
    hbone = next(b for b in arm.data.bones if canon(b.name) == "Head")
    head_local = hbone.matrix_local.inverted() @ (arm.matrix_world.inverted() @ hc)
    torso_pts = [p for p, g in zip(rest_pts, dom) if g in ("Spine", "Spine1", "Spine2")]
    a0, a1 = rw["Spine"].translation, rw["Neck"].translation
    ax = (a1 - a0).normalized()
    td = sorted(((p - a0) - ax * (p - a0).dot(ax)).length for p in torso_pts)
    torso_r = td[int(len(td) * 0.7)]
    hitbox = {
        "headBone": PREFIX + "Head" if not args.skin_fbx else
        next(b.name for b in arm.data.bones if canon(b.name) == "Head"),
        "headRadius": round(head_r, 3),
        "headCenterInHeadBoneSpace": [round(x, 4) for x in head_local],
        "headCenterRest": to_gltf(hc),
        "torsoRadius": round(torso_r, 3),
        "torsoBones": ["Spine", "Spine1", "Spine2"],
        "notes": "headRadius = 80th percentile distance of head-weighted vertices from their centroid "
                 "(includes jaw, ears). headCenterInHeadBoneSpace: sphere centre in the Head joint's local frame (glTF units of that node, so headBone.localToWorld(v) gives the world centre in any pose). torsoRadius "
                 "= 70th percentile distance of spine-weighted vertices from the Spine->Neck axis "
                 "(spikes and the shoulder hump make the upper back bulkier). Rest = sculpted lunge.",
    }
    log("hitbox", hitbox)

    # ---- material: opaque, non-metallic, roughness 0.85, 1024 texture
    mats = []
    for m in mesh.data.materials:
        nt = m.node_tree
        b = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
        b.inputs["Metallic"].default_value = 0.0
        b.inputs["Roughness"].default_value = ROUGHNESS
        for n in nt.nodes:
            if n.type == "TEX_IMAGE" and n.image and max(n.image.size) > 1024:
                n.image.scale(1024, 1024)
                n.image.pack()
        m.use_backface_culling = False
        mats.append({"material": m.name, "alpha": "OPAQUE", "metallic": 0.0, "roughness": ROUGHNESS,
                     "doubleSided": True})

    if only:
        # graft just the new clips into the existing boss GLB (mesh / skin / hitbox numbers unchanged)
        sel = [(n, a) for n, a in actions if n in only]
        build_nla(arm, sel)
        target = args.merge_into or args.out
        tmp = target + ".clips_tmp.glb"
        CZ["export"](tmp)
        rep = merge_animations(target, tmp, only)
        os.remove(tmp)
        log("merged", rep, "into", target)
        update_manifest_clips(args.anims, args.char,
                              [manifest_clip(c, BOSS_NOTES) for c in clip_meta if c["name"] in only])
        log("manifest (clips only)", args.anims)
        return

    build_nla(arm, actions)
    if args.save_blend:
        bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(args.save_blend))
    CZ["export"](args.out)
    log("exported", args.out, os.path.getsize(args.out))

    # ---- manifest
    char = {
        "file": "models/" + os.path.basename(args.out),
        "height": args.height,
        "heightNote": "height of the idle pose (what the player sees). The un-animated bind pose is the "
                      "sculpted lunge, %.2f m tall." % rest_h,
        "restPoseHeight": round(rest_h, 3),
        "feetY": 0.0,
        "forwardAxis": "+Z",
        "triangleCount": triangles([mesh]),
        "boneCount": len(arm.data.bones),
        "materials": mats,
        "fps": FPS,
        **info,
        "hitbox": hitbox,
        "licence": {"title": "Bloodthirsty Zombie Monster", "author": "ItsKrish7",
                    "url": "https://sketchfab.com/3d-models/bloodthirsty-zombie-monster-"
                           "313d82df029e49afb6d4ebc6ac00bc16",
                    "license": "CC-BY-4.0",
                    "credit": "\"Bloodthirsty Zombie Monster\" by ItsKrish7 (Sketchfab), CC BY 4.0, "
                              "rigged/decimated/animated for this game"},
        "sourceFile": "assets/raw/zombie/boss/bloodthirsty_zombie_monster.glb",
        "droppedClips": sorted(drop),
        "clips": [],
    }
    for c in clip_meta:
        e = {"name": c["name"], "duration": c["duration"], "loop": c["loop"], "inPlace": c["inPlace"],
             "rootDisplacement": c["rootDisplacement"]}
        if c["inPlace"]:
            e["speed"] = c["speed"]
        for kk in ("hitTime", "hitFrame", "hitReach"):
            if kk in c:
                e[kk] = c[kk]
        e["loopSeamDeg"] = c["loopSeamDeg"]
        note = BOSS_NOTES.get(c["name"], NOTES.get(c["name"], ""))
        if c["inPlace"]:
            note += (" In place: %.2f m of travel removed (%.2f m/s); sway up to %.2f m kept."
                     % (c["horizontalTravel"], c["speed"], c["sway"]))
        elif c["horizontalTravel"] > 0.15:
            note += " Has root motion: hips travel %.2f m horizontally." % c["horizontalTravel"]
        if "hitNote" in c:
            note += " Hit estimate: " + c["hitNote"] + "."
        e["notes"] = note.strip()
        char["clips"].append(e)

    data = {}
    if os.path.exists(args.anims):
        with open(args.anims) as f:
            data = json.load(f)
    data.setdefault("characters", {})[args.char] = char
    with open(args.anims, "w") as f:
        json.dump(data, f, indent=2)
    log("manifest", args.anims)


main()

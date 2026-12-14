# Analyse the "FPS pistol animations" (Cransh, CC-BY-4.0) skinned rig straight from glTF data,
# in glTF/three.js space (no Blender importer conventions involved). Runs inside Blender's
# Python only for numpy:
#   Blender -b --python tools/weapons_fps_rig_analyze.py -- <rig.glb> <out.json>
import sys, json, struct, math
import numpy as np

argv = sys.argv[sys.argv.index("--") + 1:]
SRC, OUT = argv[0], argv[1]

raw = open(SRC, 'rb').read()
jlen = struct.unpack('<I', raw[12:16])[0]
G = json.loads(raw[20:20 + jlen])
boff = 20 + jlen
blen = struct.unpack('<I', raw[boff:boff + 4])[0]
BIN = raw[boff + 8: boff + 8 + blen]
CT = {5126: np.float32, 5123: np.uint16, 5125: np.uint32, 5121: np.uint8}
NC = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4, 'MAT4': 16}


def acc(i):
    a = G['accessors'][i]
    bv = G['bufferViews'][a['bufferView']]
    dt = np.dtype(CT[a['componentType']])
    n = NC[a['type']]
    stride = bv.get('byteStride', 0) or dt.itemsize * n
    start = bv.get('byteOffset', 0) + a.get('byteOffset', 0)
    out = np.zeros((a['count'], n), dtype=dt)
    full = np.frombuffer(BIN, dtype=np.uint8, count=stride * (a['count'] - 1) + dt.itemsize * n, offset=start)
    for k in range(a['count']):
        out[k] = np.frombuffer(full[k * stride:k * stride + dt.itemsize * n].tobytes(), dtype=dt)
    return out


nodes = G['nodes']
names = [n.get('name', str(i)) for i, n in enumerate(nodes)]
parent = {}
for i, n in enumerate(nodes):
    for c in n.get('children', []):
        parent[c] = i


def find(prefix):
    for i, n in enumerate(names):
        if n.startswith(prefix):
            return i
    raise KeyError(prefix)


def q2m(q):
    x, y, z, w = q
    return np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
                     [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
                     [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])


def trs(t, r, s):
    M = np.eye(4)
    M[:3, :3] = q2m(r) * np.array(s)[None, :]
    M[:3, 3] = t
    return M


def local(i, pose):
    n = nodes[i]
    if 'matrix' in n:
        return np.array(n['matrix']).reshape(4, 4).T
    t, r, s = pose.get(i, {}).get('translation'), pose.get(i, {}).get('rotation'), pose.get(i, {}).get('scale')
    t = t if t is not None else n.get('translation', [0, 0, 0])
    r = r if r is not None else n.get('rotation', [0, 0, 0, 1])
    s = s if s is not None else n.get('scale', [1, 1, 1])
    return trs(t, r, s)


def world(i, pose):
    M = local(i, pose)
    while i in parent:
        i = parent[i]
        M = local(i, pose) @ M
    return M


# Animation samplers.
anims = {}
for a in G['animations']:
    ch = []
    for c in a['channels']:
        s = a['samplers'][c['sampler']]
        ch.append((c['target']['node'], c['target']['path'], acc(s['input'])[:, 0].astype(float),
                   acc(s['output']).astype(float)))
    anims[a['name']] = ch


def slerp(q0, q1, f):
    d = np.dot(q0, q1)
    if d < 0:
        q1, d = -q1, -d
    if d > 0.9995:
        q = q0 + f * (q1 - q0)
    else:
        th = math.acos(d)
        q = (math.sin((1 - f) * th) * q0 + math.sin(f * th) * q1) / math.sin(th)
    return q / np.linalg.norm(q)


IDLE = next(n for n in anims if 'idle' in n.lower())


def pose_at(name, t):
    pose = {}
    for node, path, ts, vs in anims[name]:
        if t <= ts[0]:
            v = vs[0]
        elif t >= ts[-1]:
            v = vs[-1]
        else:
            k = np.searchsorted(ts, t) - 1
            f = (t - ts[k]) / (ts[k + 1] - ts[k])
            v = slerp(vs[k], vs[k + 1], f) if path == 'rotation' else vs[k] + f * (vs[k + 1] - vs[k])
        pose.setdefault(node, {})[path] = list(v)
    return pose


iPB, iRif, iMag, iTrig, iCam = find('PBody'), find('Rif_0'), find('Pmag_0'), find('Trigger_0'), find('Head_Cam_0')
iHL, iHR = find('Hand_L'), find('Hand_R')
skin = G['skins'][0]
joints = skin['joints']
IBM = acc(skin['inverseBindMatrices']).reshape(-1, 4, 4).transpose(0, 2, 1)
jidx = {n: k for k, n in enumerate(joints)}

info = {'asset': G['asset'].get('extras', {})}

# ---- meshes: dominant joints
mesh_nodes = [i for i, n in enumerate(nodes) if 'mesh' in n]
info['meshes'] = {}
gun_pts_pb = []
for i in mesh_nodes:
    m = G['meshes'][nodes[i]['mesh']]
    pr = m['primitives'][0]
    P = acc(pr['attributes']['POSITION']).astype(float)
    J = acc(pr['attributes']['JOINTS_0']).astype(int)
    W = acc(pr['attributes']['WEIGHTS_0']).astype(float)
    dom = J[np.arange(len(J)), W.argmax(1)]
    vals, cnt = np.unique(dom, return_counts=True)
    top = sorted(zip(cnt, vals), reverse=True)[:4]
    info['meshes'][m['name']] = {'verts': len(P), 'dominant_joints': {names[joints[v]]: int(c) for c, v in top}}
    if not m['name'].startswith('arms'):
        for jn in (iPB, iRif, iMag, iTrig):
            sel = dom == jidx[jn]
            if sel.any():
                Ph = np.c_[P[sel], np.ones(sel.sum())]
                loc = (IBM[jidx[iPB]] @ Ph.T).T[:, :3]
                gun_pts_pb.append((m['name'], names[jn], loc))

# Gun geometry in PBody local frame (bind pose).
allp = np.vstack([p for _, _, p in gun_pts_pb])
info['gun_bbox_in_PBody'] = [allp.min(0).round(4).tolist(), allp.max(0).round(4).tolist()]
for mname, jn, p in gun_pts_pb:
    info.setdefault('gun_parts_in_PBody', []).append(
        {'mesh': mname, 'joint': jn, 'n': len(p), 'min': p.min(0).round(4).tolist(), 'max': p.max(0).round(4).tolist()})

# bind-pose world of PBody vs default-pose world
bindW = {n: np.linalg.inv(IBM[jidx[i]]) for n, i in (('PBody', iPB), ('Head_Cam', iCam))}

# default pose (no anim) world matrices; note skeleton root chain incl. Sketchfab matrices
for nm, i in (('PBody', iPB), ('Rif', iRif), ('Pmag', iMag), ('Trigger', iTrig), ('Head_Cam', iCam), ('Hand_L', iHL), ('Hand_R', iHR)):
    Wd = world(i, {})
    info.setdefault('default_pose_world', {})[nm] = {'pos': Wd[:3, 3].round(4).tolist(),
                                                     'x': Wd[:3, 0].round(3).tolist(), 'y': Wd[:3, 1].round(3).tolist(),
                                                     'z': Wd[:3, 2].round(3).tolist(),
                                                     'scale': float(np.linalg.norm(Wd[:3, 0]).round(4))}

# Is the skeleton-space bind == node world? compare for PBody (skinned mesh node world is what three uses
# only for bind; joints use their world matrices). Report skeleton root world matrix.
info['bind_PBody_world(skin space)'] = bindW['PBody'][:3, 3].round(4).tolist()

# ---- clips
def mat_rel(A, B):
    return np.linalg.inv(A) @ B


clips = {}
for name in anims:
    dur = max(ts[-1] for _, _, ts, _ in anims[name])
    ts = np.arange(0, dur + 1e-6, 1 / 60)
    rows = []
    for t in ts:
        p = pose_at(name, t)
        WPB, WR, WM, WT, WC = (world(i, p) for i in (iPB, iRif, iMag, iTrig, iCam))
        rif_local = mat_rel(WPB, WR)[:3, 3]
        mag_local = mat_rel(WPB, WM)[:3, 3]
        trig_local = mat_rel(WPB, WT)
        rows.append(dict(t=round(float(t), 4), rif=rif_local, mag=mag_local,
                         trig_y=trig_local[:3, 1], pb=WPB[:3, 3], cam=WC[:3, 3]))
    r0 = rows[0]
    rif0 = np.array(rows[0]['rif'])
    # reference: idle frame-0 pose
    clip = {'duration': round(float(dur), 4), 'bones_animated': len({c[0] for c in anims[name]})}
    rif_off = [float(np.linalg.norm(r['rif'] - rif0)) for r in rows]
    mag_off = [float(np.linalg.norm(r['mag'] - rows[0]['mag'])) for r in rows]
    trig_ang = [math.degrees(math.acos(max(-1, min(1, np.dot(r['trig_y'], rows[0]['trig_y']) /
                                                     np.linalg.norm(r['trig_y']) / np.linalg.norm(rows[0]['trig_y'])))))
                for r in rows]
    pb_move = [float(np.linalg.norm(r['pb'] - rows[0]['pb'])) for r in rows]
    clip['series'] = [dict(t=r['t'], slide_off_mm=round(a * 1000, 1), mag_off_mm=round(b * 1000, 1),
                           trig_deg=round(c, 1), gun_move_mm=round(d * 1000, 1),
                           rif_vec=[round(float(x), 4) for x in r['rif']])
                      for r, a, b, c, d in zip(rows, rif_off, mag_off, trig_ang, pb_move)]
    clips[name] = clip

# start/end vs idle frame 0, for all joints (max rotation diff deg, max translation diff)
def joint_pose_diff(pa, pb_):
    md, mt = 0.0, 0.0
    for i in joints:
        A, B = world(i, pa), world(i, pb_)
        R = A[:3, :3].T @ B[:3, :3]
        ang = math.degrees(math.acos(max(-1, min(1, (np.trace(R) / (np.linalg.norm(A[:3, 0]) ** 2) - 1) / 2))))
        md = max(md, ang)
        mt = max(mt, float(np.linalg.norm(A[:3, 3] - B[:3, 3])))
    return round(md, 2), round(mt * 1000, 1)


idle0 = pose_at(IDLE, 0)
for name in anims:
    dur = clips[name]['duration']
    clips[name]['start_vs_idle0(deg,mm)'] = joint_pose_diff(idle0, pose_at(name, 0))
    clips[name]['end_vs_idle0(deg,mm)'] = joint_pose_diff(idle0, pose_at(name, dur))
    clips[name]['end_vs_own_start(deg,mm)'] = joint_pose_diff(pose_at(name, 0), pose_at(name, dur))
info['clips'] = clips

# ---- events (precise, 120 Hz)
ev = {}
for name in anims:
    dur = clips[name]['duration']
    prev = None
    e = []
    rest_rif = np.array(nodes[iRif]['translation'])
    p0 = pose_at(name, 0)
    m0 = mat_rel(world(iPB, p0), world(iMag, p0))[:3, 3]
    for t in np.arange(0, dur + 1e-6, 1 / 120):
        p = pose_at(name, t)
        WPB = world(iPB, p)
        rif = mat_rel(WPB, world(iRif, p))[:3, 3]
        mg = mat_rel(WPB, world(iMag, p))[:3, 3]
        st = (round(float(np.linalg.norm(rif - rest_rif)) * 1000) > 2, float(np.linalg.norm(mg - m0)) * 1000 > 2)
        if prev is not None and st != prev:
            e.append(dict(t=round(float(t), 4), slide_open=st[0], mag_out=st[1],
                          rif_local=[round(float(x), 4) for x in rif]))
        prev = st
    ev[name] = e
info['events'] = ev
info['animated_named_nodes'] = {name: sorted({names[c[0]] for c in anims[name]} & {names[i] for i in (iPB, iRif, iMag, iTrig, iCam, find('Root_01'))}) for name in anims}

# ---- muzzle: front-most cluster of gun vertices (PBody frame, bind pose), per mesh
for mname, jn, p in gun_pts_pb:
    zmax = p[:, 2].max()
    tip = p[p[:, 2] > zmax - 0.003]
    info.setdefault('front_clusters', []).append(dict(mesh=mname, zmax=round(float(zmax), 4),
        centre=tip.mean(0).round(4).tolist(), xr=[round(float(tip[:, 0].min()), 4), round(float(tip[:, 0].max()), 4)],
        yr=[round(float(tip[:, 1].min()), 4), round(float(tip[:, 1].max()), 4)]))
    # top surface & side extents of the slide
    if jn.startswith('Rif'):
        info['slide_extent_PBody'] = dict(ymax=round(float(p[:, 1].max()), 4), xmin=round(float(p[:, 0].min()), 4),
                                          xmax=round(float(p[:, 0].max()), 4), zmin=round(float(p[:, 2].min()), 4))
# Head_Cam world at idle frame 0
Wc = world(iCam, idle0) if 'idle0' in dir() else world(iCam, pose_at(IDLE, 0))
info['head_cam_idle0'] = dict(pos=Wc[:3, 3].round(4).tolist(), x=Wc[:3, 0].round(3).tolist(), y=Wc[:3, 1].round(3).tolist(), z=Wc[:3, 2].round(3).tolist())
WPBi = world(iPB, pose_at(IDLE, 0))
info['PBody_idle0'] = dict(pos=WPBi[:3, 3].round(4).tolist(), x=WPBi[:3, 0].round(3).tolist(), y=WPBi[:3, 1].round(3).tolist(), z=WPBi[:3, 2].round(3).tolist())
info['PBody_idle0_matrix'] = WPBi.round(5).tolist()
json.dump(info, open(OUT, 'w'), indent=1, default=lambda o: o.tolist() if hasattr(o, 'tolist') else str(o))
print("ANALYZE_OK")

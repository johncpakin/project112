"""Shared MakeHuman to Ch10 bind conversion and GLB writer, one build per process."""

import json
import re
import struct
from pathlib import Path

import numpy as np
from scipy.spatial.transform import Rotation

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / "assets/raw/civilians"


def obj(path, body=False):
    verts, faces, uv = [], [], []
    for l in path.read_text().splitlines():
        if l.startswith("v "):
            verts.append(l.split()[1:4])
        if l.startswith("vt "):
            uv.append(l.split()[1:3])
        if l.startswith("g helper-tights") and body:
            break
        if l.startswith("f "):
            f = [list(map(int, c.split("/")[:2])) for c in l.split()[1:]]
            for i in range(1, len(f) - 1):
                faces.append([f[0], f[i], f[i + 1]])
    return np.asarray(verts, float), np.asarray(uv, float), np.asarray(faces) - 1


# Read only the existing rig and clips. Drop old mesh, images and unused views.
with (ROOT / "public/models/zombie.glb").open("rb") as f:
    f.seek(12)
    j = json.loads(f.read(struct.unpack("<I", f.read(4))[0] + 4)[4:])
    f.read(8)
    data = f.read()
skin = j["skins"][0]
a = j["accessors"][skin["inverseBindMatrices"]]
v = j["bufferViews"][a["bufferView"]]
bones = [j["nodes"][k]["name"].split(":")[-1] for k in skin["joints"]]
bind = np.frombuffer(
    data, "<f", count=16 * len(bones), offset=v.get("byteOffset", 0) + a.get("byteOffset", 0)
)
dest = dict(zip(bones, np.linalg.inv(bind.reshape(-1, 4, 4).transpose(0, 2, 1))[:, :3, 3]))
out = bytearray()


def push(buf):
    start = len(out)
    out.extend(buf)
    out.extend(bytes(-len(out) % 4))
    j["bufferViews"].append({"buffer": 0, "byteOffset": start, "byteLength": len(buf)})
    return len(j["bufferViews"]) - 1


views, acc = j["bufferViews"], j["accessors"]
j.update(
    bufferViews=[],
    accessors=[],
    meshes=[],
    images=[],
    textures=[],
    materials=[],
    samplers=[{"magFilter": 9729, "minFilter": 9987}],
)
for k in ["extensionsUsed", "extensionsRequired"]:
    j.pop(k, None)
j["asset"] = {
    "version": "2.0",
    "generator": "zombieForest civilian.py",
    "copyright": "MakeHuman system data CC0, zombieForest animation library (see docs/ANIMATIONS.md)",
}
used = {}
used_views = {}


def copy_accessor(i):
    if i not in used:
        a = acc[i].copy()
        v = views[a["bufferView"]]
        start = v.get("byteOffset", 0)
        loc = a["bufferView"]
        if loc not in used_views:
            used_views[loc] = push(data[start : start + v["byteLength"]])
            if "byteStride" in v:
                j["bufferViews"][-1]["byteStride"] = v["byteStride"]
        a["bufferView"] = used_views[loc]
        used[i] = len(j["accessors"])
        j["accessors"].append(a)
    return used[i]


skin["inverseBindMatrices"] = copy_accessor(skin["inverseBindMatrices"])
for clip in j["animations"]:
    for sampler in clip["samplers"]:
        for key in ("input", "output"):
            sampler[key] = copy_accessor(sampler[key])

# MakeHuman base and the artist-authored body shape. The helper cages have
# the same vertex numbering as the MHCLO barycentric bindings.
base, bodyuv, bodyfaces = obj(SRC / "base.obj", True)


def morph(name, weight):
    target = np.loadtxt(SRC / (name + ".target"))
    base[target[:, 0].astype(int)] += weight * target[:, 1:]


skel = json.loads((SRC / "default.mhskel").read_text())
weights = json.loads((SRC / "default_weights.mhw").read_text())["weights"]


def joint(name, end="head"):
    return base[skel["joints"][skel["bones"][name][end]]].mean(axis=0)


W = np.zeros((len(base), len(bones)))
for name, rows in weights.items():
    part = name.split(".")[0]
    side = "Left" if name.endswith(".L") else "Right"
    bone = "Head"
    for prefix, k in [
        ("spine01", "Spine2"),
        ("spine02", "Spine1"),
        ("spine03", "Spine1"),
        ("spine04", "Spine"),
        ("spine05", "Hips"),
        ("root", "Hips"),
        ("pelvis", "Hips"),
        ("breast", "Spine2"),
        ("neck", "Neck"),
    ]:
        if part.startswith(prefix):
            bone = k
    for prefix, k in [
        ("clavicle", "Shoulder"),
        ("shoulder", "Shoulder"),
        ("upperarm", "Arm"),
        ("lowerarm", "ForeArm"),
        ("wrist", "Hand"),
        ("finger", "Hand"),
        ("metacarpal", "Hand"),
        ("upperleg", "UpLeg"),
        ("lowerleg", "Leg"),
        ("foot", "Foot"),
        ("toe", "ToeBase"),
    ]:
        if part.startswith(prefix):
            bone = side + k
    idx, val = np.array(rows).T
    W[idx.astype(int), bones.index(bone)] += val
W /= np.maximum(W.sum(1, keepdims=True), 1e-8)

# Rotate the relaxed A-pose onto the game's bind pose, segment by segment.
# Skinning and the rest-to-rest transfer use the same weights across seams.
transforms = {}


def segment(name, start, end, tip):
    u = end - start
    v = dest[tip] - dest[name]
    rot = Rotation.align_vectors(v / np.linalg.norm(v), u / np.linalg.norm(u))[0].as_matrix()
    transforms[name] = (start, dest[name], rot * (np.linalg.norm(v) / np.linalg.norm(u)))


def bind_pose():
    for side, tag in [("Left", ".L"), ("Right", ".R")]:
        for k, n, b, c in [
            ("Arm", "upperarm01", "lowerarm01", "ForeArm"),
            ("ForeArm", "lowerarm01", "wrist", "Hand"),
            ("UpLeg", "upperleg01", "lowerleg01", "Leg"),
            ("Leg", "lowerleg01", "foot", "Foot"),
        ]:
            segment(side + k, joint(n + tag), joint(b + tag), side + c)
        shoulder = joint("upperarm01" + tag)
        transforms[side + "Shoulder"] = (shoulder, dest[side + "Arm"], np.eye(3) * 0.1)
        wrist = joint("wrist" + tag)

        def basis(a, b):
            x = a / np.linalg.norm(a)
            z = np.cross(x, b)
            z /= np.linalg.norm(z)
            return np.stack([x, np.cross(z, x), z], axis=1)

        src = basis(joint("finger3-1" + tag) - wrist, joint("finger2-1" + tag) - joint("finger5-1" + tag))
        dst = basis(
            dest[side + "HandMiddle1"] - dest[side + "Hand"],
            dest[side + "HandIndex1"] - dest[side + "HandPinky1"],
        )
        transforms[side + "Hand"] = (wrist, dest[side + "Hand"], dst @ src.T * 0.093)
        for k in ("Foot", "ToeBase"):
            transforms[side + k] = (joint("foot" + tag), dest[side + "Foot"], np.diag([0.10, 0.145, 0.109]))
    for k in ("Hips", "Spine", "Spine1", "Spine2", "Neck", "Head"):
        transforms[k] = (
            np.array([0, 1.207, 0.068]),
            np.array([0, 1.044, -0.004]),
            np.diag([0.098, 0.088, 0.098]),
        )


def posed(vertices, w):
    p = np.zeros_like(vertices)
    js = np.argsort(-w, axis=1)[:, :4]
    ws = np.take_along_axis(w, js, axis=1)
    ws /= ws.sum(1, keepdims=True).clip(1e-8)
    for name, (start, end, matrix) in transforms.items():
        ix, slots = np.where(js == bones.index(name))
        p[ix] += ((vertices[ix] - start) @ matrix.T + end) * ws[ix, slots, None]
    return p, js, ws


def layer(folder):
    path = SRC / folder
    name = path.name
    mesh, uv, faces = obj(path / (name + ".obj"))
    spec = (path / (name + ".mhclo")).read_text().splitlines()
    scale = np.ones(3)
    hide = set()
    for n, l in enumerate(spec):
        if l.startswith(("x_scale", "y_scale", "z_scale")):
            k, i1, i2, d = l.split()[:4]
            dim = "xyz".index(k[0])
            scale[dim] = abs(base[int(i1), dim] - base[int(i2), dim]) / float(d)
        if l.startswith("verts "):
            start = n + 1
        if l.startswith("delete_verts"):
            for a, b in re.findall(r"(\d+)(?:\s+-\s+(\d+))?", " ".join(spec[n + 1 :])):
                hide.update(range(int(a), int(b or a) + 1))
    while not spec[start].lstrip()[:1].isdigit():
        start += 1
    rows = np.array([l.split() for l in spec[start : start + len(mesh)]], float)
    if rows.shape[1] == 1:
        rows = np.column_stack([rows, rows, rows, np.ones(len(rows)), np.zeros((len(rows), 5))])
    ids = rows[:, :3].astype(int)
    blend = rows[:, 3:6, None]
    v = (base[ids] * blend).sum(1) + rows[:, 6:9] * scale
    w = (W[ids] * blend).sum(1)
    if folder.startswith(("hair", "eyes", "teeth")):
        w[:] = 0
        w[:, bones.index("Head")] = 1
    return (v, uv, faces, w), hide


def access(array, dt, typ, bounds=False):
    a = np.ascontiguousarray(array, dtype=dt)
    desc = {
        "bufferView": push(a.tobytes()),
        "componentType": {"f4": 5126, "u1": 5121, "u2": 5123, "u4": 5125}[dt],
        "count": len(a),
        "type": typ,
    }
    if bounds:
        desc.update(min=a.min(0).tolist(), max=a.max(0).tolist())

    j["accessors"].append(desc)
    return len(j["accessors"]) - 1


def save_glb(path):
    j["buffers"] = [{"byteLength": len(out)}]
    doc = json.dumps(j, separators=(",", ":")).encode()
    doc += b" " * (-len(doc) % 4)
    path.write_bytes(
        struct.pack("<4sIII4s", b"glTF", 2, 28 + len(doc) + len(out), len(doc), b"JSON")
        + doc
        + struct.pack("<I4s", len(out), b"BIN\0")
        + out
    )
    print(path, len(out))

"""Bake the 1K City Soldier download into one skinned draw for remote players.

uv run --with pillow --with numpy --with scipy tools/char_city_soldier.py
The original glTF is left intact. Source node indices are for the Sketchfab version below.
"""
import io
import json
import struct
from pathlib import Path

import numpy as np
from PIL import Image
from scipy.spatial.transform import Rotation

src = Path('assets/raw/characters/city_soldier/city_soldier_outdated.glb')
dst = Path('public/models/characters/city_soldier.glb')
raw = src.read_bytes()
end = 20 + struct.unpack_from('<I', raw, 12)[0]
gltf = json.loads(raw[20:end])
assert gltf['asset']['extras']['source'].endswith('636b5a7c7e0c400abda269ba382f3252')
buf = raw[end+8:]
nodes = gltf['nodes']
skin = gltf['skins'][0]


def read(index):
    a = gltf['accessors'][index]
    v = gltf['bufferViews'][a['bufferView']]
    dtype = {5126: '<f4', 5123: '<u2', 5125: '<u4', 5121: '<u1'}[a['componentType']]
    n = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4, 'MAT4': 16}[a['type']]
    width = np.dtype(dtype).itemsize
    return np.ndarray((a['count'], n), dtype=dtype, buffer=buf,
                      offset=v.get('byteOffset', 0) + a.get('byteOffset', 0),
                      strides=(v.get('byteStride', n*width), width))


def local(node):
    if 'matrix' in node:
        return np.array(node['matrix']).reshape(4, 4).T
    m = np.eye(4)
    r = Rotation.from_quat(node.get('rotation', [0, 0, 0, 1])).as_matrix()
    m[:3, :3] = r @ np.diag(node.get('scale', [1, 1, 1]))
    m[:3, 3] = node.get('translation', [0, 0, 0])
    return m


# Collapse the bind pose into a small Y-up rig. Joints retain their exact pivots,
# with translations only, so the in-game gait can rotate about ordinary XYZ axes.
parents = {child: i for i, n in enumerate(nodes) for child in n.get('children', [])}
world = {}
for i, n in enumerate(nodes):
    world[i] = world.get(parents.get(i), np.eye(4)) @ local(n)
# Bake curled knuckles before collapsing the finger joints into the hands.
for side, first in [(1, 42), (-1, 65)]:
    for base in range(first, first + 16, 4):
        for bone, angle in zip(range(base, base+3), [0.72, 1.06, 0.8]):
            pivot = world[bone][:3, 3]
            curl = np.eye(4)
            curl[:3, :3] = Rotation.from_euler('z', -side * angle).as_matrix()
            curl[:3, 3] = pivot - curl[:3, :3] @ pivot
            for finger in range(bone, base+3):
                world[finger] = curl @ world[finger]

joints = {8: 'Hips', 10: 'LeftThigh', 11: 'LeftShin', 12: 'LeftFoot',
          13: 'RightThigh', 14: 'RightShin', 15: 'RightFoot',
          30: 'Spine', 33: 'Head', 35: 'LeftArm', 36: 'LeftForearm', 37: 'LeftHand',
          58: 'RightArm', 59: 'RightForearm', 60: 'RightHand'}
ids = list(joints)


def joint(i):
    while i not in joints:
        i = parents[i]
    return ids.index(i)


rig = []
bind = []
for i, name in joints.items():
    pivot = world[i][:3, 3].copy()
    matrix = np.eye(4)
    matrix[:3, 3] = -pivot
    bind.append(matrix.T.flatten())
    if rig:
        parent = joint(parents[i])
        rig[parent].setdefault('children', []).append(len(rig))
        pivot -= world[ids[parent]][:3, 3]
    rig.append(dict(name=name, translation=pivot.tolist()))

# Seven 512px body tiles and four 256px detail tiles, with gutters for filtering.
atlas = Image.new('RGB', (1536, 1536), '#212125')
tiles = {}
for k, material in enumerate([0, 5, 7, 8, 9, 11, 12, 1, 2, 4, 6]):
    size = 512 if k < 7 else 256
    x, y = (k % 3 * 512, k // 3 * 512) if k < 7 else (512 + (k-7) % 2 * 256, 1024 + (k-7) // 2 * 256)
    texture = gltf['materials'][material]['pbrMetallicRoughness']['baseColorTexture']['index']
    image = gltf['images'][gltf['textures'][texture]['source']]
    view = gltf['bufferViews'][image['bufferView']]
    start = view['byteOffset']
    tile = Image.open(io.BytesIO(buf[start:start+view['byteLength']])).convert('RGB')
    tile = tile.resize((size-8, size-8), Image.Resampling.LANCZOS)
    atlas.paste(Image.fromarray(np.pad(np.array(tile), ((4, 4), (4, 4), (0, 0)), 'edge')), (x, y))
    tiles[material] = (np.array([x+4, y+4]), size-8)
tiles[10] = (np.array([1280, 1280]), 0)  # dark goggles
webp = io.BytesIO()
atlas.save(webp, 'WEBP', quality=88)

# Merge attachments and the skinned body, omitting the separate held prop and
# its pose. Rigid attachments follow their nearest joint. Fold finger weights.
ibm = read(skin['inverseBindMatrices']).reshape(-1, 4, 4).transpose(0, 2, 1)
bones = np.stack([world[i] for i in skin['joints']]) @ ibm
lookup = np.array([joint(i) if i != 7 else 0 for i in skin['joints']])
streams = {key: [] for key in ['POSITION', 'NORMAL', 'TEXCOORD_0', 'JOINTS_0', 'WEIGHTS_0']}
indices = []
count = 0
for i, node in enumerate(nodes):
    if 'mesh' not in node:
        continue
    part = gltf['meshes'][node['mesh']]['primitives'][0]
    if part['material'] == 3:
        continue
    a = part['attributes']
    pos = read(a['POSITION'])
    normal = read(a['NORMAL'])
    weights = np.zeros((len(pos), len(ids)))
    if 'skin' in node:
        js, ws = read(a['JOINTS_0']), read(a['WEIGHTS_0'])
        transform = np.sum(bones[js]*ws[:, :, None, None], axis=1)
        np.add.at(weights, (np.arange(len(pos))[:, None], lookup[js]), ws)
    else:
        transform = world[i][None, :, :]
        weights[:, joint(i)] = 1
    xyz = np.einsum('nij,nj->ni', transform[:, :3, :3], pos) + transform[:, :3, 3]
    norm = np.einsum('nij,nj->ni', transform[:, :3, :3], normal)
    offset, width = tiles[part['material']]
    order = np.argsort(-weights, axis=1)[:, :4]
    ws = np.take_along_axis(weights, order, axis=1)
    streams['POSITION'].append(xyz)
    streams['NORMAL'].append(norm / np.linalg.norm(norm, axis=1)[:, None])
    streams['TEXCOORD_0'].append((offset + width*read(a['TEXCOORD_0'])) / atlas.width)
    streams['JOINTS_0'].append(np.where(ws > 0, order, 0))
    streams['WEIGHTS_0'].append(ws / ws.sum(axis=1)[:, None])
    indices.append(read(part['indices']).astype(int) + count)
    count += len(pos)
assert count < 65536

binary = bytearray()
views = []
accessors = []


def store(data):
    views.append(dict(buffer=0, byteOffset=len(binary), byteLength=len(data)))
    binary.extend(data)
    binary.extend(bytes(-len(binary) % 4))
    return len(views)-1


def accessor(array, component=5126, bounds=False):
    data = np.asarray(array, dtype={5126: '<f4', 5123: '<u2', 5121: '<u1'}[component])
    shape = {1: 'SCALAR', 2: 'VEC2', 3: 'VEC3', 4: 'VEC4', 16: 'MAT4'}[data.shape[1]]
    entry = dict(bufferView=store(data.tobytes()), count=len(data), componentType=component, type=shape)
    if shape != 'MAT4':
        views[entry['bufferView']]['target'] = 34963 if shape == 'SCALAR' else 34962
    if bounds:
        entry.update(min=data.min(axis=0).tolist(), max=data.max(axis=0).tolist())
    accessors.append(entry)
    return len(accessors)-1


attrs = {k: accessor(np.concatenate(v), 5121 if k == 'JOINTS_0' else 5126, k == 'POSITION')
         for k, v in streams.items()}
primitive = dict(attributes=attrs, indices=accessor(np.concatenate(indices), 5123), material=0)
asset = dict(version='2.0', generator='tools/char_city_soldier.py', extras=gltf['asset']['extras'])
output = dict(
    asset=asset, scene=0, scenes=[dict(nodes=[0, len(rig)])],
    nodes=rig + [dict(name='CitySoldier', mesh=0, skin=0)],
    skins=[dict(joints=list(range(len(rig))), skeleton=0, inverseBindMatrices=accessor(bind))],
    meshes=[dict(primitives=[primitive])], accessors=accessors, bufferViews=views,
    materials=[dict(pbrMetallicRoughness=dict(baseColorTexture=dict(index=0),
                                            metallicFactor=0, roughnessFactor=0.9))],
    images=[dict(bufferView=store(webp.getvalue()), mimeType='image/webp')],
    textures=[dict(extensions=dict(EXT_texture_webp=dict(source=0)))],
    extensionsUsed=['EXT_texture_webp'], extensionsRequired=['EXT_texture_webp'],
    buffers=[dict(byteLength=len(binary))])
header = json.dumps(output, separators=(',', ':')).encode()
header += b' ' * (-len(header) % 4)
dst.write_bytes(struct.pack('<4sIII4s', b'glTF', 2, 28+len(header)+len(binary), len(header), b'JSON')
                + header + struct.pack('<I4s', len(binary), b'BIN\0') + binary)
print(dst, dst.stat().st_size, 'bytes,', count, 'vertices')

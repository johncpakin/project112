# Patch a GLB's JSON chunk without touching binary data: rename animations and add
# empty marker nodes as children of an existing node (e.g. a bone).
# Usage (stdlib only; run with python3 -I):
#   python3 -I tools/weapons_glb_patch.py <in.glb> <out.glb> <spec.json>
# spec.json: {"rename_animations": {"old": "new"},
#             "markers": [{"name": "Muzzle", "parent": "PBody_058", "translation": [x,y,z]}]}
import json, struct, sys

src, dst, spec_path = sys.argv[1:4]
spec = json.load(open(spec_path))
raw = open(src, 'rb').read()
assert raw[:4] == b'glTF'
jlen = struct.unpack('<I', raw[12:16])[0]
G = json.loads(raw[20:20 + jlen])
rest = raw[20 + jlen:]

ren = spec.get('rename_animations', {})
for a in G.get('animations', []):
    if a.get('name') in ren:
        a['name'] = ren[a['name']]

names = {n.get('name'): i for i, n in enumerate(G['nodes'])}
for m in spec.get('markers', []):
    pi = names[m['parent']]
    G['nodes'].append({'name': m['name'], 'translation': m['translation']})
    G['nodes'][pi].setdefault('children', []).append(len(G['nodes']) - 1)

js = json.dumps(G, separators=(',', ':')).encode()
js += b' ' * ((4 - len(js) % 4) % 4)
total = 12 + 8 + len(js) + len(rest)
out = b'glTF' + struct.pack('<II', 2, total) + struct.pack('<I', len(js)) + b'JSON' + js + rest
open(dst, 'wb').write(out)
print('patched', dst, total)

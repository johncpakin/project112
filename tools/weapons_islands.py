# Blender headless: position-welded connectivity islands of a GLB (geometry untouched).
# Usage: Blender -b --python tools/weapons_islands.py -- <in.glb> <out.json>
import bpy, sys, json, bmesh

argv = sys.argv[sys.argv.index("--") + 1:]
src, out = argv[0], argv[1]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)
res = []
for o in [o for o in bpy.data.objects if o.type == 'MESH']:
    mw = o.matrix_world
    me = o.data
    key = {}
    parent = list(range(len(me.vertices)))
    def find(a):
        while parent[a] != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a
    def union(a, b):
        a, b = find(a), find(b)
        if a != b:
            parent[b] = a
    wco = [mw @ v.co for v in me.vertices]
    for i, c in enumerate(wco):
        k = (round(c.x, 4), round(c.y, 4), round(c.z, 4))
        if k in key:
            union(key[k], i)
        else:
            key[k] = i
    for p in me.polygons:
        vs = list(p.vertices)
        for v in vs[1:]:
            union(vs[0], v)
    groups = {}
    for p in me.polygons:
        groups.setdefault(find(p.vertices[0]), []).append(p.index)
    for r, faces in groups.items():
        vids = {v for f in faces for v in me.polygons[f].vertices}
        cs = [wco[v] for v in vids]
        mn = [min(c[i] for c in cs) for i in range(3)]
        mx = [max(c[i] for c in cs) for i in range(3)]
        res.append(dict(obj=o.name, root=r, faces=len(faces),
                        min=[round(x, 4) for x in mn], max=[round(x, 4) for x in mx],
                        size=[round(mx[i] - mn[i], 4) for i in range(3)]))
res.sort(key=lambda d: (d['min'][0]))
json.dump(res, open(out, 'w'), indent=0)
print("ISLANDS", len(res))

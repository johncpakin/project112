# Render frames of the FPS arms+pistol rig from the Head_Cam viewpoint.
# NOTE: Blender 5.2's glTF importer mangles this rig's arm skinning (arms explode to ~7 m),
# so we CPU-skin every mesh ourselves per glTF spec (same maths as three.js) and write the
# vertex positions into the imported (textured) meshes.
# Usage: Blender -b --python tools/weapons_fps_rig_render.py -- <rig.glb> <out_dir> [vfov_deg]
#   Shots: list of (clip-name-substring, time_s) below. Optional markers JSON (from the
#   build step) can be visualised by passing env FPS_MARKERS="x,y,z;x,y,z" (glTF, PBody-local) - not used.
import bpy, sys, os, math
from mathutils import Vector

argv = sys.argv[sys.argv.index("--") + 1:]
SRC, OUT = argv[0], argv[1]
VFOV = float(argv[2]) if len(argv) > 2 else 70.0
os.makedirs(OUT, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=SRC)
import runpy
_argv = sys.argv
sys.argv = ['x', '--', SRC, os.path.join(OUT, '_analysis.json')]
A = runpy.run_path(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'weapons_fps_rig_analyze.py'))
sys.argv = _argv
np = A['np']; G = A['G']
mesh_objs = {}
for o in bpy.data.objects:
    if o.type == 'MESH' and o.data.name in [m['name'] for m in G['meshes']]:
        mesh_objs[o.data.name] = o
for o in list(bpy.data.objects):
    if o.type == 'MESH' and o.data.name not in mesh_objs:
        bpy.data.objects.remove(o)
for o in mesh_objs.values():
    for m in list(o.modifiers):
        o.modifiers.remove(m)
    o.parent = None
    o.matrix_world = __import__('mathutils').Matrix.Identity(4)
IBM = A['IBM']; joints = G['skins'][0]['joints']
MESHDATA = {}
for mi, m in enumerate(G['meshes']):
    pr = m['primitives'][0]
    MESHDATA[m['name']] = (A['acc'](pr['attributes']['POSITION']).astype(float),
                           A['acc'](pr['attributes']['JOINTS_0']).astype(int),
                           A['acc'](pr['attributes']['WEIGHTS_0']).astype(float))


def cpu_skin(clip, t):
    pose = A['pose_at'](clip, t)
    JW = np.array([A['world'](j, pose) @ IBM[k] for k, j in enumerate(joints)])
    for name, o in mesh_objs.items():
        P, J, W = MESHDATA[name]
        Ph = np.c_[P, np.ones(len(P))]
        out = np.zeros((len(P), 4))
        for c in range(4):
            out += W[:, c:c + 1] * np.einsum('nij,nj->ni', JW[J[:, c]], Ph)
        bl = np.c_[out[:, 0], -out[:, 2], out[:, 1]]
        assert len(o.data.vertices) == len(bl), (name, len(o.data.vertices), len(bl))
        o.data.vertices.foreach_set('co', bl.astype(np.float32).ravel())
        o.data.update()
    for mk, ob in MARKERS.items():
        p = A['world'](A['names'].index(mk), pose)[:3, 3]
        ob.location = (p[0], -p[2], p[1])


# Optional marker nodes (Muzzle/Ejection) shown as small glowing spheres.
MARKERS = {}
for mk, col in (('Muzzle', (1, 0.2, 0.1, 1)), ('Ejection', (0.1, 1, 0.2, 1))):
    if mk in A['names']:
        bpy.ops.mesh.primitive_uv_sphere_add(radius=0.004)
        ob = bpy.context.active_object; ob.name = 'mk_' + mk
        mat = bpy.data.materials.new(mk); mat.use_nodes = True
        bsdf = mat.node_tree.nodes.get('Principled BSDF')
        bsdf.inputs['Emission Color'].default_value = col; bsdf.inputs['Emission Strength'].default_value = 5
        ob.data.materials.append(mat)
        MARKERS[mk] = ob
sc = bpy.context.scene
fps = sc.render.fps / sc.render.fps_base
arm = next(o for o in bpy.data.objects if o.type == 'ARMATURE')
acts = {a.name: a for a in bpy.data.actions}
print("ACTIONS", list(acts), "fps", fps)

engines = [e.identifier for e in bpy.types.RenderSettings.bl_rna.properties['engine'].enum_items]
sc.render.engine = 'BLENDER_EEVEE' if 'BLENDER_EEVEE' in engines else 'BLENDER_EEVEE_NEXT'
sc.render.resolution_x, sc.render.resolution_y = 1280, 720
w = bpy.data.worlds.new('w'); sc.world = w; w.use_nodes = True
w.node_tree.nodes['Background'].inputs[0].default_value = (0.05, 0.06, 0.08, 1)
for loc, e in [((0.5, 1, 1.5), 3.0), ((-1, -0.5, 0.5), 0.8)]:
    l = bpy.data.lights.new('sun', 'SUN'); l.energy = e
    o = bpy.data.objects.new('sun', l); bpy.context.collection.objects.link(o)
    o.rotation_euler = (Vector((0, 0, 0)) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler()

cd = bpy.data.cameras.new('cam'); cd.sensor_fit = 'VERTICAL'
cd.angle_y = math.radians(VFOV); cd.clip_start = 0.01
cam = bpy.data.objects.new('cam', cd); bpy.context.collection.objects.link(cam); sc.camera = cam
# Head_Cam rest world = glTF (0, 0.2158, 0), axes = identity, rig faces glTF +Z.
# glTF -> Blender: (x, y, z) -> (x, -z, y). Look along glTF +Z = Blender -Y, up Blender +Z.
cam.location = (0, 0, 0.2158)
cam.rotation_euler = (math.pi / 2, 0, math.pi)


def set_action(substr):
    name = next(n for n in acts if substr in n)
    a = acts[name]
    if arm.animation_data is None:
        arm.animation_data_create()
    ad = arm.animation_data
    for tr in list(ad.nla_tracks):
        tr.mute = True
    ad.action = a
    if hasattr(ad, 'action_slot') and getattr(a, 'slots', None) and len(a.slots):
        ad.action_slot = a.slots[0]
    return name


shots = [(c, float(t)) for c, t in (x.split('@') for x in os.environ['FPS_SHOTS'].split(','))] if os.environ.get('FPS_SHOTS') else [('Idle', 0.0), ('Fire', 0.0333), ('Reload_easy', 0.45), ('Reload_full', 0.9), ('Reload_full', 1.2)]
arm.hide_render = True
if os.environ.get('FPS_TOPVIEW'):
    # debug: orthographic view straight down onto the gun (PBody idle position)
    pb = A['world'](A['iPB'], A['pose_at'](A['IDLE'], 0))[:3, 3]
    cd.type = 'ORTHO'; cd.ortho_scale = 0.3
    cam.location = (pb[0], -pb[2] - 0.05, pb[1] + 0.6)
    cam.rotation_euler = (0, 0, 0)
for clip, t in shots:
    n = next(k for k in A['anims'] if clip.lower() in k.lower())
    cpu_skin(n, t)
    sc.render.filepath = os.path.join(OUT, f"headcam_{clip.lower()}_{t:.2f}s.png")
    bpy.ops.render.render(write_still=True)
print("RENDER_OK")

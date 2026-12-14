"""Visual sanity check: import an exported GLB and render a contact sheet of clip poses.

  Blender -b --factory-startup --python tools/render_check.py -- \
      --glb public/models/zombie.glb --out /tmp/sheet.png \
      --shots "rest:0,walk:0,walk:1.0,attack:1.07,crawl:1.0,death:2.8"

Row 1 = front view (camera on the character's facing side), row 2 = side view.
A 1.8 m tall red bar stands next to the character for scale.
"""
import bpy, sys, argparse, math
import numpy as np

argv = sys.argv[sys.argv.index("--") + 1:]
ap = argparse.ArgumentParser()
ap.add_argument("--glb", required=True)
ap.add_argument("--out", required=True)
ap.add_argument("--shots", required=True)
ap.add_argument("--size", type=int, default=360)
ap.add_argument("--ortho", type=float, default=2.6, help="ortho camera width in metres")
ap.add_argument("--cam-z", type=float, default=0.95, help="camera height in metres")
args = ap.parse_args(argv)

bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
sc.render.fps = 30
bpy.ops.import_scene.gltf(filepath=args.glb)
arm = next(o for o in bpy.data.objects if o.type == "ARMATURE")
for o in list(bpy.data.objects):
    if o.name.startswith("Icosphere"):
        bpy.data.objects.remove(o)
ad = arm.animation_data or arm.animation_data_create()
for tr in ad.nla_tracks:
    tr.mute = True

# scale reference bar
bpy.ops.mesh.primitive_cube_add(size=1, location=(0.7, 0, 0.9))
bar = bpy.context.object
bar.scale = (0.05, 0.05, 1.8)
mat = bpy.data.materials.new("bar")
mat.diffuse_color = (0.8, 0.05, 0.05, 1)
bar.data.materials.append(mat)

sc.render.engine = "BLENDER_WORKBENCH"
sc.display.shading.light = "STUDIO"
sc.display.shading.color_type = "TEXTURE"
sc.render.resolution_x = sc.render.resolution_y = args.size
sc.render.film_transparent = False
sc.world = bpy.data.worlds.new("w")
cam_data = bpy.data.cameras.new("cam")
cam_data.type = "ORTHO"
cam_data.ortho_scale = args.ortho
cam = bpy.data.objects.new("cam", cam_data)
sc.collection.objects.link(cam)
sc.camera = cam

VIEWS = {  # character faces -Y in Blender (+Z in glTF)
    "front": ((0, -6, args.cam_z), (math.radians(90), 0, 0)),
    "side": ((6, 0, args.cam_z), (math.radians(90), 0, math.radians(90))),
}


def find_action(name):
    acts = {a.name: a for a in bpy.data.actions}
    if name in acts:
        return acts[name]
    # importer may suffix the object name ("walk_Armature"); never let "bite" match "bite_2"
    for n, a in acts.items():
        rest = n[len(name):]
        if n.startswith(name) and rest[:1] in ("_", ".") and not rest[1:2].isdigit():
            return a
    return None


tiles = {v: [] for v in VIEWS}
for shot in args.shots.split(","):
    clip, t = shot.split(":")
    t = float(t)
    if clip == "rest":
        ad.action = None
        for pb in arm.pose.bones:
            pb.matrix_basis.identity()
    else:
        act = find_action(clip)
        if act is None:
            raise SystemExit("no action " + clip + " in " + str([a.name for a in bpy.data.actions]))
        ad.action = act
        if act.slots:
            ad.action_slot = act.slots[0]
    f = act.frame_range[0] + t * 30 if clip != "rest" else 0
    sc.frame_set(int(f), subframe=f - int(f))
    for v, (loc, rot) in VIEWS.items():
        cam.location = loc
        cam.rotation_euler = rot
        sc.render.filepath = bpy.path.abspath("//") or "/tmp/"
        path = args.out + ".tile.png"
        sc.render.filepath = path
        bpy.ops.render.render(write_still=True)
        img = bpy.data.images.load(path)
        px = np.array(img.pixels[:], dtype=np.float32).reshape(args.size, args.size, 4)
        tiles[v].append(px)
        bpy.data.images.remove(img)

rows = [np.concatenate(tiles[v], axis=1) for v in VIEWS]
sheet = np.concatenate(rows[::-1], axis=0)  # pixels are bottom-up
h, w = sheet.shape[:2]
out = bpy.data.images.new("sheet", w, h, alpha=True)
out.pixels.foreach_set(sheet.ravel())
out.filepath_raw = args.out
out.file_format = "PNG"
out.save()
print("[render_check] wrote", args.out, "shots:", args.shots)

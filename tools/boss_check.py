"""Boss pose sheets: re-import an exported GLB and render clip poses, front row on top, side row below,
with a 1.8 m red human-reference bar. Like tools/render_check.py, sized for the 2.6 m boss, and with
the shot label printed on each tile.

  Blender -b --factory-startup --python tools/boss_check.py -- \
      --glb public/models/zombie_boss.glb --out assets/raw/zombie/boss/preview/locomotion.png \
      --shots "rest:0,idle:1,walk:0.5,walk:1.5,run:0.2"

Options: --views front,side[,back,top,quarter]  --ortho 4.2 (m)  --cam-z 1.3  --size 420
         --shading texture|solid
"""
import bpy, sys, argparse, math, os
import numpy as np

argv = sys.argv[sys.argv.index("--") + 1:]
ap = argparse.ArgumentParser()
ap.add_argument("--glb", required=True)
ap.add_argument("--out", required=True)
ap.add_argument("--shots", required=True)
ap.add_argument("--views", default="front,side")
ap.add_argument("--size", type=int, default=420)
ap.add_argument("--ortho", type=float, default=4.2)
ap.add_argument("--cam-z", type=float, default=1.3)
ap.add_argument("--cam-x", type=float, default=0.0)
ap.add_argument("--shading", default="texture")
args = ap.parse_args(argv)

bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
sc.render.fps = 30
bpy.ops.import_scene.gltf(filepath=os.path.abspath(args.glb))
arm = next(o for o in bpy.data.objects if o.type == "ARMATURE")
for o in list(bpy.data.objects):
    if o.name.startswith("Icosphere"):
        bpy.data.objects.remove(o)
ad = arm.animation_data or arm.animation_data_create()
for tr in ad.nla_tracks:
    tr.mute = True

bpy.ops.mesh.primitive_cube_add(size=1, location=(1.5, 1.5, 0.9))
bar = bpy.context.object
bar.scale = (0.06, 0.06, 1.8)
mat = bpy.data.materials.new("bar")
mat.diffuse_color = (0.8, 0.05, 0.05, 1)
bar.data.materials.append(mat)
bpy.ops.mesh.primitive_plane_add(size=6, location=(0, 0, 0))
floor = bpy.context.object
fm = bpy.data.materials.new("floor")
fm.diffuse_color = (0.25, 0.3, 0.25, 1)
floor.data.materials.append(fm)

sc.render.engine = "BLENDER_WORKBENCH"
sc.display.shading.light = "STUDIO"
sc.display.shading.color_type = "TEXTURE" if args.shading == "texture" else "MATERIAL"
if args.shading != "texture":
    for m in bpy.data.materials:
        if m not in (mat, fm):
            m.diffuse_color = (0.75, 0.7, 0.65, 1)
sc.render.resolution_x = sc.render.resolution_y = args.size
sc.world = bpy.data.worlds.new("w")
cam_data = bpy.data.cameras.new("cam")
cam_data.type = "ORTHO"
cam_data.ortho_scale = args.ortho
cam = bpy.data.objects.new("cam", cam_data)
sc.collection.objects.link(cam)
sc.camera = cam
cx, cz = args.cam_x, args.cam_z
ALL = {  # character faces -Y in Blender (+Z in glTF)
    "front": ((cx, -8, cz), (math.radians(90), 0, 0)),
    "side": ((8, 0, cz), (math.radians(90), 0, math.radians(90))),
    "back": ((cx, 8, cz), (math.radians(90), 0, math.radians(180))),
    "quarter": ((7.0, -7.0, cz + 1.2), (math.radians(82), 0, math.radians(45))),
    "top": ((cx, 0, 9), (0, 0, 0)),
}
VIEWS = {v: ALL[v] for v in args.views.split(",")}


def find_action(name):
    acts = {a.name: a for a in bpy.data.actions}
    if name in acts:
        return acts[name]
    for n, a in acts.items():
        rest = n[len(name):]
        if n.startswith(name) and rest[:1] in ("_", ".") and not rest[1:2].isdigit():
            return a
    return None


def label(px, text):
    """Burn a tiny label into the tile (top-left) with a 3x5 pixel font, white on black."""
    F = {c: r for c, r in zip("abcdefghijklmnopqrstuvwxyz0123456789:._", [
        "010101111101101", "110101110101110", "011100100100011", "110101101101110", "111100110100111",
        "111100110100100", "011100101101011", "101101111101101", "111010010010111", "001001001101010",
        "101101110101101", "100100100100111", "101111111101101", "110101101101101", "010101101101010",
        "110101110100100", "010101101011001", "110101110101101", "011100010001110", "111010010010010",
        "101101101101111", "101101101101010", "101101111111101", "101101010101101", "101101010010010",
        "111001010100111", "111101101101111", "010110010010111", "110001010100111", "110001010001110",
        "101101111001001", "111100110001110", "011100110101010", "111001010010010", "010101010101010",
        "010101011001110", "000010000010000", "000000000000010", "000000000000111"])}
    s = 3
    h = px.shape[0]
    x0 = 4
    px[h - 5 * s - 8:h, 0:min(px.shape[1], 4 * s * len(text) + 8)] = (0, 0, 0, 1)
    for ch in text.lower():
        pat = F.get(ch)
        if pat:
            for r in range(5):
                for c in range(3):
                    if pat[r * 3 + c] == "1":
                        y = h - 4 - (r + 1) * s
                        px[y:y + s, x0 + c * s:x0 + (c + 1) * s] = (1, 1, 1, 1)
        x0 += 4 * s


tiles = {v: [] for v in VIEWS}
for shot in args.shots.split(","):
    clip, t = shot.split(":")
    t = float(t)
    if clip == "rest":
        ad.action = None
        for pb in arm.pose.bones:
            pb.matrix_basis.identity()
        f = 0
    else:
        act = find_action(clip)
        if act is None:
            raise SystemExit("no action " + clip + " in " + str([a.name for a in bpy.data.actions]))
        ad.action = act
        if act.slots:
            ad.action_slot = act.slots[0]
        f = act.frame_range[0] + t * 30
    sc.frame_set(int(f), subframe=f - int(f))
    for v, (loc, rot) in VIEWS.items():
        cam.location = loc
        cam.rotation_euler = rot
        path = args.out + ".tile.png"
        sc.render.filepath = path
        bpy.ops.render.render(write_still=True)
        img = bpy.data.images.load(path)
        px = np.array(img.pixels[:], dtype=np.float32).reshape(args.size, args.size, 4)
        label(px, "%s %s" % (clip, t) if v == list(VIEWS)[0] else v)
        tiles[v].append(px)
        bpy.data.images.remove(img)
os.remove(args.out + ".tile.png")

rows = [np.concatenate(tiles[v], axis=1) for v in VIEWS]
sheet = np.concatenate(rows[::-1], axis=0)
h, w = sheet.shape[:2]
os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
out = bpy.data.images.new("sheet", w, h, alpha=True)
out.pixels.foreach_set(sheet.ravel())
out.filepath_raw = args.out
out.file_format = "PNG"
out.save()
print("[boss_check] wrote", args.out, "shots:", args.shots)

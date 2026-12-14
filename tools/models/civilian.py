"""Build dressed civilian skins on zombieForest's existing animation skeleton.
Source setup, terms and rebuild instructions in docs/blackwood/README.md.
"""

import io

import numpy as np
from human_rig import (
    ROOT,
    SRC,
    W,
    access,
    base,
    bind_pose,
    bodyfaces,
    bodyuv,
    j,
    layer,
    morph,
    posed,
    push,
    save_glb,
)
from PIL import Image, ImageChops, ImageEnhance, ImageOps

DEST = ROOT / "public/models/characters/civilian.glb"

morph("caucasian-male-young", 1)
bind_pose()


def make_mesh(parts, material):
    chunks = []
    faces = []
    offset = 0
    for (verts, uv, tris, w), box, kind in parts:
        pos, idx, ws = posed(verts, w)
        refs, inds = np.unique(tris.reshape(-1, 2), axis=0, return_inverse=True)
        f = tris[:, :, 0]
        normals = np.zeros_like(pos)
        n = np.cross(pos[f[:, 1]] - pos[f[:, 0]], pos[f[:, 2]] - pos[f[:, 0]])
        for col in f.T:
            np.add.at(normals, col, n)
        normals /= np.linalg.norm(normals, axis=1, keepdims=True).clip(1e-10)
        iv, it = refs.T
        tex = (np.clip(uv[it] * [1, -1] + [0, 1], 0, 1) * (box[2] - 4) + np.array(box[:2]) + 2) / [2048, 1536]
        colors = weather(pos[iv], kind)
        chunks.append((pos[iv], normals[iv], tex, idx[iv], ws[iv], colors))
        faces.extend(inds.flatten() + offset)
        offset += len(iv)
    arrays = map(np.concatenate, zip(*chunks))
    attrs = {
        name: access(arr, dt, typ, name == "POSITION")
        for (name, dt, typ), arr in zip(
            [
                ("POSITION", "f4", "VEC3"),
                ("NORMAL", "f4", "VEC3"),
                ("TEXCOORD_0", "f4", "VEC2"),
                ("JOINTS_0", "u1", "VEC4"),
                ("WEIGHTS_0", "f4", "VEC4"),
                ("COLOR_0", "f4", "VEC3"),
            ],
            arrays,
        )
    }
    return {"attributes": attrs, "indices": access(faces, "u2", "SCALAR"), "material": material}


def weather(p, kind):
    x, y, z = p.T
    c = np.ones_like(p)

    def stain(center, radius, tint, amount):
        t = np.exp(-np.sum(((p - center) / radius) ** 2, axis=1)) * amount
        c[:] *= 1 + (np.array(tint) - 1) * np.minimum(1, t[:, None])

    noise = np.random.default_rng(4712).uniform(0.72, 1.22, len(p))
    if kind == "skin":
        c *= [0.47, 0.59, 0.54]
        for s in (-1, 1):
            stain([s * 0.032, 1.638, 0.127], [0.026, 0.018, 0.043], [0.21, 0.14, 0.18], 1.2 * noise)
        stain([0.011, 1.585, 0.124], [0.043, 0.023, 0.048], [0.25, 0.022, 0.018], 1.1 * noise)
        stain([0.037, 1.544, 0.092], [0.026, 0.072, 0.062], [0.58, 0.12, 0.07], noise)
        stain([-0.055, 1.681, 0.084], [0.034, 0.025, 0.04], [0.39, 0.22, 0.23], noise)
        c[np.abs(x) > 0.68] *= [0.8, 0.56, 0.48]
    elif kind == "coat":
        stain([0.035, 1.42, 0.115], [0.083, 0.13, 0.094], [0.4, 0.046, 0.025], noise)
        stain([0.057, 1.28, 0.106], [0.035, 0.14, 0.073], [0.44, 0.072, 0.04], noise * 0.9)
        stain([-0.19, 1.42, 0.0], [0.07, 0.068, 0.1], [0.47, 0.09, 0.054], noise)
        # Faded shoulders, muddy jeans and asymmetrical wear.
        c *= np.clip(0.32 + y * 0.49, 0.32, 0.87)[:, None]
        stain([-0.14, 0.555, 0.066], [0.11, 0.11, 0.125], [0.57, 0.38, 0.24], noise)
        stain([0.14, 0.50, 0.064], [0.10, 0.18, 0.12], [0.59, 0.43, 0.28], noise)
        stain([-0.085, 1.115, 0.125], [0.06, 0.045, 0.06], [0.38, 0.22, 0.13], noise)
        c *= np.clip(
            0.94 + 0.07 * np.sin(x * 155 + y * 70) * np.cos(z * 91 - y * 36) + 0.10 * (noise - 1), 0, 1
        )[:, None]
    return c


def tile(path, box, desaturate=1, alpha=False):
    n = box[2]
    img = Image.open(SRC / path).convert("RGBA").resize((n, n), Image.Resampling.LANCZOS)
    rgb = ImageEnhance.Color(img.convert("RGB")).enhance(desaturate)
    if alpha:
        rgb.putalpha(img.getchannel("A"))
    return rgb


bodybox = (0, 0, 1024)
shirtbox = (1024, 0, 1024)
shoebox = (0, 1024, 512)
eyebox = (512, 1024, 256)
hairbox = (768, 1024, 512)
teethbox = (1280, 1024, 256)
atlas = Image.new("RGBA", (2048, 2048), "#444343")
shoes, feet = layer("clothes/shoes02")
eyes, _ = layer("eyes/low-poly")
hair, _ = layer("hair/short02")
teeth, _ = layer("teeth/teeth_base")
for path, box, factor in [
    ("skins/middleage_caucasian_male/middleage_lightskinned_male_diffuse.png", bodybox, 0.36),
    ("clothes/shoes02/shoes02_diffuse.png", shoebox, 0.65),
    ("eyes/materials/grey_eye.png", eyebox, 0.4),
    ("hair/short02/short02_diffuse.png", hairbox, 0.38),
    ("teeth/teeth_base/teeth.png", teethbox, 0.6),
]:
    atlas.paste(tile(path, box, factor, box == hairbox), box[:2])

prims = []
for label, name in [
    ("flannel", "male_casualsuit03"),
    ("shell", "male_casualsuit05"),
    ("tee", "male_casualsuit06"),
    ("crew", "male_worksuit01"),
]:
    outfit, hidden = layer("clothes/" + name)
    keep = ~np.isin(bodyfaces[:, :, 0], list(feet | hidden)).all(axis=1)
    path = "clothes/" + name + "/" + name
    diffuse = tile(path + "_diffuse.png", shirtbox, 0.7)
    if label == "crew":
        # Washed canvas overalls, ochre work shirt.
        pix = np.array(diffuse, dtype=float) / 255
        blue = np.clip((pix[:, :, 2] - pix[:, :, 0]) * 9, 0, 1)[:, :, None]
        diffuse = Image.fromarray(
            np.uint8(255 * pix * ((1 - blue) * [0.70, 0.47, 0.27] + blue * [0.51, 0.54, 0.54]))
        )
    elif label == "tee":
        diffuse = ImageEnhance.Brightness(diffuse).enhance(0.78)
    ao = tile(path + "_ao.png", shirtbox, 0)
    atlas.paste(
        ImageChops.multiply(diffuse, ImageOps.autocontrast(ao).point(lambda x: 130 + x * 0.49)), shirtbox[:2]
    )
    image = io.BytesIO()
    atlas.crop((0, 0, 2048, 1536)).save(image, "WEBP", quality=89, method=4)
    i = len(prims)
    j["images"].append({"bufferView": push(image.getvalue()), "mimeType": "image/webp", "name": label})
    j["textures"].append({"sampler": 0, "extensions": {"EXT_texture_webp": {"source": i}}})
    j["materials"].append(
        {
            "name": label,
            "doubleSided": True,
            "alphaMode": "MASK",
            "alphaCutoff": 0.35,
            "pbrMetallicRoughness": {
                "baseColorTexture": {"index": i},
                "roughnessFactor": 0.87,
                "metallicFactor": 0,
            },
        }
    )
    prims.append(
        make_mesh(
            [
                ((base, bodyuv, bodyfaces[keep], W), bodybox, "skin"),
                (outfit, shirtbox, "coat"),
                (shoes, shoebox, "boot"),
                (eyes, eyebox, "eyes"),
                (hair, hairbox, "hair"),
                (teeth, teethbox, "teeth"),
            ],
            i,
        )
    )
    print(label, "triangles", j["accessors"][prims[-1]["indices"]]["count"] // 3)
j["extensionsRequired"] = j["extensionsUsed"] = ["EXT_texture_webp"]
# Only one skin is placed in the default scene so generic GLB viewers
# see a fully dressed character. The game swaps the remaining meshes.
j["meshes"] = [{"name": j["materials"][i]["name"], "primitives": [prim]} for i, prim in enumerate(prims)]
for i in range(1, len(prims)):
    j["nodes"].append({"name": "Variant_" + str(i), "mesh": i, "skin": 0})

next(n for n in j["nodes"] if "mesh" in n)["name"] = "Civilian"
save_glb(DEST)

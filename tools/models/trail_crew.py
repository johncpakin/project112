"""One skinned outfit atlas for Hollow. The intact body index is kept for the studio."""

import numpy as np
from garment_fit import fit
from human_rig import SRC, access, j, layer, out, posed
from infected import (
    BUILDS,
    bell,
    image,
    material,
    neighbors,
    normals_for,
    pack,
    physique,
    sat,
    uv_samples,
)
from PIL import Image, ImageDraw, ImageFont
from scipy.ndimage import distance_transform_edt, map_coordinates

SUIT = "male_casualsuit06"
SHOES = "shoes02"
SIZE = 2048


def transfer():
    # Fit both pieces on the same MakeHuman helper cages and skin them to
    # Hollow's existing bind pose. Keep the original material islands.
    (v, uv, f, w), _ = layer("clothes/" + SUIT)
    (shoe, suv, sf, sw), _ = layer("clothes/" + SHOES)
    p, i, weights = posed(v, w)
    foot, si, sweights = posed(shoe, sw)
    foot[:, 1] -= foot[:, 1].min()
    # Keep socks inside the trouser legs.
    foot[:, 1] -= 0.011 * sat((foot[:, 1] - 0.119) * 9)
    x, y, z = p.T.copy()
    # Shirt and trousers have independent connected components in this source.
    shirt = np.arange(len(v)) < 2822
    assert y[shirt].min() > 0.97 and y[~shirt].max() < 1.13
    cuff = shirt * sat((abs(x) - 0.234) * 12)
    hem = shirt * sat((1.105 - y) * 14)
    p[:, 1] += hem * (
        0.009 * np.sin(x * 56 + z * 13) + 0.012 * np.cos(32 * x - 28 * z) + 0.017 * np.sin(z * 17)
    )
    p[:, 0] += cuff * (0.012 * np.sin(79 * y - 41 * z) - np.sign(x) * 0.012)
    p[:, 2] += shirt * (0.003 * sat(z * 16) - 0.003 * sat(-z * 17))

    # Bunch and break the denim silhouette above the shoe and at the knee.
    bunch = (bell((y - 0.19) / 0.09) + 0.67 * bell((y - 0.563) / 0.07)) * (~shirt)
    creases = 0.008 * bunch * np.sin(y * 113 + 17 * x + z * 26)
    p[:, 2] += creases * np.sign(z)
    p[:, 0] += creases * np.sign(x - np.sign(x) * (0.17 - 0.07 * y))
    p[:, 1] += (~shirt) * 0.039 * sat((0.205 - y) * 10)
    # Tuck the waistband inside the cotton and add folds at the waist.
    tuck = (~shirt) * sat((y - 0.986) * 12)
    p[:, 0] *= 1 - 0.027 * tuck
    p[:, 2] -= tuck * (z - 0.016) * 0.083
    shirt_fold = shirt * bell((y - 1.107) / 0.077) * np.sin(114 * y - 34 * x + 1.17 * np.sin(21 * x))
    p[:, 2] += 0.005 * shirt_fold * np.sign(z)
    p[:, 0] += 0.002 * shirt_fold * np.sign(x)
    # Pull in the flared side seam below the waistband.
    p[:, 0] -= np.sign(x) * 0.009 * hem * sat((abs(x) - 0.102) * 18)

    return (
        np.vstack([p, foot]),
        np.vstack([i, si]),
        np.vstack([weights, sweights]),
        np.vstack([uv * [1, -1] + [0, 1], suv * [0.208, -0.208] + [0.781, 0.972]]),
        np.vstack([f, sf + [len(v), len(uv)]]),
        np.r_[shirt.astype(int) + 1, np.zeros(len(foot), int)],
    )


def print_art():
    # Two-colour cracked transfer, applied in chest space across the folds.
    canvas = Image.new("L", (880, 720))
    d = ImageDraw.Draw(canvas)

    def word(text, y, size):
        font = ImageFont.truetype("/System/Library/Fonts/Supplemental/DIN Condensed Bold.ttf", size)
        d.text((440, y), text, font=font, fill=1, anchor="mm")

    word("BLACKWOOD", 109, 171)
    d.ellipse((298, 191, 582, 475), fill=2)
    for row in range(295, 480, 33):
        d.rectangle((275, row, 614, row + 6), fill=0)
    d.polygon([(47, 516), (276, 287), (359, 366), (503, 253), (782, 520)], fill=1)
    d.polygon([(217, 356), (276, 287), (359, 366), (284, 332), (260, 342), (263, 326)], fill=0)
    d.polygon([(420, 324), (503, 253), (593, 339), (506, 302), (471, 321), (475, 294)], fill=0)
    for cx, cy, h in [(131, 530, 232), (742, 530, 276), (656, 530, 159), (219, 530, 156), (88, 530, 132)]:
        for tier in range(3):
            rad = h * (0.14 + 0.042 * tier)
            tip = cy - h + h * 0.237 * tier
            d.polygon([(cx, tip), (cx - rad, tip + h * 0.42), (cx + rad, tip + h * 0.42)], fill=1)
    d.line([(57, 538), (824, 538)], fill=1, width=10)
    word("FOREST   SERVICE", 611, 98)
    return np.asarray(canvas)


def wear(coords, art, rgb, ao):
    x, y, z, kind = coords.T
    shirt = kind > 1.5
    pants = (kind > 0.5) & ~shirt
    boots = kind < 0.5
    rng = np.random.default_rng(371)
    volume = rng.standard_normal((79, 79, 79), dtype=np.float32)

    def noise(scale):
        return map_coordinates(volume, coords[:, :3].T / scale, order=1, mode="grid-wrap") * 1.73

    broad, cloud, grain, fibre = [noise(s) for s in [0.071, 0.016, 0.004, 0.0014]]
    speck = rng.standard_normal(len(x), dtype=np.float32)
    detail = grain * 0.51 + fibre * 0.34 + speck * 0.21
    c = rgb.astype(np.float32)
    c[shirt] = [174, 166, 137]
    c[pants] = (c[pants] @ [0.34, 0.49, 0.17])[:, None] * [0.49, 0.603, 0.64] + [13, 16, 16]
    # Restore denim around the belt line, previously shaded under the untucked shirt.
    c[boots] *= [0.87, 0.73, 0.59]
    ao = np.maximum(ao, 0.67 * pants * sat((y - 0.955) * 14))

    def stain(color, m):
        c[:] += sat(m)[:, None] * (color - c)

    def patch(cx, cy, cz, rx, ry, rz):
        return bell((x - cx) / rx) * bell((y - cy) / ry) * bell((z - cz) / rz)

    # Collar and faded contrast bands on the sleeves.
    collar = (
        shirt
        * sat((y - 1.447 + 0.038 * sat(z * 15)) * 160)
        * sat((0.086 - np.hypot(x, (z + 0.011) * 0.86)) * 280)
        * sat((y - 1.5 + 0.065 * sat(z * 18) + 0.02 * sat(abs(x) * 20)) * 120)
    )
    collar *= sat((y - 1.48 + 0.11 * sat(z * 30)) * 150)
    sleeve = shirt * sat((abs(x) - 0.255) * 94)
    band = abs(x) + 0.006 * np.sin(y * 53 - z * 19)
    stain([44, 60, 51], collar + sleeve * sat((band - 0.293) * 360))
    stain([180, 115, 54], sleeve * bell((band - 0.306) / 0.0035))
    u = (x + 0.0016 * cloud) * 4040 + 440
    v = (1.413 - y + 0.0014 * cloud) * 4040
    ink = map_coordinates(art, [v, u], order=0, mode="constant", cval=0)
    weather = shirt * sat((z - 0.032) * 30) * sat(0.89 + 0.09 * cloud + 0.26 * detail - 0.35 * sat(grain - 1))
    stain([29, 49, 42], (ink == 1) * weather)
    stain([181, 88, 36], (ink == 2) * weather)
    c[:] *= (0.28 + 0.72 * ao)[:, None]
    fold = bell((y - 1.10) / 0.104) * np.sin(114 * y - 34 * x + 1.17 * np.sin(21 * x))
    gather = (
        np.sin(140 * y + 75 * abs(x) + 1.1 * np.cos(y * 37))
        * bell((abs(x) - 0.147) / 0.044)
        * bell((y - 1.27) / 0.117)
    )
    c[:] += (shirt * (11 * fold + 8 * gather))[:, None]
    dirt = sat((0.405 - y) * 2.6) + bell((y - 0.56) / 0.065) * 0.4 + shirt * sat((1.17 - y) * 5) * 0.53
    dirt += 0.5 * patch(0.15, 1.35, -0.05, 0.07, 0.096, 0.11) + 0.4 * patch(
        -0.15, 1.35, -0.01, 0.077, 0.09, 0.13
    )
    stain(
        [64, 46, 29],
        sat(0.09 + broad * 0.081 + 0.1 * cloud + 0.068 * grain + dirt * 0.61) * (1 - 0.65 * boots),
    )
    tread = 0.027 + 0.015 * sat((0.06 - z) * 8) + 0.002 * grain
    stain([29, 27, 24], boots * sat((tread - y) * 570))
    stain([133, 104, 71], boots * 0.74 * bell((tread + 0.004 - y) / 0.0017))
    belt = pants * sat((y - 1.042) * 325)
    stain([45, 31, 23], belt * 0.84)
    stain([146, 101, 61], belt * bell((y - 1.049) / 0.0013) * 0.8)
    clasp = belt * sat((0.028 - abs(x)) * 500) * sat((z - 0.08) * 42) * sat((1.081 - y) * 310)
    stain([138, 128, 94], clasp * 0.9)
    stain([48, 31, 21], clasp * sat((0.021 - abs(x)) * 540) * sat((0.009 - abs(y - 1.064)) * 490))
    # Feed the collar stain from the jaw. Follow the wound at the ribs,
    # an old shoulder tear and abrasions on the knee and back.
    blood = np.zeros_like(y)
    for spot in [
        (-0.038, 1.47, 0.081, 0.049, 0.089, 0.083),
        (-0.081, 1.395, 0.129, 0.038, 0.063, 0.039),
        (0.187, 1.463, 0.005, 0.068, 0.063, 0.092),
        (0.167, 1.417, 0.075, 0.049, 0.079, 0.047),
        (-0.115, 1.243, 0.092, 0.049, 0.086, 0.065),
        (-0.143, 1.281, 0.027, 0.048, 0.066, 0.061),
        (-0.08, 1.387, -0.115, 0.062, 0.079, 0.035),
        (-0.105, 1.323, -0.09, 0.048, 0.046, 0.05),
        (0.13, 0.561, 0.075, 0.055, 0.068, 0.032),
        (-0.141, 0.341, 0.05, 0.048, 0.047, 0.025),
    ]:
        blood = np.maximum(blood, patch(*spot))
    spill = blood * (1 + 0.27 * cloud + 0.29 * detail)
    for cx, cy, cz, length, slope, width in [
        (-0.063, 1.417, 0.123, 0.226, 0.108, 0.006),
        (-0.044, 1.433, 0.135, 0.159, 0.13, 0.003),
        (0.155, 1.441, 0.059, 0.132, -0.22, 0.005),
        (-0.101, 1.255, 0.116, 0.17, 0.109, 0.004),
        (-0.068, 1.371, -0.124, 0.155, 0.09, 0.006),
        (0.111, 0.565, 0.058, 0.141, 0.16, 0.005),
    ]:
        t = (cy - y) / length
        line = bell((x - cx - slope * (cy - y) + cloud * 0.002 + grain * 0.0009) / width)
        spill += line * sat(t * 14) * sat((1 - t) * 4) * bell((z - cz) / 0.047) * (0.8 + 0.21 * detail)
    stain([100, 44, 26], sat((spill - 0.05) * 3.6) * 0.9)
    stain([52, 17, 17], sat((spill - 0.235) * 2.45))
    stain([105, 25, 17], sat((spill - 0.38) * 4) * sat(0.21 + 0.31 * grain))
    stain([66, 20, 14], sat((detail + 0.14 * cloud - 1.22) * 4) * sat(blood * 6))
    # Distressed openings. Loose threads follow the weft across the knee.
    rip = np.zeros_like(y)
    for cx, cy, cz, rx, ry, rz, tilt in [
        (-0.106, 1.266, 0.091, 0.052, 0.015, 0.047, 0.49),
        (-0.114, 1.233, 0.088, 0.042, 0.008, 0.05, 0.44),
        (0.179, 1.466, 0.017, 0.034, 0.027, 0.055, -0.29),
        (0.166, 1.423, 0.062, 0.029, 0.009, 0.043, -0.44),
        (-0.082, 1.389, -0.114, 0.044, 0.016, 0.038, -0.43),
        (-0.104, 1.354, -0.092, 0.028, 0.007, 0.034, -0.52),
        (0.125, 0.564, 0.083, 0.046, 0.018, 0.036, 0.12),
        (0.129, 0.537, 0.077, 0.034, 0.006, 0.043, -0.07),
    ]:
        r = bell((x - cx) / rx) * bell((y - cy - tilt * (x - cx)) / ry) * bell((z - cz) / rz)
        rip = np.maximum(rip, r)
    notch = shirt * (
        0.04 * bell((x + 0.086) / 0.024)
        + 0.073 * bell((x - 0.124) / 0.019)
        + 0.015 * bell((x - 0.013) / 0.009)
    )
    field = np.maximum(rip, shirt * sat((1.016 + notch - y) * 43)) * (1 + 0.26 * detail + 0.09 * cloud)
    rim = bell((field - 0.44) / 0.115)
    thread = pants * (np.cos((y - 0.045 * x) * 1550 + 0.4 * grain) > 0.92)
    stain([197, 173, 129], sat(rim * 0.62 + thread * sat(field * 2)))
    c += ((7 * broad + 6 * cloud + 4 * grain + 4 * fibre + 5 * speck) * (1 - 0.33 * boots))[:, None]
    alpha = np.where((field > 0.49) & ~thread, 0, 255)
    return np.column_stack([c, alpha])


def atlas(p, uv, f, kind):
    def tile(folder, suffix):
        src = SRC / "clothes" / folder / (folder + "_" + suffix + ".png")
        return Image.open(src).convert("RGB")

    denim = tile(SUIT, "diffuse").resize((SIZE, SIZE))
    denim.paste(tile(SHOES, "diffuse").resize((426, 426)), (1600, 1565))
    normals = np.array(tile(SUIT, "normal").resize((SIZE, SIZE)))
    normals[1540:, 1580:] = [128, 128, 255]
    ao = np.asarray(tile(SUIT, "ao").convert("L").resize((SIZE, SIZE)), float) / 255
    ao[1540:, 1580:] = 1
    grid = uv_samples(np.column_stack([p, kind]), uv, f, SIZE)
    inside = grid[:, :, 1] > 0
    coords = grid[inside]
    alb = np.asarray(denim)[inside]
    shade = ao[inside]
    art = print_art()
    rgba = np.zeros((SIZE, SIZE, 4), np.uint8)
    rgba[inside] = np.clip(
        np.concatenate(
            [
                wear(coords[i : i + 180000], art, alb[i : i + 180000], shade[i : i + 180000])
                for i in range(0, len(coords), 180000)
            ]
        ),
        0,
        255,
    )
    dist, indices = distance_transform_edt(~inside, return_indices=True)
    pad = (dist > 0) & (dist < 10)
    rgba[pad] = rgba[tuple(indices[:, pad])]
    return rgba, normals


def body_mask(body):
    # Keep skin behind the rips and around all openings. Preserve the full
    # triangle list in the same file for switching back to the body study.
    def array(index, dt):
        acc = j["accessors"][index]
        view = j["bufferViews"][acc["bufferView"]]
        return np.frombuffer(
            out, dt, count=view["byteLength"] // np.dtype(dt).itemsize, offset=view["byteOffset"]
        ).copy()

    p = array(body["attributes"]["POSITION"], "<f4").reshape(-1, 3)
    f = array(body["indices"], "<u2").reshape(-1, 3)
    x, y, z = p.T
    keep = ((y > 1.41) & (abs(x) < 0.121)) | (abs(x) > 0.274)
    keep |= (x > 0.077) & (x < 0.24) & (y > 1.385) & (z > -0.065)
    keep |= (x < -0.026) & (x > -0.15) & (y > 1.175) & (y < 1.323) & (z > -0.012)
    keep |= (x < -0.01) & (x > -0.166) & (y > 1.30) & (y < 1.447) & (z < -0.04)
    keep |= (y > 0.46) & (y < 0.67) & (x > 0) & (z > -0.023)
    keep &= y > 0.3
    upper = keep | (y > 1.078)
    body["extras"]["upperIndex"] = access(f[upper[f].any(1)].ravel(), "u2", "SCALAR")
    body["extras"]["fullIndex"] = body["indices"]
    body["indices"] = access(f[keep[f].any(1)].ravel(), "u2", "SCALAR")


def outfit(parts):
    p, idx, ws, uv, f, kind = transfer()
    tri = f[:, :, 0]
    original = p
    ease = np.where(kind == 2, 0.009, np.where((kind == 1) & (p[:, 1] > 1.02), 0.0045, 0.0))
    p = fit(original, tri, "Lean", ease, loose=0.105)
    n = normals_for(p, tri)
    changes = {}
    for build in BUILDS[1:]:
        altered = fit(physique(original, build), tri, build, ease, loose=0.105)
        if build == "Bloated":
            # Keep the belt under the stretched hem even through sharp bends.
            y = p[:, 1]
            tuck = (kind == 1) * sat((y - 0.976) * 12)
            altered[:, 0] *= 1 - 0.015 * tuck
            altered[:, 2] *= 1 - 0.025 * tuck
            altered[:, 1] -= 0.006 * tuck
            stretch = (kind == 2) * bell((y - 1.165) / 0.148) * sat((0.22 - abs(p[:, 0])) * 15)
            smooth = neighbors(tri, len(p))
            for _ in range(4):
                altered += 0.38 * stretch[:, None] * (smooth @ altered - altered)
        changes[build] = (altered - p, normals_for(altered, tri) - n)
    rgba, normal = atlas(original, uv, f, kind)
    name = "Trail crew"
    mat = material(name)
    mat.update(doubleSided=True, alphaMode="MASK", alphaCutoff=0.48, normalTexture=image("Twill", normal, 92))
    mat["pbrMetallicRoughness"].update(baseColorTexture=image("Trail crew", rgba, 94), roughnessFactor=0.89)
    garment = pack(name, p, idx, ws, n, uv, f, changes, [len(j["materials"]) - 1])
    garment["extras"]["topCount"] = int(np.sum((kind[tri] == 2).all(1)) * 3)
    assert (kind[tri[: garment["extras"]["topCount"] // 3]] == 2).all()
    garment["extras"]["pieces"] = ["Shirt", "Jeans", "Lace-ups"]
    parts.append(garment)
    body_mask(parts[0])

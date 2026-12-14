"""A common, independently selectable cotton layer over Hollow's actual skin.
Use that surface's triangles, skin weights and UV seams for every build.
"""

import numpy as np
from garment_fit import surface
from human_rig import bodyfaces, bodyuv, j
from infected import (
    BUILDS,
    TARGETS,
    bell,
    image,
    material,
    neighbors,
    normals_for,
    pack,
    sat,
    uv_samples,
)
from scipy.ndimage import distance_transform_edt, map_coordinates

TOPS = {"tank": "Ribbed tank", "ash": "Torn tank", "torn": "Ripped tee", "rust": "Faded tee"}


def cotton(build):
    p, n, _, _ = surface(build)
    neutral = surface("Lean")[0]
    x, y, z = neutral.T
    # Smooth the cloth's span across the sternum and ribs without flattening the back.
    adj = neighbors(bodyfaces[:, :, 0], len(p))
    relaxed = p
    for _ in range(4):
        relaxed = 0.54 * relaxed + 0.46 * (adj @ relaxed)
    crease = bell((y - 1.126) / 0.065) * np.sin(163 * y + 24 * x + 1.2 * np.sin(28 * x + 41 * z))
    clearance = (
        0.0065 + 0.0027 * crease + 0.0018 * np.sin(79 * x + 13 * z + 19 * y) * bell((y - 1.23) / 0.127)
    )
    clearance += 0.003 * sat((abs(x) - 0.135) * 10)
    clearance += np.clip(((relaxed - p) * n).sum(1) * 0.72, -0.002, 0.006)
    # Tuck the cotton edge into the waistband instead of leaving a flared tab.
    clearance *= sat((y - 1.068) * 33)
    return p + n * clearance[:, None]


def hem(coords, style):
    x, y, z = coords.T
    a = abs(x)
    front = sat((z + 0.025) * 19)
    if style in ("tank", "ash"):
        # Scoop the front, leave a higher racer back and broad bound straps.
        depth = 0.085 if style == "tank" else 0.102
        collar = 1.437 - depth * front + 0.157 * (a / 0.078) ** 2 - y
        arm = 0.119 + 0.077 * sat((1.435 - y) / 0.196) ** 1.4 - a
        if style == "ash":
            arm -= 0.012 * sat((x + 0.15) * 10)
    else:
        collar = 1.489 - 0.059 * front + 0.11 * (a / 0.08) ** 2 - y
        arm = 0.29 - a + 0.005 * np.cos(y * 72 - 16 * z)
        if style == "torn":
            arm -= 0.049 * sat(-x * 20) + 0.021 * np.sin(z * 96 + y * 75)
    waist = y - 1.076 + 0.004 * np.sin(x * 75 + z * 52)
    slope = (0.314 * a / (0.078**2)) if style in ("tank", "ash") else (0.22 * a / (0.08**2))
    return np.minimum(np.minimum(collar / np.sqrt(1 + slope * slope), arm), waist)


def cotton_maps(coords, style):
    x, y, z = coords.T
    rng = np.random.default_rng(375 + list(TOPS).index(style))
    texture = rng.standard_normal((73, 73, 73), dtype=np.float32)

    def noise(s):
        return 1.78 * map_coordinates(texture, coords.T / s, order=1, mode="grid-wrap")

    cloud, grain, fray = noise(0.035), noise(0.007), noise(0.002)
    fibre = rng.standard_normal(len(x), dtype=np.float32)
    edge = hem(coords, style)
    colors = {"tank": [185, 187, 174], "ash": [62, 69, 69], "torn": [82, 93, 61], "rust": [151, 60, 36]}
    pigment = np.tile(np.array(colors[style], np.float32), (len(x), 1))

    def stain(rgb, amount):
        pigment[:] += (np.array(rgb) - pigment) * sat(amount)[:, None]

    # Raised edge tape and the fine ribs at the neckline and armholes.
    rib = np.sin(x * 1160 + z * 530 + 0.24 * grain)
    stripe = sat((0.014 - edge) * 650)
    stain([33, 34, 27] if style != "tank" else [97, 107, 103], 0.77 * stripe)
    pigment += (stripe * (22 * bell((edge - 0.008) / 0.0011) + 12 * bell((edge - 0.002) / 0.001)))[:, None]
    wear = 0.09 + 0.08 * grain + 0.16 * cloud + 0.05 * fray + 0.42 * sat((1.185 - y) * 7)
    wear += 0.49 * bell((y - 1.337) / 0.055) * bell((abs(x) - 0.157) / 0.043)
    stain([59, 41, 27], wear)

    def spot(cx, cy, cz, rx, ry, rz):
        return bell((x - cx) / rx) * bell((y - cy) / ry) * bell((z - cz) / rz)

    spill = spot(-0.035, 1.427, 0.068, 0.064, 0.119, 0.09)
    spill += spot(0.089, 1.391, -0.093, 0.077, 0.071, 0.053)
    spill += spot(0.193, 1.454, 0.01, 0.070, 0.08, 0.08)
    holes = np.zeros_like(y)
    if style in ("torn", "ash"):
        # Bias the large openings toward the exposed flank. Smaller parallel
        # tears and a missing section of hem leave intermittent threads.
        side = -1 if style == "torn" else 1
        for cx, cy, rz, rx, ry, slope in [
            (0.081, 1.267, 0.081, 0.074, 0.036, -0.54),
            (0.114, 1.204, 0.059, 0.051, 0.009, -0.5),
            (0.055, 1.317, 0.10, 0.035, 0.006, -0.53),
            (-0.073, 1.392, 0.089, 0.05, 0.016, 0.47),
            (0.065, 1.315, -0.09, 0.088, 0.039, 0.58),
            (0.07, 1.255, -0.089, 0.086, 0.008, 0.46),
            (0.068, 1.061, 0.086, 0.059, 0.086, 0.2),
            (-0.084, 1.08, -0.07, 0.04, 0.074, -0.3),
        ]:
            u = side * x - cx
            holes = np.maximum(holes, bell(u / rx) * bell((y - cy - u * slope) / ry) * bell((z - rz) / 0.055))
        holes += 0.73 * bell((edge - 0.004) / 0.009) * sat(0.64 * cloud + 0.4 * grain + 0.11)
        spill += 0.92 * spot(side * 0.097, 1.269, 0.092, 0.081, 0.066, 0.077)
    if style == "rust":
        # Two faded athletic bars around the sleeves.
        stain(
            [193, 164, 108],
            sat((0.008 - abs(abs(x) - 0.259)) * 790) + sat((0.004 - abs(abs(x) - 0.241)) * 900),
        )
        spill += spot(0.069, 1.207, 0.071, 0.061, 0.086, 0.048)
    if style == "tank":
        spill += 0.52 * spot(-0.098, 1.247, 0.077, 0.051, 0.076, 0.041)
    spill *= 1 + 0.21 * cloud + 0.31 * grain + 0.12 * fray
    stain([93, 29, 17], sat(spill * 2.95 - 0.22))
    stain([47, 11, 12], sat(spill * 2.2 - 0.55))
    stain([82, 21, 14], sat(fray + 0.65 * grain - 1.52) * sat(spill * 6))
    holes *= 1 + 0.2 * grain + 0.15 * fray + 0.12 * fibre
    stain([183, 151, 110], 0.75 * bell((holes - 0.47) / 0.115))
    detail = rib * (10 if style in ("tank", "ash") else 1.2)
    detail += cloud * 6 + grain * 4 + fray * 4 + fibre * 5
    pigment += detail[:, None]
    opacity = (edge + 0.00065 * fray > 0) & (holes < 0.53)
    return np.column_stack([pigment, opacity * 255])


def build_tops():
    p, _, joints, weights = surface("Lean")
    x, y, _ = p.T
    valid = (abs(x) < 0.348) & (y > 1.003) & (y < 1.532)
    faces = bodyfaces[valid[bodyfaces[:, :, 0]].all(1)]
    faces = faces[(bodyuv[faces[:, :, 1], 0] < 0.7).all(1)]
    tri = faces[:, :, 0]
    uv = bodyuv * [1, -1] + [0, 1]
    # A dedicated atlas around the existing torso UV islands.
    lo = uv[faces[:, :, 1]].min((0, 1)) - 0.005
    size = np.ptp(uv[faces[:, :, 1]], axis=(0, 1)) + 0.01
    uv = (uv - lo) / size
    basis = cotton("Lean")
    normals = normals_for(basis, tri)
    changes = {}
    for build in BUILDS[1:]:
        fitted = cotton(build)
        changes[build] = (fitted - basis, normals_for(fitted, tri) - normals)
    grid = uv_samples(p, uv, faces, 1024)
    inside = grid[:, :, 1] > 0
    dist, index = distance_transform_edt(~inside, return_indices=True)
    pad = (dist > 0) & (dist <= 9)
    table = {}
    for style, label in TOPS.items():
        table[style] = len(j["materials"])
        rgba = np.zeros((1024, 1024, 4), np.uint8)
        rgba[inside] = np.uint8(cotton_maps(grid[inside], style).clip(0, 255))
        rgba[pad] = rgba[tuple(index[:, pad])]
        mat = material(label)
        mat.update(doubleSided=True, alphaMode="MASK", alphaCutoff=0.48)
        mat["pbrMetallicRoughness"].update(baseColorTexture=image(label, rgba, 92), roughnessFactor=0.92)
    primitive = pack("Cotton", basis, joints, weights, normals, uv, faces, changes, [0])
    primitive["extras"].update(tops=table)
    j["meshes"] = [
        {
            "name": "Cotton",
            "primitives": [primitive],
            "weights": [0] * len(TARGETS),
            "extras": {"targetNames": TARGETS},
        }
    ]
    next(node for node in j["nodes"] if "mesh" in node)["name"] = "Cotton"

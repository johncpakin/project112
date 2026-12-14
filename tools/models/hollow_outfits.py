"""Separate garment GLBs for Hollow. One atlas, one primitive and the same
joint order and shape keys as the base. Run with optional outfit IDs."""

import copy
import json
import struct
import sys

import numpy as np
from garment_fit import fit
from hollow_runtime import pack_runtime
from human_rig import ROOT, SRC, access, bones, j, layer, out, posed, save_glb
from infected import (
    BUILDS,
    TARGETS,
    bell,
    image,
    material,
    neighbors,
    normals_for,
    pack,
    physique,
    sat,
    sculpt,
    uv_samples,
)
from PIL import Image
from scipy.ndimage import distance_transform_edt, map_coordinates
from scipy.sparse.csgraph import connected_components
from scipy.spatial import cKDTree

DEST = ROOT / "public/models/characters/outfits"
LOOKS = {
    "patrol": ("Woodland Patrol", "male_casualsuit05", "shoes03", "Field helmet"),
    "medic": ("Desert Medic", "male_casualsuit06", "shoes03", "Beret"),
    "logger": ("Logger", "male_casualsuit03", "shoes02", "Watch cap"),
    "backwoods": ("Backwoods", "male_worksuit01", "shoes02", "Trucker cap"),
    "road": ("Road Crew", "male_worksuit01", "shoes03", "Hard hat"),
    "ranger": ("Park Ranger", "male_casualsuit03", "shoes03", "Campaign hat"),
    "sunday": ("Sunday Best", "male_elegantsuit01", "shoes04", None),
}
CLOTH, TILE = 1024, 384
SIZE = np.array([CLOTH + TILE, CLOTH])
# Alpha cutouts expose only areas of the skin retained by the base mask.
STAINS = {
    "patrol": [(0.147, 1.439, 0.057), (0.098, 1.248, 0.121), (-0.116, 0.59, 0.079)],
    "medic": [(-0.16, 1.46, 0.043), (-0.128, 1.356, 0.09), (0.08, 1.194, 0.118), (0.135, 0.57, 0.081)],
    "logger": [(-0.142, 1.302, 0.073), (-0.103, 1.243, 0.114), (0.089, 1.385, 0.111), (0.128, 0.55, 0.076)],
    "backwoods": [(0.18, 1.455, 0.022), (0.122, 1.382, 0.096), (-0.08, 1.071, 0.131), (0.14, 0.57, 0.08)],
    "road": [(-0.122, 1.408, 0.081), (0.091, 1.316, 0.12), (-0.121, 0.4, 0.057)],
    "ranger": [(0.138, 1.432, 0.076), (0.109, 1.311, 0.096), (-0.115, 1.13, 0.114)],
    "sunday": [(-0.033, 1.402, 0.103), (-0.12, 1.228, 0.111), (0.131, 0.553, 0.082)],
}


def layers(name):
    (v, uv, f, w), _ = layer("clothes/" + name)
    p, idx, ws = posed(v, w)
    _, part = connected_components(neighbors(f[:, :, 0], len(p)), directed=False)
    return p, idx, ws, uv * [1, -1] + [0, 1], f, part


def fabric(coords, rgb, ao, key, shoe):
    x, y, z, part = coords.T
    a = abs(x)
    part = np.rint(part)
    rng = np.random.default_rng(298 + list(LOOKS).index(key))
    vol = rng.standard_normal((91, 91, 91), dtype=np.float32)

    def noise(s):
        return map_coordinates(vol, coords[:, :3].T / s, order=1, mode="grid-wrap") * 1.76

    broad, cloud, grain, fuzz = [noise(scale) for scale in [0.09, 0.026, 0.006, 0.0022]]
    speck = rng.standard_normal(len(y), dtype=np.float32)
    c = rgb.astype(np.float32)
    lum = c.mean(1)
    alpha = np.ones_like(y)
    front = sat((z - 0.022) * 22)

    def dye(col, mask):
        c[:] += sat(mask)[:, None] * (col - c)

    def spot(cx, cy, cz, rx, ry, rz):
        return bell((x - cx) / rx) * bell((y - cy) / ry) * bell((z - cz) / rz)

    def box(x0, y0, w, h):
        return sat((w / 2 - abs(x - x0)) * 950) * sat((h / 2 - abs(y - y0)) * 950) * front

    if shoe:
        c *= {
            "patrol": [0.85, 0.86, 0.76],
            "medic": [2.32, 1.85, 1.29],
            "ranger": [1.45, 1.12, 0.89],
            "road": [1.62, 1.12, 0.71],
            "backwoods": [0.78, 0.63, 0.47],
            "logger": [1.04, 0.77, 0.5],
            "sunday": [0.85, 0.79, 0.74],
        }[key]
        dye([54, 46, 35], sat((y - 0.112) * 60) * 0.73)
        dye([26, 25, 23], sat((0.029 + 0.018 * sat((0.055 - z) * 9) - y) * 500))
    elif key in ("backwoods", "road"):
        bib = part == 2
        if key == "backwoods":
            c[bib] = lum[bib, None] * [0.36, 0.484, 0.63] + [4, 7, 10]
            c[~bib] = [172, 165, 143]
            dye([91, 79, 57], (~bib) * sat((a - 0.313) * 105))
            dye([184, 122, 58], box(-0.043, 1.25, 0.038, 0.018) * bib)
        else:
            c[bib] = lum[bib, None] * [1.18, 0.41, 0.096] + [22, 4, 3]
            c[~bib] = [34, 48, 58]
            # Reflective tapes around calves, cuffs, and the chest.
            stripe = np.minimum(abs(y - 0.31), abs(y - 0.389))
            stripe = np.minimum(stripe, abs(y - 1.157))
            stripe = np.minimum(stripe, abs(y - 1.27))
            tape = np.where(bib, stripe, abs(a - 0.292))
            dye([235, 202, 62], sat((0.031 - tape) * 800))
            dye([196, 209, 195], sat((0.017 - tape) * 800))
        dye([142, 105, 63], part > 2)
    elif key == "sunday":
        light = lum > 106
        tie = (rgb[:, 2].astype(float) - rgb[:, 0] > 9) & (a < 0.057) & (y > 1.15)
        c[:] = lum[:, None] * [0.72, 0.78, 0.88] + [6, 7, 10]
        dye([188, 175, 145], light)
        dye([98, 21, 21], tie)
        dye([88, 85, 80], (~light) * (0.23 * sat((np.cos(x * 696 + cloud * 0.6) - 0.81) * 6)))
        dye([186, 165, 141], box(0.088, 1.38, 0.051, 0.008))
    else:
        pants = part == (3 if key == "patrol" else 1)
        top = ~pants
        if key in ("patrol", "medic"):
            tones = (
                [[62, 72, 43], [118, 109, 67], [88, 68, 44], [34, 40, 30]]
                if key == "patrol"
                else [[166, 147, 103], [199, 179, 136], [135, 104, 69], [88, 71, 57]]
            )
            # Islands of different lengths and values create a woodland / dryland print.
            pattern = (
                map_coordinates(vol, np.stack([x / 0.064, y / 0.031, z / 0.047]), order=1, mode="grid-wrap")
                * 1.78
            )
            patches = pattern + 0.4 * cloud + 0.16 * grain
            c[:] = tones[0]
            dye(tones[1], sat((patches - 0.31) * 15))
            dye(tones[2], sat((-patches - 0.57) * 18))
            dye(tones[3], sat((-patches + 0.22 * cloud - 1.29) * 18))
            if key == "patrol":
                dye([48, 52, 36], (part == 0) | (part == 2))
                dye([35, 36, 23], sat((a - 0.657) * 95))
            else:
                c[top] = [146, 126, 89]
                dye([95, 73, 49], top * sat((a - 0.292) * 100))
                dye([94, 34, 30], top * sat((0.038 - abs(a - 0.247)) * 300))
                dye([216, 204, 164], top * sat((0.009 - abs(a - 0.247)) * 500))
            dye([44, 39, 33], pants * sat((0.213 - y) * 24))
            dye([56, 55, 46], pants * bell((y - 0.547) / 0.079) * bell((a - 0.125) / 0.062) * front * 0.83)
        elif key == "logger":
            c[pants] = lum[pants, None] * [0.39, 0.46, 0.52] + [9, 15, 19]

            # Buffalo check. Rotate the weave around the sleeves.
            def check(q):
                return 0.5 + 0.5 * np.tanh(11 * np.cos(q * 68))

            h = check(y + cloud * 0.0016)
            v = check(np.where(a > 0.192, z, x) + grain * 0.00048)
            c[top] = [160, 37, 27]
            dye([29, 23, 24], top * (0.57 * h + 0.52 * v))
            dye(
                [216, 153, 96],
                top * 0.31 * (sat((np.cos(y * 136) - 0.987) * 100) + sat((np.cos(x * 136) - 0.981) * 86)),
            )
            dye([56, 32, 26], top * sat((a - 0.654) * 125))
        else:
            c[pants] = lum[pants, None] * [0.26, 0.34, 0.23] + [13, 23, 12]
            c[top] = [153, 138, 98]
            dye([55, 66, 41], top * sat((a - 0.655) * 140))
            dye([70, 72, 39], top * sat((0.025 - abs(a - 0.171)) * 500) * sat((y - 1.468) * 57))
            dye([199, 176, 95], sat((0.002 - abs(a - 0.129)) * 540) * pants * sat((-z + 0.018) * 11))
        if key in ("logger", "ranger", "patrol"):
            # Button placket, seams, breast pockets, flaps and brass snaps.
            panel = top * sat((0.172 - a) * 70) * front
            for u in (-0.077, 0.077):
                pocket = box(u, 1.326, 0.083, 0.092)
                dye([27, 23, 18], pocket * 0.44)
                dye([111, 71, 48] if key == "logger" else [155, 139, 92], box(u, 1.324, 0.076, 0.081) * 0.37)
                dye([32, 27, 22], box(u, 1.35, 0.084, 0.006) * 0.78)
                dye([184, 165, 117], box(u, 1.366, 0.08, 0.022) * 0.34)
                dye([216, 195, 147], bell((x - u) / 0.004) * bell((y - 1.358) / 0.004) * front)
            dye([21, 20, 16], panel * sat((0.011 - abs(x)) * 800) * 0.71)
            dye([172, 141, 98], panel * sat((0.0015 - abs(x - 0.008)) * 700))
            dye([189, 171, 133], panel * bell(x / 0.004) * sat((np.cos((y - 1.356) * 99) - 0.898) * 11))
        if key == "ranger":
            dye([37, 49, 36], box(-0.08, 1.394, 0.066, 0.019))
            dye([222, 197, 141], box(-0.08, 1.394, 0.047, 0.004))
            badge = (
                front
                * sat((0.019 - abs(x - 0.079)) * 380)
                * sat((0.023 - abs(y - 1.399) - abs(x - 0.079) * 0.36) * 390)
            )
            dye([77, 60, 33], badge)
            dye(
                [216, 169, 75],
                badge
                * sat((0.017 - abs(x - 0.079)) * 640)
                * sat((0.021 - abs(y - 1.399) - abs(x - 0.079) * 0.36) * 490),
            )
        c[:] *= (0.78 + 0.22 * sat(lum / 158))[:, None]
    c[:] *= (0.39 + 0.61 * ao)[:, None]
    dirt = sat(
        0.15
        + 0.133 * broad
        + 0.103 * cloud
        + 0.05 * grain
        + 0.46 * sat((0.4 - y) * 3)
        + 0.24 * bell((y - 0.561) / 0.065)
    )
    dye([57, 40, 25], dirt * (0.55 if shoe else 0.85))
    damage = np.zeros_like(y)
    if not shoe:
        # Each look has distinct wear, with trails starting at jaw and shoulder.
        for cx, cy, cz in [(-0.038, 1.5, 0.047), (0.055, 1.402, -0.106), *STAINS[key]]:
            splash = spot(cx, cy, cz, 0.062, 0.073, 0.062)
            stream = spot(cx - 0.018, cy - 0.116, cz, 0.007, 0.122, 0.047)
            damage = np.maximum(
                damage, splash * (1 + 0.26 * cloud + 0.28 * grain) + stream * (0.55 + 0.22 * fuzz)
            )
        if key == "sunday":
            damage *= 1 - 0.83 * spot(0, 1.389, 0.11, 0.052, 0.104, 0.083)
        if key == "ranger":
            damage *= 1 - 0.95 * spot(0.079, 1.399, 0.094, 0.036, 0.041, 0.084)
        dye([94, 36, 21], sat((damage - 0.051) * 3))
        dye([49, 12, 12], sat((damage - 0.22) * 2.58))
        dye([120, 29, 18], sat((damage - 0.52) * 3) * sat(0.25 + 0.36 * fuzz))
        dye([59, 11, 9], sat((grain + 0.45 * fuzz - 1.68) * 3) * sat(damage * 11))
        tear = np.zeros_like(y)
        for cx, cy, cz in STAINS[key]:
            if (cx > 0 and cy > 1.41) or (cx < 0 and 1.21 < cy < 1.29) or (cx > 0 and abs(cy - 0.56) < 0.025):
                tear = np.maximum(tear, spot(cx, cy + 0.22 * (x - cx), cz, 0.036, 0.012, 0.042))
        tear *= 1 + 0.32 * fuzz + 0.1 * grain
        dye([192, 154, 101], bell((tear - 0.49) / 0.13) * 0.8)
        alpha[tear > 0.52] = 0
    c += (6 * broad + 4 * cloud + 4 * grain + 6 * speck + 3 * fuzz)[:, None]
    return np.column_stack([c, alpha * 255])


def surface(key, name, p, uv, f, part, shoe=False):
    size = TILE if shoe else CLOTH
    src = SRC / "clothes" / name

    def read(channel, mode, fill):
        path = src / (name + "_" + channel + ".png")
        im = Image.open(path).convert(mode) if path.exists() else Image.new(mode, (size, size), fill)
        return np.asarray(im.resize((size, size)))

    col = read("diffuse", "RGB", 0)
    ao = read("ao", "L", 255) / 255
    normals = read("normal", "RGB", (128, 128, 255))
    grid = uv_samples(np.column_stack([p, part]), uv, f, size)
    mask = grid[:, :, 1] > 0
    painted = np.zeros((size, size, 4), np.uint8)
    painted[mask] = np.clip(fabric(grid[mask], col[mask], ao[mask], key, shoe), 0, 255)
    dist, idx = distance_transform_edt(~mask, return_indices=True)
    pad = (dist > 0) & (dist < 8)
    painted[pad] = painted[tuple(idx[:, pad])]
    painted[dist >= 8, 3] = 255
    return painted, normals


class Trim:
    """Surfaces of revolution, curved bills and stitched pockets on one atlas."""

    def __init__(self, key):
        self.key = key
        self.points, self.uv, self.faces = [], [], []
        self.palette = [
            (38, 33, 28),
            (89, 70, 45),
            (56, 63, 42),
            (151, 132, 86),
            (202, 156, 67),
            (33, 36, 30),
            (187, 112, 21),
            (133, 42, 28),
            (215, 205, 172),
            (62, 74, 65),
        ]
        self.headwear()
        self.head_count = len(self.points)
        if key in ("medic", "patrol"):
            self.kit()

    def grid(self, rows, paint=None):
        offset = len(self.points)
        w = len(rows[0])
        for level, row in enumerate(rows):
            for i, v in enumerate(row):
                u, t = i / (w - 1), level / (len(rows) - 1)
                self.points.append(v)
                if paint is None:
                    self.uv.append([CLOTH + 6 + u * (TILE - 12), 8 + 365 * (1 - t)])
                else:
                    self.uv.append([CLOTH + 9 + u * (TILE - 18), 389 + paint * 24 + t * 15])
                if i and level:
                    k = offset + level * w + i
                    self.faces.extend([[k - w - 1, k - w, k], [k - w - 1, k, k - 1]])

    def crown(self, profile, color=None, tilt=0.0, slope=0.0):
        theta = np.linspace(-np.pi, np.pi, 41)
        c, s = np.cos(theta), np.sin(theta)
        rows = []
        for radius, y in profile:
            x = 0.082 * s * radius
            z = 0.039 + 0.109 * c * radius
            h = y + tilt * x + slope * (z - 0.039)
            if self.key == "medic":
                x = x - 0.024 * sat((y - 1.679) * 14)
                h = h + 0.11 * x
            if self.key == "road":
                h = h + 0.008 * bell(x / 0.015) * sat((y - 1.71) * 40)
            rows.append(np.column_stack([x, h, z]))
        self.grid(rows, color)

    def bill(self, paint, length, wide=0.078):
        rows = []
        for t in [0, 0.03, 0.45, 0.94, 1]:
            s = np.linspace(-1, 1, 25)
            x = wide * s * (1 + 0.04 * t)
            z = 0.044 + 0.106 * np.sqrt(1 - 0.84 * s * s) + length * t * (1 - 0.24 * s**4)
            y = 1.679 - 0.017 * s * s - 0.015 * t
            rows.append(np.column_stack([x, y, z]))
        self.grid(rows[::-1], paint)

    def headwear(self):
        key = self.key
        if key == "logger":
            self.crown(
                [
                    (1.05, 1.65),
                    (1.09, 1.657),
                    (1.08, 1.674),
                    (1.06, 1.684),
                    (1.02, 1.69),
                    (0.99, 1.718),
                    (0.88, 1.742),
                    (0.66, 1.757),
                    (0.36, 1.764),
                    (0.01, 1.766),
                ],
                tilt=0.065,
                slope=0.121,
            )
        elif key == "patrol":
            self.crown(
                [
                    (1.12, 1.641),
                    (1.16, 1.644),
                    (1.15, 1.664),
                    (1.10, 1.69),
                    (1.06, 1.71),
                    (0.93, 1.731),
                    (0.72, 1.751),
                    (0.46, 1.761),
                    (0.01, 1.765),
                ],
                slope=0.188,
            )
            self.crown([(1.13, 1.637), (1.18, 1.639), (1.18, 1.646), (1.157, 1.648)], 0, slope=0.188)
            self.crown([(1.16, 1.665), (1.14, 1.68), (1.117, 1.683)], 2, slope=0.188)
        elif key == "ranger":
            self.crown(
                [
                    (1.03, 1.669),
                    (1.02, 1.694),
                    (0.937, 1.736),
                    (0.801, 1.751),
                    (0.69, 1.766),
                    (0.5, 1.764),
                    (0.01, 1.758),
                ],
                slope=0.032,
            )
            self.crown([(1.047, 1.677), (1.033, 1.701)], 0, slope=0.032)
            self.crown(
                [(1.55, 1.655), (1.61, 1.658), (1.6, 1.664), (1.06, 1.678), (0.945, 1.677)], 2, slope=-0.06
            )
        elif key == "medic":
            self.crown(
                [
                    (1.013, 1.66),
                    (1.05, 1.675),
                    (1.11, 1.681),
                    (1.177, 1.707),
                    (1.108, 1.731),
                    (0.86, 1.748),
                    (0.46, 1.757),
                    (0.01, 1.76),
                ],
                slope=0.065,
            )
            self.crown([(1.03, 1.659), (1.065, 1.661), (1.063, 1.673)], 0, slope=0.065)
        elif key == "backwoods":
            self.crown(
                [
                    (1.01, 1.66),
                    (1.029, 1.68),
                    (1.011, 1.711),
                    (0.916, 1.741),
                    (0.7, 1.752),
                    (0.35, 1.757),
                    (0.01, 1.755),
                ],
                slope=0.077,
            )
            self.bill(7, 0.065)
            self.crown([(0.08, 1.754), (0.083, 1.759), (0.01, 1.762)], 7)
        elif key == "road":
            self.crown(
                [
                    (1.04, 1.665),
                    (1.115, 1.669),
                    (1.12, 1.688),
                    (1.02, 1.718),
                    (0.866, 1.746),
                    (0.61, 1.76),
                    (0.25, 1.767),
                    (0.01, 1.768),
                ],
                slope=0.046,
            )
            self.crown([(1.14, 1.665), (1.19, 1.667), (1.18, 1.672), (1.06, 1.676)], 6, slope=0.046)
            self.bill(6, 0.047, 0.086)

    def pocket(self, x, y, z, w, h, depth, paint):
        rows = []
        for dy, scale in [(-0.5, 0.83), (-0.445, 0.997), (0, 1), (0.423, 1), (0.5, 0.86)]:
            ring = []
            for a, b in [
                (-0.43, 0.5),
                (0, 0.5),
                (0.43, 0.5),
                (0.5, 0.32),
                (0.5, -0.32),
                (0.43, -0.5),
                (-0.43, -0.5),
                (-0.5, -0.32),
                (-0.5, 0.32),
                (-0.43, 0.5),
            ]:
                ring.append(
                    [
                        x + a * w * scale,
                        y + h * dy,
                        z + b * depth * scale - 1.88 * (x + a * w) ** 2 + (0.002 if z > 0 else 0.05),
                    ]
                )
            rows.append(ring)
        self.grid(rows, paint)
        for k in [0, -1]:
            center = np.mean(rows[k][:-1], 0)
            first = len(self.points)
            self.points.extend([*rows[k][:-1], center])
            self.uv.extend([[CLOTH + 21 + i * 29, 390 + paint * 24] for i in range(len(rows[k]) - 1)])
            self.uv.append([CLOTH + 141, 401 + paint * 24])
            for i in range(len(rows[k]) - 1):
                face = [first + i, first + (i + 1) % (len(rows[k]) - 1), len(self.points) - 1]
                self.faces.append(face if k == -1 else face[::-1])

    def kit(self):
        medic = self.key == "medic"
        strap = 1 if medic else 5
        for s in [-1, 1]:
            path = [
                (1.312, 0.151),
                (1.37, 0.142),
                (1.405, 0.118),
                (1.448, 0.089),
                (1.477, 0.057),
                (1.511, 0.021),
                (1.527, -0.018),
                (1.515, -0.071),
                (1.483, -0.121),
                (1.42, -0.153),
                (1.313, -0.14),
                (1.217, -0.114),
            ]
            for edge, paint, radius in [(0, strap, 0.021), (-0.017, 3, 0.001), (0.017, 3, 0.001)]:
                rows = []
                for yy, zz in path:
                    row = []
                    for u in [-1, 0, 1]:
                        xx = s * (0.088 + u * radius + edge)
                        depth = zz - 1.26 * (xx**2 - 0.088**2) * np.sign(zz)
                        if edge:
                            depth += 0.001 * np.sign(zz)
                        row.append([xx, yy, depth])
                    rows.append(row)
                self.grid(rows, paint)
            self.pocket(s * 0.089, 1.396, 0.124, 0.047, 0.027, 0.015, 3 if medic else 2)
        # Wrap the sides into the front and back panels.
        angle = np.linspace(-np.pi, np.pi, 49)
        for center, half, colour in [(1.257, 0.046, strap), (1.286, 0.008, 2), (1.231, 0.008, 2)]:
            rows = []
            for h in [center - half, center, center + half]:
                radius = 0.159 if colour == strap else 0.161
                rows.append(
                    np.column_stack(
                        [radius * np.sin(angle), np.full_like(angle, h), 0.011 + 0.132 * np.cos(angle)]
                    )
                )
            self.grid(rows, colour)
        # A compact pack behind the shoulder straps.
        self.pocket(0, 1.31, -0.18, 0.224, 0.248, 0.086, strap)
        self.pocket(0, 1.301, -0.23, 0.194, 0.157, 0.045, 2 if medic else 1)
        self.pocket(0, 1.358, -0.258, 0.202, 0.046, 0.012, strap)
        for dx in [-0.055, 0.055]:
            self.pocket(dx, 1.304, -0.27, 0.018, 0.152, 0.009, 0)
        self.pocket(0, 1.301, -0.274, 0.068, 0.018, 0.008, 3 if not medic else 8)
        if medic:
            self.pocket(0, 1.301, -0.274, 0.018, 0.068, 0.008, 8)
        self.pocket(0, 1.262, 0.151, 0.275, 0.19, 0.045, 1 if medic else 2)
        for i in range(4):
            self.pocket(0, 1.233 + i * 0.029, 0.177, 0.246, 0.018, 0.009, strap)
        if medic:
            self.pocket(0, 1.24, 0.193, 0.15, 0.124, 0.05, 9)
            self.pocket(0, 1.28, 0.217, 0.154, 0.048, 0.012, 2)
            self.pocket(0, 1.239, 0.226, 0.068, 0.066, 0.007, 7)
            self.pocket(0, 1.239, 0.232, 0.017, 0.052, 0.006, 8)
            self.pocket(0, 1.239, 0.232, 0.052, 0.017, 0.006, 8)
        else:
            for x in [-0.096, -0.031, 0.034, 0.099]:
                self.pocket(x, 1.217, 0.196, 0.06, 0.113, 0.041, 2)
                self.pocket(x, 1.254, 0.217, 0.059, 0.043, 0.011, 1)
                self.pocket(x, 1.235, 0.224, 0.018, 0.048, 0.008, 5)

    def texture(self):
        y, x = np.indices((640, TILE))
        rng = np.random.default_rng(835)
        d = rng.normal(0, 6, x.shape)

        def noise(n):
            return map_coordinates(rng.normal(size=(88, 88)), [y / n, x / n], order=1, mode="wrap")

        key = self.key
        shade = np.full((*x.shape, 3), [71.0, 74.0, 54.0])
        if key == "patrol":
            field = noise(21) + 0.45 * noise(9) + 0.16 * noise(4)
            shade[field < -0.28] = [43, 47, 30]
            shade[field > 0.52] = [117, 109, 67]
            shade[field > 0.94] = [71, 50, 31]
        elif key == "logger":
            shade[:] = [181, 81, 23]
            d += 15 * np.sin(x * 1.84) + 9 * np.sin(x * 0.84)
            shade[y > 262] *= 0.72
            shade[abs(y - 271) < 4] *= 0.48
            shade[(abs(x - 206) < 11) & (abs(y - 313) < 26)] = [56, 36, 24]
        elif key == "medic":
            shade[:] = [127, 24, 33]
            emblem = (abs(x - 195) < 8) & (abs(y - 163) < 31)
            shade[emblem] = [186, 148, 77]
        elif key == "backwoods":
            shade[:] = [127, 36, 21]
            shade[np.abs(x - 192) < 62] = [184, 171, 136]
            d += np.where(abs(x - 192) > 62, 11 * np.sin(x * 1.64) * np.sin(y * 0.89), 0)
            cx = x - 192
            shade[(abs(cx) < 14) & (abs(y - 235) < 48)] = [99, 37, 23]
            shade[(abs(cx) < 11) & (abs(y - 235) < 40)] = [184, 171, 136]
            for t in range(3):
                h = y - 202 - 16 * t
                shade[(h > 0) & (h < 26) & (abs(cx) < h * 0.31)] = [54, 61, 43]
        elif key == "road":
            shade[:] = [224, 143, 25]
            shade[(abs(x - 192) < 13) & (abs(y - 192) < 45)] = [236, 212, 141]
            shade[(abs(x - 192) < 10) & (abs(y - 192) < 33)] = [56, 47, 36]
            shade[(abs(x - 192) < 3) & (abs(y - 192) < 26)] = [230, 164, 33]
        elif key == "ranger":
            shade[:] = [106, 98, 66]
            badge = (abs(x - 192) < 10) & (abs(y - 239) + abs(x - 192) * 2.3 < 42)
            shade[badge] = [207, 154, 59]
        d += 6 * noise(16) + 6 * noise(4)
        # Fade any mismatch in pattern and light into a back seam.
        seam = abs(x - TILE / 2) > (TILE / 2 - 10)
        shade[seam] *= 0.68
        for n, col in enumerate(self.palette):
            off = 386 + 24 * n
            shade[off : off + 24] = col
            if n in [0, 1, 2, 5, 9]:
                shade[off + 5 : off + 6, ::2] += 29
                shade[off + 17 : off + 18, ::2] += 29
            d[off : off + 24] += np.linspace(-16, 11, 24)[:, None]
        return np.uint8(np.clip(shade + d[:, :, None], 0, 255))

    def mesh(self, body, idx, ws):
        p = np.asarray(self.points)
        faces = np.repeat(np.asarray(self.faces)[:, :, None], 2, axis=2)
        joints = np.zeros((len(p), 4), int)
        weight = np.zeros((len(p), 4))
        joints[:, 0] = bones.index("Head")
        weight[:, 0] = 1
        start = self.head_count
        if start < len(p):
            # Transfer from the fitted shirt surface, interpolating across
            # several nearby vertices to avoid jumping between spine joints.
            dist, ix = cKDTree(body).query(p[start:], k=12)
            blend = 1 / (dist + 0.01) ** 3
            total = np.zeros((len(ix), len(bones)))
            for k in range(4):
                np.add.at(total, (np.arange(len(ix))[:, None], idx[ix, k]), blend * ws[ix, k])
            js = np.argsort(-total, axis=1)[:, :4]
            weights = np.take_along_axis(total, js, axis=1)
            weight[start:] = weights / weights.sum(1, keepdims=True)
            joints[start:] = js
        return p, joints, weight, np.asarray(self.uv), faces


def long_sleeves():
    # Store a second body triangle list, matched to the existing UV-split body.
    # Long sleeves meet at the wrist. Leave hands, collar and tear patches in place.
    file = (DEST.parent / "hollow.glb").read_bytes()
    end = 20 + struct.unpack_from("<I", file, 12)[0]
    src = json.loads(file[20:end])
    skin = src["meshes"][0]["primitives"][0]

    def data(i, dt):
        view = src["bufferViews"][src["accessors"][i]["bufferView"]]
        return np.frombuffer(
            file, dt, offset=end + 8 + view["byteOffset"], count=view["byteLength"] // np.dtype(dt).itemsize
        )

    p = data(skin["attributes"]["POSITION"], "<f4").reshape(-1, 3)
    tri = data(skin["indices"], "<u2").reshape(-1, 3)
    x = np.abs(p[tri, 0]).mean(1)
    return access(tri[(x < 0.256) | (x > 0.635)].ravel(), "u2", "SCALAR")


def build(key):
    name, suit, shoe, hat = LOOKS[key]
    p, idx, w, uv, f, part = layers(suit)
    boot, bidx, bw, buv, bf, bpart = layers(shoe)
    boot[:, 1] -= boot[:, 1].min()
    x, y, z = p.T.copy()
    if key in ("road", "backwoods"):
        pants = part == 2
        shirt = part == 0
    elif key == "sunday":
        pants = part == 0
        shirt = ~pants
    else:
        pants = part == (3 if key == "patrol" else 1)
        shirt = ~pants
    # Extend clearance at the shoulder blades and arm openings.
    p[:, 2] += shirt * (0.004 * sat(z * 18) - 0.004 * sat(-z * 19))

    if key in ("road", "backwoods"):
        p[:, 2] += (~shirt) * sat((y - 1.08) * 10) * (0.021 * sat(z * 18) - 0.02 * sat(-z * 19))
        p[:, 0] += (~shirt) * sat((y - 1.08) * 10) * np.sign(x) * 0.009
    if key in ("medic", "patrol"):
        p[:, 0] += np.sign(x) * pants * bell((y - 0.747) / 0.15) * 0.009
        p[:, 2] += pants * bell((y - 0.79) / 0.14) * np.sign(z) * 0.012
    p[:, 1] += pants * sat((0.237 - y) * 9) * (0.065 if key in ("road", "backwoods") else 0.027)
    fold = (
        pants
        * (0.009 * bell((y - 0.192) / 0.076) + 0.006 * bell((y - 0.55) / 0.061))
        * np.sin(y * 130 + 17 * x + 27 * z)
    )
    p[:, 2] += fold * np.sign(z)
    p[:, 0] += fold * np.sign(x - np.sign(x) * (0.17 - 0.07 * y))
    if key in ("road", "backwoods"):
        # Smooth the bunched cuffs where they meet the work boots.
        hem = (pants * sat((0.27 - y) * 10))[:, None]
        adj = neighbors(f[:, :, 0], len(p))
        for _ in range(3):
            p += 0.45 * hem * (adj @ p - p)
    if key not in ("road", "backwoods"):
        tuck = pants * sat((y - 0.977) * 10)
        p[:, 0] *= 1 - 0.107 * tuck
        p[:, 2] -= 0.112 * (z - 0.016) * tuck
    # Ease the original strap arches down towards the shoulder seam.
    if key in ("backwoods", "road"):
        p[:, 1] -= (part == 2) * 0.012 * sat((y - 1.43) * 12)
    # Ties, lapels and button panels remain separate in the source UVs.
    cloth, normal = surface(key, suit, p, uv, f, part)
    shoes, sn = surface(key, shoe, boot, buv, bf, bpart, True)
    gear = Trim(key)
    atlas = np.zeros((CLOTH, CLOTH + TILE, 4), np.uint8)
    atlas[:, :CLOTH] = cloth
    atlas[-TILE:, CLOTH:] = shoes
    atlas[:-TILE, CLOTH:, :3] = gear.texture()
    atlas[:-TILE, CLOTH:, 3] = 255
    norm = np.full((*atlas.shape[:2], 3), [128, 128, 255], np.uint8)
    norm[:, :CLOTH] = normal
    norm[-TILE:, CLOTH:] = sn
    layers_to_pack = [(p, idx, w, uv * CLOTH, f), (boot, bidx, bw, buv * TILE + [CLOTH, CLOTH - TILE], bf)]
    if gear.points:
        layers_to_pack.append(gear.mesh(p, idx, w))
    faces = []
    iv = it = 0
    for v, _, _, tex, tri in layers_to_pack:
        faces.append(tri + [iv, it])
        iv += len(v)
        it += len(tex)
    points, joints, weights, tex = [np.vstack(group) for group in list(zip(*layers_to_pack))[:4]]
    weights = weights.clip(0, 1)
    weights /= weights.sum(1, keepdims=True)
    mesh = np.vstack(faces)
    tris = mesh[:, :, 0]
    ease = np.zeros(len(points))
    if key in ("road", "backwoods"):
        ease[: len(p)] = np.where(shirt, 0.007, 0.017 * sat((y - 1.044) * 12))
    else:
        ease[: len(p)] = (
            shirt * {"medic": 0.009, "logger": 0.012, "ranger": 0.011, "patrol": 0.018, "sunday": 0.015}[key]
        )
        if key == "patrol":
            ease[: len(p)][(part == 0) | (part == 2)] = 0.009
    original = points
    points = fit(original, tris, "Lean", ease, loose=0.15)
    n = normals_for(points, tris)
    changes = {}
    for style in BUILDS[1:]:
        shape = fit(physique(original, style), tris, style, ease, loose=0.15)
        if style == "Bloated":
            if key not in ("road", "backwoods"):
                tuck = pants * sat((y - 0.973) * 12)
                shape[: len(p), 0] *= 1 - 0.154 * tuck
                shape[: len(p), 2] *= 1 - 0.14 * tuck
                shape[: len(p), 1] -= 0.024 * tuck
            # The accessory is a rigid part of the head. Scale the entire
            # piece about the skull centre, including the lower band and bill.
            cap = slice(len(p) + len(boot), len(p) + len(boot) + gear.head_count)
            shape[cap] = (points[cap] - [0, 1.643, 0.039]) * [1.445, 1.345, 1.298] + [0, 1.65, 0.029]
        if key in ("patrol", "medic"):
            start = len(p) + len(boot) + gear.head_count
            _, gy, gz = points[start:].T
            if style == "Bloated":
                shape[start:, 2] += sat((gz - 0.09) * 18) * 0.021 * bell((gy - 1.235) / 0.12)
                shape[start:, 2] -= sat((-gz - 0.09) * 18) * 0.025
            if style == "Gaunt":
                shape[start:, 2] -= 0.006 * sat((gz - 0.10) * 24)
                shape[start:, 0] *= 0.975
        changes[style] = shape - points, normals_for(shape, tris) - n
    mat = material(name)
    normal_map = np.asarray(Image.fromarray(norm).resize((SIZE[0] // 2, SIZE[1] // 2)))
    mat.update(
        doubleSided=True,
        alphaMode="MASK",
        alphaCutoff=0.46,
        normalTexture=image(name + " cloth", normal_map, 90),
    )
    mat["pbrMetallicRoughness"].update(baseColorTexture=image(name, atlas, 91), roughnessFactor=0.89)
    primitive = pack(name, points, joints, weights, n, tex / SIZE, mesh, changes, [0])
    primitive["extras"].update(
        pieces=[suit, shoe] + ([hat] if hat else []),
        outfit=key,
        sleeves="short" if key in ("road", "medic", "backwoods") else "long",
    )
    if gear.head_count:
        start = (len(f) + len(bf)) * 3
        end = start + 3 * sum(max(t) < gear.head_count for t in gear.faces)
        primitive["extras"]["hatRange"] = [start, end]
    if key in ("backwoods", "road"):
        tee = part[f[:, 0, 0]] <= 1
        assert tee[: tee.sum()].all()
        primitive["extras"]["topCount"] = int(tee.sum()) * 3
    if primitive["extras"]["sleeves"] == "long":
        primitive["extras"]["coveredIndex"] = long_sleeves()
    j["meshes"] = [
        {
            "name": name,
            "primitives": [primitive],
            "weights": [0] * len(TARGETS),
            "extras": {"targetNames": TARGETS},
        }
    ]
    next(node for node in j["nodes"] if "mesh" in node)["name"] = name
    save_glb(DEST / (key + ".glb"))


if __name__ == "__main__":
    sculpt()
    DEST.mkdir(exist_ok=True)
    # Preserve the original skeleton and bind matrices, omit the body,
    # animation streams and textures already supplied by Hollow.
    bind = j["skins"][0]["inverseBindMatrices"]
    assert bind == 0 and j["accessors"][bind]["bufferView"] == 0
    j.pop("animations")
    j["accessors"] = j["accessors"][:1]
    j["bufferViews"] = j["bufferViews"][:1]
    j["extensionsRequired"] = j["extensionsUsed"] = ["EXT_texture_webp"]
    j["asset"]["generator"] = "zombieForest hollow_outfits.py"
    header = copy.deepcopy(j)
    prefix = bytes(out[: j["bufferViews"][0]["byteLength"]])
    for key in sys.argv[1:] or [*LOOKS, "tops"]:
        j.clear()
        j.update(copy.deepcopy(header))
        out[:] = prefix
        if key == "tops":
            from hollow_tops import build_tops

            build_tops()
            save_glb(DEST / "tops.glb")
        else:
            build(key)
        pack_runtime(DEST, key)

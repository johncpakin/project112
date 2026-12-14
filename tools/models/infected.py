"""Build a single intact infected body for visual and deformation review."""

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
    bones,
    j,
    joint,
    layer,
    morph,
    posed,
    push,
    save_glb,
    segment,
    transforms,
    weights,
)
from PIL import Image
from scipy.ndimage import distance_transform_edt, map_coordinates
from scipy.sparse import csr_matrix
from scipy.sparse.csgraph import connected_components


def sculpt():
    # Keep the full helper topology intact. The eyes, teeth and any subsequent
    # fitted pieces need to follow the exact same shape as the body.
    for name, amount in {
        "caucasian-male-young": 0.38,
        "caucasian-male-old": 0.62,
        "universal-male-old-averagemuscle-minweight": 0.68,
        "universal-male-young-maxmuscle-minweight": 0.49,
        "forehead-temple-decr": 0.65,
        "stomach-tone-incr": 0.3,
        "l-cheek-bones-incr": 0.76,
        "r-cheek-bones-incr": 0.83,
        "l-cheek-volume-decr": 1,
        "r-cheek-volume-decr": 1,
        "mouth-open": 0.53,
        "mouth-upward-retraction": 0.66,
        "mouth-depression-retraction": 0.65,
        "eyebrows-left-down": 0.95,
        "eyebrows-right-down": 0.92,
        "eye-left-opened-up": 0.46,
        "nose-right-elevation": 0.65,
        "neck-platysma": 1,
    }.items():
        morph(name, amount)
    bind_pose()
    # Transfer individual phalanges instead of treating each hand as a mitten.
    for side, tag in [("Left", ".L"), ("Right", ".R")]:
        palm = side + "Hand"
        for i, finger in enumerate(["Thumb", "Index", "Middle", "Ring", "Pinky"], 1):
            for n in range(1, 4):
                name = f"finger{i}-{n}{tag}"
                bone = palm + finger
                segment(bone + str(n), joint(name), joint(name, "tail"), bone + str(n + 1))
                ix, w = np.array(weights[name]).T
                ix = ix.astype(int)
                W[ix, bones.index(palm)] -= w
                W[ix, bones.index(bone + str(n))] = w
        # Seat bare soles at ground level on the shoe-height animation rig.
        for k in ("Foot", "ToeBase"):
            a, b, m = transforms[side + k]
            transforms[side + k] = (a, b - [0, 0.0154, 0], m)
    np.maximum(W, 0, out=W)


def sat(a):
    return np.clip(a, 0, 1)


def bell(t):
    return np.exp(-t * t)


def neighbors(f, size):
    i, k = f.flatten(), np.roll(f, 1, axis=1).flatten()
    adj = csr_matrix((np.ones(len(i)), (i, k)), shape=(size, size))
    return adj.multiply(1 / np.maximum(adj.sum(1), 1)).tocsr()


def anatomy(x, y, z):
    """Broad forms in metres, fine relief and pigment shading share landmarks."""
    a = abs(x)
    front = sat((z - 0.008) * 21)
    rear = sat((-z - 0.012) * 23)
    # Sweep each pec up towards its insertion on the upper arm.
    edge = 1.318 + 0.027 * bell((a - 0.155) / 0.047) + 0.009 * bell(a / 0.024) + 0.002 * np.sign(x)
    inner = sat((a - 0.002) / 0.031)
    span = bell((a - 0.073) / 0.083) * inner
    pec = span * bell((y - edge - 0.047) / 0.057) * sat((y - edge + 0.004) * 50)
    crease = bell((y - edge) / 0.009) * span
    sternum = bell(x / 0.012) * bell((y - 1.377) / 0.07)
    notch = bell(x / 0.023) * bell((y - 1.438) / 0.019)
    collar = y - 1.425 - 0.205 * a + 0.009 * bell((a - 0.112) / 0.039)
    bone = bell(collar / 0.009) * bell((a - 0.076) / 0.067)
    recess = bell((collar - 0.018) / 0.015) * bell((a - 0.075) / 0.047)
    tendon = bell((a - 0.018 - 0.36 * (y - 1.448)) / 0.008) * bell((y - 1.48) / 0.044)
    # Costal margin and serratus interlock at the flank. Fade into the obliques.
    costal = y - 1.302 + 0.77 * a - 0.014 * bell(a / 0.03)
    margin = bell(costal / 0.014) * bell((a - 0.061) / 0.048)
    flank = bell((a - 0.111) / 0.046) * sat((1.322 - y) * 55) * sat((costal + 0.025) * 26)
    arch = y - 1.282 - 0.35 * (a - 0.091) + 0.007 * bell((a - 0.14) / 0.025)
    ridges = sum(bell((arch + offset) / 0.008) for offset in [-0.025, 0, 0.025, 0.051, 0.079])
    ribs = flank * (ridges - 0.46)
    oblique = bell((a - 0.073 + 0.22 * (y - 1.18)) / 0.011) * bell((y - 1.17) / 0.075)
    abdomen = bell((a - 0.033) / 0.029) * bell((y - 1.202) / 0.091)
    line = bell(x / 0.007) * bell((y - 1.212) / 0.083)
    chest = (
        0.019 * pec
        - 0.003 * crease
        - 0.005 * sternum
        - 0.006 * notch
        + 0.006 * bone
        - 0.005 * recess
        + 0.004 * tendon
        + 0.006 * margin
        + 0.0045 * ribs
        - 0.004 * oblique
        + 0.005 * abdomen
        - 0.002 * line
    )
    light = (
        13 * pec
        - 31 * crease
        - 22 * sternum
        - 29 * notch
        + 21 * bone
        - 21 * recess
        + 11 * tendon
        + 14 * margin
        + 37 * ribs
        - 18 * oblique
        + 7 * abdomen
        - 10 * line
    )
    detail = (
        1.6 * pec
        - 1.18 * crease
        - 1.07 * sternum
        + 1.3 * bone
        - 0.84 * recess
        + 1.07 * tendon
        + 1.2 * margin
        + 1.72 * ribs
        - 0.74 * oblique
        - 0.46 * line
    )
    # Raised medial and upper borders around each shoulder blade.
    level = y + 0.005 * np.sign(x)
    blade_x = a - 0.063 - 0.18 * (level - 1.327)
    blade = bell((blade_x - 0.025) / 0.044) * bell((level - 1.382) / 0.057)
    border = bell(blade_x / 0.009) * bell((level - 1.372) / 0.058)
    hollow = bell((blade_x + 0.012) / 0.012) * bell((level - 1.372) / 0.05)
    ridge = bell((level - 1.377 - 0.39 * a) / 0.009) * bell((a - 0.104) / 0.058)
    lower = bell((level - 1.278 - 0.67 * a) / 0.012) * bell((a - 0.098) / 0.048)
    lat = bell((a - 0.105 - 0.33 * (level - 1.27)) / 0.047) * bell((level - 1.288) / 0.086)
    traps = bell((a - 0.036 + 0.24 * (level - 1.44)) / 0.033) * bell((level - 1.439) / 0.067)
    column = bell(x / 0.014) * bell((y - 1.313) / 0.19)
    lumbar = bell((a - 0.027) / 0.018) * bell((y - 1.235) / 0.116)
    processes = column * bell(x / 0.01) * (0.5 + 0.5 * np.cos((y - 1.49) * 218 + 1.1 * np.sin(y * 23))) ** 2
    back = (
        0.014 * blade
        + 0.006 * border
        - 0.004 * hollow
        + 0.008 * ridge
        - 0.005 * lower
        + 0.009 * lat
        + 0.009 * traps
        - 0.006 * column
        + 0.006 * lumbar
        + 0.005 * processes
    )
    backlight = (
        10 * blade
        + 16 * border
        - 23 * hollow
        + 19 * ridge
        - 26 * lower
        + 6 * lat
        + 9 * traps
        - 22 * column
        + 9 * lumbar
        + 39 * processes
    )
    backdetail = (
        1.1 * blade
        + 1.4 * border
        - 0.84 * hollow
        + 1.32 * ridge
        - 1.1 * lower
        + 0.83 * traps
        - 1.2 * column
        + 0.78 * lumbar
        + 1.65 * processes
    )
    fade = sat((1.53 - y) * 30) * sat((y - 1.072) * 25)
    return (
        fade * (front * chest - rear * back),
        fade * (front * light + rear * backlight),
        fade * (front * detail + rear * backdetail),
    )


def bloated(p):
    """Distended body around the original bone centres. Leave the jaw hinge,
    eyelids, teeth and fingertips alone so all expressions still register."""
    x, y, z = p.T
    a = abs(x)
    out = p.copy()
    xx, yy, zz = out.T
    head = sat((y - 1.46) * 12) * sat((0.167 - a) * 22)
    temple = 1 - bell(a / 0.046)
    crown = sat((y - 1.634) * 13)
    rear = sat((0.105 - z) * 14)
    cheek = bell((a - 0.047) / 0.034) * bell((y - 1.586) / 0.038) * sat((z - 0.032) * 22)
    chin = bell((y - 1.54) / 0.025) * sat((z - 0.035) * 19)
    # Keep the openings clear and fill in the deep hollows below each cheekbone.
    socket = bell((a - 0.03) / 0.017) * bell((y - 1.641) / 0.014) * sat((z - 0.072) * 27)
    mouth = bell((y - 1.57) / 0.024) * bell(a / 0.029) * sat((z - 0.055) * 20)
    pad = head * (1 - socket) * (1 - mouth)
    xx += pad * (x * (0.43 * sat(temple + crown + rear) + 0.37 * cheek) + np.sign(x) * 0.009 * chin)
    yy += pad * (0.036 * crown - 0.017 * chin - 0.006 * cheek)
    zz += pad * (0.022 * crown * sat((z - 0.04) * 18) - 0.038 * rear + 0.049 * cheek + 0.012 * chin)
    neck = bell((y - 1.493) / 0.064) * sat((0.157 - a) * 15)
    xx += neck * x * 0.27
    zz += neck * (z - 0.014) * 0.23
    # Form a curved lower abdomen rather than amplifying the hollow waist.
    trunk = sat((y - 0.875) * 8) * sat((1.50 - y) * 7.5)
    core = sat((0.235 - a) * 13)
    belly = bell((y - 1.167) / 0.168) * core * trunk
    chest = bell((y - 1.353) / 0.125) * core * trunk
    radius = np.hypot(x * 0.68, z - 0.012).clip(0.05)
    xx += x * 0.68 / radius * (0.119 * belly + 0.046 * chest)
    zz += (z - 0.012) / radius * (0.137 * belly + 0.035 * chest) + 0.061 * belly
    yy -= 0.019 * belly * sat((z + 0.021) * 9) * sat((y - 0.905) * 10)
    # In T-pose the upper arm folds toward the trunk when lowered. Expand
    # the deltoid and elbow tissue around their own centres.
    arm = sat((y - 1.27) * 18) * sat((a - 0.143) * 15) * sat((0.706 - a) * 15)
    width = arm * (0.98 * bell((a - 0.279) / 0.149) + 0.97 * bell((a - 0.536) / 0.14))
    yy += (y - 1.428) * width
    zz += (z + 0.041) * width
    xx += np.sign(x) * arm * 0.022 * bell((a - 0.255) / 0.081)
    seat = bell((y - 0.95) / 0.10)
    thighs = bell((y - 0.795) / 0.167)
    calf = bell((y - 0.393) / 0.154)
    leg = sat((1.024 - y) * 9) * sat((y - 0.145) * 10)
    girth = leg * (0.62 * thighs + 0.64 * calf + 0.18 * seat)
    # Bias thigh volume outward, preserving the gap at the groin.
    centerline = 0.126 - 0.085 * (y - 0.57)
    xx += np.sign(x) * girth * (a - centerline + 0.042 * thighs) * sat(a * 18)
    zz += girth * (z - 0.035 * thighs + 0.014 * calf)
    out[(a > 0.71) | (y < 0.145)] = p[(a > 0.71) | (y < 0.145)]
    # Soften local changes in volume without changing the original topology.
    if len(p) == len(base):
        A = neighbors(bodyfaces[:, :, 0], len(p))
        fade = sat((0.69 - a) * 20) * sat((y - 0.145) * 9)
        face_keep = sat((socket + mouth) * 1.8)
        mask = fade * sat(1 - face_keep) * (0.37 + 0.19 * head)
        mask[A.indptr[1:] == A.indptr[:-1]] = 0  # unreferenced helper cages
        for _ in range(6):
            out += mask[:, None] * (A @ out - out)
        out[:, 1] = y + (out[:, 1] - y) * sat((y - 0.9) * 18)
    return out


def physique(p, build):
    """Change soft tissue around the same bone centres. Keep the extremities fixed."""
    if build == "Lean":
        return p.copy()
    if build == "Bloated":
        return bloated(p)
    if build == "Medium":
        return 0.5 * (p + physique(p, "Stocky"))
    x, y, z = p.T
    a = abs(x)
    side = np.sign(x)
    out = p.copy()
    dx, dy, dz = out.T
    heavy = build == "Stocky"
    # Body mass is concentrated at the waist and lower ribs.
    waist = bell((y - 1.143) / 0.139)
    upper = bell((y - 1.353) / 0.137)
    torso = sat((0.211 - a) * 22) * sat((1.526 - y) * 22) * sat((y - 0.834) * 9)
    dx += x * torso * ((0.155 * waist + 0.069 * upper) if heavy else (-0.102 * waist - 0.037 * upper))
    front = sat((z + 0.007) * 15)
    back = sat(-z * 17)
    if heavy:
        dz += torso * (front * (0.042 * waist + 0.014 * upper) + back * (-0.021 * waist - 0.012 * upper))
        dy -= torso * front * 0.013 * waist * sat((y - 0.91) * 10)
    else:
        dz += torso * (-front * (0.022 * waist + 0.008 * upper) + back * 0.007 * waist)
        depth = anatomy(x, y, z)[0]
        dz += torso * (0.32 * depth - 0.012 * front * upper * bell((a - 0.078) / 0.056))
    # Deltoids, forearms, thighs and calves taper towards each joint.
    upper_limb = sat((y - 1.27) * 15)
    arm = (
        (bell((a - 0.275) / 0.129) + 0.57 * bell((a - 0.533) / 0.091))
        * upper_limb
        * sat((a - 0.135) * 16)
        * sat((0.698 - a) * 18)
    )
    factor = arm * (0.215 if heavy else -0.176)
    dy += (y - 1.431) * factor
    dz += (z + 0.042) * factor
    dx += side * upper_limb * bell((a - 0.206) / 0.044) * sat((a - 0.149) * 16) * (0.008 if heavy else -0.004)
    thigh = bell((y - 0.8) / 0.143)
    calf = bell((y - 0.405) / 0.122)
    leg = (thigh + 0.76 * calf) * sat((y - 0.154) * 10) * sat((1 - y) * 9) * (0.12 if heavy else -0.131)
    centre = 0.126 - 0.085 * (y - 0.57)
    dx += (x - side * centre) * leg * sat(a * 20)
    dz += (z - 0.037 * thigh + 0.016 * calf) * leg
    fixed = (y >= 1.53) | (a >= 0.69) | (y < 0.15)
    out[fixed] = p[fixed]
    return out


def relief(p):
    # Anatomical landmarks in bind space, metres. Positive depth faces forward.
    x, y, z = p.T.copy()
    a = abs(x)
    front = sat((z - 0.012) * 18)
    flank = bell((a - 0.108) / 0.047)
    arch = y - 1.28 + 0.56 * a
    ribs = flank * bell((arch - 0.085) / 0.094) * np.cos(215 * arch)
    collar = y - 1.435 - 0.21 * a + 0.011 * bell((a - 0.115) / 0.043)
    hollow = bell((y - 1.166) / 0.088) * bell(a / 0.12)
    p[:, 2] += front * (
        0.005 * ribs
        - 0.031 * hollow
        + 0.012 * bell(collar / 0.012) * bell((a - 0.072) / 0.072)
        - 0.009 * bell((collar - 0.022) / 0.02) * bell((a - 0.08) / 0.054)
    )
    p[:, 0] += np.sign(x) * (0.004 * ribs - 0.01 * bell((a - 0.126) / 0.04) * bell((y - 1.16) / 0.069))
    # Draw in the buccal pads, build the supraorbital ridge and pinch the bridge.
    p[:, 2] += sat((z - 0.054) * 20) * (
        -0.013 * bell((a - 0.045) / 0.014) * bell((y - 1.589) / 0.023)
        + 0.007 * bell((a - 0.026) / 0.024) * bell((y - 1.653 - 0.24 * a) / 0.01)
        - 0.004 * bell(x / 0.003) * bell((y - 1.66) / 0.016)
    )
    p[:, 0] -= (
        np.sign(x) * 0.006 * bell((a - 0.051) / 0.018) * bell((y - 1.586) / 0.018) * sat((z - 0.025) * 20)
    )
    # Give the upper lip a torn, uneven edge and hollow out the throat.
    p[:, 1] += (0.006 + 0.005 * bell((x + 0.017) / 0.009)) * bell((y - 1.58) / 0.009) * sat((z - 0.091) * 55)
    p[:, 2] -= 0.024 * bell((y - 1.517) / 0.02) * sat((z - 0.012) * 18)
    p[:, 2] += 0.0035 * bell((y - 1.349) / 0.041) * bell((a - 0.061) / 0.07) * front
    # Ease pinched vertices where several morphs overlap.
    smooth = sat(
        0.9 * bell((y - 1.519) / 0.017) * sat((z - 0.02) * 24)
        + 0.65 * bell((y - 1.33) / 0.075) * bell((a - 0.082) / 0.07)
        + 0.51 * bell((y - 1.61) / 0.026) * bell((a - 0.052) / 0.013) * sat((z - 0.045) * 30)
        + 0.35 * bell((y - 1.406) / 0.05) * bell((a - 0.19) / 0.066)
    )
    adj = neighbors(bodyfaces[:, :, 0], len(p))
    for _ in range(3):
        p += smooth[:, None] * (adj @ p - p)
    p[:, 2] -= 0.009 * bell((y - 1.315) / 0.028) * bell((a - 0.066) / 0.042) * front
    p[:, 2] += anatomy(*p.T)[0]
    return p


def uv_samples(p, uv, f, size):
    # Rasterise to bind coordinates. Sampling noise in 3D keeps the patterns
    # continuous across UV seams, even as the character deforms.
    grid = np.zeros((size, size, p.shape[1]), np.float32)
    for block in np.array_split(f, 128):
        tri = uv[block[:, :, 1]] * size - 0.5
        lo = np.ceil(tri.min(1)).astype(int)
        dims = np.floor(tri.max(1)).astype(int) - lo + 1
        count = np.prod(dims, axis=1)
        t = np.repeat(np.arange(len(block)), count)
        i = np.arange(len(t)) - np.repeat(np.cumsum(count) - count, count)
        u, v = lo[t].T
        u += i % dims[t, 0]
        v += i // dims[t, 0]
        a, b, c = tri.transpose(1, 0, 2)
        m = np.stack([b - a, c - a], axis=2)
        m[abs(np.linalg.det(m)) < 1e-10] = np.eye(2)
        s, r = np.einsum("ijk,ik->ij", np.linalg.inv(m)[t], np.column_stack([u, v]) - a[t]).T
        bary = np.column_stack([1 - s - r, s, r])
        ok = bary.min(1) >= -1e-7
        grid[v[ok], u[ok]] = np.einsum("ij,ijk->ik", bary[ok], p[block[t[ok], :, 0]])
    return grid


def curvature(p, n, f):
    # Broad concavities retain occlusion even under flat ambient light.
    adj = neighbors(f, len(p))
    q = p
    for _ in range(6):
        q = 0.35 * q + 0.65 * (adj @ q)
    return np.clip(((q - p) * n).sum(1) / (np.linalg.norm(q - p, axis=1) + 0.003), -0.55, 1)


# New lesions have their own locations, edge relief, moisture and dried trails.
# Keep the approved mouth, skull, neck and hands for every material.
SCARS = {
    "Rime": [
        (-0.172, 1.441, 0.019, 0.061, 0.037, 0.044),
        (-0.136, 1.428, 0.063, 0.037, 0.025, 0.032),
        (-0.116, 1.396, 0.089, 0.019, 0.036, 0.026),
        (-0.083, 1.419, 0.078, 0.021, 0.018, 0.022),
        (-0.159, 1.457, -0.083, 0.043, 0.05, 0.028),
        (-0.1, 1.42, -0.094, 0.039, 0.036, 0.037),
        (0.072, 1.193, -0.061, 0.046, 0.068, 0.042),
        (0.104, 1.235, -0.054, 0.043, 0.04, 0.038),
        (0.083, 1.224, 0.065, 0.026, 0.033, 0.032),
        (0.109, 1.263, 0.065, 0.02, 0.022, 0.027),
        (0.467, 1.394, -0.065, 0.073, 0.04, 0.051),
        (0.574, 1.424, -0.017, 0.048, 0.024, 0.032),
        (-0.106, 0.555, 0.048, 0.049, 0.039, 0.042),
        (0.172, 0.33, -0.025, 0.053, 0.094, 0.048),
        (-0.131, 0.798, -0.03, 0.045, 0.036, 0.04),
    ],
    "Cinder": [
        (0.089, 1.372, 0.121, 0.056, 0.05, 0.037),
        (0.118, 1.402, 0.086, 0.048, 0.038, 0.036),
        (0.058, 1.343, 0.106, 0.033, 0.023, 0.023),
        (0.067, 1.415, 0.087, 0.035, 0.029, 0.026),
        (-0.077, 1.185, 0.062, 0.02, 0.047, 0.035),
        (-0.064, 1.129, 0.08, 0.027, 0.023, 0.033),
        (-0.046, 1.303, -0.101, 0.041, 0.05, 0.03),
        (-0.079, 1.328, -0.096, 0.06, 0.042, 0.05),
        (0.114, 1.401, -0.107, 0.025, 0.042, 0.032),
        (-0.115, 1.355, -0.08, 0.032, 0.034, 0.022),
        (0.33, 1.42, -0.014, 0.053, 0.046, 0.058),
        (-0.61, 1.425, -0.04, 0.058, 0.05, 0.039),
        (0.088, 0.698, 0.107, 0.047, 0.061, 0.034),
        (0.133, 0.731, 0.09, 0.035, 0.055, 0.023),
        (-0.151, 0.434, -0.055, 0.057, 0.069, 0.046),
        (0.184, 0.227, 0.018, 0.038, 0.047, 0.036),
    ],
}
TRAILS = {
    "Rime": [
        (-0.125, 1.416, 0.068, 0.114, 0.005, 0.045, 0.14),
        (-0.11, 1.421, 0.088, 0.086, 0.003, 0.036, 0.14),
        (0.08, 1.205, -0.065, 0.082, 0.005, 0.042, 0.05),
        (-0.108, 0.55, 0.047, 0.116, 0.004, 0.034, -0.15),
    ],
    "Cinder": [
        (0.081, 1.38, 0.109, 0.177, 0.008, 0.056, -0.22),
        (0.104, 1.385, 0.098, 0.155, 0.005, 0.062, -0.16),
        (0.061, 1.345, 0.105, 0.123, 0.003, 0.034, -0.11),
        (-0.055, 1.297, -0.082, 0.13, 0.007, 0.039, -0.13),
        (-0.077, 1.31, -0.083, 0.087, 0.003, 0.036, -0.12),
        (0.085, 0.708, 0.082, 0.129, 0.005, 0.04, 0.13),
    ],
}


def surface(coords, skin, finish):
    x, y, z, ao = coords.T
    a = abs(x)
    rng = np.random.default_rng(1966)
    cube = rng.standard_normal((93, 93, 93), dtype=np.float32)

    def noise(scale):
        return map_coordinates(cube, coords[:, :3].T / scale, order=1, mode="grid-wrap") * 1.75

    broad, cloud, patch, grain, pore = [noise(s) for s in [0.061, 0.023, 0.0071, 0.0028, 0.0011]]
    fleck = rng.standard_normal(len(x), dtype=np.float32)
    detail = 0.52 * patch + 0.34 * grain + 0.21 * pore + 0.15 * fleck
    grey = skin @ [0.31, 0.56, 0.13]
    value = grey * 0.63 + 5 + 11 * broad + 8 * cloud + 7 * detail + 4 * grain + 4 * pore + 4 * fleck
    pigment = np.stack([value + 11, value + 2, value - 13], axis=1).astype(np.float32)

    def dye(rgb, t):
        pigment[:] += sat(t)[:, None] * (rgb - pigment)

    # Livid pools, capillary branches and dry, flecked skin.
    dye([83, 68, 78], 0.39 * sat(0.73 * cloud + 0.52 * broad + detail - 0.5))
    dye([105, 104, 66], 0.36 * sat(-0.5 * cloud + 0.75 * patch - 0.52))
    vein = bell((patch + 0.34 * cloud + 0.16 * grain) / 0.102) * sat(0.55 * cloud + 0.46 * grain + 0.22)
    dye([55, 55, 72], 0.43 * vein)
    dye([75, 44, 37], 0.51 * sat((pore + grain * 0.4 - 1.86) * 2))
    h = 0.05 * pore + 0.05 * grain + 0.034 * fleck + 0.08 * patch + 0.055 * vein
    wet = np.zeros_like(x)

    def spot(cx, cy, cz, rx, ry, rz):
        return bell((x - cx) / rx) * bell((y - cy) / ry) * bell((z - cz) / rz)

    face = sat((z - 0.065) * 30)
    socket = bell((a - 0.030) / 0.025) * bell((y - 1.64 - 0.10 * (a - 0.028)) / 0.018) * face
    cheeks = bell((a - 0.047) / 0.016) * bell((y - 1.59) / 0.026) * face
    dye([60, 40, 43], 0.63 * cheeks + 0.46 * bell((y - 1.626) / 0.021) * bell((a - 0.032) / 0.03) * face)
    dye([32, 18, 23], socket * (1.57 + 0.3 * detail))
    dye([24, 12, 14], spot(0, 1.568, 0.083, 0.041, 0.036, 0.034) * 1.7)
    dye(
        [86, 49, 43],
        0.49 * sat((a - 0.63) * 6) + 0.46 * sat((0.22 - y) * 6) + 0.37 * bell((y - 0.568) / 0.048),
    )
    dye([45, 29, 29], 0.54 * sat((a - 0.76) * 13) + 0.69 * sat((0.08 - y) * 18))
    # Shade the oral cavity in depth, including the far wall behind the teeth.
    throat = (
        sat((0.103 - z) * 94)
        * sat((z + 0.005) * 80)
        * sat((0.034 - abs(y - 1.571)) * 140)
        * sat((0.039 - a) * 190)
    )
    dye([14, 5, 7], throat)
    # Delicate compression lines over the nose, lower lid and forehead.
    lid = y - 1.639 - 0.12 * (a - 0.028)
    radial = np.sqrt(((a - 0.03) / 0.021) ** 2 + (lid / 0.011) ** 2)
    folds = bell((radial - 1.09 + 0.037 * grain) / 0.088) * sat(-lid * 260)
    folds += 0.6 * bell((radial - 1.37 + 0.039 * grain) / 0.079) * sat(-lid * 210)
    folds += (
        0.8 * bell((a - 0.005 - 0.18 * (y - 1.66) + 0.00042 * patch) / 0.0014) * bell((y - 1.664) / 0.011)
    )
    folds += 0.65 * bell((y - 1.678 + 0.004 * bell(a / 0.028) + 0.00059 * patch) / 0.0011) * bell(a / 0.036)
    folds += 0.56 * bell((y - 1.686 + 0.004 * bell(a / 0.027) + 0.00045 * patch) / 0.0013) * bell(a / 0.04)
    folds += bell((a - 0.019 + 0.59 * (y - 1.592) + 0.00056 * patch) / 0.00175) * bell((y - 1.583) / 0.017)
    folds *= face
    dye([39, 26, 24], 0.62 * folds)
    h -= 0.87 * folds
    dye([39, 20, 19], bell((a - 0.009) / 0.005) * bell((y - 1.594) / 0.0045) * sat((z - 0.121) * 60))
    _, shading, micro = anatomy(x, y, z)
    h += micro
    pigment[:] += (shading - 43 * ao)[:, None]
    # Subtle areola, interrupted by damage on the affected side.
    radius = np.hypot(a - 0.094, (y - 1.348 + 0.003 * np.sign(x)) * 1.12)
    areola = sat((0.012 - radius + 0.0008 * grain) * 295) * sat((z - 0.062) * 35)
    dye([92, 58, 47], areola * sat(0.43 + 0.12 * detail))
    h += areola * (0.65 * bell(radius / 0.004) + 0.1 * grain)
    # Blend through the neck and wrists. Skin breakdown stops before the
    # head and hands, and coverage is applied after all surface treatments.
    extent = sat((1.54 - y) * 12) * sat((0.703 - a) * 10)
    if finish == "Rime":
        # Cool, marbled tissue with branching, congested veins.
        pool = sat(0.4 + 0.31 * broad + 0.31 * cloud + 0.12 * detail)
        pigment += extent[:, None] * [-24, -7, 9]
        dye([46, 39, 66], extent * pool**2 * 0.51)
        vessel = cloud + 0.48 * broad + 0.26 * patch + 0.071 * grain
        net = bell(vessel / 0.088) * sat(0.52 + 0.42 * patch + 0.32 * cloud)
        capillaries = bell((patch + 0.45 * cloud + 0.15 * grain) / 0.093) * sat(0.49 + 0.44 * broad)
        dye([47, 28, 58], extent * (0.78 * net + 0.42 * capillaries))
        h += extent * (0.35 * net + 0.13 * capillaries)
        wet += extent * (0.23 + 0.21 * pool)
    if finish == "Cinder":
        # Dry brown skin breaking into black crust over one side.
        burn = sat(
            0.19
            + 0.19 * cloud
            + 0.14 * broad
            + 0.12 * detail
            + 0.74 * spot(0.18, 1.399, -0.025, 0.217, 0.161, 0.24)
            + 0.74 * spot(-0.16, 0.446, -0.027, 0.083, 0.26, 0.155)
            + 0.62 * spot(-0.425, 1.428, -0.012, 0.234, 0.13, 0.11)
        )
        pigment += extent[:, None] * [-18, -34, -43]
        dye([40, 32, 30], extent * 0.88 * burn**1.7)
        fault = bell((cloud + 0.25 * patch + 0.09 * grain) / 0.105) * burn * extent
        chips = bell((patch + 0.14 * grain) / 0.124) * burn * extent
        dye([25, 13, 10], 0.91 * fault + 0.63 * chips)
        dye([188, 147, 97], sat(pore + 0.49 * grain - 1.14) * extent * burn * 0.6)
        h += extent * burn * (0.21 * grain + 0.094 * pore) - 0.85 * fault - 0.48 * chips
        wet -= 0.19 * burn * extent
    # Skin breakdown, with irregular raised rims, exposed tissue and clots.
    lesion = np.zeros_like(x)
    common = [
        (-0.005, 1.57, 0.119, 0.044, 0.029, 0.031),
        (-0.028, 1.583, 0.105, 0.023, 0.024, 0.024),
        (-0.025, 1.542, 0.097, 0.024, 0.022, 0.033),
        (0.016, 1.552, 0.111, 0.017, 0.016, 0.023),
        (0.051, 1.69, 0.095, 0.017, 0.026, 0.025),
        (0.06, 1.657, 0.094, 0.009, 0.008, 0.016),
        (-0.074, 1.667, 0.015, 0.014, 0.017, 0.024),
        (-0.038, 1.495, 0.04, 0.019, 0.032, 0.024),
        (-0.796, 1.406, 0.006, 0.047, 0.025, 0.04),
        (0.777, 1.421, -0.044, 0.051, 0.025, 0.03),
        (0.041, 1.553, 0.09, 0.02, 0.026, 0.021),
    ]
    original = [
        (0.179, 1.468, 0.006, 0.049, 0.038, 0.043),
        (0.132, 1.416, 0.066, 0.028, 0.031, 0.022),
        (0.173, 1.482, -0.056, 0.039, 0.024, 0.052),
        (-0.096, 1.261, 0.071, 0.048, 0.05, 0.035),
        (-0.111, 1.21, 0.051, 0.025, 0.036, 0.03),
        (-0.075, 1.301, 0.099, 0.024, 0.013, 0.028),
        (-0.076, 1.382, -0.096, 0.039, 0.052, 0.025),
        (-0.034, 1.435, -0.079, 0.026, 0.02, 0.023),
        (-0.529, 1.412, 0.002, 0.063, 0.032, 0.039),
        (0.657, 1.41, -0.052, 0.039, 0.031, 0.016),
        (0.111, 0.58, 0.057, 0.042, 0.034, 0.034),
        (-0.178, 0.363, 0.027, 0.029, 0.055, 0.027),
        (0.144, 0.724, 0.082, 0.022, 0.041, 0.04),
        (0.201, 0.415, -0.04, 0.025, 0.045, 0.035),
        (-0.061, 1.195, 0.086, 0.021, 0.033, 0.028),
    ]
    for shape in common + SCARS.get(finish, original):
        np.maximum(lesion, spot(*shape), out=lesion)
    border = lesion + 0.23 * detail + 0.08 * cloud
    rot = sat((border - 0.41) * 6) * sat(lesion * 8)
    edge = bell((border - 0.48) / 0.115) * sat(lesion * 9)
    dye([88, 38, 34], sat((lesion + 0.1 * detail) * 2.7) * 0.9)
    dye([41, 15, 16], rot)
    dye([143, 50, 36], sat(0.68 * grain + 0.3 * pore + 0.24) * rot * 0.8)
    dye([191, 142, 111], edge * sat(patch + 0.2) * 0.64)
    h += edge * 1.13 + rot * (-1.38 + grain * 0.48 + pore * 0.25)
    wet += 0.65 * rot
    # Gravity streaks start at the jaw, collar, ribs and knee.
    shared_runs = [
        (-0.018, 1.553, 0.088, 0.17, 0.005, 0.044, -0.17),
        (-0.033, 1.54, 0.073, 0.085, 0.009, 0.044, -0.17),
        (0.019, 1.549, 0.082, 0.092, 0.003, 0.042, 0.09),
        (-0.039, 1.493, 0.065, 0.22, 0.009, 0.074, -0.075),
        (-0.048, 1.469, 0.067, 0.154, 0.004, 0.07, -0.09),
        (-0.028, 1.498, 0.065, 0.104, 0.004, 0.07, -0.025),
        (0.029, 1.548, 0.082, 0.094, 0.005, 0.042, 0.23),
    ]
    original_runs = [
        (0.139, 1.42, 0.066, 0.095, 0.004, 0.035, -0.13),
        (-0.078, 1.26, 0.089, 0.11, 0.005, 0.029, 0.12),
        (0.102, 0.58, 0.05, 0.08, 0.003, 0.034, 0.16),
    ]
    if finish == "Rime":
        shared_runs = [
            (0.015, 1.557, 0.095, 0.122, 0.004, 0.053, 0.24),
            (0.028, 1.55, 0.09, 0.085, 0.002, 0.055, 0.18),
        ]
    elif finish == "Cinder":
        shared_runs = [
            (-0.025, 1.555, 0.092, 0.079, 0.007, 0.055, -0.24),
            (0.002, 1.54, 0.07, 0.062, 0.003, 0.047, 0.12),
        ]
    for cx, cy, cz, length, width, depth, slope in shared_runs + TRAILS.get(finish, original_runs):
        t = (cy - y) / length
        run = bell(
            (x - cx - slope * (cy - y) + 0.0022 * cloud + 0.0011 * patch + 0.00061 * grain) / width
        ) * bell((z - cz) / depth)
        run *= sat(t * 15) * sat((1 - t) * 5)
        dye([65, 18, 16], run * (0.94 + 0.42 * detail))
        wet += 0.46 * run
    fingers = sat((a - 0.778) * 17)
    dye([46, 26, 25], fingers * sat(0.61 + 0.45 * cloud + 0.32 * detail))
    dye([99, 42, 33], fingers * sat(0.5 * patch + 0.25 * grain))
    # Opaque charcoal base coverage painted into the surface for review.
    waist = 1.087 + 0.014 * sat(-z * 15) - 0.012 * bell(x / 0.081)
    hem = 0.854 + 0.095 * a + 0.005 * cloud
    shorts = sat((waist - y) * 1600) * sat((y - hem) * 1600)
    seam = bell((waist - y - 0.033) / 0.002) + bell((y - hem - 0.009) / 0.002)
    weave = (
        3 * grain
        + 4 * pore
        + 3 * fleck
        + 3 * cloud
        + 6 * broad
        - 20 * ao
        + 17 * seam
        - 13 * sat((y - waist + 0.031) * 1100)
    )
    dye(np.array([47, 48, 46]) + weave[:, None], shorts)
    h += 0.21 * seam
    rough = sat(0.79 + 0.065 * patch + 0.05 * grain - 0.57 * sat(wet))
    return pigment, h, rough, 1 - sat(0.99 * throat + 0.35 * socket + 0.48 * ao.clip(0))


def image(name, arr, quality=93):
    data = io.BytesIO()
    Image.fromarray(np.uint8(np.clip(arr, 0, 255))).save(data, "WEBP", quality=quality)
    i = len(j["images"])
    j["images"].append({"name": name, "bufferView": push(data.getvalue()), "mimeType": "image/webp"})
    j["textures"].append({"sampler": 0, "extensions": {"EXT_texture_webp": {"source": i}}})
    return {"index": i}


def bake(p, n, uv, f, mat, finish):
    size = 2048
    skin = np.asarray(Image.open(next((SRC / "skins/middleage_caucasian_male").glob("*.png"))).convert("RGB"))
    grid = uv_samples(np.column_stack([p, curvature(p, n, f[:, :, 0])]), uv, f, size)
    mask = grid[:, :, 1] > 0
    coords = grid[mask]
    colors = skin[mask]
    maps = np.zeros((size, size, 6), np.float32)
    batches = []
    for i in range(0, len(coords), 200000):
        batches.append(np.column_stack(surface(coords[i : i + 200000], colors[i : i + 200000], finish)))
    maps[mask] = np.concatenate(batches)
    dist, idx = distance_transform_edt(~mask, return_indices=True)
    pad = (dist > 0) & (dist <= 10)
    maps[pad] = maps[tuple(idx[:, pad])]
    write_maps(maps, mat, finish)
    if finish == "Original":
        grid[pad] = grid[tuple(idx[:, pad])]
        head_maps(maps, grid)


def write_maps(maps, mat, finish):
    rgb = maps[:, :, :3]
    dy, dx = np.gradient(maps[:, :, 3])
    normal = np.stack([-dx, dy, np.ones_like(dx)], axis=2)
    normal /= np.linalg.norm(normal, axis=2, keepdims=True)
    orm = np.zeros_like(normal)
    orm[:, :, 0] = maps[:, :, 5] * 255
    orm[:, :, 1] = maps[:, :, 4] * 255
    mat["occlusionTexture"] = image(f"{finish} occlusion and roughness", orm, 88)
    mat["normalTexture"] = image(f"{finish} dermis", 127.5 + 127.5 * normal, 96)
    mat["pbrMetallicRoughness"].update(
        baseColorTexture=image(f"{finish} skin", rgb),
        metallicRoughnessTexture=mat["occlusionTexture"],
        roughnessFactor=1,
    )


def dentition(p, tri):
    # Disconnected tooth islands in the source. Set each one into shadow at
    # the root and vary tip height to break up the bright line of enamel.
    _, ids = connected_components(neighbors(tri, len(p)), directed=False)
    _, y, z = p.T
    tint = np.zeros_like(p)
    tint[:] = [0.057, 0.022, 0.021]
    for i in np.unique(ids):
        m = ids == i
        if m.sum() > 100:
            continue
        upper = i >= 17
        distance = (y[m] - y[m].min()) / np.ptp(y[m])
        tip = 1 - distance if upper else distance
        chip = {3: 0.005, 11: 0.008, 24: 0.002, 30: 0.004, 13: 0.005}.get(i, 0.0009 * (i % 3))
        y[m] += tip * (chip - 0.002 if upper else -chip)
        tint[m] = (0.11 + 0.84 * tip[:, None]) * [1, 0.88, 0.73]
    tint *= (0.025 + 0.975 * sat((z - 0.096) * 53) ** 2)[:, None]
    return tint


def normals_for(p, tri):
    n = np.zeros_like(p)
    a, b, c = p[tri].transpose(1, 0, 2)
    normals = np.cross(b - a, c - a)
    for col in tri.T:
        np.add.at(n, col, normals)
    n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-10)
    return n


BUILDS = ["Lean", "Gaunt", "Medium", "Stocky", "Bloated"]
FINISHES = ["Original", "Rime", "Cinder"]
MOUTHS = ["Snarl", "Clench", "Gape"]
EYES = ["Amber", "Clouded", "Bloodshot"]
INJURIES = ["Intact", "Brow", "Torn ear"]
TARGETS = BUILDS[1:] + MOUTHS[1:] + INJURIES[1:]
VARIANTS = "KHR_materials_variants"


def lower_jaw(p, teeth=None):
    # A hinge around the condyles preserves the distance between lower
    # incisors and chin. The cheeks and neck ease into the rotation.
    x, y, z = p.T
    if teeth is None:
        width = 0.008 + 0.022 * sat((abs(x) - 0.018) * 50)
        weight = sat(0.5 + (1.573 - y) / width) * sat((y - 1.495) * 28) * sat((z - 0.023) * 20)
    else:
        weight = sat(0.5 + (1.573 + 0.17 * (0.108 - z) - y) / 0.012)
        weight[teeth > 0] = (teeth[teeth > 0] <= 16).astype(float)
    theta = 0.208 * weight
    c, s = np.cos(theta), np.sin(theta)
    moved = p.copy()
    moved[:, 1] = 1.606 + c * (y - 1.606) - s * (z - 0.024)
    moved[:, 2] = 0.024 + s * (y - 1.606) + c * (z - 0.024)
    moved[weight == 0] = p[weight == 0]
    return moved


def jaw_shapes():
    # Fit the clench to the same helper cage as the lips. Restore the
    # approved shape before posing the more open jaw.
    neutral = base.copy()
    morph("mouth-open", -0.445)
    morph("mouth-upward-retraction", -0.17)
    morph("mouth-depression-retraction", -0.23)
    jaw = relief(posed(base, W)[0])
    teeth, _, f, w = layer("teeth/teeth_base")[0]
    bite = posed(teeth, w)[0]
    dentition(bite, f[:, :, 0])
    base[:] = neutral
    teeth, _, f, w = layer("teeth/teeth_base")[0]
    rest = posed(teeth, w)[0]
    dentition(rest, f[:, :, 0])
    _, ids = connected_components(neighbors(f[:, :, 0], len(rest)), directed=False)
    return {"Clench": (jaw, bite), "Gape": (lower_jaw(relief(posed(base, W)[0])), lower_jaw(rest, ids))}


def wound_shape(p, name):
    x, y, z = p.T
    changed = p.copy()
    if name == "Brow":
        line = x + 0.036 - 0.53 * (y - 1.684)
        cut = bell(line / 0.009) * bell((y - 1.685) / 0.035) * sat((z - 0.075) * 35)
        changed[:, 2] -= 0.004 * cut
        changed[:, 0] += 0.002 * cut
    else:
        # Fold the outer rim down and into the attachment, retaining a ragged
        # lower lobe. Keep a closed surface with no detached triangles.
        ear = (
            sat((-x - 0.062) * 119)
            * sat((y - 1.591) * 58)
            * sat((1.66 - y) * 100)
            * sat((0.06 - z) * 52)
            * sat((z + 0.009) * 65)
        )
        rim = sat((y - 1.601 + 0.002 * np.sin(z * 362)) * 88)
        changed[:, 0] += ear * (0.53 + 0.47 * rim) * (-x - 0.062) * 0.74
        changed[:, 1] -= ear * rim * (y - 1.609) * 0.17
        changed[:, 2] += ear * rim * (0.03 - z) * 0.16
    return changed


def damage(coords, pixels, name):
    x, y, z = coords.T
    rng = np.random.default_rng(174)
    cube = rng.standard_normal((53, 53, 53), dtype=np.float32)

    def noise(s):
        return 1.72 * map_coordinates(cube, coords.T / s, order=1, mode="grid-wrap")

    patch, fine, pores = noise(0.005), noise(0.0019), noise(0.00081)
    jagged = 0.18 * patch + 0.13 * fine + 0.09 * pores
    if name == "Brow":
        line = x + 0.036 - 0.53 * (y - 1.684) + 0.0019 * patch + 0.001 * fine
        mask = bell((y - 1.685) / 0.035) * sat((z - 0.075) * 35)
        wound = (
            bell(line / 0.009) * mask + 0.6 * bell((line + 0.011) / 0.003) * bell((y - 1.696) / 0.019) * mask
        )
        drip = (
            bell((x + 0.046 + 0.16 * (y - 1.65) + 0.0011 * patch + 0.0005 * fine) / 0.0024)
            * bell((y - 1.641) / 0.029)
            * sat((z - 0.08) * 38)
        )
    else:
        wound = bell((y - 1.627) / 0.026) * bell((z - 0.027) / 0.024) * sat((-x - 0.054) * 100)
        drip = (
            bell((z - 0.039 + 0.36 * (y - 1.617) + 0.0011 * patch + 0.00074 * fine) / 0.004)
            * bell((y - 1.61) / 0.026)
            * sat((-x - 0.045) * 63)
        )
    field = wound + jagged
    active = sat(wound * 7)
    raw = sat((field - 0.36) * 6) * active
    edge = bell((field - 0.43) / 0.123) * active
    rgb = pixels[:, :3]

    def stain(color, alpha):
        rgb[:] += sat(alpha)[:, None] * (color - rgb)

    stain([89, 36, 33], 0.92 * sat(wound * 2.8) + drip * sat(0.85 + jagged))
    stain([35, 9, 13], raw)
    stain([138, 36, 29], raw * sat(0.4 + 0.4 * fine + 0.15 * pores))
    stain([192, 123, 91], 0.66 * edge * sat(0.48 + fine))
    pixels[:, 3] += edge * 1.21 + raw * (-1.2 + 0.49 * fine + 0.24 * pores)
    pixels[:, 4] = np.clip(pixels[:, 4] - 0.39 * raw - 0.19 * drip, 0.21, 1)


def eye_surface(name):
    eye = np.asarray(Image.open(SRC / "eyes/materials/grey_eye.png").convert("RGB"), float)
    y, x = np.indices(eye.shape[:2]) / eye.shape[0]
    r = np.minimum(np.hypot(x - 0.704, y - 0.297), np.hypot(x - 0.294, y - 0.703))
    iris = sat((0.116 - r) * 260)[:, :, None]
    if name == "Amber":
        return eye * ([0.46, 0.35, 0.31] + iris * [0.78, 0.18, -0.24])
    if name == "Clouded":
        fog = (0.61 + 0.18 * bell(r / 0.054))[:, :, None]
        return eye * [0.69, 0.61, 0.56] * (1 - iris * fog) + [153, 173, 171] * iris * fog
    pupil = sat((0.066 - r) * 180)[:, :, None]
    return (eye * [0.68, 0.25, 0.19] * (1 - iris) + iris * (eye * [0.82, 0.22, 0.16] + [19, 8, 4])) * (
        1 - 0.94 * pupil
    )


def material(name):
    mat = {"name": name, "pbrMetallicRoughness": {"metallicFactor": 0, "roughnessFactor": 1}}
    j["materials"].append(mat)
    return mat


def shape_delta(delta, bounds):
    # Most facial deltas affect only a small patch. Store the nonzero vectors.
    data = np.ascontiguousarray(delta, "<f4")
    ids = np.flatnonzero(np.any(data != 0, axis=1))
    if len(ids) > 0.65 * len(delta):
        return access(data, "f4", "VEC3", bounds)
    entry = {"componentType": 5126, "count": len(delta), "type": "VEC3"}
    if len(ids):
        entry["sparse"] = {
            "count": len(ids),
            "indices": {"componentType": 5123, "bufferView": push(ids.astype("<u2").tobytes())},
            "values": {"bufferView": push(data[ids].tobytes())},
        }
    if bounds:
        entry.update(min=data.min(0).tolist(), max=data.max(0).tolist())
    j["accessors"].append(entry)
    return len(j["accessors"]) - 1


def pack(name, p, idx, ws, n, uv, f, changes, slots, colors=None):
    refs, inds = np.unique(f.reshape(-1, 2), axis=0, return_inverse=True)
    iv, it = refs.T
    assert np.allclose(ws[iv].sum(1), 1)
    attrs = {
        "POSITION": access(p[iv], "f4", "VEC3", True),
        "NORMAL": access(n[iv], "f4", "VEC3"),
        "TEXCOORD_0": access(uv[it], "f4", "VEC2"),
        "JOINTS_0": access(idx[iv], "u1", "VEC4"),
        "WEIGHTS_0": access(ws[iv], "f4", "VEC4"),
    }
    if colors is not None:
        attrs["COLOR_0"] = access(colors[iv], "f4", "VEC3")
    targets = []
    zero = np.zeros_like(p)
    for key in TARGETS:
        dp, dn = changes.get(key, (zero, zero))
        targets.append({"POSITION": shape_delta(dp[iv], True), "NORMAL": shape_delta(dn[iv], False)})
    prim = {
        "attributes": attrs,
        "indices": access(inds.ravel(), "u2", "SCALAR"),
        "targets": targets,
        "material": slots[0],
        "extras": {"part": name},
    }
    if len(slots) > 1:
        options = j["extensions"][VARIANTS]["variants"]
        mappings = []
        for label, index in zip({"Body": FINISHES, "Head": INJURIES, "Eyes": EYES}[name], slots, strict=True):
            mappings.append({"material": index, "variants": [len(options)]})
            options.append({"name": label})
        prim["extensions"] = {VARIANTS: {"mappings": mappings}}
    return prim


def head_uv(uv):
    # Pack the eyelid and temple islands into a 1K square at original texel density.
    origin = np.where((uv[:, 0] < 0.5)[:, None], [0, 0.25], [0.5, 0.5])
    return (uv - origin) * 2


def head_maps(maps, grid):
    # The left strip holds the eyelid. The remainder comes from the facial island.
    def crop(src):
        result = src[1024:, 1024:].copy()
        result[:, :224] = src[512:1536, :224]
        return result

    xyz = crop(grid)[:, :, :3]
    pixels = crop(maps)
    mask = xyz[:, :, 1] > 1.58
    for label in INJURIES:
        current = pixels.copy()
        if label != "Intact":
            region = current[mask]
            damage(xyz[mask], region, label)
            current[mask] = region
        write_maps(current, material("Head" if label == "Intact" else label), label)


def build_body(jaws):
    p, idx, ws = posed(base, W)
    p = relief(p)
    tri = bodyfaces[:, :, 0]
    n = normals_for(p, tri)
    changes = {}
    for key in TARGETS:
        if key in BUILDS:
            altered = physique(p, key)
            delta = altered - p
            assert np.abs(delta[p[:, 1] < 0.9, 1]).max() < 1e-5
            assert np.linalg.norm(delta, axis=1).max() < (0.26 if key == "Bloated" else 0.08)
        elif key in MOUTHS:
            altered = jaws[key][0]
        else:
            altered = wound_shape(p, key)
        changes[key] = (altered - p, normals_for(altered, tri) - n)
    uv = bodyuv * [1, -1] + [0, 1]
    # Keep both triangles of each original quad together for Blender editing.
    region = (p[:, 1] > 1.581) & (p[:, 0] < 0.001)
    split = np.repeat(region[tri].reshape(-1, 6).all(1), 2)
    local_uv = head_uv(uv)
    assert np.all((local_uv[bodyfaces[split, :, 1]] >= 0) & (local_uv[bodyfaces[split, :, 1]] <= 1))
    slots = []
    for finish in FINISHES:
        slots.append(len(j["materials"]))
        bake(p, n, uv, bodyfaces, material("Body" if finish == "Original" else finish), finish)
    return [
        pack("Body", p, idx, ws, n, uv, bodyfaces[~split], changes, slots),
        pack("Head", p, idx, ws, n, local_uv, bodyfaces[split], changes, [1, 2, 3]),
    ]


def build_feature(name, source, jaws):
    v, uv, f, w = source
    p, idx, ws = posed(v, w)
    tri = f[:, :, 0]
    changes = {}
    colors = None
    slots = []
    if name == "Eyes":
        for i, label in enumerate(EYES):
            slots.append(len(j["materials"]))
            mat = material(name if i == 0 else label)
            mat["pbrMetallicRoughness"].update(
                baseColorTexture=image(label, eye_surface(label)), roughnessFactor=0.27
            )
    else:
        colors = dentition(p, tri)
        teeth = np.asarray(
            Image.open(SRC / "teeth/teeth_base/teeth.png").convert("RGB").resize((512, 512)), float
        )
        slots.append(len(j["materials"]))
        material(name)["pbrMetallicRoughness"].update(
            baseColorTexture=image(name, teeth * [0.76, 0.62, 0.44]), roughnessFactor=0.86
        )
    n = normals_for(p, tri)
    if name == "Teeth":
        for key, (_, bite) in jaws.items():
            changes[key] = (bite - p, normals_for(bite, tri) - n)
    return pack(name, p, idx, ws, n, uv * [1, -1] + [0, 1], f, changes, slots, colors)


if __name__ == "__main__":
    from trail_crew import outfit

    sculpt()
    jaws = jaw_shapes()
    j["asset"]["generator"] = "zombieForest infected.py"
    j["extensionsRequired"] = ["EXT_texture_webp"]
    j["extensionsUsed"] = ["EXT_texture_webp", VARIANTS]
    j["extensions"] = {VARIANTS: {"variants": []}}
    parts = build_body(jaws)
    parts.append(build_feature("Eyes", layer("eyes/low-poly")[0], jaws))
    parts.append(build_feature("Teeth", layer("teeth/teeth_base")[0], jaws))
    outfit(parts)
    j["meshes"] = [
        {
            "name": "Hollow",
            "primitives": parts,
            "weights": [0] * len(TARGETS),
            "extras": {"targetNames": TARGETS, "builds": BUILDS, "mouths": MOUTHS},
        }
    ]
    next(n for n in j["nodes"] if "mesh" in n)["name"] = "Hollow"
    save_glb(ROOT / "public/models/characters/hollow.glb")

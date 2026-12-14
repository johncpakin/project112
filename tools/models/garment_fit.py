"""Offline fit against Hollow's actual sculpt in the Ch10 bind pose (metres)."""

from functools import lru_cache

import numpy as np
from human_rig import W, base, bodyfaces, posed
from infected import bell, neighbors, normals_for, physique, relief, sat
from scipy.spatial import cKDTree


@lru_cache(maxsize=5)
def surface(build):
    skin, joints, weights = posed(base, W)
    skin = physique(relief(skin), build)
    faces = bodyfaces[:, :, 0]
    return skin, normals_for(skin, faces), joints, weights


@lru_cache(maxsize=5)
def samples(build):
    # Sample triangle interiors as well as vertices so sparse areas of the back
    # have the same influence as the much denser collar and arm loops.
    p, n, _, _ = surface(build)
    f = bodyfaces[:, :, 0]
    y = p[f, 1].mean(1)
    f = f[(y > 0.9) & (y < 1.525)]
    bary = np.array([(a, b, 4 - a - b) for a in range(5) for b in range(5 - a)]) / 4

    def interp(arr):
        return np.einsum("ij,kjl->kil", bary, arr[f]).reshape(-1, 3)

    normals = interp(n)
    normals /= np.maximum(np.linalg.norm(normals, axis=1, keepdims=True), 1e-8)
    return cKDTree(interp(p)), normals


def gap(points, build):
    tree, n = samples(build)
    distance, index = tree.query(points, k=12)
    w = 1 / (0.004 + distance) ** 2
    w /= w.sum(1, keepdims=True)
    direction = (n[index] * w[:, :, None]).sum(1)
    direction /= np.maximum(np.linalg.norm(direction, axis=1, keepdims=True), 1e-8)
    distance = ((points[:, None] - tree.data[index]) * n[index]).sum(2)
    return (distance * w).sum(1), direction


def fit(points, triangles, build, ease, *, loose=0.22):
    """Relax a displacement field over each continuous panel. Keep seams,
    folds and openings, limiting correction near cuffs and waistbands."""
    fixed = np.asarray(ease) <= 0
    if fixed.all():
        return points
    x, y, _ = points.T
    edge = sat((y - 0.937) * 15) * sat((1.559 - y) * 29) * sat((0.721 - abs(x)) * 25)
    edge[fixed] = 0
    # More room at the hem for the trouser waistband.
    target = ease + 0.007 * bell((y - 1.04) / 0.068)
    adj = neighbors(triangles, len(points))
    dist, normal = gap(points, build)
    shift = (target - dist).clip(-0.071, 0.02)
    shift *= np.where(shift < 0, 1 - loose, 0.89) * edge
    correction = normal * shift[:, None]
    # Avoid drawing hanging cloth vertically up the ribs.
    correction[:, 1] *= 0.18 + 0.75 * sat((abs(x) - 0.14) * 10) + 0.7 * sat((y - 1.46) * 21)
    for _ in range(5):
        correction = 0.55 * correction + 0.45 * (adj @ correction)
        correction[fixed] = 0
    result = points + correction
    # Restore clearance lost during smoothing. This step is done per build,
    # once at asset generation time, never in the crowd's render loop.
    dist, normal = gap(result, build)
    push = np.clip(0.66 * target - dist, 0, 0.016) * edge
    result += normal * push[:, None]
    return result

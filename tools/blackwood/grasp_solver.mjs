// Finds hand poses by touch. A hand is placed against the real mesh, the palm
// slides in until it lands, then every finger closes joint by joint until its
// skin meets the surface. Used by bake_grasps.mjs and the contact tests.
import '../game_sim/shim.mjs';
import * as T from 'three';

const V = T.Vector3;
// Finger direction, palm normal and index side of each glove in its own frame.
const frames = {
  L: { f: new V(1, 0, 0), n: new V(0, 1, 0), i: new V(0, 0, -1), curl: new V(0, 0, 1) },
  R: { f: new V(0, 0, -1), n: new V(-1, 0, 0), i: new V(0, 1, 0), curl: new V(0, 1, 0) },
};
const digits = ['Index', 'Middle', 'Ring', 'Little', 'Thumb'];

// Signed distance on a grid. Each closed island is filled on its own, so the
// overlapping shells of the prop art still count as solid.
export function field(meshes, cell = 0.0015, region = null) {
  const tris = [], box = new T.Box3(), v = [new V(), new V(), new V()];
  for (const { geometry: g, matrix } of meshes) {
    const p = g.attributes.position, n = g.index ? g.index.count : p.count, at = (i) => (g.index ? g.index.getX(i) : i);
    const parent = Int32Array.from({ length: p.count }, (_, i) => i), seen = new Map();
    const find = (i) => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
    for (let i = 0; i < p.count; i++) {
      const k = Math.round(p.getX(i) * 2e5) + ',' + Math.round(p.getY(i) * 2e5) + ',' + Math.round(p.getZ(i) * 2e5);
      if (seen.has(k)) parent[find(i)] = find(seen.get(k)); else seen.set(k, i);
    }
    for (let i = 0; i < n; i += 3) { const a = find(at(i)); parent[find(at(i + 1))] = a; parent[find(at(i + 2))] = a; }
    const id = new Map(), first = tris.length;
    for (let i = 0; i < n; i += 3) {
      for (let j = 0; j < 3; j++) box.expandByPoint(v[j].fromBufferAttribute(p, at(i + j)).applyMatrix4(matrix));
      const root = find(at(i));
      if (!id.has(root)) id.set(root, id.size);
      (tris[first + id.get(root)] ??= []).push(v.flatMap((q) => q.toArray()));
    }
  }
  if (region) box.intersect(region);
  box.expandByScalar(0.03);
  const size = box.getSize(new V()), nx = Math.ceil(size.x / cell), ny = Math.ceil(size.y / cell), nz = Math.ceil(size.z / cell);
  const solid = new Uint8Array(nx * ny * nz), o = box.min;
  for (const island of tris) {
    if (!island) continue;
    const hits = new Map();
    for (const [ax, ay, az, bx, by, bz, cx, cy, cz] of island) {
      const area = (by - ay) * (cz - az) - (bz - az) * (cy - ay);
      if (Math.abs(area) < 1e-14) continue;
      const y0 = Math.max(0, Math.ceil((Math.min(ay, by, cy) - o.y) / cell - 0.5)), y1 = Math.min(ny - 1, Math.floor((Math.max(ay, by, cy) - o.y) / cell - 0.5));
      const z0 = Math.max(0, Math.ceil((Math.min(az, bz, cz) - o.z) / cell - 0.5)), z1 = Math.min(nz - 1, Math.floor((Math.max(az, bz, cz) - o.z) / cell - 0.5));
      for (let j = y0; j <= y1; j++) for (let k = z0; k <= z1; k++) {
        const y = o.y + (j + 0.5) * cell + 1.3e-7, z = o.z + (k + 0.5) * cell + 0.7e-7;
        const u = ((y - ay) * (cz - az) - (z - az) * (cy - ay)) / area, w = ((by - ay) * (z - az) - (bz - az) * (y - ay)) / area;
        if (u < 0 || w < 0 || u + w > 1) continue;
        const key = j * nz + k;
        if (!hits.has(key)) hits.set(key, []);
        hits.get(key).push(ax + u * (bx - ax) + w * (cx - ax));
      }
    }
    for (const [key, xs] of hits) {
      xs.sort((a, b) => a - b);
      for (let i = 0; i + 1 < xs.length; i += 2)
        for (let x = Math.max(0, Math.ceil((xs[i] - o.x) / cell - 0.5)); x <= Math.min(nx - 1, (xs[i + 1] - o.x) / cell - 0.5); x++) solid[x * ny * nz + key] = 1;
    }
  }
  // Two chamfer sweeps each way are within a few percent of the true distance.
  const spread = (inside) => {
    const d = new Float32Array(solid.length);
    for (let i = 0; i < d.length; i++) d[i] = solid[i] === inside ? 1e3 : 0;
    const steps = [];
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) {
      const s = (a * ny + b) * nz + c;
      if (s < 0) steps.push([s, Math.hypot(a, b, c)]);
    }
    for (const dir of [1, -1]) for (let a = 1; a < nx - 1; a++) for (let b = 1; b < ny - 1; b++) for (let c = 1; c < nz - 1; c++) {
      const i = dir > 0 ? (a * ny + b) * nz + c : ((nx - 1 - a) * ny + (ny - 1 - b)) * nz + (nz - 1 - c);
      let m = d[i];
      if (m === 0) continue;
      for (const [s, l] of steps) { const q = d[i + dir * s] + l; if (q < m) m = q; }
      d[i] = m;
    }
    return d;
  };
  const out = spread(0), ins = spread(1);
  const grid = new Float32Array(solid.length);
  for (let i = 0; i < grid.length; i++) grid[i] = (out[i] > 0 ? out[i] - 0.5 : 0.5 - ins[i]) * cell;
  return (x, y, z) => {
    const a = (x - o.x) / cell - 0.5, b = (y - o.y) / cell - 0.5, c = (z - o.z) / cell - 0.5;
    if (a < 0 || b < 0 || c < 0 || a >= nx - 1 || b >= ny - 1 || c >= nz - 1) return 0.03;
    const i = a | 0, j = b | 0, k = c | 0, u = a - i, v = b - j, w = c - k, q = (i * ny + j) * nz + k, X = ny * nz;
    const l = (p) => grid[p] * (1 - w) + grid[p + 1] * w;
    return (l(q) * (1 - v) + l(q + nz) * v) * (1 - u) + (l(q + X) * (1 - v) + l(q + X + nz) * v) * u;
  };
}

export function meshesOf(root, frame = root) {
  root.updateWorldMatrix(true, true);
  const inv = new T.Matrix4().copy(frame.matrixWorld).invert(), out = [];
  root.traverse((m) => { if (m.isMesh) out.push({ geometry: m.geometry, matrix: new T.Matrix4().multiplyMatrices(inv, m.matrixWorld) }); });
  return out;
}

// Points of the skin, grouped by the bone that carries them.
export function handModel(actor, side) {
  const grip = actor[side === 'L' ? 'left' : 'right'], S = frames[side];
  const q = grip.quaternion.clone(), p = grip.position.clone();
  grip.position.set(0, 0, 0); grip.quaternion.identity();
  actor.pose(side, null);
  const scene = actor.scene, parent = scene.parent;
  parent?.remove(scene);
  scene.updateMatrixWorld(true);
  const points = new Map(), v = new V(), inv = new T.Matrix4();
  scene.traverse((m) => {
    if (!m.isSkinnedMesh) return;
    const { position, skinIndex, skinWeight } = m.geometry.attributes;
    for (let i = 0; i < position.count; i++) {
      let best = 0;
      for (let c = 1; c < 4; c++) if (skinWeight.getComponent(i, c) > skinWeight.getComponent(i, best)) best = c;
      const bone = m.skeleton.bones[skinIndex.getComponent(i, best)];
      if (!bone.name.endsWith('_' + side) || /^(Sleeve|Forearm)/.test(bone.name)) continue;
      m.getVertexPosition(i, v).applyMatrix4(m.matrixWorld);
      if (bone.name.startsWith('Palm') && Math.abs(v.dot(S.i)) > 0.05) continue;
      v.applyMatrix4(inv.copy(bone.matrixWorld).invert());
      if (!points.has(bone)) points.set(bone, []);
      points.get(bone).push(v.x, v.y, v.z);
    }
  });
  grip.quaternion.copy(q); grip.position.copy(p);
  parent?.add(scene);
  const bone = (n) => scene.getObjectByName(n + '_' + side);
  return { side, grip, S, points, palm: bone('Palm'), joints: digits.map((d) => [1, 2, 3].map((k) => bone(d + '_0' + k))) };
}

const dirs = new T.Matrix4();
export function orient(side, f, n, out = new T.Quaternion()) {
  const S = frames[side], F = f.clone().normalize(), N = n.clone().addScaledVector(F, -n.dot(F)).normalize();
  const to = dirs.makeBasis(F, N, new V().crossVectors(F, N)).clone();
  const from = new T.Matrix4().makeBasis(S.f, S.n, new V().crossVectors(S.f, S.n));
  return out.setFromRotationMatrix(to.multiply(from.transpose()));
}

// Joint order of a pose: four fingers x three curls, fan, then the thumb's
// swing, opposition and two bends. Radians from the sculpted bind pose.
export const OPEN = [-0.5, -0.8, -0.55, -0.46, -0.76, -0.55, -0.42, -0.72, -0.5, -0.38, -0.66, -0.45, 0.5, 0.45, -0.1, -0.15, -0.1];

export function solve(actor, hand, sdf, spec) {
  const { side, grip, S, points, palm, joints } = hand;
  const f = new V(...spec.f), n = new V(...spec.n);
  const q = orient(side, f, n), at = new V(...spec.at).multiplyScalar(0.001);
  const lead = (spec.lead ?? 18) / 1000, drop = (spec.along ?? 0) / 1000;
  const N = S.n.clone().applyQuaternion(q), from = S.f.clone().multiplyScalar(lead).addScaledVector(S.i, drop).applyQuaternion(q);
  const base = at.clone().sub(from);
  const angles = [...OPEN];
  const skin = spec.skin ?? 0.0012, v = new V();
  const place = (d) => { grip.position.copy(base).addScaledVector(N, d); grip.quaternion.copy(q); };
  const refresh = () => { actor.pose(side, angles); grip.updateMatrixWorld(true); };
  // matrixWorld includes parents, so detach while solving.
  const scene = actor.scene, parent = scene.parent;
  parent?.remove(scene);
  scene.updateMatrixWorld(true);
  const near = (bone) => {
    const list = points.get(bone), e = bone.matrixWorld.elements;
    let m = 1;
    for (let i = 0; i < list.length; i += 3) {
      const x = list[i], y = list[i + 1], z = list[i + 2];
      const d = sdf(e[0] * x + e[4] * y + e[8] * z + e[12], e[1] * x + e[5] * y + e[9] * z + e[13], e[2] * x + e[6] * y + e[10] * z + e[14]);
      if (d < m) m = d;
    }
    return m;
  };
  // Palm lands first. Back off from deep contact until only the skin presses.
  let depth = 0.09;
  if (spec.fixed) depth = spec.fixed / 1000;
  else {
    refresh();
    const lim = -(spec.press ?? 1.5) / 1000;
    for (depth = -0.12; depth < 0.1; depth += 0.001) { place(depth); scene.updateMatrixWorld(true); if (near(palm) < lim) break; }
    depth -= 0.001 + (spec.gap ?? 0) / 1000;
  }
  place(depth);
  refresh();
  const lo = [-0.62, -0.95, -0.6], hi = spec.max ?? [0.75, 0.62, 0.42];
  for (let d = 0; d < 4; d++) {
    const free = spec.free?.[d];
    if (free) { for (let s = 0; s < 3; s++) angles[d * 3 + s] = free[s]; refresh(); continue; }
    const locked = [false, false, false], start = spec.start ?? lo;
    for (let s = 0; s < 3; s++) angles[d * 3 + s] = start[s];
    refresh();
    // Open a finger that begins inside the prop before closing it.
    for (let k = 0; k < 30 && Math.min(...joints[d].map(near)) < -skin; k++) { angles[d * 3] -= 0.03; refresh(); }
    for (let k = 0; k < 90 && !locked.every(Boolean); k++) {
      for (let s = 0; s < 3; s++) {
        if (locked[s]) continue;
        const i = d * 3 + s, was = angles[i];
        angles[i] = Math.min(hi[s], was + [0.028, 0.034, 0.024][s]);
        refresh();
        let hit = 3;
        for (let j = s; j < 3; j++) if (near(joints[d][j]) < -skin) { hit = j; break; }
        if (hit < 3) { angles[i] = was; refresh(); for (let j = 0; j <= s; j++) locked[j] = true; }
        else if (angles[i] >= hi[s]) locked[s] = true;
      }
    }
  }
  if (spec.fan != null) angles[12] = spec.fan; else angles[12] = 0;
  refresh();
  if (spec.thumb) { for (let s = 0; s < 4; s++) angles[13 + s] = spec.thumb[s]; refresh(); }
  else {
    // The thumb has a saddle joint, so search it and keep the pose that lays
    // the most of its last two segments on the surface without strain.
    let best = Infinity, pick;
    const T3 = joints[4], want = spec.oppose ?? -0.4;
    // Pinch across from the first two fingertips where the hand allows it.
    const tips = joints[0][2].getWorldPosition(new V()).add(joints[1][2].getWorldPosition(v)).multiplyScalar(0.5);
    for (let a = -1.0; a <= 1.3; a += 0.12) for (let b = -1.3; b <= 0.7; b += 0.14) for (let c = -0.7; c <= 0.5; c += 0.2) {
      angles[13] = a; angles[14] = b; angles[15] = c; angles[16] = c * 0.8;
      refresh();
      const base = near(T3[0]);
      if (base < -0.003) continue;
      const mid = near(T3[1]), tip = near(T3[2]);
      if (mid < -0.0018 || tip < -0.0018) continue;
      const score = spec.openThumb ? (a - 0.7) ** 2 + (b - 0.1) ** 2 + 0.5 * (c + 0.1) ** 2 : Math.abs(tip) * 260 + Math.max(0, mid - 0.004) * 60 + 0.18 * (a - 0.2) ** 2 + 0.22 * (b - want) ** 2 + 0.35 * (c + 0.05) ** 2 + 9 * T3[2].getWorldPosition(v).distanceTo(tips);
      if (score < best) { best = score; pick = angles.slice(13); }
    }
    if (!pick) pick = [0.9, -0.2, -0.1, -0.1];
    for (let s = 0; s < 4; s++) angles[13 + s] = pick[s];
    refresh();
  }
  const report = { palm: near(palm), fingers: joints.map((j) => j.map(near)) };
  parent?.add(scene);
  return { p: grip.position.toArray(), q: grip.quaternion.toArray(), a: angles.slice(), report };
}

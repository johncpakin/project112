// Bake the shared hands and one motion file per gun.
//   node tools/retarget/bake.mjs            hands and every gun
//   node tools/retarget/bake.mjs mp5 ak     only these guns
import { mkdirSync, statSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as T from 'three';
import { GUNS } from './guns.mjs';
import { DONORS } from './donors.mjs';
import { copyHand, rotOf, sharedHands, sleeve, smooth, stageOf } from './core.mjs';
import { bend, press, propPoints, slices } from './touch.mjs';
import { read } from '../weapons_packs_build.mjs';

const V = T.Vector3, M = T.Matrix4, Q = T.Quaternion, ONE = new V(1, 1, 1);
const ROOT = fileURLToPath(new URL('../../', import.meta.url)), OUT = ROOT + 'public/models/weapons/hands/', TMP = ROOT + 'assets/raw/weapons/packs/_build/';
mkdirSync(OUT, { recursive: true });
mkdirSync(TMP, { recursive: true });
const cli = (...args) => { const r = spawnSync('npx', ['-y', '@gltf-transform/cli', ...args], { cwd: ROOT, encoding: 'utf8' }); if (r.status) throw new Error(r.stderr + r.stdout); };
const hands = sharedHands();
const sideNames = (s) => { const h = hands.sides[s]; return [h.shoulder, h.elbow, h.wrist, h.palm, ...h.thumb, ...h.rows.flat()].map((j) => j.name); };
// Parent of each joint, so blends between clips bend at the joints.
const parents = new Map();
for (const s of 'LR') {
  const h = hands.sides[s];
  parents.set(h.shoulder.name, null); parents.set(h.elbow.name, h.shoulder.name); parents.set(h.wrist.name, h.elbow.name); parents.set(h.palm.name, h.wrist.name);
  for (const c of [h.thumb, ...h.rows]) c.forEach((j, k) => parents.set(j.name, k ? c[k - 1].name : h.wrist.name));
}
const JOINTS = [...sideNames('L'), ...sideNames('R')];
export const clean = (n) => n.replace(/_0?\d+$/, '');

function writer() {
  const chunks = [], views = [], accessors = [];
  let size = 0;
  const push = (data, type, extra = {}, raw = false) => {
    const b = Buffer.from(data.buffer, data.byteOffset, data.byteLength), pad = (4 - (size % 4)) % 4;
    if (pad) { chunks.push(Buffer.alloc(pad)); size += pad; }
    views.push({ buffer: 0, byteOffset: size, byteLength: b.length });
    chunks.push(b); size += b.length;
    if (raw) return views.length - 1;
    const ct = { Uint8Array: 5121, Uint16Array: 5123, Uint32Array: 5125, Float32Array: 5126 }[data.constructor.name];
    accessors.push({ bufferView: views.length - 1, componentType: ct, count: data.length / { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[type], type, ...extra });
    return accessors.length - 1;
  };
  const save = (file, json) => {
    if (size % 4) { chunks.push(Buffer.alloc(4 - (size % 4))); size += 4 - (size % 4); }
    let js = Buffer.from(JSON.stringify({ ...json, accessors, bufferViews: views, buffers: [{ byteLength: size }] }));
    js = Buffer.concat([js, Buffer.alloc((4 - (js.length % 4)) % 4, 32)]);
    const u = (...n) => { const x = Buffer.alloc(n.length * 4); n.forEach((v, i) => x.writeUInt32LE(v, i * 4)); return x; };
    writeFileSync(file, Buffer.concat([u(0x46546c67, 2, 28 + js.length + size, js.length, 0x4e4f534a), js, u(size, 0x004e4942), ...chunks]));
  };
  return { push, save };
}
const credit = (id) => read(DONORS[id].file).json.asset.extras;

// ---------------------------------------------------------------- the one pair of hands
function bakeHands() {
  const g = read(DONORS.double.file), { json } = g, w = writer();
  const ni = json.nodes.findIndex((n) => n.mesh !== undefined && /arm/i.test(json.meshes[n.mesh].name)), skin = json.skins[json.nodes[ni].skin];
  const prim = json.meshes[json.nodes[ni].mesh].primitives[0], mat = json.materials[prim.material];
  // Leaf and tip joints fold into the nearest joint we drive.
  const drive = skin.joints.map((j) => {
    let o = hands.S.nodes[j];
    while (o && !JOINTS.includes(o.name)) o = o.parent;
    return o ? JOINTS.indexOf(o.name) : 0;
  });
  // Skin in the reference pose: scaled metres, bind matrices from the same pose.
  const P = g.get(prim.attributes.POSITION).data, N = g.get(prim.attributes.NORMAL).data, J = g.get(prim.attributes.JOINTS_0).data, W = g.get(prim.attributes.WEIGHTS_0).data;
  const ib = g.get(skin.inverseBindMatrices).data, bones = skin.joints.map((j, k) => new M().fromArray(ib, k * 16).premultiply(hands.S.nodes[j].matrixWorld));
  const pos = new Float32Array(P.length), nor = new Float32Array(N.length), v = new V(), a = new V(), b = new V();
  const lo = [9, 9, 9], hi = [-9, -9, -9];
  for (let i = 0; i < P.length / 3; i++) {
    a.set(0, 0, 0); b.set(0, 0, 0);
    let sum = 0;
    for (let c = 0; c < 4; c++) {
      const k = W[i * 4 + c];
      if (!k) continue;
      sum += k;
      a.addScaledVector(v.fromArray(P, i * 3).applyMatrix4(bones[J[i * 4 + c]]), k);
      b.addScaledVector(v.fromArray(N, i * 3).transformDirection(bones[J[i * 4 + c]]), k);
    }
    a.multiplyScalar(hands.scale / sum).toArray(pos, i * 3);
    b.normalize().toArray(nor, i * 3);
    a.toArray().forEach((x, c) => { lo[c] = Math.min(lo[c], x); hi[c] = Math.max(hi[c], x); });
  }
  const joints = new Uint8Array(J.length).map((_, i) => (W[i] ? drive[J[i]] : 0));
  const ref = new Map(['L', 'R'].flatMap((s) => { const h = hands.sides[s]; return [h.shoulder, h.elbow, h.wrist, h.palm, ...h.thumb, ...h.rows.flat()].map((j) => [j.name, new M().compose(j.p, j.q, ONE)]); }));
  const nodes = [], ids = new Map();
  JOINTS.forEach((n) => { ids.set(n, nodes.length); nodes.push({ name: clean(n) }); });
  const tops = [];
  JOINTS.forEach((n) => {
    const p = parents.get(n), m = p ? ref.get(p).clone().invert().multiply(ref.get(n)) : ref.get(n), t = new V(), q = new Q(), s = new V();
    m.decompose(t, q, s);
    Object.assign(nodes[ids.get(n)], { translation: t.toArray(), rotation: q.toArray() });
    if (p) (nodes[ids.get(p)].children ??= []).push(ids.get(n)); else tops.push(ids.get(n));
  });
  const inv = new Float32Array(JOINTS.length * 16);
  JOINTS.forEach((n, i) => ref.get(n).clone().invert().toArray(inv, i * 16));
  const T0 = (i) => g.get(i).data, idx = Uint32Array.from(T0(prim.indices));
  const uses = JSON.stringify(mat), usedTex = [...uses.matchAll(/"index":(\d+)/g)].map((m) => +m[1]);
  const textures = json.textures.map((t) => t), images = json.images.map((im, i) => {
    const used = usedTex.some((t) => json.textures[t].source === i), bv = json.bufferViews[im.bufferView], o = bv.byteOffset ?? 0;
    return { name: im.name, mimeType: im.mimeType, bufferView: w.push(new Uint8Array(used ? g.bin.subarray(o, o + bv.byteLength) : g.bin.subarray(o, o + bv.byteLength)), '', {}, true) };
  });
  nodes.push({ name: 'Hands', mesh: 0, skin: 0 });
  w.save(TMP + 'hands.glb', {
    asset: { ...json.asset, extras: { ...json.asset.extras, modified: 'zombieForest tools/retarget/bake.mjs: arms only, rescaled, tip joints merged' } },
    scene: 0, scenes: [{ nodes: [...tops, nodes.length - 1] }], nodes, materials: [{ ...mat, name: 'Hands' }], textures, images, samplers: json.samplers,
    extensionsUsed: json.extensionsUsed, extensionsRequired: json.extensionsRequired,
    meshes: [{ name: 'Hands', primitives: [{ material: 0, indices: w.push(idx, 'SCALAR'), attributes: {
      POSITION: w.push(pos, 'VEC3', { min: lo, max: hi }), NORMAL: w.push(nor, 'VEC3'), TEXCOORD_0: w.push(Float32Array.from(T0(prim.attributes.TEXCOORD_0)), 'VEC2'),
      JOINTS_0: w.push(joints, 'VEC4'), WEIGHTS_0: w.push(Float32Array.from(W), 'VEC4') } }] }],
    skins: [{ joints: JOINTS.map((n) => ids.get(n)), inverseBindMatrices: w.push(inv, 'MAT4') }],
  });
  cli('prune', TMP + 'hands.glb', TMP + 'hands2.glb', '--keep-leaves', 'true');
  cli('webp', TMP + 'hands2.glb', OUT + 'hands.glb', '--quality', '90');
  console.log('hands', JOINTS.length, 'joints', (statSync(OUT + 'hands.glb').size / 1e6).toFixed(2) + ' MB');
}

// ---------------------------------------------------------------- one gun
export function perform(id) {
  const G = GUNS[id], S = stageOf(G.donor, G.fwd, G.up, hands), FPS = 60;
  const origin = (m) => new V().setFromMatrixPosition(m);
  const idleAt = [G.clips.idle[0], G.clips.idle[1] ?? 0];
  const raw = (clip, t) => {
    const s = S.at(clip, t), inv = s.gun.clone().invert();
    return { gun: s.gun, inv, L: copyHand(hands.sides.L, s.L), R: copyHand(hands.sides.R, s.R), rel: (m) => m && inv.clone().multiply(m), s };
  };
  // Our grip sits where the donor's was: in the middle of the right hand.
  const rest = raw(...idleAt), grip = rest.R.centre.clone().applyMatrix4(rest.inv).add(new V(...(G.grip ?? [0, 0, 0])));
  const toProp = new M().makeTranslation(grip.clone().negate()), fromProp = new M().makeTranslation(grip);
  const inProp = (r, m) => (m ? toProp.clone().multiply(r.rel(m)) : null), point = (r, p) => p.clone().applyMatrix4(r.inv).applyMatrix4(toProp);
  const seat = { mag: inProp(rest, rest.s.mag), spare: inProp(rest, rest.s.spare), rack: inProp(rest, rest.s.rack) };
  // A shell has no place in the gun at rest. Its home is where the hand pushes it in.
  if (G.homeAt) { const h = raw(...G.homeAt.map((v, i) => (i ? v : G.clips[v].src))); seat.mag = inProp(h, h.s.mag); }
  const support = point(rest, rest.L.centre), want = G.support ?? G.gripL;
  const supportOff = new V(...want).sub(support);
  const pts = propPoints(id), gripAt = point(rest, rest.R.centre);
  const shapes = {
    grip: slices(pts.body, G.stock ? 'z' : 'y', (p) => (G.stock ? p.z > -0.02 && p.z < 0.12 && p.y < 0.075 : p.y < 0.03 && Math.abs(p.z) < 0.06 && p.y > -0.066)),
    support: slices(G.supportIs === 'moving' ? pts.moving : G.supportIs === 'none' ? [] : pts.body, 'z', (p) => p.z < want[2] + 0.12 && p.z > want[2] - 0.12 && p.y < want[1] + 0.045),
    mag: G.shell ? null : slices(pts.loose ?? pts.moving, 'y', (p) => p.y < 0.03),
  };
  const report = { support: supportOff.toArray() };

  const clips = {};
  for (const [name, spec] of Object.entries(G.clips)) {
    const O = Array.isArray(spec) ? { src: spec[0], from: spec[1], to: spec[2] } : spec;
    const from = O.from ?? 0, to = O.to ?? S.D.S.duration(O.src);
    const length = O.warp ? O.warp.at(-1)[0] : to - from;
    const track = (keys, t) => { let i = 0; while (i < keys.length - 2 && t >= keys[i + 1][0]) i++; const a = keys[i], b = keys[i + 1], u = T.MathUtils.clamp((t - a[0]) / (b[0] - a[0]), 0, 1); return [a, b, u]; };
    const srcTime = (t) => { if (!O.warp) return Math.min(from + t, S.D.S.duration(O.src)); const [a, b, u] = track(O.warp, t); return T.MathUtils.lerp(a[1], b[1], u); };
// Runs through its keys without stopping at each one.
    const flow = (keys, t, c) => {
      let i = 0;
      while (i < keys.length - 2 && t >= keys[i + 1][0]) i++;
      const y = (k) => keys[k][1][c], slope = (k) => (y(k + 1) - y(k)) / (keys[k + 1][0] - keys[k][0]);
      const tan = (k) => { if (k === 0 || k === keys.length - 1) return 0; const l = slope(k - 1), r = slope(k); return l * r <= 0 ? 0 : (2 * l * r) / (l + r); };
      const h = keys[i + 1][0] - keys[i][0], x = T.MathUtils.clamp((t - keys[i][0]) / h, 0, 1), x2 = x * x, x3 = x2 * x;
      return y(i) * (2 * x3 - 3 * x2 + 1) + y(i + 1) * (3 * x2 - 2 * x3) + h * (tan(i) * (x3 - 2 * x2 + x) + tan(i + 1) * (x3 - x2));
    };
    const carry = (t) => (O.carry ? new V(...[0, 1, 2].map((c) => flow(O.carry, t, c))) : new V());
    const n = Math.max(2, Math.round(length * FPS) + 1), times = Float32Array.from({ length: n }, (_, k) => (k * length) / (n - 1));
    const frames = [...times].map((t) => ({ t, ...raw(O.src, srcTime(t)) }));

    // Donor action travel along the barrel, 0..1.
    const rackPos = frames.map((f) => (seat.rack ? origin(inProp(f, f.s.rack)).sub(origin(seat.rack)) : new V()));
    const rackTurn = frames.map((f) => (seat.rack ? rotOf(inProp(f, f.s.rack)).multiply(rotOf(seat.rack).invert()) : new Q()));
    const donorTravel = G.donorTravel ?? 0.001;
    const slid = rackPos.map((p) => T.MathUtils.clamp(p.z / donorTravel, 0, 1));

    // The barrels of the break-action carry the left hand and the shells.
    const fold = frames.map((_, k) => 2 * Math.atan2(rackTurn[k].x, rackTurn[k].w));
    const hingeM = (at, angle) => new M().makeTranslation(...at).multiply(new M().makeRotationX(angle)).multiply(new M().makeTranslation(...at.map((v) => -v)));
    const donorCarrier = (k) => (G.hinge ? inProp(frames[k], frames[k].s.rack).multiply(seat.rack.clone().invert()) : new M());
    const ourCarrier = (k) => (G.hinge ? hingeM(G.hinge, fold[k] * (G.hingeGain ?? 1)) : new M());

    // Each loose piece, as a movement away from its seat.
    const pieces = [];
    for (const [key, ours] of [['mag', G.seat ?? G.mag], ['spare', G.seat2 ?? G.seat ?? G.mag]]) {
      if (!seat[key] || !ours || O.handMag || G.pinched || (G.upright && key === 'spare')) continue;
      const path = frames.map((f, k) => donorCarrier(k).invert().multiply(inProp(f, f.s[key])));
      let home = seat[key];
      // A second magazine has no seat at rest: it is wherever the reload leaves it.
      if (key === 'spare' && !G.seat2) {
        const near = path.map((m) => origin(m).distanceTo(origin(seat.mag))), best = near.indexOf(Math.min(...near));
        if (near[best] > 0.03) continue;
        home = path[best];
        // Once it is in, the donor swaps the magazines back out of sight. Ours simply stays in.
        for (let k = best; k < path.length; k++) path[k] = home.clone();
      }
      const D = path.map((m) => m.clone().multiply(home.clone().invert())), mid = origin(home);
      const away = D.map((m) => mid.clone().applyMatrix4(m).distanceTo(mid));
      pieces.push({ key, D, away, ours: new V(...ours), donorAt: mid });
    }

    const out = frames.map(() => new Map()), tracks = { Gun: [], Rack: [], Mag: [], Mag2: [] };
    const centre = { L: frames.map((f, k) => point(f, f.L.centre).applyMatrix4(donorCarrier(k).invert())), R: frames.map((f) => point(f, f.R.centre)) };
    // Where the hand touches the piece, measured on the piece itself. The way out and the way in are
    // separate holds: many reloads drop the old magazine and carry in the new one with the same bone.
    for (const p of pieces) {
      const far = p.away.indexOf(Math.max(...p.away)), side = (p.side = G.magHand ?? 'L');
      p.live = p.away[far] > 0.03;
      if (!p.live) continue;
      const local = (k) => centre[side][k].clone().applyMatrix4(p.D[k].clone().invert());
      const hold = (k, probe, slack) => {
        if (k < 0) return null;
        const at = local(k), off = G.seat ? p.ours.clone().sub(p.donorAt) : p.ours.clone().sub(at);
        // Something in the hand stays put in the hand.
        const slip = local(Math.min(n - 1, Math.max(0, probe))).distanceTo(at);
        return { at, off, held: slip < slack };
      };
      const leave = p.away.findIndex((d) => d > 0.006) - 1;
      let home = -1;
      for (let k = far; k < n; k++) if (p.away[k] < 0.006) { home = k; break; }
      if (home < 0 && p.away[n - 1] < 0.02) home = n - 1;
      const out1 = hold(leave, leave + 12, G.shell ? 0.05 : 0.03), in1 = hold(home, home - 8, 0.06);
      p.phase = frames.map((_, k) => (k <= far ? out1 : in1) ?? out1 ?? in1);
      if (!p.phase[0]) { p.live = false; continue; }
      if (G.homeAt) p.phase = p.phase.map((h) => Object.assign(h, { held: true }));
      p.near = p.phase.map((h, k) => (h.held ? 1 - smooth(0.05, 0.11, centre[side][k].distanceTo(h.at.clone().applyMatrix4(p.D[k]))) : 0));
      const show = (h, k) => (h ? `${h.held ? 'held' : 'free'}@${times[k].toFixed(2)} ${h.off.toArray().map((x) => (x * 1000).toFixed(0))}` : '-');
      report[name + ':' + p.key] = show(out1, leave) + ' > ' + show(in1, home);
    }
    // First touch of the charging handle.
    const rackHand = G.rackHand, rackKeys = [];
    if (rackHand && G.rack) {
      for (let k = 1; k < n; k++) if (slid[k] > 0.12 && slid[k - 1] <= 0.12 && k > 6) { rackKeys.push({ k, at: centre[rackHand][k].clone().sub(rackPos[k]) }); break; }
      if (rackKeys[0]) report[name + ':rack'] = +times[rackKeys[0].k].toFixed(2);
    }

    const rides = [];
    if (O.handMag) { const at = centre.L[Math.round((O.handMag[0] / length) * (n - 1))]; rides.push([at, new V(...G.rack).sub(at)]); }
    // Shells pinched between thumb and finger: the pinch itself goes to the loading port.
    const pinch = (k) => point(frames[k], frames[k].L.tips[4].clone().add(frames[k].L.tips[0]).multiplyScalar(0.5));
    if (O.pinch) { const k = Math.round((O.pinch.at / length) * (n - 1)); rides.push([centre.L[k], new V(...G.port).sub(pinch(k))]); }

    for (let k = 0; k < n; k++) {
      const f = frames[k], gunM = f.gun.clone().multiply(fromProp);
      tracks.Gun.push(gunM);
      const Bo = ourCarrier(k), Bd = donorCarrier(k), carried = carry(f.t);
      const offsets = {};
      for (const side of 'LR') {
        const c = centre[side][k], keys = [];
        if (side === 'L') keys.push([support, supportOff]); else keys.push([point(rest, rest.R.centre), new V()]);
        for (const p of pieces) if (p.live && p.side === side) for (const h of new Set(p.phase)) if (h.held) keys.push([h.at, h.off]);
        for (const r of rackKeys) if (rackHand === side) keys.push([r.at.clone().add(rackPos[k]), new V(...G.rack).sub(r.at).add(new V(0, 0, slid[k] * G.travel - rackPos[k].z)).sub(new V(rackPos[k].x, rackPos[k].y, 0))]);
        if (side === 'L') keys.push(...rides);
        const o = new V();
        let sum = 1 / 0.2 ** 3;
        for (const [at, off] of keys) { const w = 1 / (c.distanceToSquared(at) + 4e-6) ** 1.5; o.addScaledVector(off, w); sum += w; }
        o.divideScalar(sum);
        if (side === 'L') o.lerp(supportOff, 1 - smooth(0.015, 0.06, c.distanceTo(support)));
        // On a seated magazine the hand and the magazine agree exactly.
        for (const p of pieces) if (p.live && p.side === side && p.near[k]) o.lerp(p.phase[k].off, p.near[k] * (1 - smooth(0.002, 0.06, p.away[k])));
        offsets[side] = o;
      }
      // Hands, in eye space.
      const poses = new Map();
      for (const side of 'LR') {
        const move = gunM.clone();
        if (side === 'L') move.multiply(Bo);
        move.multiply(new M().makeTranslation(offsets[side].clone().add(side === (G.magHand ?? 'L') ? carried : new V())));
        if (side === 'L') move.multiply(Bd.clone().invert());
        move.multiply(toProp).multiply(f.inv);
        f[side].moved = move;
        for (const [joint, { p, q }] of f[side].pose) poses.set(joint, move.clone().multiply(new M().compose(p, q, ONE)));
      }
      for (const side of 'LR') {
        const ref = hands.sides[side], was = f[side].pose.get(ref.wrist.name).p;
        for (const [joint, m] of sleeve(ref, poses.get(ref.wrist.name), f.s[side], was)) poses.set(joint, m);
      }
      // Fingertips onto our own surfaces.
      const inv = gunM.clone().invert(), byKey0 = Object.fromEntries(pieces.map((p) => [p.key, p]));
      const pieceM = (p) => Bo.clone().multiply(new M().makeTranslation(offsets[p.side].clone().sub(p.phase[k].off).multiplyScalar(p.near[k])).multiply(aboutOffset(p.D[k], p.phase[k].off)));
      for (const side of 'LR') {
        const holds = [];
        if (side === 'R') holds.push([shapes.grip, new M(), 1 - smooth(0.02, 0.05, centre.R[k].distanceTo(gripAt))]);
        else holds.push([shapes.support, Bo, 1 - smooth(0.012, 0.045, centre.L[k].distanceTo(support))]);
        for (const p of pieces) if (shapes.mag && p.live && p.side === side) holds.push([shapes.mag, pieceM(p), p.near[k]]);
        holds.sort((a, b) => b[2] - a[2]);
        const [shape, place, amount] = holds[0];
        if (!shape || amount < 0.01) continue;
        const h = hands.sides[side], toShape = inv.clone().premultiply(place.clone().invert()), back = toShape.clone().invert();
        [h.thumb, ...h.rows].forEach((chain, i) => {
          if (side === 'R' && i === 1) return; // the trigger finger keeps the animator's pose
          const mats = chain.map((j) => poses.get(j.name)), tip = f[side].tips[(i + 4) % 5].clone().applyMatrix4(f[side].moved);
          const local = tip.clone().applyMatrix4(toShape), goal = press(shape, local, i ? 0.0075 : 0.009);
          const gap = goal.distanceTo(local);
          const far = i ? 0.06 : 0.1;
          if (gap > far) return;
          bend(mats, tip, tip.clone().lerp(goal.applyMatrix4(back), amount * (1 - smooth(far * 0.6, far, gap))), i ? 0.6 : 1.2);
        });
      }
      f.poses = poses;
      for (const j of JOINTS) {
        const up = parents.get(j);
        out[k].set(j, up ? poses.get(up).clone().invert().multiply(poses.get(j)) : poses.get(j));
      }
      // Parts, as movements in the prop's own space.
      if (G.rackIs === 'hinge') tracks.Rack.push(Bo.clone());
      else if (G.rackIs === 'turnbolt') { const lift = Math.max(0, G.boltLift * T.MathUtils.clamp(Math.abs(2 * Math.asin(Math.min(1, Math.hypot(rackTurn[k].x, rackTurn[k].y, rackTurn[k].z)))) / 0.9, 0, 1)); tracks.Rack.push(hingeRoll(G.boltAxis, lift).premultiply(new M().makeTranslation(0, 0, slid[k] * G.travel))); }
      else { const s = O.rack ? T.MathUtils.lerp(track(O.rack, f.t)[0][1], track(O.rack, f.t)[1][1], track(O.rack, f.t)[2]) : slid[k]; tracks.Rack.push(new M().makeTranslation(0, 0, s * (G.travel ?? 0))); }
      const byKey = Object.fromEntries(pieces.map((p) => [p.key, p]));
      for (const [node, key] of [['Mag', 'mag'], ['Mag2', 'spare']]) {
        const p = byKey[key];
        let m = new M();
        if (O.pinch && node === 'Mag') {
          const lap = (f.t - O.pinch.from) % O.pinch.every, on = f.t >= O.pinch.from && f.t < O.pinch.until && lap < O.pinch.at - O.pinch.from + 0.05;
          const spin = rotOf(inProp(f, f.s.mag)).multiply(rotOf(seat.mag).invert());
          m = on ? new M().makeTranslation(pinch(k).add(offsets.L)).multiply(new M().makeRotationFromQuaternion(spin)).multiply(new M().makeTranslation(...G.seat.map((v) => -v))) : new M();
        } else if (O.handMag && node === 'Mag') {
          const w = poses.get(hands.sides.L.wrist.name), [a, b] = O.handMag;
          if (f.t >= a && f.t <= b) {
            const hold = gunM.clone().invert().multiply(w);
            tracks.held ??= hold.clone();
            m = hold.multiply(tracks.held.clone().invert());
          }
        } else if (p?.live) m = Bo.clone().multiply(new M().makeTranslation(offsets[p.side].clone().sub(p.phase[k].off).multiplyScalar(p.near[k])).multiply(aboutOffset(p.D[k], p.phase[k].off)));
        else if (p && G.rackIs === 'hinge') m = Bo.clone();
        else if (key === 'spare') m = new M().makeTranslation(0, -4, 0);
        if (G.upright && node === 'Mag') { const at = new V(...G.seat), to = at.clone().applyMatrix4(m); m = new M().makeTranslation(to.sub(at)); }
        tracks[node].push(m);
      }
    }
    clips[name] = { times, joints: out, tracks, frames, pieces, slid, fold };
  }
  return { clips, report, grip, G };
}
const hingeRoll = ([x, y], a) => new M().makeTranslation(x, y, 0).multiply(new M().makeRotationZ(a)).multiply(new M().makeTranslation(-x, -y, 0));
/** The donor piece's movement, carried over to our piece, which sits `off` away. */
const aboutOffset = (D, off) => new M().makeTranslation(off).multiply(D).multiply(new M().makeTranslation(off.clone().negate()));

function bakeGun(id) {
  const { clips, report, G } = perform(id), w = writer(), nodes = [], names = [...JOINTS.map(clean), 'Gun', 'Rack', 'Mag', 'Mag2'];
  names.forEach((name) => nodes.push({ name }));
  JOINTS.forEach((n, i) => { const p = parents.get(n); if (p) (nodes[JOINTS.indexOf(p)].children ??= []).push(i); });
  const gun = JOINTS.length;
  nodes[gun].children = [gun + 1, gun + 2, gun + 3];
  const roots = JOINTS.map((n, i) => (parents.get(n) ? -1 : i)).filter((i) => i >= 0).concat(gun);
  const animations = Object.entries(clips).map(([name, c]) => {
    const n = c.times.length, input = w.push(c.times, 'SCALAR', { min: [0], max: [c.times[n - 1]] }), channels = [], samplers = [];
    names.forEach((node, i) => {
      const t = new Float32Array(n * 3), r = new Float32Array(n * 4), p = new V(), q = new Q(), s = new V(), last = new Q();
      for (let k = 0; k < n; k++) {
        const m = i < gun ? c.joints[k].get(JOINTS[i]) : c.tracks[node][k];
        m.decompose(p, q, s);
        if (k && q.dot(last) < 0) q.set(-q.x, -q.y, -q.z, -q.w);
        last.copy(q);
        p.toArray(t, k * 3); q.toArray(r, k * 4);
        if (!nodes[i].rotation) Object.assign(nodes[i], { translation: p.toArray(), rotation: q.toArray() });
      }
      for (const [path, data, type] of [['translation', t, 'VEC3'], ['rotation', r, 'VEC4']]) {
        samplers.push({ input, output: w.push(data, type), interpolation: 'LINEAR' });
        channels.push({ sampler: samplers.length - 1, target: { node: i, path } });
      }
    });
    return { name, channels, samplers };
  });
  w.save(TMP + id + '_motion.glb', { asset: { version: '2.0', extras: { ...credit(G.donor), modified: 'zombieForest tools/retarget: movement only, retargeted to shared hands and another gun' } }, scene: 0, scenes: [{ nodes: roots }], nodes, animations });
  cli('resample', TMP + id + '_motion.glb', OUT + id + '.glb', '--tolerance', '0.0002');
  console.log(id.padEnd(7), (statSync(OUT + id + '.glb').size / 1e6).toFixed(2) + ' MB', JSON.stringify(report));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const want = process.argv.slice(2);
  if (!want.length || want.includes('hands')) bakeHands();
  for (const id of Object.keys(GUNS)) if (!want.length || want.includes(id)) bakeGun(id);
}

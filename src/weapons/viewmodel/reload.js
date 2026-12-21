// Plays the takes in defs/reloads.js. Everything is a function of clip time, so
// the studio can scrub in either direction and co-op clients agree.
import * as T from 'three';
import { grasps } from './grasps.js';
import { grips } from './grips.js';
import { paths } from './paths.js';
import { part, splitIslands } from './props.js';
import { handles, loose } from './reloadParts.js';
import { boltWork } from '../defs/reloads.js';

const V = T.Vector3, Q = T.Quaternion, M = T.Matrix4;
const clamp = T.MathUtils.clamp, lerp = T.MathUtils.lerp;
// Minimum jerk: how a hand actually starts and stops.
const reachEase = (x) => { x = clamp(x, 0, 1); return x * x * x * (x * (6 * x - 15) + 10); };
const ramp = (a, b, t) => reachEase((t - a) / Math.max(1e-6, b - a));
// Rises from a, peaks at b and is gone by c, with soft ends.
const hump = (x, a, b, c) => (x <= a || x >= c ? 0 : x < b ? reachEase((x - a) / (b - a)) : 1 - reachEase((x - b) / (c - b)));
const ONE = new V(1, 1, 1), X = new V(1, 0, 0), Z = new V(0, 0, 1);
const frame = (p, q) => new M().compose(p, q, ONE);

// Free finger shapes. Same order as the solved holds.
const SHAPES = {
  open: [-0.42, -0.66, -0.42, -0.38, -0.62, -0.42, -0.34, -0.56, -0.38, -0.3, -0.5, -0.34, 0.6, 0.5, -0.15, -0.15, -0.1],
  loose: [-0.3, -0.4, -0.3, -0.24, -0.34, -0.25, -0.18, -0.28, -0.2, -0.12, -0.2, -0.16, 0.25, 0.3, -0.2, -0.1, -0.05],
};
// The trigger finger lies along the frame whenever the gun is being worked on.
const INDEXED = [-0.62, -0.7, -0.5, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
// The fingerless pair settles onto each prop with its own small corrections.
function restPose(actor, id, side) {
  const out = new Array(17).fill(0);
  if (actor.fitted) (grips[id]?.[side === 'L' ? 0 : 1] ?? []).forEach((v, i) => { out[i] = v * 0.01; });
  return out;
}

// Where the magazine travels, per gun, in metres on the prop. `pivot` is the
// lug it rocks around, `down` the way out of the well.
const wells = {
  ak: { down: [0, -0.9, -0.42], clear: 0.12, rock: 0.42, pivot: [0, 0.036, -0.14] },
  m4a1: { down: [0, -0.98, -0.2], clear: 0.15, mouth: 0.12 },
  mp5: { down: [0, -0.985, -0.17], clear: 0.13, mouth: 0.115, rock: 0.1, pivot: [0, 0.036, -0.12] },
  auto: { down: [0, -0.987, -0.16], clear: 0.14, mouth: 0.13 },
  sniper: { down: [0, -1, 0], clear: 0.11, mouth: 0.1 },
  uzi: { down: [0, -1, 0], clear: 0.14, mouth: 0.13 },
  p90: { down: [-0.35, 0.9, 0.2], clear: 0.085, tail: -0.16, pivot: [0, 0.08, -0.09] },
  pistol: { down: [0, -0.964, 0.265], clear: 0.12, mouth: 0.1 },
  ember: { down: [0, -0.964, 0.265], clear: 0.12, mouth: 0.1 },
  garand: { down: [-0.12, 1, 0], clear: 0.09, mouth: 0.075, stop: 0.036 },
  pump: { down: [0, -0.75, 0.66], clear: 0.05, mouth: 0.05, stop: 0.05 },
  double: { down: [0, 0, 1], clear: 0.1, mouth: 0.09, stop: 0.042 },
};
// Travel of the handle, the slide and any lift the hand takes before a hit.
const pulls = { ak: 0.062, mp5: 0.05, uzi: 0.045, auto: 0.06, sniper: 0.07 };
const slides = { pistol: 0.034, ember: 0.03, garand: 0.052, pump: 0.071 };
const gate = new V(0, 0.036, -0.1), hinge = new V(0, 0.043, -0.115);
// Off-screen places, in camera space.
const pouch = { pistol: [-0.13, -0.42, -0.3], ember: [-0.13, -0.42, -0.3], p90: [-0.24, -0.5, -0.36], default: [-0.17, -0.47, -0.36] };
const shows = { pistol: [-0.05, -0.23, -0.4], ember: [-0.05, -0.23, -0.4], default: [-0.1, -0.22, -0.46] };
const elbow = { L: new V(-0.42, -0.58, 0.04), R: new V(0.34, -0.5, 0.06) };

// ---- tracks --------------------------------------------------------------------
function scalar(track, t) {
  if (!track) return 0;
  if (t <= track[0][0]) return track[0][1];
  for (let i = 1; i < track.length; i++) {
    const [t1, b] = track[i], [t0, a] = track[i - 1];
    if (t < t1) { const x = (t - t0) / (t1 - t0); return a + (b - a) * x * x * (3 - 2 * x); }
  }
  return track.at(-1)[1];
}
// Monotone cubic through the presentation keys: no overshoot, no dead stops.
function curve(track, t, slot, axis) {
  const n = track.length, y = (i) => track[i][slot][axis];
  if (t <= track[0][0]) return y(0);
  if (t >= track[n - 1][0]) return y(n - 1);
  let i = 0;
  while (t >= track[i + 1][0]) i++;
  const slope = (k) => (y(k + 1) - y(k)) / (track[k + 1][0] - track[k][0]);
  const tangent = (k) => {
    if (k === 0 || k === n - 1) return 0;
    const a = slope(k - 1), b = slope(k);
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  };
  const h = track[i + 1][0] - track[i][0], x = (t - track[i][0]) / h, x2 = x * x, x3 = x2 * x;
  return y(i) * (2 * x3 - 3 * x2 + 1) + y(i + 1) * (3 * x2 - 2 * x3) + h * (tangent(i) * (x3 - 2 * x2 + x) + tangent(i + 1) * (x3 - x2));
}

export function reloadRig(id, model, pose, actor, anchor) {
  const motion = model.getObjectByName('Motion'), well = wells[id];
  const holds = grasps[actor.fitted ? 'fingerless' : 'arms'];
  const shells = id === 'pump' || id === 'double';
  const table = shells ? { ...holds[id], mag: holds[id === 'double' ? 'breech' : 'shell'].mag, ...(id === 'double' ? { mag2: holds.breech.mag } : {}) } : holds[id];
  const restL = table.support[2], restR = restPose(actor, id, 'R'), indexed = restR.map((v, k) => v + INDEXED[k]);
  const sidearm = id === 'pistol' || id === 'ember';
  const spare = shells ? { part: 'shell' } : loose[id];
  const extras = [];
  const add = (name) => { const m = part(name); pose.add(m); extras.push(m); return m; };
  const mag = spare ? add(spare.part) : motion;
  const mag2 = id === 'double' ? add('shell') : null;
  const hulls = id === 'double' ? [add('shell'), add('shell')] : id === 'garand' ? [add('clip')] : [];
  const H = handles[id];
  let handle = null, handleAt = new V();
  if (H?.box) handle = splitIslands(model, H.box);
  else if (H) {
    handle = part(H.part);
    handle.visible = true;
    if (H.flip) handle.scale.x = -1;
    pose.add(handle);
    handleAt.set(...H.at);
    handle.position.copy(handleAt);
  }

  // Centre of the magazine at rest, so it turns about itself in the hand.
  const centre = new V();
  if (!spare) {
    motion.updateWorldMatrix(true, true);
    new T.Box3().setFromObject(motion).getCenter(centre);
    model.worldToLocal(centre);
  }
  const seatQ = new Q();
  if (spare && !shells) seatQ.setFromAxisAngle(X, spare.lean);
  const seat = shells ? gate : spare ? new V(...spare.seat) : centre;
  const down = new V(...well.down).normalize();
  const pivot = well.pivot ? new V(...well.pivot) : null;
  const toRest = new M().makeTranslation(-centre.x, -centre.y, -centre.z);

  const camera = new M(), p = new V(), q = new Q(), a = new V(), b = new V(), e = new T.Euler();
  const barrels = new M(), barrelQ = new Q(), m = new M(), m2 = new M();

  // Places on the magazine's path. All return the centre and rotation of the part.
  function place(name, t, take, index, outP, outQ) {
    outQ.copy(seatQ);
    if (name === 'pouch') {
      outP.set(...(pouch[id] ?? pouch.default)).applyMatrix4(camera);
      q.setFromRotationMatrix(camera);
      // Hanging from the fist, nose tipped in toward the gun.
      outQ.copy(q).multiply(new Q().setFromEuler(e.set(shells ? 0.5 : id === 'p90' ? 0.4 : 0.3, 0.35, shells ? 0 : -0.3, 'YXZ')));
      if (!shells && !sidearm) outQ.slerp(seatQ, id === 'garand' ? 0.8 : 0.35);
      return;
    }
    if (name === 'show') {
      // Held up beside the well for a look, rounds toward the gun.
      outP.set(...(shows[id] ?? shows.default)).applyMatrix4(camera);
      outQ.setFromRotationMatrix(camera).multiply(q.setFromEuler(e.set(0.35, 0.5, -0.3, 'YXZ'))).slerp(seatQ, 0.45);
      return;
    }
    if (id === 'double') {
      // Chambers ride on the open barrels.
      a.set(index ? 0.018 : -0.018, 0.075, -0.148).addScaledVector(Z, name === 'seat' ? 0 : well.mouth);
      outP.copy(a).applyMatrix4(barrels);
      outQ.copy(barrelQ);
      return;
    }
    outP.copy(seat);
    if (id === 'pump') {
      // Nose up into the tube, then the thumb drives it level and forward.
      if (name === 'seat') { outP.set(0, 0.043, -0.155); return; }
      outP.set(0, -0.014, -0.112);
      outQ.setFromAxisAngle(X, 0.42);
      return;
    }
    if (name === 'fall') {
      // Free fall in the player's frame, from the moment it leaves the well.
      const since = Math.max(0, t - take.ammo.find((k) => k[1] === 'fall')[0]);
      p.set(-0.25 * since, -0.55 * since - 3.6 * since * since, 0.05 * since).transformDirection(camera).multiplyScalar(Math.hypot(0.25 * since, 0.55 * since + 3.6 * since * since, 0.05 * since));
      outP.addScaledVector(down, Math.min(0.05, 0.6 * since)).add(p);
      outQ.multiply(q.setFromEuler(e.set(1.6 * since, 0, -1.1 * since)));
      return;
    }
    const away = name === 'clear' ? well.clear : name === 'mouth' ? well.mouth : name === 'nearly' ? 0.016 : name === 'tail' ? 0.012 : 0;
    const rock = name === 'clear' || name === 'mouth' ? well.rock ?? 0 : name === 'tail' ? well.tail : 0;
    const turn = rock || (name === 'clear' ? well.tail ?? 0 : 0);
    if (turn && pivot) {
      q.setFromAxisAngle(X, turn);
      outP.sub(pivot).applyQuaternion(q).add(pivot);
      outQ.premultiply(q);
    }
    outP.addScaledVector(down, away);
  }
  const pa = new V(), qa = new Q(), pb = new V(), qb = new Q();
  function ammoPose(track, t, take, index, outP, outQ) {
    let i = 0;
    while (i < track.length - 1 && t >= track[i + 1][0]) i++;
    const [t0, from] = track[i], next = track[i + 1];
    place(from, t, take, index, pa, qa);
    if (!next || t <= t0) { outP.copy(pa); outQ.copy(qa); return from; }
    place(next[1], t, take, index, pb, qb);
    const x = (t - t0) / (next[0] - t0);
    // Seating speeds up into the stop. Everything else starts and ends soft.
    const u = next[1] === 'seat' ? 0.35 * x + 0.65 * x * x : reachEase(x);
    outP.lerpVectors(pa, pb, u);
    outQ.slerpQuaternions(qa, qb, reachEase(Math.min(1, x * 1.1)));
    return from;
  }

  /** When the fingers stop at the port and only the thumb follows the round in. */
  function lastTouch(track, take, index) {
    if (!well.stop) return Infinity;
    const k = track.findIndex((e) => e[1] === 'seat');
    if (k < 1) return Infinity;
    place(track[k - 1][1], track[k][0], take, index, pa, qa);
    place('seat', track[k][0], take, index, pb, qb);
    const u = clamp(1 - well.stop / pa.distanceTo(pb), 0, 1);
    return track[k - 1][0] + (track[k][0] - track[k - 1][0]) * ((Math.sqrt(0.1225 + 2.6 * u) - 0.35) / 1.3);
  }

  // ---- hands ----
  const magM = new M(), mag2M = new M(), handleM = new M(), slideM = new M();
  const makeHold = (g) => ({ m: frame(new V(...g[0]), new Q(...g[1]).normalize()), a: g[2] });
  const solved = Object.fromEntries(Object.entries(table).map(([k, g]) => [k, makeHold(g)]));
  if (id === 'double') {
    // A round shell can be held from any side. Tip the hand so the arm clears
    // the open breech.
    const roll = new M().makeRotationZ(-2.85);
    for (const k of ['mag', 'mag2']) solved[k].m.premultiply(roll);
  }
  const supportQ = new Q();
  const handP = [new V(), new V()], handQ = [new Q(), new Q()];
  function holdPose(name, side, outP, outQ, aim = null) {
    const isR = side === 'R';
    if (name === 'grip') { outP.copy(anchor.right); outQ.identity(); return indexed; }
    if (name === 'support') {
      m.compose(anchor.left, supportQ, ONE);
      if (id === 'double') m.premultiply(barrels);
      else if (id === 'pump') m.premultiply(slideM);
      m.decompose(outP, outQ, a);
      return restL;
    }
    if (name === 'pouch') {
      outP.set(-0.2, -0.46, -0.28).applyMatrix4(camera);
      outQ.setFromRotationMatrix(camera).multiply(q.setFromEuler(e.set(1.1, 0.5, -1.0, 'YXZ')));
      return SHAPES.loose;
    }
    // A wind-up just off the surface before a slap, or a hand leaving upward.
    const lift = { smackOff: ['smack', id === 'mp5' ? [-0.035, 0.09, 0] : [-0.07, 0.015, 0.02]], patOff: ['pat', [-0.01, -0.06, 0.01]], lift: ['mag', [-0.05, 0.08, 0.02]] }[name];
    const hold = solved[lift ? lift[0] : name];
    const base = lift?.[0] ?? name;
    const ride = base === 'mag' || base === 'pat' ? magM : base === 'mag2' ? mag2M : base === 'rack' ? (sidearm ? slideM : handleM) : base === 'bolt' ? handleM : null;
    m2.copy(hold.m);
    if (ride) m2.premultiply(aim && (ride === magM || ride === mag2M) ? aim : ride);
    m2.decompose(outP, outQ, a);
    if (lift) outP.add(a.set(...lift[1]));
    return name === 'lift' ? SHAPES.open : hold.a;
  }
  const fingers = { L: new Array(17).fill(0), R: new Array(17).fill(0) };
  // Move between holds: the wrist turns early, the fingers open on the way out
  // and close only over the last stretch.
  const aimM = new M(), aimP = new V(), aimQ = new Q();
  function hand(track, side, t, take) {
    const node = side === 'L' ? actor.left : actor.right, out = fingers[side];
    let i = 0;
    while (i < track.length - 1 && t >= track[i + 1][0]) i++;
    const from = track[i], to = track[i + 1], leave = from[2] ?? from[0];
    const A = holdPose(from[1], side, handP[0], handQ[0]);
    if (!to || t <= leave) {
      node.position.copy(handP[0]); node.quaternion.copy(handQ[0]);
      for (let k = 0; k < 17; k++) out[k] = A[k];
      return;
    }
    // Reach for where the magazine will be on arrival, not where it is now.
    const path = to[1] === 'mag2' ? take.second : to[1] === 'mag' || to[1] === 'pat' ? take.ammo : null;
    if (path) {
      ammoPose(path, to[0], take, path === take.second ? 1 : 0, aimP, aimQ);
      aimM.compose(aimP, aimQ, ONE);
      if (!spare) aimM.multiply(toRest);
    }
    const B = holdPose(to[1], side, handP[1], handQ[1], path && aimM);
    const x = (t - leave) / (to[0] - leave), u = reachEase(x);
    const span = handP[0].distanceTo(handP[1]);
    node.position.lerpVectors(handP[0], handP[1], u);
    node.quaternion.slerpQuaternions(handQ[0], handQ[1], reachEase(clamp(x * 1.18, 0, 1)));
    // Back off the surface, go around the gun and settle in from outside. The
    // amounts are solved per move so no finger passes through the metal.
    const route = side === 'L' ? paths[id]?.[take.key]?.[i] : null;
    if (route) {
      const [off, on, mx, my, mz] = route;
      node.position.addScaledVector(a.set(0, -1, 0).applyQuaternion(handQ[0]), off * hump(x, 0, 0.26, 0.7));
      node.position.addScaledVector(a.set(0, -1, 0).applyQuaternion(handQ[1]), on * hump(x, 0.3, 0.74, 1));
      node.position.addScaledVector(a.set(mx, my, mz), hump(x, 0, 0.5, 1));
    } else {
      const swing = Math.min(0.055, span * 0.3) * Math.sin(Math.PI * clamp(u, 0, 1)) ** 0.8;
      const back = side === 'L' ? a.set(0, -1, 0) : a.set(1, 0, 0);
      node.position.addScaledVector(back.applyQuaternion(node.quaternion), swing);
    }
    const near = to[1] === 'mag' && from[1] === 'pouch';
    const release = reachEase(x / 0.34), close = reachEase((x - 0.66) / 0.34);
    // A wind-up and its slap share one shape.
    const reach = from[1] === to[1] + 'Off' ? 0 : Math.min(1, span / 0.09);
    for (let k = 0; k < 17; k++) {
      const mid = lerp(lerp(A[k], B[k], u), SHAPES.open[k], reach * (side === 'R' ? 0.6 : 0.9));
      // The little finger lets go last and lands first.
      out[k] = near ? lerp(A[k], B[k], u) : x < 0.5 ? lerp(A[k], mid, release) : lerp(mid, B[k], close);
    }
  }

  const kick = (list, t, slot, axis) => {
    let s = 0;
    for (const k of list ?? []) {
      const d = t - k[0];
      if (d > 0 && d < 0.6) s += k[slot][axis] * Math.exp(-9 * d) * Math.sin(21 * d) * 1.75;
    }
    return s;
  };
  // Take-over from whatever was on screen when a reload is cut short.
  const held = { live: false, age: 1, key: null, pp: new V(), pq: new Q(), lp: new V(), lq: new Q(), a: new Array(17).fill(0) };
  const gone = { pp: new V(), pq: new Q(), lp: new V(), lq: new Q(), a: new Array(17).fill(0) };

  function rest() {
    for (const m of extras) m.visible = false;
    if (handle) { handle.position.copy(handleAt); handle.quaternion.identity(); }
  }

  /** Pose everything for the take at clip time t. Returns false when idle. */
  function perform(r, since, ads) {
    rest();
    supportQ.copy(actor.left.quaternion);
    const cycling = !r && id === 'sniper' && since < 1.25;
    if (!r && !cycling) return false;
    let take, t;
    if (r) {
      t = r.clipT ?? r.t ?? 0;
      take = r.spec;
      if (!take?.gun) return false;
      if (take.last && r.last && t >= take.insertAt) take = { ...take, ...take.last };
    } else {
      t = since;
      take = cycle;
    }
    const w = r ? 1 : 1 - ads;
    const P = (k) => (take.gun ? curve(take.gun, t, 1, k) : 0) + kick(take.kicks, t, 1, k);
    const R = (k) => (take.gun ? curve(take.gun, t, 2, k) : 0) + kick(take.kicks, t, 2, k);
    if (r?.cycle > 0 && t < 0.4) {
      // Later shells start with the gun already rolled over.
      pose.position.set(...take.gun.at(-1)[1]);
      pose.rotation.set(...take.gun.at(-1)[2], 'YXZ');
    } else {
      pose.position.set(P(0) * w, P(1) * w, P(2) * w);
      pose.rotation.set(R(0) * w, R(1) * w, R(2) * w, 'YXZ');
    }
    // Breath and grip tremor, so nothing is ever perfectly still.
    if (r) {
      pose.position.y += 0.0012 * Math.sin(t * 5.1);
      pose.rotation.z += 0.006 * Math.sin(t * 3.7 + 1);
      pose.rotation.x += 0.004 * Math.sin(t * 6.3);
    }
    pose.updateMatrix();
    if (!actor.base) pose.parent.updateMatrix();
    camera.multiplyMatrices(actor.base ?? pose.parent.matrix, pose.matrix).invert();

    // Moving parts.
    const slid = scalar(take.slide, t);
    slideM.makeTranslation(0, 0, (slides[id] ?? 0) * slid);
    if (slides[id] && motion && mag !== motion) motion.position.set(0, 0, slides[id] * slid);
    if (id === 'double') {
      const fold = scalar(take.open, t);
      barrelQ.setFromAxisAngle(X, -0.84 * fold);
      p.copy(hinge).applyQuaternion(barrelQ).negate().add(hinge);
      barrels.compose(p, barrelQ, ONE);
      motion.position.copy(p);
      motion.quaternion.copy(barrelQ);
    }
    if (handle) {
      q.setFromAxisAngle(Z, 0.85 * scalar(take.turn, t));
      p.copy(handleAt);
      p.z += (pulls[id] ?? 0) * scalar(take.rack, t);
      handle.position.copy(p);
      handle.quaternion.copy(q);
      // Holds were solved with the part in place, so ride only its movement.
      handleM.compose(p, q, ONE).multiply(m.makeTranslation(-handleAt.x, -handleAt.y, -handleAt.z));
    }
    if (take.ammo) {
      const from = ammoPose(take.ammo, t, take, 0, p, q);
      const first = take.ammo[0][0], last = take.ammo.at(-1)[0];
      if (spare) {
        // Spare parts are hidden inside the gun before and after.
        mag.visible = t > (sidearm ? first : 0) && t < last + (id === 'garand' ? 0.3 : 0) && !(id === 'garand' && from === 'pouch' && t < 0.4);
        if (id === 'double') mag.visible = t < take.closeFrom + 0.42;
        mag.position.copy(p); mag.quaternion.copy(q);
        const touch = lastTouch(take.ammo, take, 0);
        if (t > touch) ammoPose(take.ammo, touch, take, 0, p, q);
        magM.compose(p, q, ONE);
      } else {
        magM.compose(p, q, ONE).multiply(toRest);
        magM.decompose(motion.position, motion.quaternion, a);
      }
    }
    if (take.second) {
      ammoPose(take.second, t, take, 1, p, q);
      mag2.visible = t < take.closeFrom + 0.42;
      mag2.position.copy(p); mag2.quaternion.copy(q);
      const touch = lastTouch(take.second, take, 1);
      if (t > touch) ammoPose(take.second, touch, take, 1, p, q);
      mag2M.compose(p, q, ONE);
    }
    if (hulls.length && take.toss) {
      const d = t - take.toss;
      hulls.forEach((h, i) => {
        h.visible = d > 0 && d < 0.8;
        if (!h.visible) return;
        if (id === 'double') a.set(i ? 0.018 : -0.018, 0.075, -0.148 + Math.min(0.09, d * 1.1)).applyMatrix4(barrels);
        else a.copy(seat).add(b.set(0, 0.03, 0));
        // Ballistic in the player's frame.
        const f = Math.max(0, d - (id === 'double' ? 0.08 : 0));
        b.set((i ? 0.5 : 0.28) * f, (id === 'garand' ? 1.5 : 0.95) * f - 3.4 * f * f, 0.35 * f);
        const len = b.length();
        if (len > 0) a.add(b.transformDirection(camera).multiplyScalar(len));
        h.position.copy(a);
        h.quaternion.copy(id === 'double' ? barrelQ : seatQ).multiply(q.setFromEuler(e.set((i ? -9 : -7) * f, 3 * f, 5 * f)));
      });
    }

    if (take.left) hand(take.left, 'L', t, take);
    if (take.right) hand(take.right, 'R', t, take);
    else { holdPose('grip', 'R', handP[0], handQ[0]); for (let k = 0; k < 17; k++) fingers.R[k] = indexed[k]; }
    const end = r ? take.lastDuration && r.last ? take.lastDuration : take.duration : 1.25;
    const looping = take.loopFrom != null && !r.last;
    const settle = r ? Math.min(r.cycle > 0 ? 1 : ramp(0, 0.22, t), looping ? 1 : 1 - ramp(end - 0.26, end - 0.02, t)) : ramp(0, 0.2, t) * (1 - ramp(1.05, 1.25, t));
    // The index only leaves the trigger while the reload is under way.
    if (!take.right || t < take.right[0][2] || t > take.right.at(-1)[0]) for (let k = 0; k < 17; k++) fingers.R[k] = lerp(restR[k], fingers.R[k], settle);
    return true;
  }
  const cycle = { ...boltWork(0.42), kicks: [[0.62, [0, 0, 0.01], [0.03, 0, 0.02]], [0.9, [0, 0, -0.01], [-0.025, 0, -0.02]]],
    gun: [[0, [0, 0, 0], [0, 0, 0]], [0.45, [-0.03, 0.015, -0.03], [0.04, 0.12, 0.1]], [0.95, [-0.03, 0.015, -0.03], [0.04, 0.12, 0.08]], [1.25, [0, 0, 0], [0, 0, 0]]] };

  /** Point both forearms at their elbows, from the final pose of the gun. */
  const target = new V(), drift = new V(), upright = new V(), toEye = new M(), home = { L: new V(), R: new V() };
  function homes() {
    // Both wrists in the player's frame while the gun is at rest.
    if (!actor.base) pose.parent.updateMatrix();
    const base = actor.base ?? pose.parent.matrix;
    home.L.copy(anchor.left).applyMatrix4(base);
    home.R.copy(anchor.right).applyMatrix4(base);
  }
  function arms() {
    homes();
    pose.updateMatrix();
    if (!actor.base) pose.parent.updateMatrix();
    camera.multiplyMatrices(actor.base ?? pose.parent.matrix, pose.matrix).invert();
    toEye.copy(camera).invert();
    upright.set(0, 1, 0).transformDirection(camera);
    for (const side of ['L', 'R']) {
      const node = side === 'L' ? actor.left : actor.right;
      // The whole arm shifts over with the hand, elbow included.
      drift.copy(node.position).applyMatrix4(toEye).sub(home[side]);
      target.copy(elbow[side]);
      target.x += 0.55 * drift.x - (side === 'L' ? 0.5 : 0) * Math.max(0, drift.z);
      target.y += 0.3 * drift.y;
      actor.flex.arm(side, target.applyMatrix4(camera), 1, upright);
    }
  }

  /** Ease out of a pose that was cut off, instead of snapping. */
  function blend(r, dt, active) {
    const key = r ? (r.interrupted ? 'cut' : 'live') : active ? 'cycle' : null;
    const L = actor.left;
    if (held.live && key !== held.key && !(held.key === null && key === 'live')) {
      gone.pp.copy(held.pp); gone.pq.copy(held.pq); gone.lp.copy(held.lp); gone.lq.copy(held.lq);
      for (let k = 0; k < 17; k++) gone.a[k] = held.a[k];
      held.age = 0;
    }
    held.key = key;
    held.age += dt;
    const k = 1 - ramp(0, 0.24, held.age);
    if (k > 0 && held.live) {
      pose.position.lerp(gone.pp, k); pose.quaternion.slerp(gone.pq, k);
      L.position.lerp(gone.lp, k); L.quaternion.slerp(gone.lq, k);
      for (let j = 0; j < 17; j++) fingers.L[j] = lerp(fingers.L[j], gone.a[j], k);
    }
    held.live = true;
    held.pp.copy(pose.position); held.pq.copy(pose.quaternion); held.lp.copy(L.position); held.lq.copy(L.quaternion);
    for (let j = 0; j < 17; j++) held.a[j] = fingers.L[j];
    return k > 0;
  }
  const idle = () => { for (let k = 0; k < 17; k++) { fingers.L[k] = restL[k]; fingers.R[k] = restR[k]; } };
  // Geometry is shared between rigs. Only the materials belong to this one.
  const dispose = () => { for (const m of extras) m.material.dispose(); if (H?.part) handle.material.dispose(); };
  return { perform, blend, idle, arms, camera, elbow, fingers, dispose, reset: () => { held.live = false; held.age = 1; held.key = null; }, mag, mag2, motion, handle, magM, mag2M, handleM, slideM, solved };
}

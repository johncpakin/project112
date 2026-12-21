// Puts an animator's performance on one shared pair of hands holding one of our guns.
//
// Orientation: every bone copies the direction of the donor's matching bone, relative to its own hand.
// Position: the hand lands where the donor's fingertips and knuckles were, then shifts so that whatever it
// is holding (fore-end, magazine, charging handle) is ours rather than the donor's.
import * as T from 'three';
import { donor, handPoints, rigOf, DONORS } from './donors.mjs';
import { read, stage } from '../weapons_packs_build.mjs';

const V = T.Vector3, M = T.Matrix4, Q = T.Quaternion;
export const KNUCKLES = 0.068; // index to little knuckle on the shared hands, in metres
const smooth = (a, b, x) => T.MathUtils.smoothstep(x, a, b);

/** Rotation whose y runs along `dir` and whose x leans toward `side`. */
const basis = (dir, side) => {
  const y = dir.clone().normalize(), x = side.clone().addScaledVector(y, -side.dot(y)).normalize();
  return new M().makeBasis(x, y, x.clone().cross(y));
};
const palm = (h) => basis(h.rows[1][0].clone().sub(h.wrist), h.rows[3][0].clone().sub(h.rows[0][0]));
const rotOf = (m) => new Q().setFromRotationMatrix(new M().extractRotation(m));
const swing = (a, b) => new Q().setFromUnitVectors(a.clone().normalize(), b.clone().normalize());

/** The shared hands: joints of the glove mesh in one reference pose, scaled to KNUCKLES. */
export function sharedHands() {
  const S = stage(read(DONORS.double.file)), rig = rigOf(S, 'maesen');
  S.pose('allanims', 0);
  const out = {}, scale = KNUCKLES / handPoints(rig.L).rows[0][0].distanceTo(handPoints(rig.L).rows[3][0]);
  for (const s of 'LR') {
    const h = rig[s], pts = handPoints(h);
    for (const p of [pts.wrist, pts.elbow, pts.shoulder, ...pts.thumb, ...pts.rows.flat()]) if (!p.done) { p.multiplyScalar(scale); p.done = true; }
    const palmNode = S.nodes.find((o) => o.name.startsWith(s + '_palm_'));
    const joint = (o) => ({ name: o.name, q: rotOf(o.matrixWorld), p: new V().setFromMatrixPosition(o.matrixWorld).multiplyScalar(scale) });
    out[s] = { side: s, pts, wrist: joint(h.wrist), elbow: joint(h.elbow), shoulder: joint(h.shoulder), palm: joint(palmNode), thumb: h.thumb.map(joint), rows: h.rows.map((r) => r.map(joint)) };
  }
  return { S, rig, scale, sides: out };
}

/** World poses of every joint of one shared hand that copies the donor's hand `d`. */
export function copyHand(ref, d) {
  const F0 = palm(ref.pts), F1 = palm(d), turn = rotOf(F1).multiply(rotOf(F0).invert());
  const pose = new Map(), at = (j) => j.p.clone().sub(ref.wrist.p).applyQuaternion(turn);
  const set = (j, q, p) => pose.set(j.name, { q, p });
  set(ref.wrist, turn.clone().multiply(ref.wrist.q), new V());
  set(ref.palm, turn.clone().multiply(ref.palm.q), at(ref.palm));
  const tips = [], knuckles = [];
  const chain = (joints, refPts, donorPts) => {
    let p = at(joints[0]), carry = turn.clone();
    knuckles.push(p.clone());
    joints.forEach((j, k) => {
      const now = refPts[k + 1].clone().sub(refPts[k]).applyQuaternion(carry), want = donorPts[k + 1].clone().sub(donorPts[k]);
      carry = swing(now, want).multiply(carry);
      set(j, carry.clone().multiply(j.q), p.clone());
      p = p.clone().addScaledVector(want.normalize(), refPts[k + 1].distanceTo(refPts[k]));
    });
    tips.push(p);
  };
  ref.rows.forEach((r, i) => chain(r, ref.pts.rows[i], d.rows[i]));
  chain(ref.thumb, ref.pts.thumb, d.thumb);
  // Land where the donor's hand was: tips matter most, they do the touching.
  const shift = new V();
  let w = 0;
  d.rows.concat([d.thumb]).forEach((r, i) => {
    shift.addScaledVector(r[3], 1).addScaledVector(tips[i], -1).addScaledVector(r[0], 0.6).addScaledVector(knuckles[i], -0.6);
    w += 1.6;
  });
  shift.divideScalar(w);
  for (const j of pose.values()) j.p.add(shift);
  // What the hand is wrapped around.
  const centre = new V();
  for (const p of [...tips, ...knuckles]) centre.add(p);
  centre.divideScalar(tips.length + knuckles.length).add(shift);
  return { pose, centre, tips: tips.map((p) => p.clone().add(shift)), knuckles: knuckles.map((p) => p.clone().add(shift)) };
}

/** Donor pose at a time, in metres from the eye, with hands scaled to ours. */
export function stageOf(id, fwd, up, hands) {
  const D = donor(id), first = [...D.S.clips.keys()][0];
  D.S.pose(first, 0);
  const wide = handPoints(D.rig.L), seg = (h, r, k) => h.rows[r][k + 1].distanceTo(h.rows[r][k]);
  // Fingers and palm together decide how big this donor's hands are next to ours.
  const size = (h) => h.rows[0][0].distanceTo(h.rows[3][0]) + 0.6 * [0, 1, 2, 3].reduce((s, r) => s + seg(h, r, 0) + seg(h, r, 1), 0);
  const scale = size(hands.sides.L.pts) / size(wide), eye = new V(...D.spec.eye);
  // Donors look down +Z. Ours look down -Z.
  const toEye = new M().makeRotationY(Math.PI).scale(new V().setScalar(scale)).multiply(new M().makeTranslation(eye.clone().negate()));
  const conv = (h) => {
    const f = (p) => p.clone().applyMatrix4(toEye);
    return { wrist: f(h.wrist), elbow: f(h.elbow), shoulder: f(h.shoulder), thumb: h.thumb.map(f), rows: h.rows.map((r) => r.map(f)) };
  };
  const F = new V(...fwd), U = new V(...up);
  const frame = (o) => {
    const m = toEye.clone().multiply(o.matrixWorld), z = F.clone().transformDirection(m).negate(), y = U.clone().transformDirection(m);
    y.addScaledVector(z, -y.dot(z)).normalize();
    return new M().makeBasis(y.clone().cross(z), y, z).setPosition(new V().setFromMatrixPosition(m));
  };
  const rigid = (o) => { const m = toEye.clone().multiply(o.matrixWorld); return new M().compose(new V().setFromMatrixPosition(m), rotOf(m), new V(1, 1, 1)); };
  return { D, scale, at(clip, t) {
    D.S.pose(clip, t);
    return { gun: frame(D.gun), L: conv(handPoints(D.rig.L)), R: conv(handPoints(D.rig.R)), mag: D.mag && rigid(D.mag), spare: D.spare && rigid(D.spare), rack: D.rack && rigid(D.rack) };
  } };
}
/** Sleeve for a finished wrist. The elbow stays where the animator had it, shifted along with the hand. */
export function sleeve(ref, wrist, d, wristWas) {
  const at = new V().setFromMatrixPosition(wrist), out = new Map();
  const turn = rotOf(wrist).multiply(ref.wrist.q.clone().invert());
  const side0 = ref.pts.rows[3][0].clone().sub(ref.pts.rows[0][0]), side1 = side0.clone().applyQuaternion(turn);
  const elbowAim = d.elbow.clone().addScaledVector(at.clone().sub(wristWas), 0.6);
  // Kept low on the right so the sleeve stays out of the sights.
  if (ref.side === 'R') elbowAim.y -= 0.07;
  const limb = (j, from0, to0, start, end) => {
    const R = rotOf(basis(end.clone().sub(start), side1)).multiply(rotOf(basis(to0.clone().sub(from0), side0)).invert());
    out.set(j.name, new M().compose(start, R.multiply(j.q), new V(1, 1, 1)));
  };
  const elbow = at.clone().addScaledVector(elbowAim.sub(at).normalize(), ref.pts.elbow.distanceTo(ref.pts.wrist));
  // Shoulders stay behind the eye and the sleeve stretches to them, so its open end is never in view.
  const back = new V(ref.side === 'L' ? -0.2 : 0.2, -0.24, 0.34).sub(elbow), reach = Math.max(back.length(), ref.pts.shoulder.distanceTo(ref.pts.elbow));
  limb(ref.elbow, ref.pts.elbow, ref.pts.wrist, elbow, at);
  limb(ref.shoulder, ref.pts.shoulder, ref.pts.elbow, elbow.clone().addScaledVector(back.normalize(), reach), elbow);
  return out;
}
export { smooth, rotOf };

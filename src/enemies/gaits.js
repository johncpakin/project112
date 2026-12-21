// Twenty ways to walk and run out of the two locomotion clips. Each profile picks a clip and stride for walking
// pace, then layers posture on top of the mixer's pose: spine, head, arms, knees, sway and a limp.
// A zombie's walk is one integer (profile, handedness, strength), so the host sends it once and guests match it.
//
// The offsets follow the mixer weight of the walk / run clips. Attacks, falls, get-ups, crawls and deaths cross-fade
// to other clips, so posture leaves and returns with them and never reaches a hit frame or a corpse.
import { Quaternion, Vector3 } from 'three';
import { canonicalBoneName } from './assets.js';

// Angles in radians in the character's frame. Arms are [left, right]; a mirrored walk swaps sides.
//   clip     clip at walking pace. 'run' slowed down is a lope or scuttle. Real runs always use 'run'
//   stride   thigh swing, [walk clip, run clip]. The clip's ground speed (pace) follows from it. Those factors
//            were measured (tools/gaits.test.mjs checks them). Past about 1.1 the feet start to slide more
//   crouch   hips lowered this many metres, knees bent so the feet stay where the clip put them
//   toe      feet turned out [left, right]
//   lean / side / twist        torso forward, to the right, to the left
//   nod / tilt / look          head down, to the right, to the left
//   reach / out / bend         arm raised forward from hanging, arm away from the body, elbow
//   swing    how much of the clip's arm motion is left
//   sway / roll / bob          per-stride torso yaw, torso roll, head bob
//   limp     share of the speed that surges and stalls once per stride
const BASE = {
  clip: 'walk', stride: [1, 1], crouch: 0, toe: [0, 0], lean: 0, side: 0, twist: 0, nod: 0, tilt: 0, look: 0,
  reach: [0, 0], out: [0, 0], bend: [0, 0], swing: 1, sway: 0, roll: 0, bob: 0, limp: 0,
};
// The clips already stoop, with the arms half raised and the head down, so a negative lean or nod stands them up.
// Arms are held about this high (radians from hanging) by the clips themselves.
const CARRY = { walk: 1.25, run: 0.35 };
export const GAITS = [
  { name: 'shuffler', lean: 0.12, nod: 0.4, reach: [0.05, 0.05], swing: 0.15 },
  { name: 'reacher', lean: -0.15, nod: -0.45, reach: [1.55, 1.35], swing: 0.3, sway: 0.08, stride: [1.07, 1] },
  { name: 'dragger', side: 0.28, twist: 0.25, tilt: 0.2, nod: -0.2, toe: [0, 0.5], bend: [0, 0.9], reach: [0.05, 0.75], swing: 0.5, roll: 0.12, limp: 0.42 },
  { name: 'hunchback', lean: 0.34, nod: -0.6, crouch: 0.07, reach: [0.45, 0.45], swing: 1.5, stride: [1.08, 1] },
  { name: 'broken neck', lean: -0.3, tilt: 0.95, look: 0.25, nod: -0.25, reach: [0.05, 0.5], out: [0.3, 0], swing: 0.6, sway: 0.1 },
  { name: 'drunk', lean: -0.15, nod: -0.1, roll: 0.28, sway: 0.26, out: [0.5, 0.5], bend: [0.3, 0.3], bob: 0.1, limp: 0.18, stride: [1.08, 1], reach: [0.7, 0.7] },
  { name: 'ramrod', lean: -0.66, nod: -0.25, reach: [-0.25, -0.25], out: [-0.12, -0.12], swing: 0, stride: [1.08, 1] },
  { name: 'one hand out', lean: -0.12, nod: -0.3, reach: [0.1, 1.8], twist: 0.35, look: -0.35, tilt: -0.2, swing: 0.4 },
  { name: 'loper', clip: 'run', lean: 0.12, reach: [0.35, 0.35], out: [0.35, 0.35], swing: 1.7, nod: -0.5, stride: [1, 1.06] },
  { name: 'scuttler', clip: 'run', crouch: 0.11, lean: 0.35, nod: -0.45, reach: [0.75, 0.75], bend: [1.2, 1.2], swing: 0.4 },
  { name: 'shoulder first', twist: 0.7, look: -0.6, side: -0.16, nod: -0.3, reach: [0.95, -0.3], swing: 0.7, stride: [1.07, 1] },
  { name: 'stargazer', lean: -0.62, nod: -0.75, reach: [-0.4, -0.4], out: [0.35, 0.35], swing: 0.5, sway: 0.12 },
  { name: 'twitcher', clip: 'run', lean: -0.2, bend: [1.9, 0.4], reach: [1.25, 0.1], tilt: -0.4, bob: 0.2, roll: 0.08, swing: 0.8 },
  { name: 'gorilla', out: [0.85, 0.85], bend: [0.5, 0.5], reach: [0.3, 0.3], crouch: 0.11, lean: 0.12, nod: -0.5, roll: 0.16, stride: [1.06, 1] },
  { name: 'gut shot', lean: 0.2, nod: 0.05, reach: [0.4, 0.4], out: [-0.3, -0.3], bend: [1.25, 1.25], swing: 0.15, limp: 0.15 },
  { name: 'slumped', side: 0.5, tilt: 0.35, lean: -0.05, reach: [0.05, 0.3], out: [-0.1, 0.35], swing: 0.4, roll: 0.06, toe: [0.3, 0] },
  { name: 'stalker', crouch: 0.16, lean: 0.1, nod: -0.5, reach: [1.1, 0.4], out: [0.3, 0.3], swing: 0.5, stride: [1.08, 1] },
  { name: 'lurcher', clip: 'run', side: -0.32, twist: -0.25, nod: -0.2, reach: [1.35, -0.15], swing: 0.9, roll: 0.18, limp: 0.2 },
  { name: 'marionette', lean: -0.3, out: [1.2, 1], bend: [-0.3, -0.2], reach: [0.35, 0.35], nod: 0.4, sway: 0.18, bob: 0.12, swing: 0.6 },
  { name: 'high hands', clip: 'run', lean: -0.5, nod: -0.1, tilt: -0.3, reach: [2.1, 1.8], bend: [-0.2, 0.3], swing: 0.3, sway: 0.16 },
].map(g => {
  const stride = g.stride ?? BASE.stride;
  return { ...BASE, ...g, pace: [1.08 + 1.6 * (stride[0] - 1), 0.99 + 1.2 * (stride[1] - 1)] };
});

export const WALKS = GAITS.length * 2;     // left- and right-handed
const STRENGTHS = 8;                       // 0.88 .. 1.12 of the angles
export const WALK_IDS = WALKS * STRENGTHS;
export const profileOf = id => GAITS[(id % WALKS) >> 1];
export const paceOf = (id, clip) => profileOf(id).pace[clip === 'run' ? 1 : 0];

/** Deals walks so no two living zombies share one. Cosmetic: seeded, but never draws from the AI's stream. */
export function createGaitDeck() {
  const deck = new Uint8Array(WALKS), held = new Uint8Array(WALKS);
  let at = 0, dealt = 0, seed = 0;
  function reset(s) {
    seed = s >>> 0; at = dealt = 0;
    let r = seed ^ 0x51ab37;
    for (let half = 0; half < 2; half++) {
      // One pass through all twenty profiles, then their mirror images.
      const from = half * GAITS.length;
      for (let i = 0; i < GAITS.length; i++) {
        r = Math.imul(r ^ (r >>> 15), 0x2c1b3c6d) + 0x9e3779b9 | 0;
        const j = (r >>> 8) % (i + 1);
        deck[from + i] = deck[from + j];
        deck[from + j] = i;
      }
      for (let i = 0; i < GAITS.length; i++) {
        const p = deck[from + i];
        const flip = ((seed >>> (p % 16)) & 1) ^ half;
        deck[from + i] = p * 2 + flip;
      }
    }
  }
  function next(list) {
    held.fill(0);
    for (const z of list) if (z.isAlive && z.walkId >= 0) held[z.walkId % WALKS]++;
    let best = -1, score = 1e9;
    for (let k = 0; k < WALKS; k++) {
      const w = deck[(at + k) % WALKS], s = held[w] * 100 + held[w ^ 1];
      if (s < score) { best = (at + k) % WALKS; score = s; if (!s) break; }
    }
    const w = deck[best];
    at = (best + 1) % WALKS;
    const h = Math.imul(seed ^ ++dealt, 0x85ebca6b);
    return w + WALKS * ((h ^ (h >>> 13)) >>> 0 & (STRENGTHS - 1));
  }
  return { reset, next };
}

// ---------------------------------------------------------------- the pose layer
const UPPER = ['Spine', 'Spine1', 'Spine2', 'Neck', 'Head', 'LeftArm', 'LeftForeArm', 'RightArm', 'RightForeArm'];
const LEGS = ['LeftUpLeg', 'LeftLeg', 'LeftFoot', 'RightUpLeg', 'RightLeg', 'RightFoot'];
const SWUNG = ['LeftUpLeg', 'LeftLeg', 'RightUpLeg', 'RightLeg', 'LeftArm', 'LeftForeArm', 'RightArm', 'RightForeArm'];
const X = new Vector3(1, 0, 0), Y = new Vector3(0, 1, 0), Z = new Vector3(0, 0, 1);
const _r = new Quaternion(), _t = new Quaternion(), _inv = new Quaternion();
const _thigh = new Quaternion(), _shin = new Quaternion(), _foot = new Quaternion();
const _a = new Vector3(), _b = new Vector3(), _c = new Vector3(), _axis = new Vector3();

/** Average rotation of each swinging bone over a clip: the pose its swing is scaled around. Once per template. */
function clipMeans(template) {
  if (template.gaitMeans) return template.gaitMeans;
  const out = template.gaitMeans = {};
  for (const name of ['walk', 'run']) {
    const means = out[name] = {};
    for (const track of template.clips.get(name)?.tracks ?? []) {
      const dot = track.name.lastIndexOf('.');
      const bone = canonicalBoneName(track.name.slice(0, dot));
      if (track.name.slice(dot) !== '.quaternion' || !SWUNG.includes(bone)) continue;
      const v = track.values, q = [0, 0, 0, 0];
      for (let i = 0; i < v.length; i += 4) {
        const s = v[0] * v[i] + v[1] * v[i + 1] + v[2] * v[i + 2] + v[3] * v[i + 3] < 0 ? -1 : 1;
        for (let k = 0; k < 4; k++) q[k] += s * v[i + k];
      }
      means[bone] = new Quaternion(...q).normalize();
    }
  }
  return out;
}

/** Scale a local rotation around `mean` by k. */
function rescale(q, mean, k) {
  _t.copy(mean).conjugate().multiply(q);
  if (_t.w < 0) _t.set(-_t.x, -_t.y, -_t.z, -_t.w);
  const s = Math.sqrt(1 - Math.min(1, _t.w * _t.w));
  if (s < 1e-4) return;
  const half = Math.atan2(s, _t.w) * k, f = Math.sin(half) / s;
  _t.set(_t.x * f, _t.y * f, _t.z * f, Math.cos(half));
  q.copy(mean).multiply(_t);
}

export class GaitLayer {
  constructor(zombie) {
    this.means = clipMeans(zombie.template);
    this.nodes = [];                       // parents before children, with the untouched bones in between
    this.applied = false;
    this.hips = null;
    this.legs = [];
    const index = new Map();
    const add = (bone) => {
      if (index.has(bone)) return index.get(bone);
      const name = canonicalBoneName(bone.name);
      const root = name === 'Hips' || !bone.parent?.isBone;
      const parent = root ? -1 : add(bone.parent);
      const node = {
        bone, name, parent, world: new Quaternion(), base: new Quaternion(),
        touched: UPPER.includes(name) || LEGS.includes(name), leg: LEGS.includes(name),
      };
      if (name === 'Hips') this.hips = node;
      index.set(bone, this.nodes.push(node) - 1);
      return this.nodes.length - 1;
    };
    zombie.model.traverse(o => {
      if (!o.isBone) return;
      const name = canonicalBoneName(o.name);
      if (name === 'Hips' || UPPER.includes(name) || LEGS.includes(name)) add(o);
    });
    // Orientation and scale of the armature above the hips never change.
    this.frame = new Quaternion();
    this.up = new Vector3(0, 1, 0);
    this.hipY = new Vector3();
    if (this.hips) {
      let scale = 1;
      for (let o = this.hips.bone.parent; o && o !== zombie.model; o = o.parent) {
        this.frame.premultiply(o.quaternion);
        scale *= o.scale.x;
      }
      this.up.applyQuaternion(_inv.copy(this.frame).conjugate()).divideScalar(scale);
      const find = name => this.nodes.find(n => n.name === name);
      for (const side of ['Left', 'Right']) {
        const leg = [side + 'UpLeg', side + 'Leg', side + 'Foot'].map(find);
        if (leg.every(Boolean)) this.legs.push(leg);
      }
      this.scale = scale;
    }
  }

  /** Put back what the mixer wrote. It skips bones whose clip value did not change, so offsets would pile up. */
  restore() {
    if (!this.applied) return;
    this.applied = false;
    const nodes = this.nodes;
    for (let i = 0; i < nodes.length; i++) if (nodes[i].touched) nodes[i].bone.quaternion.copy(nodes[i].base);
    this.hips?.bone.position.copy(this.hipY);
  }

  apply(z) {
    const walk = z.actions.get('walk'), run = z.actions.get('run'), idle = z.actions.get('idle');
    const ww = walk?.isScheduled() ? walk.getEffectiveWeight() : 0, wr = run?.isScheduled() ? run.getEffectiveWeight() : 0;
    const w = Math.min(1, ww + wr);
    // Standing still keeps a hint of the posture in the upper body, unless something else is taking over.
    const pose = Math.min(1, w + (z.state === 'idle' || z.state === 'chase' ? 0.45 * (idle?.isScheduled() ? idle.getEffectiveWeight() : 0) : 0));
    if (pose < 0.01 || !this.hips) return;
    const g = profileOf(z.walkId), flip = z.walkId & 1, side = flip ? -1 : 1;
    const strength = 0.88 + 0.24 * Math.floor(z.walkId / WALKS) / (STRENGTHS - 1);
    // Full tilt keeps the silhouette but not the extremes.
    const running = wr > ww && run.timeScale > 0.8;
    this.ease = (this.ease ?? 1) + ((running ? 0.9 : 1) - (this.ease ?? 1)) * 0.12;
    const k = pose * strength * this.ease;
    const main = wr > ww ? run : walk, name = wr > ww ? 'run' : 'walk', means = this.means[name];
    const phase = main ? main.time / main.getClip().duration * Math.PI * 2 + (flip ? Math.PI : 0) : 0;
    const beat = Math.sin(phase) * w * side, step = Math.sin(phase * 2);
    const thigh = 1 + (g.stride[wr > ww ? 1 : 0] - 1) * w, swing = 1 + (g.swing - 1) * w;
    const crouch = g.crouch * w * strength, toe = k * w * (running ? 0.3 : 1);
    const carry = w > 0.01 ? (CARRY.walk * ww + CARRY.run * wr) / (ww + wr) : g.reach[0];
    const lean = g.lean * k / 3, roll = (g.side * side * k + g.roll * beat) / 3, twist = (g.twist * side * k + g.sway * beat) / 3;

    this.applied = true;
    this.hipY.copy(this.hips.bone.position);
    if (crouch) this.hips.bone.position.addScaledVector(this.up, -crouch);
    for (let i = 0; i < this.nodes.length; i++) {
      const n = this.nodes[i], q = n.bone.quaternion, above = n.parent < 0 ? this.frame : this.nodes[n.parent].world;
      if (n.touched && !n.leg) {
        n.base.copy(q);
        const left = n.name.charCodeAt(0) === 76, arm = left === !flip ? 0 : 1, away = left ? 1 : -1;
        _r.identity();
        switch (n.name) {
          case 'Spine': case 'Spine1': case 'Spine2':
            turn(X, lean); turn(Z, roll); turn(Y, twist);
            break;
          case 'Neck': case 'Head':
            turn(X, (g.nod * k + g.bob * step * w) / 2); turn(Z, g.tilt * side * k / 2); turn(Y, g.look * side * k / 2);
            break;
          case 'LeftArm': case 'RightArm':
            if (swing !== 1 && means[n.name]) rescale(q, means[n.name], swing);
            // Reach is relative to the ground, so undo the lean the arm inherited.
            turn(X, (carry - g.reach[arm]) * k - g.lean * k * 0.5); turn(Z, away * g.out[arm] * k);
            break;
          case 'LeftForeArm': case 'RightForeArm':
            if (swing !== 1 && means[n.name]) rescale(q, means[n.name], swing);
            turn(X, -g.bend[arm] * k);
            break;
        }
        // Character-space turn -> this bone's local space.
        _t.copy(above).conjugate().multiply(_r).multiply(above);
        q.premultiply(_t);
      }
      n.world.copy(above).multiply(q);
    }
    for (let i = 0; i < this.legs.length; i++) {
      const leg = this.legs[i], up = leg[0], shin = leg[1], foot = leg[2], left = i === 0;
      up.base.copy(up.bone.quaternion); shin.base.copy(shin.bone.quaternion); foot.base.copy(foot.bone.quaternion);
      if (thigh !== 1 && means[up.name]) rescale(up.bone.quaternion, means[up.name], thigh);
      this.bendLeg(up, shin, foot, crouch, (left ? 1 : -1) * g.toe[left === !flip ? 0 : 1] * toe);
    }
  }

  /** Two-bone solve: with the hips `drop` metres lower, keep the ankle and the foot's angle where they were. */
  bendLeg(up, shin, foot, drop, toe) {
    const hips = this.hips.world;
    _thigh.copy(hips).multiply(up.bone.quaternion);
    _shin.copy(_thigh).multiply(shin.bone.quaternion);
    _foot.copy(_shin).multiply(foot.bone.quaternion);
    if (drop > 1e-4) {
      _a.copy(shin.bone.position).multiplyScalar(this.scale).applyQuaternion(_thigh);
      _b.copy(foot.bone.position).multiplyScalar(this.scale).applyQuaternion(_shin);
      const la = _a.length(), lb = _b.length();
      _c.copy(_a).add(_b);
      const before = kneeBend(_c.length(), la, lb);
      _c.y += drop;
      const more = kneeBend(_c.length(), la, lb) - before;
      _axis.crossVectors(_a, _b);
      if (_axis.lengthSq() < 1e-6 * la * lb) _axis.copy(X); else _axis.normalize();
      _r.setFromAxisAngle(_axis, more);
      _shin.premultiply(_r);
      _a.add(_b.applyQuaternion(_r)).normalize();
      _r.setFromUnitVectors(_a, _c.normalize());
      _thigh.premultiply(_r); _shin.premultiply(_r);
    }
    if (toe) _foot.premultiply(_r.setFromAxisAngle(Y, toe));
    up.bone.quaternion.copy(_inv.copy(hips).conjugate()).multiply(_thigh);
    shin.bone.quaternion.copy(_inv.copy(_thigh).conjugate()).multiply(_shin);
    foot.bone.quaternion.copy(_inv.copy(_shin).conjugate()).multiply(_foot);
  }
}
/** Knee flexion (0 = straight) for bones a and b spanning d. */
const kneeBend = (d, a, b) => Math.acos(Math.max(-1, Math.min(1, (d * d - a * a - b * b) / (2 * a * b))));
function turn(axis, angle) {
  if (angle) _r.premultiply(_inv.setFromAxisAngle(axis, angle));
}

/** Speed factor of a limp right now, averaging 1 over the stride. The clip rate follows the speed, so feet stay put. */
export function limpOf(z) {
  const g = profileOf(z.walkId);
  if (!g.limp || (z.currentName !== 'walk' && z.currentName !== 'run')) return 1;
  const amount = g.limp * (z.gait === 'run' ? 0.4 : 1);   // a sprint hides most of it
  const a = z.current.time / z.current.getClip().duration * Math.PI * 2 + (z.walkId & 1 ? Math.PI : 0);
  return (1 + amount * Math.sin(a)) / Math.sqrt(1 - amount * amount);
}

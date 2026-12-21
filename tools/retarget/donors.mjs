// The animators' packs, read only for how the joints move. Meshes and guns are not used.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as T from 'three';
import { read, stage } from '../weapons_packs_build.mjs';

const root = (p) => fileURLToPath(new URL('../../' + p, import.meta.url));
const raw = (id) => root(`assets/raw/weapons/packs/${id}.glb`), old = (id) => root(`public/models/weapons/${id}.glb`);

// Joint names per rig family: [wrist, elbow, shoulder], then knuckle, middle, end joint and tip per finger.
const families = {
  // Numbered fingers: 004-007 index, then middle, ring, little. 020-022 thumb.
  cransh: (s) => ({ arm: [`Hand_${s}_`, `Forearm_${s}_`, `UpArm_${s}_`], thumb: ['020', '021', '022', '022_end'].map((n) => `Bone_${s}.${n}_`), rows: [4, 8, 12, 16].map((n) => [1, 2, 3].map((k) => `Bone_${s}.${String(n + k).padStart(3, '0')}_0`).concat(`Bone_${s}.${String(n + 3).padStart(3, '0')}_end`)) }),
  mp5: (s) => ({ arm: [`Hand_${s}_`, `Forearm_${s}_`, `UpperArm_${s}_`], thumb: ['00', '01', '02'].map((n) => `Thumb${n}_${s}_`), rows: ['Index', 'Middle', 'Ring', 'Little'].map((f) => ['01', '02', '03'].map((n) => `${f}${n}_${s}_`)) }),
  m4: (s, S = s === 'L' ? 'Left' : 'Right') => ({ arm: [`${S}Hand_`, `${S}ForeArm_`, `${S}Arm_`], thumb: [1, 2, 3, 4].map((n) => `${S}HandThumb${n}_`), rows: ['Index', 'Middle', 'Ring', 'Pinky'].map((f) => [1, 2, 3, 4].map((n) => `${S}Hand${f}${n}_`)) }),
  rigify: (s) => ({ arm: [`DEF-hand.${s}_`, `DEF-forearm.${s}_`, `DEF-upper_arm.${s}_`], thumb: ['01', '02', '03'].map((n) => `DEF-thumb.${n}.${s}_`), rows: ['index', 'middle', 'ring', 'pinky'].map((f) => ['01', '02', '03'].map((n) => `DEF-f_${f}.${n}.${s}_`)) }),
  maesen: (s) => ({ arm: [`${s}_wrist_`, `${s}_elbow_`, `${s}_arm_`], thumb: [1, 2, 3].map((n) => `${s}_thumb${n}_`), rows: ['point', 'middle', 'ring', 'pink'].map((f) => [1, 2, 3].map((n) => `${s}_${f}${n}_`)) }),
};

export const DONORS = {
  pistol: { file: old('fps_pistol'), family: 'cransh', eye: [0, 0.2158, 0], scale: 1, gun: 'PBody_', mag: 'Pmag_', rack: 'Rif_' },
  ak: { file: old('ak74m'), family: 'cransh', eye: [0, 0.2367, -0.0792], scale: 1, gun: 'PBody_', mag: 'Pmag_', spare: 'Pmag2_', rack: 'Rif_' },
  sniper: { file: old('sniper'), family: 'cransh', eye: [0.02, 0.265, -0.15], scale: 1, gun: 'Body_', mag: 'Mag_', rack: 'Bolt_' },
  saiga9: { file: raw('saiga9'), family: 'cransh', eye: [0, 0.613, 0.05], scale: 0.388, gun: 'Saiga_', mag: 'Pmag_', rack: 'Rif_' },
  pump: { file: raw('pump'), family: 'cransh', eye: [0, 0.2158, 0], scale: 1, gun: 'Body_', mag: '12ge_low_', rack: 'Slide_' },
  mp5: { file: raw('mp5'), family: 'mp5', eye: [0, 1.42, -0.12], scale: 0.38, gun: 'bdy_', mag: 'mag_', rack: 'charginghandle_' },
  uzi: { file: raw('uzi'), family: 'rigify', eye: [0, 1.474, 0.022], scale: 1, gun: 'UZI Body_', mag: 'UZI Mag_', rack: 'UZI Bullet C_' },
  ember: { file: raw('ember'), family: 'rigify', eye: [0, 1.594, 0.022], scale: 1, gun: 'Weapon_', mag: 'Magazine_0', spare: 'Magazine_2_', rack: 'Charging_Handle_' },
  m4a1: { file: raw('m4a1'), family: 'm4', eye: [0.011, 1.539, -0.101], scale: 1, gun: 'Main_j_', mag: 'Mag1_j_', spare: 'Mag2_j_', rack: 'Bolt_j_' },
  double: { file: raw('double'), family: 'maesen', eye: [6, 14, -24], scale: 0.01, gun: 'base', mag: 'slug1', spare: 'slug2', rack: 'front' },
  garand: { file: raw('garand'), family: 'maesen', eye: [6, 17, -32], scale: 0.01, gun: 'FAL', mag: 'clip', rack: 'bolt' },
};

export function rigOf(S, family) {
  const find = (name) => S.nodes.find((o) => o.name.startsWith(name));
  const need = (name) => find(name) ?? (() => { throw new Error('no joint ' + name); })();
  const out = {};
  for (const s of 'LR') {
    const m = families[family](s);
    const chain = (names) => names.map(find).filter(Boolean);
    out[s] = { wrist: need(m.arm[0]), elbow: need(m.arm[1]), shoulder: need(m.arm[2]), thumb: chain(m.thumb), rows: m.rows.map(chain) };
    if (out[s].rows.some((r) => r.length < 3) || out[s].thumb.length < 3) throw new Error(family + ' fingers ' + JSON.stringify(m.rows));
  }
  return out;
}

const P = (o) => new T.Vector3().setFromMatrixPosition(o.matrixWorld);
/** Joint positions of one hand in the current pose. Fingers come back index first, each with a tip. */
export function handPoints(h) {
  const wrist = P(h.wrist), thumb = h.thumb.map(P), line = (c) => { const q = c.map(P); if (q.length === 3) q.push(q[2].clone().addScaledVector(q[2].clone().sub(q[1]), 0.85)); return q; };
  return { wrist, elbow: P(h.elbow), shoulder: P(h.shoulder), thumb: line(h.thumb), rows: h.rows.map(line), thumbBase: thumb[0] };
}
export function donor(id) {
  const spec = DONORS[id];
  if (!existsSync(spec.file)) throw new Error('missing ' + spec.file);
  const S = stage(read(spec.file)), rig = rigOf(S, spec.family), find = (n) => n && S.nodes.find((o) => o.name.startsWith(n));
  return { id, spec, S, rig, gun: find(spec.gun), mag: find(spec.mag), spare: find(spec.spare), rack: find(spec.rack) };
}

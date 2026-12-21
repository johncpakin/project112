// The glove and sleeve rig. Skins the exported vertices the way the game does.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import '../game_sim/shim.mjs';
import { Quaternion, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const file = new URL('../../public/models/blackwood/arms.glb', import.meta.url);
const Y = new Vector3(0, 1, 0), digits = ['Index', 'Middle', 'Ring', 'Little', 'Thumb'];
async function rig(side) {
  const scene = (await new GLTFLoader().loadAsync('http://local/models/blackwood/arms.glb')).scene;
  const get = (n) => scene.getObjectByName(n + '_' + side);
  const bones = Object.fromEntries(['Sleeve', 'Forearm_Mid', 'Forearm_Elbow', 'Palm'].map((n) => [n, get(n)]));
  const meshes = [];
  get('Grip').traverse((m) => m.isSkinnedMesh && meshes.push(m));
  // The sculpt's own straight wrist. See docs/blackwood/arms.md.
  const straight = side === 'L' ? new Vector3(-1, -0.05, 0.05) : new Vector3(0.05, 0.141, 0.989);
  const palm = bones.Palm.quaternion;
  const now = Y.clone().applyQuaternion(bones.Sleeve.quaternion).applyQuaternion(palm);
  const turn = new Quaternion().setFromUnitVectors(now, straight.normalize());
  const inv = palm.clone().invert();
  bones.Sleeve.quaternion.premultiply(palm).premultiply(turn).premultiply(inv);
  const skin = () => {
    scene.updateMatrixWorld(true);
    return meshes.map((m) => Array.from({ length: m.geometry.attributes.position.count }, (_, i) => m.getVertexPosition(i, new Vector3()).applyMatrix4(m.matrixWorld)));
  };
  // Millimetres in the straight forearm's own frame: x thumb side, y toward the elbow.
  skin();
  const frame = bones.Sleeve.matrixWorld.clone().invert();
  const local = (list) => list.flat().map((v) => v.clone().applyMatrix4(frame).multiplyScalar(1000));
  return { scene, bones, meshes, skin, local };
}

test('the pair keeps its budget, names and hierarchy', async () => {
  const raw = readFileSync(file), doc = JSON.parse(raw.subarray(20, 20 + raw.readUInt32LE(12)));
  const prims = doc.meshes.flatMap((m) => m.primitives);
  assert.ok(raw.length < 4e6);
  assert.ok(prims.reduce((n, p) => n + doc.accessors[p.indices].count / 3, 0) <= 45000);
  assert.equal(doc.materials.length, 3);
  assert.ok(prims.every((p) => p.attributes.JOINTS_1 === undefined));
  for (const side of ['L', 'R']) {
    const { scene } = await rig(side), up = (n) => scene.getObjectByName(n + '_' + side).parent.name;
    for (const d of digits) for (const k of [1, 2, 3]) assert.equal(up(`${d}_0${k}`), (k === 1 ? 'Palm' : `${d}_0${k - 1}`) + '_' + side);
    assert.equal(up('Palm'), 'FieldRig_' + side);
    assert.equal(up('Sleeve'), 'Palm_' + side);
    for (const n of ['Forearm_Mid', 'Forearm_Elbow']) {
      const bone = scene.getObjectByName(n + '_' + side);
      assert.equal(bone.parent.name, 'Sleeve_' + side);
      assert.ok(Math.abs(bone.quaternion.w) > 0.99999, 'twist bones rest straight');
      assert.ok(Math.hypot(bone.position.x, bone.position.z) < 1e-4 && bone.position.y > 0.09);
    }
  }
});

const slice = (from, points, a, b) => points.filter((_, i) => from[i].y > a && from[i].y < b);
const span = (list, k) => Math.max(...list.map((v) => v[k])) - Math.min(...list.map((v) => v[k]));

test('there is a wrist, and the sleeve widens from it to the elbow', async () => {
  for (const side of ['L', 'R']) {
    const r = await rig(side), p = r.local(r.skin());
    const wrist = span(slice(p, p, 11, 15), 'x'), palm = span(slice(p, p, -70, -40), 'x');
    assert.ok(wrist > 54 && wrist < 66, `${side} wrist ${wrist.toFixed(1)}`);
    assert.ok(palm / wrist > 1.4, `${side} palm ${palm.toFixed(1)}`);
    const widths = [[46, 56], [90, 110], [150, 170], [220, 260], [330, 380]].map(([a, b]) => span(slice(p, p, a, b), 'x'));
    for (let i = 1; i < widths.length; i++) assert.ok(widths[i] > widths[i - 1], widths.map((w) => w.toFixed(0)).join(' '));
    assert.ok(widths[0] - wrist < 13, `${side} hem ${widths[0].toFixed(1)} on ${wrist.toFixed(1)}`);
  }
});

test('a right-angle roll spreads down the forearm without wringing the sleeve', async () => {
  for (const side of ['L', 'R']) for (const roll of [-Math.PI / 2, Math.PI / 2]) {
    const r = await rig(side), a = r.local(r.skin());
    r.bones.Forearm_Mid.quaternion.setFromAxisAngle(Y, -0.5 * roll);
    r.bones.Forearm_Elbow.quaternion.setFromAxisAngle(Y, -roll);
    const b = r.local(r.skin()), turned = [];
    for (let u = 20; u < 340; u += 20) {
      let before = 0, after = 0, s = 0, c = 0;
      a.forEach((v, i) => {
        if (v.y < u || v.y >= u + 20) return;
        const w = b[i];
        before += Math.hypot(v.x, v.z); after += Math.hypot(w.x, w.z);
        s += v.z * w.x - v.x * w.z; c += v.x * w.x + v.z * w.z;
      });
      if (!before) continue;
      assert.ok(after / before > 0.88, `${side} shrinks to ${(after / before).toFixed(2)} at ${u} mm`);
      turned.push(Math.atan2(s, c) / -roll);
    }
    assert.ok(Math.abs(turned[0]) < 0.02 && turned.at(-1) > 0.98, turned.map((t) => t.toFixed(2)).join(' '));
    for (let i = 1; i < turned.length; i++) assert.ok(turned[i] - turned[i - 1] > -0.01 && turned[i] - turned[i - 1] < 0.2, turned.map((t) => t.toFixed(2)).join(' '));
  }
});

test('the wrist bends to its limits without tearing or pinching shut', async () => {
  for (const side of ['L', 'R']) for (const [axis, degrees] of [['x', 65], ['x', -65], ['z', 30], ['z', -30]]) {
    const r = await rig(side), a = r.skin(), rest = r.local(a);
    r.bones.Sleeve.quaternion.multiply(new Quaternion().setFromAxisAngle(new Vector3(+(axis === 'x'), 0, +(axis === 'z')), (degrees * Math.PI) / 180));
    const b = r.skin();
    let worst = 0;
    r.meshes.forEach((m, k) => {
      const at = m.geometry.index;
      for (let i = 0; i < at.count; i++) {
        const p = at.getX(i), q = at.getX(i % 3 === 2 ? i - 2 : i + 1);
        worst = Math.max(worst, b[k][p].distanceTo(b[k][q]) - a[k][p].distanceTo(a[k][q]));
      }
    });
    assert.ok(worst < 0.008, `${side} ${axis}${degrees} stretches ${(worst * 1000).toFixed(1)} mm`);
    // The band around the pivot keeps its thickness across the bend axis.
    const now = r.local(b), other = axis;
    const kept = span(slice(rest, now, -4, 4), other) / span(slice(rest, rest, -4, 4), other);
    assert.ok(kept > 0.9, `${side} ${axis}${degrees} keeps ${kept.toFixed(2)}`);
  }
});

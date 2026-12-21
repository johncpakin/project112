import test from 'node:test';
import assert from 'node:assert/strict';
import '../game_sim/shim.mjs';
import { Matrix4, Quaternion, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { BLACKWOOD } from '../../src/weapons/defs/blackwood.js';
import { SETTINGS } from '../../src/weapons/config.js';
import { createBlackwoodViewModel, sharedActor } from '../../src/weapons/viewmodel/blackwood.js';
import { grasps } from '../../src/weapons/viewmodel/grasps.js';
import { setup, specs, targets } from './bake_grasps.mjs';
import { bench, takesOf as named } from './motion_check.mjs';

const loader = new GLTFLoader();
const load = (url) => loader.loadAsync('http://local/' + url);
const takesOf = (r) => (r.type === 'shell' ? [r.full, r.single, ...(r.one ?? [])].filter(Boolean) : [...new Set([r.tactical, r.empty])]);
const lengthOf = (spec) => spec.lastDuration ?? spec.duration;

async function rigs(glove = 'arms') {
  const actor = sharedActor((await load('models/blackwood/' + glove + '.glb')).scene, SETTINGS.vm);
  const out = [];
  for (const def of BLACKWOOD) {
    const vm = createBlackwoodViewModel(def, await load(def.url), SETTINGS, actor);
    const sample = (spec, t, more = {}, dt = 0) => {
      vm.update(dt, { ads: 0, reload: { spec, t, clipT: t, last: true, cycle: 0, ...more } });
      vm.mount.updateMatrixWorld(true);
    };
    out.push({ def, vm, sample, actor, play: vm.debug.rig.reload });
  }
  return out;
}

// Real skinned vertices against the solid art, not the solver's own estimate.
function skinDepth(actor, side, sdf) {
  const root = actor[side === 'L' ? 'left' : 'right'], v = new Vector3(), scene = actor.scene;
  const inv = new Matrix4(), deepest = {}, nearest = {};
  scene.updateMatrixWorld(true);
  inv.copy(scene.matrixWorld).invert();
  root.traverse((m) => {
    if (!m.isSkinnedMesh) return;
    const { position, skinIndex, skinWeight } = m.geometry.attributes;
    for (let i = 0; i < position.count; i++) {
      let b = 0;
      for (let c = 1; c < 4; c++) if (skinWeight.getComponent(i, c) > skinWeight.getComponent(i, b)) b = c;
      const name = m.skeleton.bones[skinIndex.getComponent(i, b)].name;
      if (/^(Sleeve|Forearm)/.test(name)) continue;
      m.getVertexPosition(i, v).applyMatrix4(m.matrixWorld).applyMatrix4(inv);
      const d = sdf(v.x, v.y, v.z), part = name.split('_')[0];
      deepest[part] = Math.min(deepest[part] ?? 1, d);
      nearest[part] = Math.min(nearest[part] ?? 1, Math.abs(d));
    }
  });
  return { deepest, nearest };
}

for (const [what, name, on] of [['magazine', 'mag', ['mag']], ['fore-end', 'support', ['fore', 'pair']]])
  test(`every ${what} is held by the thumb and at least two fingers without sinking in`, async () => {
    const { actor, load: art } = await setup('arms');
    for (const [id, list] of Object.entries(specs)) {
      const spec = list[name];
      if (!spec) continue;
      const sdf = (await targets(id, art, actor, on))[spec.on], [p, q, a] = grasps.arms[id][name];
      actor.left.position.set(...p);
      actor.left.quaternion.set(...q);
      actor.pose('L', a);
      const { deepest, nearest } = skinDepth(actor, 'L', sdf);
      for (const [part, d] of Object.entries(deepest)) assert.ok(d > -0.0045, `${id} ${part} is ${(-d * 1000).toFixed(1)} mm deep`);
      const touching = ['Index', 'Middle', 'Ring', 'Little'].filter((f) => nearest[f] < 0.0025);
      assert.ok(touching.length >= 2, `${id} only ${touching}`);
      assert.ok(nearest.Thumb < 0.0025, id + ' thumb');
    }
  });

test('resting wrists stay within a comfortable bend', async () => {
  for (const { def, vm, actor } of await rigs()) {
    vm.reset();
    vm.update(0, { ads: 0 });
    vm.mount.updateMatrixWorld(true);
    for (const side of ['L', 'R']) {
      const bend = actor.flex.bend(side);
      assert.ok(bend < 0.75, `${def.id} ${side} ${bend.toFixed(2)}`);
      if (process.env.SHOW) console.log(def.id, side, bend.toFixed(2));
    }
  }
});

test('fingers go around the gun, never through it, and wrists stay within reach', async () => {
  for (const { id, reload } of BLACKWOOD) {
    const b = await bench(id, 0.0025), seen = new Set();
    for (const [name, spec] of Object.entries(named(reload))) {
      if (!spec || seen.has(spec)) continue;
      seen.add(spec);
      for (let t = 0; t <= lengthOf(spec); t += 1 / 30) {
        const d = b.depth(spec, t) * 1000, bend = b.actor.flex.bend('L');
        assert.ok(d < (id === 'double' ? 17 : 12), `${id} ${name} hand is ${d.toFixed(0)} mm inside the gun at ${t.toFixed(2)}`);
        assert.ok(bend < 1.12, `${id} ${name} wrist bends ${(bend * 57.3).toFixed(0)}° at ${t.toFixed(2)}`);
      }
    }
  }
});

test('forearms and sleeves turn smoothly', async () => {
  for (const { def, sample, actor } of await rigs())
    for (const spec of takesOf(def.reload)) {
      const bones = ['Sleeve_L', 'Sleeve_R', 'Forearm_Mid_L', 'Forearm_Elbow_L'].map((n) => actor.scene.getObjectByName(n));
      let last;
      for (let t = 0; t <= lengthOf(spec); t += 1 / 120) {
        sample(spec, t);
        const now = bones.map((x) => x.quaternion.clone());
        if (last) now.forEach((q, i) => assert.ok(q.angleTo(last[i]) < 0.3, `${def.id} ${bones[i].name} jumps ${q.angleTo(last[i]).toFixed(2)} at ${t.toFixed(2)}`));
        last = now;
      }
    }
});

test('the magazine never slips in the hand and is home on its own click', async () => {
  for (const { def, sample, actor, play } of await rigs()) {
    for (const spec of takesOf(def.reload)) {
      const track = spec.left.find((k) => k[1] === 'mag');
      let grip;
      for (let t = track[0] + 0.001; t < track[2]; t += 1 / 60) {
        sample(spec, t);
        const now = actor.left.matrix.clone().invert().multiply(play.magM);
        grip ??= now;
        assert.ok(now.elements.every((v, i) => Math.abs(v - grip.elements[i]) < 1e-5), `${def.id} slipped at ${t.toFixed(2)}`);
      }
      if (def.reload.type !== 'mag') continue;
      const art = () => { play.mag.updateMatrix(); return play.mag.matrix.clone(); };
      sample(spec, spec.ammoAt);
      const seated = art();
      sample(spec, spec.duration);
      assert.ok(art().elements.every((v, i) => Math.abs(v - seated.elements[i]) < 1e-4), def.id + ' is not seated on the cue');
      for (const [t] of spec.events) assert.ok(t < spec.duration);
      assert.ok(spec.ammoAt === spec.events.find((e) => e[1] === 'magIn')[0], def.id);
    }
  }
});

function snapshot(actor, vm) {
  const inv = new Matrix4().copy(vm.mount.matrixWorld).invert(), state = {};
  for (const side of ['left', 'right']) {
    const m = new Matrix4().multiplyMatrices(inv, actor[side].matrixWorld), p = new Vector3(), q = new Quaternion();
    m.decompose(p, q, new Vector3());
    state[side] = { p, q };
  }
  state.fingers = [];
  actor.scene.traverse((b) => { if (b.isBone && /_0[123]_/.test(b.name)) state.fingers.push(b.quaternion.clone()); });
  return state;
}
const jump = (a, b) => ({
  move: Math.max(a.left.p.distanceTo(b.left.p), a.right.p.distanceTo(b.right.p)),
  turn: Math.max(a.left.q.angleTo(b.left.q), a.right.q.angleTo(b.right.q)),
  curl: Math.max(...a.fingers.map((q, i) => q.angleTo(b.fingers[i]))),
});

test('no hand, wrist or finger snaps during any take', async () => {
  for (const { def, vm, sample, actor } of await rigs())
    for (const spec of takesOf(def.reload)) {
      const worst = { move: [0], turn: [0], curl: [0] };
      let last;
      for (let t = 0; t <= lengthOf(spec); t += 1 / 120) {
        sample(spec, t);
        const now = snapshot(actor, vm);
        if (last) for (const [k, v] of Object.entries(jump(last, now))) if (v > worst[k][0]) worst[k] = [v, t];
        last = now;
      }
      if (process.env.SHOW) console.log(def.id, spec.duration, Object.entries(worst).map(([k, [v, t]]) => `${k} ${v.toFixed(3)}@${t?.toFixed(2)}`).join('  '));
      assert.ok(worst.move[0] < 0.04, `${def.id} hand jumps ${worst.move}`);
      assert.ok(worst.turn[0] < 0.3, `${def.id} wrist snaps ${worst.turn}`);
      assert.ok(worst.curl[0] < 0.24, `${def.id} finger snaps ${worst.curl}`);
    }
});

test('takes start and end on the resting grip', async () => {
  for (const { def, vm, sample, actor } of await rigs())
    for (const spec of takesOf(def.reload)) {
      vm.reset();
      vm.update(0, { ads: 0 });
      vm.mount.updateMatrixWorld(true);
      const rest = snapshot(actor, vm);
      for (const t of [0, lengthOf(spec)]) {
        sample(spec, t);
        const d = jump(rest, snapshot(actor, vm));
        assert.ok(d.move < 0.004 && d.turn < 0.03 && d.curl < 0.04, `${def.id} ${t} ${JSON.stringify(d)}`);
      }
    }
});

test('cutting a reload short eases back instead of popping', async () => {
  for (const { def, vm, sample, actor } of await rigs()) {
    const spec = takesOf(def.reload)[0];
    vm.reset();
    let t = 0;
    for (; t < spec.duration * 0.45; t += 1 / 60) sample(spec, t, { last: false }, 1 / 60);
    let last = snapshot(actor, vm);
    for (let i = 0; i < 30; i++) {
      vm.update(1 / 60, { ads: 0 });
      vm.mount.updateMatrixWorld(true);
      const now = snapshot(actor, vm);
      assert.ok(jump(last, now).move < 0.09, def.id + ' ' + i + ' ' + jump(last, now).move);
      last = now;
    }
    assert.ok(actor.left.position.distanceTo(vm.debug.anchor.left) < 1e-5, def.id);
  }
});

test('the Auto swaps a box magazine and keeps its eight rounds', () => {
  const auto = BLACKWOOD.find((d) => d.id === 'auto');
  assert.equal(auto.reload.type, 'mag');
  assert.equal(auto.magSize, 8);
  assert.ok(auto.reload.empty.duration < 4);
  for (const spec of takesOf(auto.reload)) for (const [, cue] of spec.events) assert.ok(auto.sounds[cue], cue);
});

test('every cue on every gun has a sound', () => {
  for (const def of BLACKWOOD) for (const spec of takesOf(def.reload)) for (const [, cue] of spec.events) assert.ok(def.sounds[cue], def.id + ' ' + cue);
});

test('the trigger finger comes off during a reload and goes back after', async () => {
  for (const { def, vm, sample, actor } of await rigs()) {
    const index = actor.scene.getObjectByName('Index_02_R'), spec = takesOf(def.reload)[0];
    vm.reset();
    vm.update(0, { ads: 0 });
    const rest = index.quaternion.clone();
    sample(spec, 0.5);
    assert.ok(index.quaternion.angleTo(rest) > 0.4, def.id);
    vm.reset();
    vm.update(0, { ads: 0 });
    assert.ok(index.quaternion.angleTo(rest) < 0.001, def.id);
  }
});

test('sidearm slides move only on empty, and close on their sound', async () => {
  for (const { def, sample, vm } of await rigs()) {
    if (def.group !== 'Sidearm') continue;
    const { motion } = vm.debug.rig, { empty, tactical } = def.reload;
    const at = empty.events.find((e) => e[1] === 'slide')[0];
    for (let t = 0; t < tactical.duration; t += 0.05) { sample(tactical, t); assert.equal(motion.position.z, 0); }
    sample(empty, at - 0.02);
    assert.ok(motion.position.z > 0.015, def.id);
    sample(empty, at + 0.05);
    assert.ok(Math.abs(motion.position.z) < 1e-9, def.id);
  }
});

test('teammates reload with the same takes on their own body', async () => {
  const { Object3D } = await import('three');
  const { createRemoteGear } = await import('../../src/player/remoteGear.js');
  await Promise.all(BLACKWOOD.map(async (def) => {
    const root = new Object3D(), prop = (await load(def.url)).scene;
    // The local view may have separated the handle before the clone is taken.
    if (def.id === 'mp5') createBlackwoodViewModel(def, { scene: prop }, SETTINGS, sharedActor((await load('models/blackwood/arms.glb')).scene, SETTINGS.vm));
    const gear = createRemoteGear({ weapons: { services: { prop: () => prop } } }, root, root);
    const gait = { speed: 0, run: 0, ads: 0, pitch: 0, drop: 0, sway: 0, low: 0, slide: 0 };
    const state = { weapon: def.id, reloading: false };
    for (let i = 0; i < 20 && !gear.update(0.016, state, gait); i++) await new Promise((r) => setTimeout(r, 5));
    const rest = gear.update(0.016, state, gait).left.position.clone();
    let far = 0;
    for (let i = 0; i <= 60; i++) {
      const { left, right } = gear.update(0.016, { ...state, reloading: true, reloadProgress: i / 60 }, gait);
      assert.ok([...left.position, ...right.position].every(Number.isFinite), def.id);
      far = Math.max(far, left.position.distanceTo(rest));
    }
    assert.ok(far > 0.1 && far < 1.1, `${def.id} ${far}`);
    gear.dispose();
  }));
});

import test from 'node:test';
import assert from 'node:assert/strict';
import '../game_sim/shim.mjs';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { SETTINGS } from '../../src/weapons/config.js';
import { BLACKWOOD } from '../../src/weapons/defs/blackwood.js';
import { createBlackwoodViewModel, sharedActor } from '../../src/weapons/viewmodel/blackwood.js';
import { playback } from '../models/playback.js';

const loader = new GLTFLoader();
const load = async (url) => (await loader.loadAsync('http://local/' + url)).scene;
const arms = () => load('models/blackwood/arms.glb');

test('every exported motion node moves, and the shared actor returns to rest between takes', async () => {
  const actor = sharedActor(await arms(), SETTINGS.vm);
  const poses = new Set();
  for (const def of BLACKWOOD) {
    const scene = await load(def.url);
    const vm = createBlackwoodViewModel(def, { scene }, SETTINGS, actor);
    const { motion, reload } = vm.debug.rig;
    const { mag, mag2 } = reload;
    assert.ok(motion, def.id);
    assert.ok(motion.position.length() < 1e-6 && Math.abs(motion.quaternion.w - 1) < 1e-6);
    // Each prop has its own resting hold.
    const rest = new Map();
    vm.update(0, { ads: 0 });
    actor.scene.traverse((n) => { if (n.isBone) rest.set(n, n.quaternion.clone()); });
    const R = def.reload;
    const spec = R.full ?? R.one?.[0] ?? R.empty;
    let moved = false;
    vm.fire();
    for (let frame = 0; frame <= 60; frame++) {
      vm.update(1 / 60, { ads: 0 });
      if (def.id === 'pump') {
        const delta = actor.left.position.z - vm.debug.anchor.left.z;
        assert.ok(Math.abs(delta - motion.position.z) < 1e-6);
        if (frame === 18) assert.ok(delta > 0.04);
      }
      moved ||= motion.position.length() > 0.001 || Math.abs(motion.quaternion.w - 1) > 1e-6;
    }
    const sample = (t, specIn = spec, interrupted = false) =>
      vm.update(0, {
        ads: 0,
        reload: { spec: specIn, t, clipT: t, duration: specIn.duration, interrupted, last: true },
      });
    for (let frame = 0; frame < 80; frame++) {
      sample((frame * spec.duration) / 80);
      vm.mount.updateMatrixWorld(true);
      vm.mount.traverseVisible((n) => assert.ok(n.matrixWorld.elements.every(Number.isFinite), def.id));
      moved ||= motion.position.length() > 0.001 || Math.abs(motion.quaternion.w - 1) > 1e-6;
      if (frame === 30)
        poses.add(
          vm.debug.pose.quaternion
            .toArray()
            .map((x) => x.toFixed(3))
            .join(','),
        );
    }
    assert.ok(moved, def.id);
    if (def.id === 'double') {
      sample(spec.inserts[0]);
      assert.ok(motion.rotation.x < -0.6 && mag.visible);
      sample(spec.inserts[1]);
      assert.ok(mag.visible && mag2.visible);
      sample(R.single.inserts[0], R.single);
      assert.ok(mag.visible && !mag2.visible);
    }
    sample(spec.duration * 0.54);
    vm.reset();
    vm.update(0, { ads: 0 });
    if (mag !== motion) assert.ok(!mag.visible && !mag2?.visible);
    assert.ok(motion.position.length() < 1e-6 && Math.abs(motion.quaternion.w - 1) < 1e-6);
    assert.ok(actor.left.position.distanceTo(vm.debug.anchor.left) < 1e-6);
    for (const [joint, q] of rest) assert.ok(joint.quaternion.angleTo(q) < 0.001, def.id + ' ' + joint.name);
  }
  assert.equal(poses.size, BLACKWOOD.length);
});

test('Armory seeks both ways using campaign takes without moving the orbit copy', async () => {
  const rig = await arms();
  for (const def of BLACKWOOD) {
    const model = await load(def.url);
    for (const action of ['reload', 'short', 'fire', 'inspect']) {
      const p = playback(def, model, rig, action, true);
      const read = (time) => {
        p.sample(time);
        p.mount.updateMatrixWorld(true);
        const result = [];
        p.mount.traverseVisible((o) => result.push(...o.matrixWorld.elements));
        assert.ok(result.length && result.every(Number.isFinite));
        return result;
      };
      const a = read(p.duration * 0.31);
      read(p.duration * 0.82);
      assert.deepEqual(read(p.duration * 0.31), a);
      assert.equal(model.parent, null);
      assert.equal(rig.parent, null);
    }
  }
});

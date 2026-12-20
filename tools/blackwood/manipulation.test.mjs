import test from 'node:test';
import assert from 'node:assert/strict';
import '../game_sim/shim.mjs';
import { Quaternion, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { BLACKWOOD } from '../../src/weapons/defs/blackwood.js';
import { SETTINGS } from '../../src/weapons/config.js';
import { createBlackwoodViewModel, sharedActor } from '../../src/weapons/viewmodel/blackwood.js';

const loader = new GLTFLoader();
const load = url => loader.loadAsync('http://local/' + url);
const actor = sharedActor((await load('models/blackwood/arms.glb')).scene, SETTINGS.vm);
async function setup(id) {
  const def = BLACKWOOD.find(d => d.id === id);
  const vm = createBlackwoodViewModel(def, await load(def.url), SETTINGS, actor);
  function sample(spec, t) {
    vm.update(0, { ads: 0, reload: { spec, clipT: t, t, last: true } });
    vm.mount.updateMatrixWorld(true);
  }
  return { sample, reload: def.reload, ...vm.debug.rig };
}

test('shotgun shells stay between the fingers during pickup and travel', async () => {
  for (const id of ['pump', 'auto', 'double']) {
    const { reload, sample, detail, second } = await setup(id);
    const takes = reload.single ? [reload.full, reload.single] : [reload.full, ...reload.one].filter(Boolean);
    for (const spec of takes) {
      for (const [i, stamp] of (spec.inserts ?? [spec.insertAt]).entries()) {
        const shell = i && second ? second : detail;
        for (const before of [0.32, 0.27, 0.18, 0.11]) {
          sample(spec, stamp - before);
          assert.ok(shell.visible, id);
          const local = actor.left.worldToLocal(shell.getWorldPosition(new Vector3()));
          assert.ok(local.distanceTo(new Vector3(0, 0, -0.022)) < 1e-5, id);
          assert.ok(shell.quaternion.angleTo(actor.left.quaternion) < 1e-5, id);
        }
      }
    }
  }
});

test('magazines clear the well before turning, keeping their grip through the arc', async () => {
  for (const id of ['ak', 'm4a1', 'mp5', 'sniper', 'uzi', 'pistol', 'ember']) {
    const { reload, sample, motion, detail } = await setup(id);
    const mag = detail ?? motion;
    for (const spec of [reload.empty, ...[reload.tactical].flat()]) {
      const out = spec.events.find(e => e[1] === 'magOut')[0];
      let grip;
      for (const u of [0.08, 0.32, 0.56, 0.73, 0.92]) {
        sample(spec, out + (spec.ammoAt - out) * u);
        assert.ok(mag.visible);
        if (u === 0.08 || u === 0.92) {
          assert.ok(Math.abs(mag.position.x) < 1e-6, id);
          assert.ok(mag.quaternion.angleTo(new Quaternion()) < 1e-5, id);
        }
        const current = actor.left.matrixWorld.clone().invert().multiply(mag.matrixWorld);
        grip ??= current;
        assert.ok(current.elements.every((v, i) => Math.abs(v - grip.elements[i]) < 1e-5), id);
      }
    }
  }
});

test('only an empty sidearm cycles the slide, on the slide sound cue', async () => {
  for (const id of ['pistol', 'ember']) {
    const { reload, sample, motion } = await setup(id);
    const at = reload.empty.events.find(e => e[1] === 'slide')[0];
    sample(reload.tactical, reload.tactical.ammoAt);
    assert.equal(motion.position.z, 0);
    sample(reload.empty, at - 0.05);
    assert.ok(motion.position.z > 0.02);
    sample(reload.empty, at + 0.05);
    assert.equal(motion.position.z, 0);
  }
});

test('hiding a seated top clip does not move the wrist discontinuously', async () => {
  for (const id of ['garand', 'p90']) {
    const { reload, sample } = await setup(id);
    const at = reload.empty.ammoAt + 0.15;
    sample(reload.empty, at - 0.001);
    const wrist = actor.left.position.clone();
    sample(reload.empty, at + 0.001);
    assert.ok(actor.left.position.distanceTo(wrist) < 0.002, id);
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import '../game_sim/shim.mjs';
import { Quaternion, Triangle, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { SETTINGS } from '../../src/weapons/config.js';
import { BLACKWOOD } from '../../src/weapons/defs/blackwood.js';
import { createBlackwoodViewModel, sharedActor } from '../../src/weapons/viewmodel/blackwood.js';

const loader = new GLTFLoader();
const load = file => loader.loadAsync('http://local/' + file);
const gloves = async () => sharedActor((await load('models/blackwood/arms.glb')).scene, SETTINGS.vm);

// The existing penetration check cannot detect a hand floating clear of
// the magazine. Measure the skinned distal thumb against the moving prop.
function padGap(hand, art) {
  const pad = [], closest = new Vector3(), face = new Triangle();
  hand.traverse(mesh => {
    if (!mesh.isSkinnedMesh) return;
    const indices = mesh.geometry.attributes.skinIndex;
    for (let i = 0; i < indices.count; i++) {
      if (mesh.skeleton.bones[indices.getX(i)].name === 'Thumb_03_L')
        pad.push(mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld));
    }
  });
  let gap = Infinity;
  art.traverse(mesh => {
    if (!mesh.isMesh) return;
    const { index, attributes } = mesh.geometry;
    const points = Array.from({ length: attributes.position.count }, (_, i) =>
      mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld));
    for (let i = 0; i < index.count; i += 3) {
      face.set(points[index.getX(i)], points[index.getX(i + 1)], points[index.getX(i + 2)]);
      for (const p of pad) gap = Math.min(gap, p.distanceToSquared(face.closestPointToPoint(p, closest)));
    }
  });
  return Math.sqrt(gap);
}

test('rifle thumb stays along the magazine and its pad makes contact', async () => {
  const actor = await gloves();
  const tip = actor.scene.getObjectByName('Thumb_03_L');
  const base = actor.scene.getObjectByName('Thumb_01_L');
  for (const def of BLACKWOOD.filter(d => ['ak', 'm4a1', 'sniper'].includes(d.id))) {
    const vm = createBlackwoodViewModel(def, await load(def.url), SETTINGS, actor);
    const spec = def.reload.empty;
    const out = spec.events.find(e => e[1] === 'magOut')[0];
    for (const t of [out, (out + spec.ammoAt) / 2, spec.ammoAt]) {
      vm.update(0, { ads: 0, reload: { spec, t, clipT: t, duration: spec.duration } });
      vm.mount.updateMatrixWorld(true);
      const reach = tip.getWorldPosition(new Vector3()).sub(base.getWorldPosition(new Vector3()));
      reach.applyQuaternion(actor.left.getWorldQuaternion(new Quaternion()).invert());
      assert.ok(reach.z < -0.04, def.id + ' thumb is pointing below the magazine');
      assert.ok(padGap(actor.left, vm.debug.rig.motion) < 0.002, def.id + ' thumb pad lost contact');
    }
  }
});

test('trigger finger and brace thumb move during reload and reset on cancellation', async () => {
  const actor = await gloves();
  const joints = ['Index_02_R', 'Thumb_02_R'].map(name => actor.scene.getObjectByName(name));
  const rest = joints.map(j => j.quaternion.clone());
  for (const def of BLACKWOOD) {
    const vm = createBlackwoodViewModel(def, await load(def.url), SETTINGS, actor);
    const spec = def.reload.full ?? def.reload.one?.[0] ?? def.reload.empty;
    const t = spec.duration / 2;
    vm.update(0, { ads: 0, reload: { spec, t, clipT: t, duration: spec.duration } });
    joints.forEach((j, i) => assert.ok(j.quaternion.angleTo(rest[i]) > 0.1, def.id + ' ' + j.name));
    vm.reset();
    vm.update(0, { ads: 0 });
    joints.forEach((j, i) => assert.ok(j.quaternion.angleTo(rest[i]) < 0.001, def.id + ' ' + j.name));
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import '../game_sim/shim.mjs';
import { Vector3, Box3, Matrix4, Ray, Triangle } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { AK47, AK74M, gameLoadout, actorFile, rifleVariants } from '../../src/weapons/defs/index.js';
import { SETTINGS } from '../../src/weapons/config.js';
import { createBlackwoodViewModel, sharedActor } from '../../src/weapons/viewmodel/blackwood.js';
import { originalPlayback, playback } from '../models/playback.js';

const loader = new GLTFLoader();
const load = (path) => loader.loadAsync('http://local/' + path);
const gloves = async (name = 'fingerless') => (await load('models/blackwood/' + name + '.glb')).scene;
test('the four artwork variants keep slot 4 and mixed mode keeps the nine keys', () => {
  assert.deepEqual(
    rifleVariants.map((d) => d.id),
    ['ak', 'ak74m', 'ak47', 'm4a1'],
  );
  for (const d of rifleVariants) {
    const list = gameLoadout(d.id);
    assert.equal(list.length, 9);
    assert.equal(list[3].id, d.id);
    assert.equal(d.key, 'Digit4');
    assert.equal(d.magSize, 30);
    assert.equal(d.reserveStart, 120);
  }
  assert.deepEqual(
    gameLoadout(null, 'mixed')
      .filter((d) => d.kind === 'rigged')
      .map((d) => d.key),
    ['Digit1', 'Digit3', 'Digit4', 'Digit8', 'Digit9'],
  );
  assert.equal(actorFile(new URLSearchParams('prop=ak47')), 'fingerless');
  assert.equal(actorFile(new URLSearchParams('prop=ak47&gloves=arms')), 'arms');
});

test('all eight authored takes load and scrub independently', async () => {
  const art = await load(AK74M.url);
  assert.equal(art.animations.length, 8);
  for (const take of ['idle', 'draw', 'walk', 'run', 'fire', 'reload', 'short', 'reload_alt']) {
    const p = originalPlayback(AK74M, art, take);
    assert.ok(p.duration > 0, take);
    const sample = (at) => {
      p.sample(at * p.duration);
      p.mount.updateMatrixWorld(true);
      const out = [];
      p.mount.traverse((o) => {
        if (o.isBone) out.push(...o.matrixWorld.elements);
      });
      assert.ok(out.length > 0 && out.every(Number.isFinite), take);
      return out;
    };
    const a = sample(0.3);
    assert.notDeepEqual(a, sample(0.78), take);
    assert.deepEqual(a, sample(0.3), take);
  }
});

test('fingerless skin stays connected under open, opposed and returning poses', async () => {
  const rig = await gloves();
  const asset = await load(AK47.url);
  asset.scene.animations = asset.animations;
  const take = playback(AK47, asset.scene, rig, 'orbit', true);
  const rest = take.mount.getObjectByName('Thumb_03_L').quaternion.clone();
  for (const action of ['reload', 'short', 'inspect', 'fire']) {
    const p = playback(AK47, asset.scene, rig, action, true);
    for (const phase of [0, 0.04, 0.15, 0.33, 0.55, 0.67, 0.76, 0.83, 0.93, 1]) {
      p.sample(p.duration * phase);
      p.mount.updateMatrixWorld(true);
      const root = p.mount.getObjectByName('Fingerless_L');
      if (action === 'reload' && phase === 0.33)
        assert.ok(p.mount.getObjectByName('Thumb_03_L').quaternion.angleTo(rest) > 0.1);
      if (action === 'reload' && phase >= 0.83)
        assert.ok(p.mount.getObjectByName('Thumb_03_L').quaternion.angleTo(rest) < 0.001);
      for (const mesh of [root, p.mount.getObjectByName('Fingerless_R')]) {
        const idx = mesh.geometry.index;
        const vertices = Array.from({ length: mesh.geometry.attributes.position.count }, (_, i) =>
          mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld),
        );
        let longest = 0;
        for (let i = 0; i < idx.count; i++) {
          const a = vertices[idx.getX(i)],
            b = vertices[idx.getX(i % 3 === 2 ? i - 2 : i + 1)];
          longest = Math.max(longest, a.distanceToSquared(b));
        }
        assert.ok(longest < 0.046 ** 2, mesh.name + ' ' + action + ' ' + phase + ' ' + Math.sqrt(longest));
      }
    }
  }
});

// Check the actual skinned glove against the closed moving artwork. A vertex
// is inside when the ray crosses an odd number of faces. Allow 2 mm of pad compression.
function contactCheck(motion) {
  motion.updateWorldMatrix(true, true);
  const inv = new Matrix4().copy(motion.matrixWorld).invert(),
    box = new Box3(),
    triangles = [];
  motion.traverse((m) => {
    if (!m.isMesh) return;
    const { index, attributes } = m.geometry;
    const vs = Array.from({ length: attributes.position.count }, (_, i) => {
      const v = m.getVertexPosition(i, new Vector3()).applyMatrix4(m.matrixWorld).applyMatrix4(inv);
      box.expandByPoint(v);
      return v;
    });
    for (let i = 0; i < index.count; i += 3)
      triangles.push(new Triangle(vs[index.getX(i)], vs[index.getX(i + 1)], vs[index.getX(i + 2)]));
  });
  assert.ok(triangles.length);
  const p = new Vector3(),
    hit = new Vector3(),
    ray = new Ray(p, new Vector3(1, 0, 0));
  return (hand) => {
    inv.copy(motion.matrixWorld).invert();
    let maxDepth = 0;
    hand.traverse((mesh) => {
      if (!mesh.isSkinnedMesh) return;
      for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
        mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld).applyMatrix4(inv);
        if (!box.containsPoint(p)) continue;
        let crossings = 0;
        for (const face of triangles) if (ray.intersectTriangle(face.a, face.b, face.c, false, hit)) crossings++;
        if (crossings % 2 === 0) continue;
        let depth = Infinity;
        for (const face of triangles) depth = Math.min(depth, face.closestPointToPoint(p, hit).distanceTo(p));
        maxDepth = Math.max(maxDepth, depth);
      }
    });
    return maxDepth;
  };
}

test('shared AK and M4A1 keep the hand outside the moving artwork through all three takes', async () => {
  for (const name of ['arms', 'fingerless']) {
    const actor = sharedActor(await gloves(name), SETTINGS.vm);
    for (const id of ['ak', 'm4a1']) {
      const def = gameLoadout(id)[3];
      const vm = createBlackwoodViewModel(def, await load(def.url), SETTINGS, actor);
      const check = contactCheck(vm.debug.rig.motion);
      for (const spec of [def.reload.empty, ...def.reload.tactical]) {
        for (let frame = 0; frame <= 36; frame++) {
          const t = (spec.duration * frame) / 36;
          vm.update(0, { ads: 0, reload: { spec, t, clipT: t, duration: spec.duration } });
          vm.mount.updateMatrixWorld(true);
          const depth = check(actor.left);
          assert.ok(depth < 0.002, [name, id, spec.clip, t, depth].join(' '));
        }
      }
    }
  }
});

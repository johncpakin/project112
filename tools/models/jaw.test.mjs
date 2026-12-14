import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { Vector3 } from 'three';
import { SETTINGS } from '../../src/enemies/config.js';
import { advanceJaw, jawProfile, jawSettings } from '../../src/enemies/jaw.js';
import { faceBudget } from '../../src/enemies/hollowRuntime.js';

const settings = jawSettings(new URLSearchParams());
const part = () => ({ morphTargetDictionary: { Clench: 1, Gape: 3 }, morphTargetInfluences: [1, 0, 0.4, 0] });
const action = (name, duration) => ({ time: 0, getClip: () => ({ name, duration }) });

test('Idle breathing, twitches, response speed and limits are independently adjustable', () => {
  function samples(opts) {
    const face = { profile: jawProfile({ ...settings, variation: 0, rest: 50, ...opts }, 8), value: 0 };
    const clip = action('idle', 4);
    return Array.from({ length: 600 }, (_, i) => {
      advanceJaw(face, [], 1 / 60, i / 60, clip);
      return face.value;
    });
  }
  const still = samples({ breath: 0, twitch: 0 });
  assert.ok(still.every((v) => v === 0));
  const idle = samples({ breath: 24, twitch: 0 });
  assert.ok(Math.min(...idle) < -0.15 && Math.max(...idle) > 0.15);
  assert.ok(Math.min(...samples({ breath: 0, twitch: 36 })) < -0.6);
  assert.ok(Math.max(...samples({ gape: 52 })) <= 0.041);
  assert.ok(samples({ response: 2, rest: 80 })[1] > samples({ response: 0.5, rest: 80 })[1]);
  assert.deepEqual(jawProfile(settings, 1), jawProfile(settings, 1));
  assert.notDeepEqual(jawProfile(settings, 1), jawProfile(settings, 2));
  assert.equal(jawSettings(new URLSearchParams('twitch=-1&rest=bad')).twitch, 0);
});

test('Scream opens, clenches and releases. Teeth track both face sections without changing other weights', () => {
  const face = { profile: jawProfile({ ...settings, rest: 50, breath: 0, twitch: 0, variation: 0 }, 1), value: 0 };
  const meshes = [part(), part(), part()];
  const clip = action('scream', 2.8);
  const samples = [];
  for (let i = 0; i <= 84; i++) {
    clip.time = i / 30;
    advanceJaw(face, meshes, 1 / 30, clip.time, clip);
    samples.push(face.value);
    for (const mesh of meshes) {
      const w = mesh.morphTargetInfluences;
      assert.deepEqual(w, meshes[0].morphTargetInfluences);
      assert.equal(w[0], 1);
      assert.equal(w[2], 0.4);
      assert.equal(w[1] * w[3], 0);
    }
  }
  assert.ok(samples[30] > 0.98);
  assert.ok(samples[63] < -0.93);
  assert.ok(Math.abs(samples[84]) < 0.02);
  const attack = action('neck_bite', 4);
  attack.time = 2.2;
  advanceJaw(face, meshes, 0.3, 5, attack, 'attack', 0, 2.4);
  assert.ok(face.value > 0.9);
  attack.time = 2.45;
  advanceJaw(face, meshes, 0.1, 5.1, attack, 'attack', 0, 2.4);
  assert.ok(face.value < -0.7);
  advanceJaw(face, meshes, 0.4, 5.5, attack, 'dying');
  assert.ok(face.value > 0 && face.value < 0.2);
});

test('20 actors share one lazy load. Only the closest four in view animate, throttled at range', () => {
  let requests = 0;
  const asset = {
    config: settings, status: 'idle',
    request() { requests++; this.status = 'loading'; },
    attach(z) { z.attached = true; },
    detach(z) { z.attached = false; },
  };
  const limits = { ...SETTINGS.faces };
  const budget = faceBudget(asset, limits);
  const actors = Array.from({ length: 20 }, (_, i) => ({
    meshes: [part()], bones: { Head: { getWorldPosition(out) { out.set(0, 0, -actors[i].distance); } } },
    distance: 12, state: 'idle', faceSeed: i, template: { meta: {} }, current: action('idle', 4),
  }));
  let inView = true, frame = 0;
  const frustum = { intersectsSphere: () => inView };
  const camera = new Vector3();
  function step() {
    for (const z of actors) budget.consider(z, camera, frustum, z.distance);
    budget.update(frame++ / 60);
    return budget.stats();
  }
  step();
  assert.equal(requests, 0);
  actors.forEach((z, i) => { z.distance = 3 - i / 20; });
  inView = false;
  step();
  assert.equal(requests, 0);
  inView = true;
  step(); step();
  assert.equal(requests, 1);
  assert.equal(budget.stats().active, 0);
  asset.status = 'ready';
  const second = () => Array.from({ length: 60 }, () => step().updates).reduce((a,b) => a + b);
  assert.equal(second(), 4 * 30);
  assert.deepEqual(actors.filter((z) => z.attached), actors.slice(-4));
  for (const z of actors) z.distance += 5;
  assert.equal(second(), 4 * 10);
  inView = false;
  assert.equal(step().active, 0);
  assert.ok(actors.every((z) => !z.attached));
  inView = true;
  actors.forEach((z) => { z.distance = 10; });
  assert.equal(step().updates, 0);
  actors[0].distance = 2;
  assert.equal(step().active, 1);
  actors[0].state = 'dead';
  assert.equal(step().active, 0);
  actors[0].state = 'idle';
  step();
  budget.remove(actors[0]);
  assert.equal(budget.stats().active, 0);
  limits.maxFaces = 0;
  assert.equal(step().updates, 0);
  assert.equal(requests, 1);
});

test('The forest GLB has no eager mouth targets or animation references to the jaw buffer', async () => {
  const dir = new URL('../../public/models/characters/', import.meta.url);
  const data = await readFile(new URL('hollow-runtime.glb', dir));
  const doc = JSON.parse(data.subarray(20, 20 + data.readUInt32LE(12)));
  const jaw = await readFile(new URL(doc.buffers[1].uri, dir));
  assert.equal(doc.buffers[1].byteLength, jaw.length);
  const lazy = new Set();
  for (const [i, acc] of doc.accessors.entries()) {
    const ids = acc.sparse ? [acc.sparse.indices.bufferView, acc.sparse.values.bufferView] : [];
    if (acc.bufferView != null) ids.push(acc.bufferView);
    if (ids.some((id) => doc.bufferViews[id].buffer === 1)) lazy.add(i);
  }
  assert.ok(lazy.size > 0);
  for (const p of doc.meshes[0].primitives) {
    assert.equal(p.targets, undefined);
    for (const id of [p.indices, ...Object.values(p.attributes)]) assert.ok(!lazy.has(id));
    for (const [key, shape] of Object.entries(p.extras.shapes)) {
      if (key === 'Clench' || key === 'Gape') continue;
      for (const id of Object.values(shape)) assert.ok(!lazy.has(id));
    }
  }
  for (const clip of doc.animations) {
    for (const s of clip.samplers) assert.ok(!lazy.has(s.input) && !lazy.has(s.output));
  }
  for (const image of doc.images) assert.equal(doc.bufferViews[image.bufferView].buffer, 0);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { PerspectiveCamera, Scene, Vector3 } from 'three';
import '../game_sim/shim.mjs';
import { outfits, garmentIds, separateTop, tops } from '../../src/enemies/hollowWardrobe.js';
import { createZombies } from '../../src/enemies/index.js';

async function crowd(search) {
  const prev = globalThis.location;
  globalThis.location = { search };
  const camera = new PerspectiveCamera(65, 1, 0.1, 90);
  camera.position.y = 1.5;
  camera.updateMatrixWorld();
  try {
    return await createZombies({
      camera, scene: new Scene(), world: { size: 200, colliders: [] },
      player: { position: new Vector3(0, 0, 10), enabled: true },
    }, { baseUrl: 'http://local/', prewarm: false, loadBoss: false, settings: { rngSeed: 47 } });
  } finally {
    globalThis.location = prev;
  }
}

test('Campaign pools share fitted geometry, preserve older encounters and reserve Bloated', async () => {
  const zombies = await crowd('');
  const builds = new Set(), skins = new Set(), pairs = new Map(), worn = new Set();
  const order = [];
  for (let i = 0; i < 100; i++) {
    const z = zombies.spawn(0, -3, { force: true, type: ['runner', 'shambler', 'crawler'][i % 3] });
    assert.equal(z.character, 'hollow');
    worn.add(z.outfit);
    assert.notEqual(z.outfit, order.at(-1));
    order.push(z.outfit);
    const suit = z.meshes[z.template.face.clothes];
    assert.equal(suit.material.name.toLowerCase(), outfits[z.outfit].toLowerCase());
    assert.ok(suit.visible);
    assert.equal(suit.skeleton, z.meshes[0].skeleton);
    const pair = [z.build, z.outfit, z.shirt === 'original', z.headwear].join('/');
    const top = z.meshes.find((m) => m.name === 'HollowCotton');
    assert.equal(top.visible, separateTop(z.shirt));
    if (top.visible) {
      assert.equal(top.material.name, tops[z.shirt]);
      assert.equal(top.skeleton, suit.skeleton);
      assert.equal(top.morphTargetInfluences, undefined);
    }
    if (pairs.has(pair)) assert.equal(suit.geometry, pairs.get(pair));
    pairs.set(pair, suit.geometry);
    builds.add(z.build);
    skins.add(z.meshes[0].material.name);
    zombies.despawn(z);
  }
  const count = garmentIds.length + 1;
  for (let i = 0; i + count <= order.length; i += count) {
    assert.equal(new Set(order.slice(i, i + count)).size, count);
  }
  zombies.reseed(47);
  for (const id of order.slice(0, 16)) {
    const z = zombies.spawn(0, -3, { force: true });
    assert.equal(z.outfit, id);
    zombies.despawn(z);
  }
  assert.deepEqual([...builds.keys()].sort(), ['Gaunt', 'Lean', 'Medium', 'Stocky']);
  assert.deepEqual([...worn].sort(), ['crew', ...garmentIds].sort());
  assert.equal(new Set(pairs.values()).size, pairs.size);
  assert.equal(skins.size, 3);
  for (const character of ['deadman', 'ch10', 'girl', 'possessed']) {
    const special = zombies.spawn(0, -5, { character });
    assert.equal(special.character, character);
    zombies.despawn(special);
  }
  assert.ok(!zombies.stats().characters.includes('civilian'));
  const near = zombies.spawn(0, -2, { heading: 0, intro: false });
  zombies.update(1 / 60);
  await near.template.face.request();
  zombies.update(1 / 60);
  assert.equal(zombies.stats().faces.active, 1);
  assert.equal(near.meshes.filter((m) => m.morphTargetInfluences).length, 3);
  assert.ok(!near.meshes[near.template.face.clothes].morphTargetInfluences);
  zombies.despawn(near);
  assert.ok(near.meshes.every((m) => !m.morphTargetInfluences));
  zombies.dispose();
});

test('Studio playtest can explicitly request Bloated and restore the entire body', async () => {
  for (const outfit of ['study', 'crew', ...garmentIds]) {
    const zombies = await crowd('?body=hollow&build=bloated&outfit=' + outfit + '&skin=rime');
    const actor = zombies.spawn(0, -5);
    assert.equal(actor.build, 'Bloated');
    assert.equal(actor.meshes[0].material.name, 'Rime');
    const visible = actor.meshes.filter((m) => m.visible);
    assert.equal(visible.length, outfit === 'study' ? 4 : 5);
    const count = visible.reduce((n, m) => n + m.geometry.index.count, 0) / 3;
    assert.equal(actor.outfit, outfit);
    if (garmentIds.includes(outfit)) {
      const clothing = actor.meshes[actor.template.face.clothes];
      assert.equal(clothing.material.name, outfits[outfit]);
      assert.ok(count > 30000 && count < 45000);
      assert.equal(actor.template.face.wardrobe.length, 1);
      assert.ok(!clothing.morphTargetInfluences);
    } else assert.equal(count, outfit === 'study' ? 34048 : 35678);
    zombies.dispose();
  }
});

test('Backwoods preview keeps the chosen shirt, exposed torso, cap and build through recycling', async () => {
  for (const top of ['tank', 'bare']) {
    const zombies = await crowd('?body=hollow&build=bloated&outfit=backwoods&top=' + top + '&cap=off');
    for (let i = 0; i < 2; i++) {
      const z = zombies.spawn(0, -2, { heading: 0, intro: false });
      assert.equal(z.outfit, 'backwoods');
      assert.equal(z.build, 'Bloated');
      assert.equal(z.headwear, 'off');
      assert.equal(z.shirt, top);
      const suit = z.meshes[z.template.face.clothes];
      assert.equal(z.meshes.filter((m) => m.visible).length, top === 'tank' ? 6 : 5);
      const skinCount = z.meshes[0].geometry.index.count;
      assert.ok(skinCount > 14670 * 3);
      await z.template.face.request();
      zombies.update(1 / 60);
      assert.equal(zombies.stats().faces.active, 1);
      assert.equal(z.meshes[0].geometry.index.count, skinCount);
      assert.equal(suit.morphTargetInfluences, undefined);
      zombies.despawn(z);
    }
    zombies.dispose();
  }
});

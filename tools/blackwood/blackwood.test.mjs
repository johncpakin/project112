import test from 'node:test';
import assert from 'node:assert/strict';
import { boot, THREE } from '../game_sim/harness.mjs';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { SETTINGS as VIEW } from '../../src/weapons/config.js';
import { DEFS, campaignLoadout } from '../../src/weapons/defs/index.js';
import { BLACKWOOD, LEGACY } from '../../src/weapons/defs/blackwood.js';
import { createBlackwoodViewModel, sharedActor } from '../../src/weapons/viewmodel/blackwood.js';
import { createWardrobe, dress, mixLook, OUTFITS, HEADWEAR, PACKS } from '../../src/enemies/wardrobe.js';
import { instantiate, loadBossTemplate } from '../../src/enemies/assets.js';
import { SETTINGS } from '../../src/enemies/config.js';
import { outfits } from '../../src/enemies/hollowWardrobe.js';
import { overrides } from '../game_sim/shim.mjs';

test('all campaign and preview loadouts have exactly nine shared slots', () => {
  assert.deepEqual(
    DEFS.map((d) => d.id),
    ['pistol', 'ember', 'mp5', 'ak', 'garand', 'double', 'pump', 'auto', 'sniper'],
  );
  assert.deepEqual(campaignLoadout('unknown'), DEFS);
  for (const prop of BLACKWOOD) {
    const loadout = campaignLoadout(prop.id);
    assert.equal(loadout.length, 9);
    assert.equal(new Set(loadout.map((d) => d.id)).size, 9);
    assert.ok(loadout.some((d) => d.id === prop.id));
    loadout.forEach((d, i) => {
      assert.equal(d.key, 'Digit' + (i + 1));
      assert.equal(d.kind, 'shared');
      assert.equal(d.family, DEFS[i].family);
      assert.notEqual(d.owned, false);
    });
  }
});

test('the twelve prop GLBs fit the same pair of hands and keep the normal loadout independent', async () => {
  assert.equal(LEGACY.length, 7);
  assert.equal(new Set(BLACKWOOD.map((d) => d.id)).size, 12);
  const loader = new GLTFLoader();
  const load = (url) => loader.loadAsync('http://local/' + url);
  const actor = sharedActor((await load('models/blackwood/arms.glb')).scene, VIEW.vm);
  let prev;
  for (const d of BLACKWOOD) {
    const asset = await load(d.url);
    asset.scene.traverse((o) => assert.ok(!o.isSkinnedMesh, d.id + ' has its own arms'));
    const vm = createBlackwoodViewModel(d, asset, VIEW, actor);
    assert.equal(actor.scene.parent, prev?.debug.pose ?? null, 'background load moved the arms');
    const s = { ads: 0, time: 1, mag: 1 };
    vm.update(1 / 60, s);
    assert.equal(actor.scene.parent, vm.debug.pose);
    assert.equal(actor.left.visible, d.group !== 'Sidearm');
    assert.ok(actor.left.position.distanceTo(vm.debug.anchor.left) < 1e-5);
    assert.ok(vm.debug.anchor.right.length() < 0.001);
    assert.ok(vm.debug.anchor.tip.z < -0.09);
    const rear = new THREE.Vector3(),
      front = new THREE.Vector3();
    vm.mount.quaternion.copy(vm.ads.q);
    vm.mount.position.copy(vm.ads.t);
    vm.sightWorld(rear, front);
    for (const p of [rear, front]) assert.ok(Math.hypot(p.x, p.y) < 0.0001 && p.z < 0, d.id);
    vm.fire();
    for (const state of [{ reload: { t: 0.7, duration: 1.6 } }, { action: { clip: 'inspect', t: 1.2 } }, {}]) {
      vm.update(0.05, { ...s, ...state });
      vm.mount.updateMatrixWorld(true);
      vm.mount.traverse((m) => assert.ok(m.matrixWorld.elements.every(Number.isFinite), d.id));
    }
    for (let i = 0; i < 32; i++) vm.update(1 / 60, s);
    assert.ok(actor.left.position.distanceTo(vm.debug.anchor.left) < 0.0001, d.id);
    prev = vm;
  }
});

test('cosmetic deal is deterministic, area-specific and independent of the director', () => {
  const deck = createWardrobe(127),
    again = createWardrobe(127);
  for (const area of ['generator', 'survivor', 'trail', 'military', 'boss']) {
    const picks = Array.from({ length: 20 }, () => deck.next(area));
    assert.deepEqual(
      picks,
      Array.from({ length: 20 }, () => again.next(area)),
    );
    if (area === 'military') assert.ok(picks.some((k) => k.includes('guard')));
    if (area === 'trail') assert.ok(picks.every((k) => !k.includes('helmet')));
  }
  assert.equal(mixLook('no-such-outfit', 'knit', 'pack'), 'original');
});

function validate(body) {
  const mesh = body.garment;
  assert.ok(mesh?.visible);
  assert.equal(mesh.skeleton, body.meshes.find((m) => m.isSkinnedMesh && !m.userData.isEye).skeleton);
  const { skinIndex: i, skinWeight: w, position: p, uv } = mesh.geometry.attributes;
  assert.ok(i.count === w.count && p.count === w.count && uv.count === w.count);
  assert.ok(p.array.every(Number.isFinite));
  assert.ok(i.array.every((k) => k < mesh.skeleton.bones.length));
  for (let j = 0; j < w.array.length; j += 4)
    assert.ok(Math.abs(w.array[j] + w.array[j + 1] + w.array[j + 2] + w.array[j + 3] - 1) < 0.0001);
  assert.ok(mesh.geometry.index.count / 3 < 6000);
}
test('civilian outfits use articulated arms and pooled actors clear their layers', async () => {
  const { zombies } = await boot({ enemies: 'src', seed: 14, zsettings: { wardrobe: true } });
  for (const character of ['deadman', 'ch10', 'girl', 'possessed']) {
    const b = zombies.spawn(0, 60, { character, outfit: 'trek' });
    assert.equal(b.outfit, 'original');
    assert.ok(!b.garment);
    zombies.despawn(b);
  }
  const character = 'civilian';
  const b = zombies.spawn(0, 60, { character, outfit: 'ranger' });
  const peer = zombies.spawn(3, 60, { character, outfit: 'ranger' });
  assert.equal(peer.garment.geometry, b.garment.geometry);
  assert.notEqual(peer.garment.skeleton, b.garment.skeleton);
  assert.equal(b.meshes.length, 1);
  const skin = b.meshes[0];
  assert.equal(b.template.suits.size, 4);
  for (const [name, style] of Object.entries(OUTFITS).slice(1)) {
    for (const hat of Object.keys(HEADWEAR))
      for (const bag of Object.keys(PACKS)) {
        const choice = mixLook(name, hat, bag);
        dress(b, choice);
        assert.equal(b.outfit, choice);
        assert.equal(skin.material.name, style.suit);
        if (hat === 'none' && bag === 'none') assert.ok(!b.garment.visible);
        else validate(b);
      }
    const { skinIndex, skinWeight } = skin.geometry.attributes;
    for (const side of ['Left', 'Right']) {
      for (const part of ['Arm', 'ForeArm', 'Hand']) {
        const joint = skin.skeleton.bones.findIndex((bone) => bone.name.endsWith(side + part));
        assert.ok(joint >= 0);
        const i = skinIndex.array.findIndex((id, k) => id === joint && skinWeight.array[k] > 0.75);
        assert.ok(i >= 0, name + side + part);
        const p = new THREE.Vector3();
        const frames = [];
        for (const clip of ['walk', 'crawl', 'attack', 'dying']) {
          const action = b.mixer.clipAction(b.template.clips.get(clip)).reset().play();
          b.mixer.update(0.7);
          b.root.updateMatrixWorld(true);
          skin.getVertexPosition(Math.floor(i / 4), p);
          assert.ok(p.toArray().every(Number.isFinite));
          frames.push(p.clone());
          action.stop();
        }
        assert.ok(frames.some((q) => q.distanceTo(frames[0]) > 0.08));
      }
    }
  }
  b.setShadows(false);
  assert.equal(b.garment.castShadow, false);
  zombies.despawn(b);
  const recycled = zombies.spawn(0, 60, { character, outfit: 'civil' });
  assert.equal(recycled, b);
  assert.ok(!recycled.garment.visible);
  assert.equal(skin.material.name, 'tee');
  assert.equal(peer.meshes[0].material.name, 'shell');
  zombies.despawnAll();
  overrides.clear();
  const template = await loadBossTemplate(SETTINGS, { baseUrl: 'http://local/' });
  const body = { ...instantiate(template), template };
  for (const name of ['bramble', 'shelf']) {
    dress(body, name);
    validate(body);
  }
});

test('field mode follows the current camp and preserves seeded personalities and sizes', async () => {
  const samples = [];
  for (const wardrobe of [false, true]) {
    const H = await boot({ enemies: 'src', seed: 55, skip: 'military', zsettings: { wardrobe } });
    const c = H.game.campaign.camp('military');
    H.player.teleport(c.position.x, c.position.z);
    H.step(0.1);
    assert.equal(H.game.phase, 'camp');
    H.zombies.reseed(734);
    const looks = [],
      appearances = [];
    for (let i = 0; i < 16; i++) {
      const b = H.zombies.spawn(c.position.x + 5, c.position.z, { force: true });
      appearances.push([b.personality, b.scale, b.root.rotation.y]);
      if (!wardrobe) {
        assert.equal(b.character, 'hollow');
        assert.ok(Object.hasOwn(outfits, b.outfit) && b.outfit !== 'study');
        assert.notEqual(b.build, 'Bloated');
      } else if (b.outfit && b.outfit !== 'original') assert.equal(b.character, 'civilian');
      looks.push(b.outfit ?? 'original');
      H.zombies.despawn(b);
    }
    assert.equal(
      looks.some((k) => k.startsWith('guard.')),
      wardrobe,
    );
    assert.equal(
      looks.some((k) => k.startsWith('scout.')),
      wardrobe,
    );
    if (!wardrobe) assert.ok(new Set(looks).size > 1);
    samples.push(appearances);
  }
  assert.deepEqual(samples[0], samples[1]);
});

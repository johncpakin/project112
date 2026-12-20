import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createFieldPack, packCells } from '../src/game/fieldPack.js';
import { createInteractions } from '../src/game/interact.js';
import { reverseTrailView } from '../src/world/network.js';
import { weaponArt } from '../src/ui/weaponHud.js';
import { BLACKWOOD, LEGACY } from '../src/weapons/defs/blackwood.js';
import { routeGear } from '../src/game/routeGear.js';
import { routes } from '../src/world/routes.js';
import { DEFS, gameLoadout, rifleVariants } from '../src/weapons/defs/index.js';

const guns = DEFS.map(def => ({ def, id: def.id }));

test('solo starts with the pistol in hand, and can stow gear but not the last gun', () => {
  const pack = createFieldPack();
  pack.reset([guns[0]], guns[0]);
  assert.equal(pack.loadout.secondary, 'pistol');
  assert.equal(pack.swap('secondary', '0'), false);
  assert.equal(pack.swap('rig', 'primary'), false);
  assert.equal(pack.swap('flashlight', '0'), true);
  assert.equal(pack.swap('0', 'flare'), false);
  assert.equal(pack.swap('0', 'flashlight'), true);
  assert.equal(pack.loadout.quickSlots.flashlight.id, 'flashlight');
});

test('full arsenal and swaps keep one reference per weapon, even when the grid fills', () => {
  const pack = createFieldPack();
  const { slots } = pack;
  pack.reset(guns, guns[0]);
  assert.equal(packCells.filter(s => slots[s]).length, 7);
  assert.ok(pack.swap('primary', 'secondary'));
  assert.ok(pack.swap('0', 'primary'));
  assert.ok(pack.swap('secondary', '11'));
  pack.equip(guns[2]);
  assert.equal(pack.loadout.primary, guns[2].id);
  for (const s of packCells) slots[s] ??= { kind: 'ammo', count: 5 };
  assert.equal(pack.free(), undefined);
  assert.equal(pack.swap('primary', '10'), false);
  assert.deepEqual(Object.values(slots).filter(i => i?.kind === 'weapon').map(i => i.id).sort(), guns.map(w => w.id).sort());
});

test('route keys are personal, awarded once, and reset with the expedition', () => {
  const a = createFieldPack(), b = createFieldPack();
  const camps = ['survivor', 'generator', 'military', 'lakeside', 'bridge', 'lodge', 'watchtower'];
  assert.equal(camps.map(id => a.recover(id).route).join(''), 'ABCDEFG');
  assert.equal(a.recover('survivor'), null);
  assert.ok(a.keys.every(k => k.recovered));
  assert.ok(b.keys.every(k => !k.recovered));
  a.reset([guns[0]], guns[0]);
  assert.ok(a.keys.every(k => !k.recovered));
});

test('reverse views order posts by the return distance without mutating the original', () => {
  const t = { length: 100, points: [], lanterns: [{ s: 9, x: 2 }, { s: 70, x: 4 }] };
  assert.deepEqual(reverseTrailView(t).lanterns, [{ s: 30, x: 4 }, { s: 91, x: 2 }]);
  assert.equal(t.lanterns[0].s, 9);
});

test('successive E taps between animation frames both work', () => {
  const player = { position: { x: 0, z: 0 } };
  const ia = createInteractions({}, { player });
  let uses = 0;
  ia.add({ position: player.position, label: () => 'Use', onUse: () => uses++ });
  for (let i = 0; i < 2; i++) {
    ia.debug.press();
    ia.debug.release();
    ia.update(0.016);
  }
  assert.equal(uses, 2);
});

test('all model variants have transparent pack and line renders', () => {
  for (const def of [...BLACKWOOD, ...LEGACY, ...rifleVariants]) {
    for (const line of [true, false]) {
      const png = readFileSync(new URL('../public' + weaponArt(def, line), import.meta.url));
      assert.equal(png.readUInt32BE(16), 512);
      assert.equal(png.readUInt32BE(20), 220);
      assert.ok([3, 6].includes(png[25]));
    }
  }
});

test('each radio offers a distinct primary and every case has a campaign model', () => {
  const campaign = gameLoadout();
  const ids = new Set(campaign.map(d => d.id));
  assert.equal(ids.size, campaign.length);
  assert.equal(campaign[0].id, 'pistol');
  const first = new Set();
  for (const route of routes) {
    const { radio, camp } = routeGear[route.id];
    assert.ok(ids.has(radio) && ids.has(camp));
    assert.notEqual(campaign.find(d => d.id === radio).group, 'Sidearm');
    assert.notEqual(radio, camp);
    first.add(radio);
  }
  assert.equal(first.size, 7);
  assert.equal(routeGear.military.camp, 'm4a1');
  assert.equal(campaign.find(d => d.id === 'm4a1').ammoType, '.223');
  assert.equal(gameLoadout(null, 'full').length, 9);
});

test('the lodge loadout can keep the pump as secondary and stow the pistol', () => {
  const pack = createFieldPack();
  const gun = id => guns.find(w => w.id === id);
  pack.reset([gun('pistol')], gun('pistol'));
  pack.equip(gun(routeGear.lodge.radio));
  assert.equal(pack.loadout.primary, 'pump');
  pack.equip(gun(routeGear.lodge.camp));
  assert.equal(pack.loadout.primary, 'ak');
  assert.ok(pack.swap(pack.find('pump'), 'secondary'));
  assert.equal(pack.loadout.secondary, 'pump');
  assert.ok(packCells.includes(pack.find('pistol')));
});

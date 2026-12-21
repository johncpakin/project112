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
  const pack = createFieldPack({ sized: false }); // debug arsenal
  const { slots } = pack;
  pack.reset(guns, guns[0]);
  assert.equal(packCells.filter(s => slots[s]).length, 7);
  assert.ok(pack.swap('primary', 'secondary'));
  assert.ok(pack.swap('0', 'primary'));
  assert.ok(pack.swap('secondary', '11'));
  pack.equip(guns[2]);
  assert.equal(pack.loadout.primary, guns[2].id);
  for (const s of packCells) slots[s] ??= { kind: 'ammo', count: 5 };
  assert.equal(pack.free, 0);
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

const weapon = id => ({ kind: 'weapon', id });
const catalog = id => gameLoadout().map(def => ({ def, id: def.id })).find(w => w.id === id);
const bandage = () => ({ kind: 'bandage', id: 'bandage', count: 1 });
const expedition = () => {
  const pack = createFieldPack();
  pack.reset([catalog('pistol')], catalog('pistol'));
  return pack;
};
// Every item keeps its full footprint, on the grid and without overlaps.
function sound(pack) {
  const covered = packCells.flatMap(pack.cellsOf);
  assert.ok(covered.every(c => packCells.includes(c)));
  assert.equal(new Set(covered).size, covered.length);
  assert.equal(covered.length, pack.used);
  assert.equal(pack.free, 12 - pack.used);
}

test('each campaign gun has the agreed footprint', () => {
  const pack = expedition();
  const size = Object.fromEntries(gameLoadout().map(d => [d.id, pack.sizeOf(weapon(d.id))]));
  assert.deepEqual(size, { pistol: 1, ember: 1, uzi: 2, mp5: 2, p90: 2,
    ak: 3, m4a1: 3, garand: 3, double: 3, pump: 3, auto: 3, sniper: 3 });
  assert.equal(pack.sizeOf(bandage()), 1);
});

test('any mix fits when the total does, wherever loose items sit', () => {
  for (let threes = 0; threes <= 4; threes++) for (let twos = 0; threes * 3 + twos * 2 <= 12; twos++) {
    const pack = expedition();
    const ones = 12 - threes * 3 - twos * 2;
    // Smallest first forces the grid to repack around them.
    for (let i = 0; i < ones; i++) assert.ok(pack.add(bandage()));
    for (let i = 0; i < twos; i++) assert.ok(pack.add(weapon('mp5')), threes + ' threes, ' + twos + ' twos');
    for (let i = 0; i < threes; i++) assert.ok(pack.add(weapon('ak')), threes + ' threes, ' + twos + ' twos');
    sound(pack);
    assert.equal(pack.free, 0);
    assert.equal(pack.fits(bandage()), false);
  }
});

test('scattered supplies make way for a rifle without being lost', () => {
  const pack = expedition();
  const loose = ['0', '4', '8', '9'].map(c => pack.slots[c] = bandage());
  assert.ok(pack.add(weapon('ak')));
  sound(pack);
  assert.equal(packCells.filter(c => loose.includes(pack.slots[c])).length, 4);
  assert.equal(pack.used, 7);
});

test('the drag preview matches the drop and never changes the pack', () => {
  const pack = expedition();
  pack.add(weapon('ak'));
  pack.add(weapon('mp5'));
  pack.add(bandage());
  const before = JSON.stringify(pack.slots);
  const mp5 = pack.find('mp5');
  assert.deepEqual(pack.check(mp5, '10', 0).cells, ['10', '11']);
  assert.deepEqual(pack.check(mp5, '10', 1).cells, ['9', '10']);
  assert.deepEqual(pack.check(mp5, '11', 0).cells, ['10', '11']);
  assert.deepEqual(pack.check('0', '7').cells, ['6', '7', '8']);
  assert.equal(JSON.stringify(pack.slots), before);
  assert.ok(pack.swap('0', '4')); // onto the MP5 row
  assert.equal(pack.find('ak'), '3');
  assert.equal(pack.find('mp5'), '0');
  sound(pack);
});

test('swaps count the space a gun leaves behind and refuse with the numbers', () => {
  const pack = expedition();
  pack.equip(catalog('ak'));
  pack.add(weapon('ember'));
  for (let i = 0; i < 9; i++) pack.add(bandage());
  assert.equal(pack.free, 2);
  // A rifle can trade with the pistol slot once the Ember's cell opens up.
  assert.ok(pack.check(pack.find('ember'), 'primary').ok);
  pack.add(bandage());
  const before = JSON.stringify(pack.slots);
  const refused = pack.check(pack.find('ember'), 'primary');
  assert.deepEqual([refused.ok, refused.reason, refused.item.id, refused.need, refused.free], [false, 'room', 'ak', 3, 2]);
  assert.equal(pack.swap(pack.find('ember'), 'primary'), false);
  assert.equal(pack.check('primary', '0').reason, 'room');
  assert.equal(JSON.stringify(pack.slots), before);
  assert.equal(pack.equip(catalog('ember')), 'secondary');
  assert.ok(packCells.includes(pack.find('pistol')));
  sound(pack);
});

test('a full pack still trades rifles, and a pickup falls back to the smaller hand', () => {
  const pack = expedition();
  pack.equip(catalog('ak'));
  for (const id of ['pump', 'garand', 'sniper']) pack.add(weapon(id));
  pack.add(bandage());
  pack.add(bandage());
  // One cell left: no room for the AK, but the pistol fits.
  assert.equal(pack.equip(catalog('m4a1')), 'secondary');
  assert.equal(pack.free, 0);
  assert.equal(pack.checkEquip(catalog('double')).ok, false);
  assert.equal(pack.equip(catalog('double')), null);
  const from = pack.find('garand');
  assert.ok(pack.swap(from, 'primary'));
  assert.equal(pack.find('ak'), from);
  assert.ok(pack.swap('primary', pack.find('sniper')));
  assert.equal(pack.loadout.primary, 'sniper');
  sound(pack);
});

test('random moves never lose, duplicate or overlap an item', () => {
  let seed = 7;
  const random = n => (seed = seed * 48271 % 2147483647) % n;
  for (let run = 0; run < 30; run++) {
    const pack = expedition();
    for (const id of ['mp5', 'ak', 'uzi', 'pump', 'p90', 'ember', 'm4a1'].slice(run % 3)) pack.equip(catalog(id));
    const ids = () => Object.values(pack.slots).filter(Boolean).map(i => i.id).sort().join();
    const all = ids(), places = Object.keys(pack.slots);
    for (let i = 0; i < 80; i++) {
      const from = places[random(places.length)], to = places[random(places.length)], grab = random(3);
      const expected = pack.check(from, to, grab), item = pack.slots[from];
      assert.equal(pack.swap(from, to, grab), expected.ok);
      if (expected.ok && packCells.includes(to)) {
        const now = packCells.find(s => pack.slots[s] === item);
        assert.deepEqual(pack.cellsOf(now), expected.cells);
      }
      assert.equal(ids(), all);
      assert.ok(pack.loadout.primary || pack.loadout.secondary);
      sound(pack);
    }
  }
});

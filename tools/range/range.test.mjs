import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { GUN_KEYS, GUN_ORDER, TARGET_HEALTH, bankHeight, createSelector, createSwaps, createTargetState, hitZone, layout, moverX, orderGuns } from '../../src/range/rules.js';
import { gameLoadout } from '../../src/weapons/defs/index.js';
import { createFieldPack } from '../../src/game/fieldPack.js';

/** Enough of the weapons API for selection: ownership, the current gun and switchTo. */
function rack() {
  const all = gameLoadout(null, null).map(def => ({ id: def.id, name: def.name, def }));
  const w = { list: all, current: all[0], calls: [], switchTo(id) { w.calls.push(id); w.current = all.find(g => g.id === id); return true; } };
  return w;
}

test('the campaign loadout supplies all twelve guns in catalogue order', () => {
  const w = rack();
  assert.equal(w.list.length, 12);
  assert.deepEqual(orderGuns(w.list).map(g => g.id),
    ['pistol', 'ember', 'uzi', 'mp5', 'p90', 'ak', 'm4a1', 'garand', 'double', 'pump', 'auto', 'sniper']);
  assert.deepEqual(GUN_ORDER, orderGuns([...w.list].reverse()).map(g => g.id));
});

test('the wheel visits every gun once each way and one notch moves one gun', () => {
  const w = rack(), s = createSelector(w);
  let now = 0;
  const seen = Array.from({ length: 12 }, () => { s.wheel(120, now += 0.2); return s.gun.id; });
  assert.deepEqual(seen, [...GUN_ORDER.slice(1), GUN_ORDER[0]]);
  s.wheel(-120, now += 0.2);
  assert.equal(s.gun.id, 'sniper');
  // A trackpad sends a burst of small events for one gesture.
  const before = w.calls.length;
  for (let i = 0; i < 8; i++) s.wheel(6, now += 0.01);
  assert.equal(w.calls.length, before);
  assert.equal(s.wheel(0.2, now += 1), false);
});

test('number keys, zero, minus and equals reach all twelve', () => {
  const w = rack(), s = createSelector(w);
  assert.equal(GUN_KEYS.length, 12);
  GUN_KEYS.forEach((code, i) => { assert.ok(s.key(code)); assert.equal(w.current.id, GUN_ORDER[i]); });
  assert.equal(s.key('KeyR'), false);
  assert.equal(w.current.id, 'sniper');
});

test('leaving restores every borrowed property, even one changed twice', () => {
  const ground = () => 1, raycast = () => null, colliders = [{ x: 0 }];
  const world = { size: 410, getHeightAt: ground, colliders }, zombies = { raycast }, settings = { debugKeys: true };
  const s = createSwaps();
  s.set(world, 'size', 2120);
  s.set(world, 'size', 9);
  s.set(world, 'getHeightAt', () => 5);
  s.set(world, 'colliders', []);
  s.set(zombies, 'raycast', () => ({}));
  s.set(settings, 'debugKeys', false);
  s.set(undefined, 'visible', false); // a quality preset without fireflies
  assert.ok(s.active);
  s.restore();
  assert.ok(!s.active);
  assert.deepEqual([world.size, world.getHeightAt, world.colliders, zombies.raycast, settings.debugKeys], [410, ground, colliders, raycast, true]);
});

test('a full rack fits the field pack, and a new run goes back to one pistol', () => {
  const w = rack(), pack = createFieldPack();
  pack.reset([w.list[0]], w.list[0]);
  for (const gun of orderGuns(w.list)) assert.ok(pack.equip(gun), gun.id);
  pack.reset([w.list[0]], w.list[0]);
  assert.deepEqual(Object.values(pack.slots).filter(i => i?.kind === 'weapon').map(i => i.id), ['pistol']);
});

test('hit zones follow the painted figure', () => {
  const { head, chest } = layout.figure;
  assert.equal(hitZone(head.x, head.y).part, 'head');
  assert.equal(hitZone(chest.x, chest.y).part, 'body');
  assert.deepEqual(hitZone(0.05, 0.2), { part: 'limb', limb: 'leg' });
  assert.deepEqual(hitZone(-0.5, 0.84), { part: 'limb', limb: 'arm' });
  assert.equal(hitZone(0.245, 0.7), null); // daylight between arm and hip
  assert.equal(hitZone(0, 1.7), null);
});

test('targets take zombie damage, fall, stand up healed and ignore hits while down', () => {
  const t = createTargetState({ headshot: 3, limb: 0.75 });
  assert.equal(t.hit(20, 'limb'), 15);
  assert.equal(t.hit(20, 'body'), 20);
  for (let i = 0; i < 120; i++) t.update(1 / 60);
  assert.ok(!t.isDead && Math.abs(t.angle) < 0.01, 'settles upright after a hit');
  assert.equal(t.hit(34, 'head'), 102);
  assert.ok(t.isDead);
  assert.equal(t.hit(50, 'body'), 0);
  let time = 0, up = false;
  while (!up && time < 6) { up = t.update(0.05); time += 0.05; }
  assert.ok(up && time > 1.5 && time < 4, 'returned after ' + time);
  assert.equal(t.health, TARGET_HEALTH);
  assert.ok(!t.isDead);
});

test('rail targets stay on their track and never jump', () => {
  for (const spec of layout.movers) {
    let last = moverX(spec, 0), low = last, high = last;
    for (let time = 0; time < 30; time += 1 / 60) {
      const x = moverX(spec, time);
      assert.ok(Math.abs(x - last) < spec.speed / 60 * 1.3);
      [last, low, high] = [x, Math.min(low, x), Math.max(high, x)];
    }
    assert.ok(Math.abs(low + spec.span) < 0.05 && Math.abs(high - spec.span) < 0.05);
  }
});

test('the yard is flat under every target and banked at the edges', () => {
  for (const t of layout.targets) assert.equal(bankHeight(t.x, t.d), 0);
  for (const d of layout.distances) assert.equal(layout.targets.filter(t => t.d === d).length, 2);
  assert.ok(bankHeight(16, 30) > 3 && bankHeight(0, 88) > 3 && bankHeight(0, -12) > 3);
});

test('the prop pack stays within its budget', () => {
  const file = new URL('../../public/models/range/range.glb', import.meta.url);
  const data = readFileSync(file);
  const gltf = JSON.parse(data.subarray(20, 20 + data.readUInt32LE(12)));
  const count = node => gltf.meshes[node.mesh].primitives.reduce((n, p) => n + gltf.accessors[p.indices].count / 3, 0);
  const live = name => gltf.nodes.find(n => n.name === name);
  assert.ok(live('Live_Plate') && live('Live_Trolley'));
  const fixed = gltf.nodes.filter(n => n.mesh !== undefined && !n.name.startsWith('Live_')).reduce((n, node) => n + count(node), 0);
  const plates = layout.targets.length + layout.movers.length;
  const total = fixed + count(live('Live_Plate')) * plates + count(live('Live_Trolley')) * layout.movers.length;
  assert.ok(total < 60000, total + ' triangles');
  assert.ok(statSync(file).size < 4e6);
});

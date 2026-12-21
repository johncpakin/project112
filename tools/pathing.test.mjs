// Zombies against real obstacles in the real world: around tents, posts, trees and bunkers, over logs and low rocks.
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { arena, cross, findObstacles } from './game_sim/obstacles.mjs';

const A = await arena(), { world, zombies, player } = A;
after(() => setTimeout(() => process.exit(), 50));
const kinds = findObstacles(world, 8);

for (const [kind, list] of Object.entries(kinds)) {
  test(`${kind}: a zombie on the far side reaches the player`, () => {
    assert(list.length >= 3, 'found ' + list.length);
    const runs = list.flatMap(o => [0.1, 2.2].map(a => cross(A, o, a))).filter(Boolean);
    assert(runs.length >= list.length, 'too few clear approaches');
    for (const r of runs) {
      assert(r.reached, `stuck after ${r.t.toFixed(0)} s`);
      // Twice the straight-line time plus a knockdown it may roll on the way.
      assert(r.t < r.budget * 2 + 6, `${r.t.toFixed(1)} s for ${r.straight.toFixed(1)} m`);
    }
    const rise = Math.max(...runs.map(r => r.height));
    if (kind === 'log' || kind === 'low rock') assert(rise > 0.2 && rise < 0.8, 'steps over, rise ' + rise);
    else if (kind !== 'tall rock' && kind !== 'tree') assert(rise < 0.7);
  });
}

test('runners and crawlers cope with the same tents and logs', () => {
  for (const type of ['runner', 'crawler']) for (const kind of ['tent', 'log']) for (const o of kinds[kind].slice(0, 5)) {
    const r = cross(A, o, 0.7, { type }, 60);
    if (r) assert(r.reached, `${type} stuck at a ${kind}`);
  }
});

test('a full wave from every side gets to a defender anywhere in all seven camps', () => {
  let s = 5;
  const rnd = () => (s = s * 16807 % 2147483647) / 2147483647;
  const around = (c, r0, r1, ok) => {
    for (;;) {
      const a = rnd() * 6.283, r = r0 + rnd() * (r1 - r0), x = c.x + Math.sin(a) * r, z = c.z + Math.cos(a) * r;
      if (ok(x, z)) return { x, z };
    }
  };
  for (const camp of world.camps) for (let k = 0; k < 3; k++) {
    zombies.despawnAll();
    const p = around(camp.position, 0, camp.radius * 0.8, (x, z) => zombies.canSpawn(x, z, 0.45));
    A.place(p.x, p.z);
    const left = new Set();
    for (let i = 0; i < 14; i++) {
      const q = around(camp.position, 6, camp.radius + 8, (x, z) => zombies.canSpawn(x, z, 0.7) && Math.hypot(x - p.x, z - p.z) > 6);
      left.add(zombies.spawn(q.x, q.z, { type: i % 4 === 3 ? 'runner' : 'shambler', character: 'ch10', aggro: true, rise: false, personality: 'relentless', force: true }));
    }
    for (let t = 0; t < 75 && left.size; t += 1 / 30) {
      zombies.update(1 / 30, t);
      for (const z of left) if (z.state === 'attack' || z.distToPlayer() < 1.4) { left.delete(z); zombies.despawn(z); }
    }
    assert.equal(left.size, 0, `${camp.id}: ${[...left].map(z => `${z.type} at ${z.position.x.toFixed(1)}, ${z.position.z.toFixed(1)} ${z.state}`)}`);
  }
});

test('barricades and moving players are picked up, and one search serves the whole horde', () => {
  const lane = world.campById('bridge').features.assault.lanes[1], { barrier, spawn } = lane;
  const behind = { x: barrier.x + (barrier.x - spawn.x) * 0.4, z: barrier.z + (barrier.z - spawn.z) * 0.4 };
  A.place(behind.x, behind.z);
  const lanes = world.campById('bridge').features.assault.lanes;
  lanes.forEach(l => l.setBoards(0, true));
  zombies.nav.settle(player);
  const open = zombies.nav.distance(player, spawn.x, spawn.z);
  lanes.forEach(l => l.setBoards(l.capacity, true));
  zombies.nav.settle(player);
  assert(zombies.nav.distance(player, spawn.x, spawn.z) > open + 5, 'boards close the bridge');
  lanes.forEach(l => l.setBoards(0, false));
  zombies.nav.settle(player);
  assert(Math.abs(zombies.nav.distance(player, spawn.x, spawn.z) - open) < 1);

  zombies.despawnAll();
  const c = world.campById('military').position;
  zombies.settings.maxAlive = 36;
  A.place(c.x, c.z);
  let n = 0;
  for (let a = 0; n < 36; a += 0.7) {
    const r = 22 + (a % 12);
    if (zombies.canSpawn(c.x + Math.sin(a) * r, c.z + Math.cos(a) * r) && zombies.spawn(c.x + Math.sin(a) * r, c.z + Math.cos(a) * r, { type: 'runner', aggro: true, rise: false, character: 'ch10' })) n++;
  }
  const times = [];
  for (let i = 0; i < 600; i++) {
    const a = i / 60;
    A.place(c.x + Math.sin(a) * 4, c.z + Math.cos(a) * 4);
    const t = performance.now();
    zombies.update(1 / 60, 0);
    times.push(performance.now() - t);
  }
  times.sort((a, b) => a - b);
  console.log(`36 runners chasing a circling player: median ${times[300].toFixed(2)} ms, p99 ${times[594].toFixed(2)} ms, ${zombies.nav.stats().fields} field`);
  assert.equal(zombies.nav.stats().fields, 1);
  assert(times[300] < 4);
});

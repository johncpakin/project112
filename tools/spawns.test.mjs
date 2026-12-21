// Every zombie the real encounters place, in the real world: all seven camps and their trails over many seeds.
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { arena } from './game_sim/obstacles.mjs';
import { seedRandom } from './game_sim/harness.mjs';

const A = await arena(11);
const { world, zombies, player, ctx } = A;
Object.assign(ctx, { hud_api: new Proxy({}, { get: (_, k) => k === 'root' ? null : () => {} }) });
player.setSurface = () => {};
const { createGame } = await import('../src/game/index.js');
const game = ctx.game = await createGame(ctx, { warmup: false });
Object.assign(game.settings, { pauseWhenUnlocked: false, debugKeys: false });
after(() => setTimeout(() => process.exit(), 50));

// Independent of src/enemies/nav.js: flood from the clearing at 0.4 m with a body 0.3 m wide. Barricades break.
const cell = 0.4, n = Math.ceil(world.size / cell), solid = new Uint8Array(n * n), land = new Uint8Array(n * n);
const idx = v => Math.floor((v + world.size / 2) / cell);
const low = c => c.walkTop - c.base <= 0.65;
for (const c of world.colliders) {
  if (c.disabled !== undefined || low(c)) continue;
  const r = c.radius + 0.3;
  for (let j = idx(c.z - r); j <= idx(c.z + r); j++) for (let i = idx(c.x - r); i <= idx(c.x + r); i++) {
    if (i < 0 || j < 0 || i >= n || j >= n) continue;
    if (Math.hypot((i + 0.5) * cell - world.size / 2 - c.x, (j + 0.5) * cell - world.size / 2 - c.z) < r) solid[j * n + i] = 1;
  }
}
const queue = [idx(world.spawn.z) * n + idx(world.spawn.x)];
land[queue[0]] = 1;
for (let h = 0; h < queue.length; h++) for (const q of [queue[h] - 1, queue[h] + 1, queue[h] - n, queue[h] + n]) {
  if (q >= 0 && q < n * n && !land[q] && !solid[q]) { land[q] = 1; queue.push(q); }
}
const exits = world.network.landmarks.filter(p => p.exit);

function problems({ type, x, z }) {
  const out = [];
  // Low cover underfoot aside, nothing solid may touch the body.
  if (world.colliders.some(c => !c.disabled && Math.hypot(c.x - x, c.z - z) < c.radius + 0.3)) out.push('inside a prop');
  if (!land[idx(z) * n + idx(x)]) out.push('cut off');
  for (const e of exits) {
    const dx = x - e.x, dz = z - e.z;
    const side = Math.cos(e.yaw) * dx - Math.sin(e.yaw) * dz, front = Math.sin(e.yaw) * dx + Math.cos(e.yaw) * dz;
    if (Math.abs(side) < 12.7 && front < 6 && front > -35) out.push('bunker ' + e.id);
  }
  if (type === 'crawler' && !world.camps.some(c => Math.hypot(c.position.x - x, c.position.z - z) < c.radius - 3.9)) out.push('crawler in the forest');
  return out;
}

const spawned = [];
zombies.on('spawn', ({ zombie: z }) => {
  if (z.isBoss) return;
  spawned.push({ type: z.type, x: z.position.x, z: z.position.z, rise: z.state === 'rise' });
});
const tally = bad => bad.flatMap(s => s.why).reduce((n, w) => ({ ...n, [w]: (n[w] ?? 0) + 1 }), {});
function check(label, min) {
  const bad = spawned.map(s => ({ ...s, why: problems(s) })).filter(s => s.why.length);
  const crawlers = spawned.filter(s => s.type === 'crawler').length;
  console.log(`${label}: ${spawned.length} spawns, ${crawlers} crawlers, ${bad.length} bad`, tally(bad));
  assert.deepEqual(bad.slice(0, 5), []);
  assert(spawned.length >= min, `${label}: only ${spawned.length} spawns`);
}

const step = (sec, each) => {
  for (let i = 0; i < sec * 20; i++) {
    A.place(player.position.x, player.position.z);
    zombies.update(0.05, 0);
    game.update(0.05, 0);
    each?.(i);
  }
};

for (const camp of world.camps) {
  test(camp.name + ' spawns only on open, connected ground in front of the bunker', () => {
    spawned.length = 0;
    for (let seed = 1; seed <= (camp.id === 'military' ? 12 : 60); seed++) {
      seedRandom(seed * 101);
      zombies.reseed(seed * 7919);
      game.restart();
      game.debug.goto(camp.id);
      // A defender somewhere different in the camp each time.
      const a = seed * 2.4, r = camp.id === 'lodge' ? 0 : (seed % 4) * 0.2 * camp.radius;
      let spot = { x: camp.position.x + Math.sin(a) * r, z: camp.position.z + Math.cos(a) * r };
      if (zombies.isBlocked(spot.x, spot.z, 0.4)) spot = camp.features.lodge?.entry ?? camp.entrances[0];
      A.place(spot.x, spot.z);
      game.debug.enterCamp(camp.id);
      const enc = game.encounter;
      if (camp.id === 'generator') game.debug.skipWave();   // power on
      if (camp.id === 'watchtower') {
        enc.st.state = 'ready';                             // built
        enc.remoteAction(2, { kind: 'arrived' }, { position: camp.features.tower.stairs.top });
      }
      const before = spawned.length;
      step(26, i => {
        player.health = 100;
        // Take each body off the field once it has been recorded, so the whole wave passes through.
        if (i % 10 === 0) for (const z of [...zombies.list]) if (z.isAlive && !z.isBoss && z.stateTime > 0.1) z.kill();
        if (i % 100 === 99) game.debug.skipWave();
      });
      assert(spawned.length > before, 'encounter never started for seed ' + seed);
    }
    check(camp.id, 300);
    if (!['military', 'bridge'].includes(camp.id)) assert(spawned.some(s => s.type === 'crawler'), 'camp lost its crawlers');
  });
}

test('the boss never comes out of a bunker', () => {
  seedRandom(77);
  for (const camp of world.camps) for (let a = 0; a < 6.28; a += 0.21) {
    game.restart();
    A.place(camp.position.x, camp.position.z);
    const b = zombies.spawnBoss({ anchor: camp.position, angle: a, ringMin: 30, ringMax: 37, intro: false });
    assert.deepEqual(problems({ type: 'boss', x: b.position.x, z: b.position.z }), [], camp.id + ' ' + a.toFixed(2));
    zombies.despawnAll();
  }
});

test('trail zombies stand on connected ground and never crawl', () => {
  spawned.length = 0;
  for (const trail of world.trails.filter(t => t.from === 'spawn')) {
    seedRandom(trail.length * 1000);
    game.restart();
    game.debug.goto(trail.to, { back: trail.length - 20 });
    for (let s = 20; s < trail.length - 45; s += 6) {
      const p = trail.sample(s);
      A.place(p.x, p.z);
      step(4, () => { player.health = 100; });
      for (const z of [...zombies.list]) zombies.despawn(z);
    }
  }
  check('trails', 60);
  assert(!spawned.some(s => s.type === 'crawler'));
});

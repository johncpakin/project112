// Finds real obstacles of every kind in the actual world and times a zombie walking through each one to a
// player on the far side. Used by tools/pathing.test.mjs. Run directly for the table.
import { realWorld } from './realWorld.mjs';
import { seedRandom, makePlayer, THREE as T } from './harness.mjs';

export async function arena(seed = 5) {
  seedRandom(seed);
  const { world, scene, camera } = await realWorld();
  const { createZombies } = await import('../../src/enemies/index.js');
  const player = makePlayer(world);
  player.god = true;
  const ctx = { scene, world, player, camera };
  const zombies = await createZombies(ctx, { baseUrl: 'http://local/', loadBoss: false, prewarm: false });
  zombies.reseed(seed);
  Object.assign(zombies.settings, { pauseWhenUnlocked: false, debugKeys: false });
  const place = (x, z) => {
    player.teleport(x, z);
    player.position.y = world.getHeightAt(x, z);
    camera.position.copy(player.position).y += 1.7;
    camera.updateMatrixWorld(true);
  };
  return { world, scene, camera, player, zombies, ctx, place };
}

/** { kind: [{ x, z, r }] }: centre and half-width of up to n obstacles per kind. */
export function findObstacles(world, n = 8) {
  const all = world.colliders.filter(c => !c.disabled && Math.max(Math.abs(c.x), Math.abs(c.z)) < 180);
  const near = (c, d) => all.filter(o => o !== c && Math.hypot(o.x - c.x, o.z - c.z) < d + o.radius + c.radius);
  const alone = c => !near(c, 1.1).length;
  const out = {}, add = (kind, list) => { out[kind] = list.slice(0, n); };
  const spread = list => list.filter((_, i) => i % Math.max(1, Math.floor(list.length / n)) === 0);
  const single = f => spread(all.filter(c => f(c) && alone(c))).map(c => ({ x: c.x, z: c.z, r: c.radius }));
  add('lamp post', single(c => c.radius === 0.16));
  add('fence post', single(c => c.radius <= 0.12));
  add('tree', single(c => c.walkTop == null && c.radius > 0.25 && c.radius < 0.6));
  const step = c => c.walkTop - c.base;
  add('low rock', single(c => step(c) > 0.2 && step(c) <= 0.65));
  add('tall rock', single(c => step(c) > 0.65));
  // A log is a chain of steppable circles with one radius.
  const logs = [], used = new Set();
  for (const c of all) {
    if (c.walkTop == null || used.has(c)) continue;
    const chain = all.filter(o => o.walkTop != null && o.radius === c.radius && Math.hypot(o.x - c.x, o.z - c.z) < 7);
    if (chain.length < 4) continue;
    for (const o of chain) used.add(o);
    logs.push(cluster(chain));
  }
  add('log', spread(logs));
  const tents = [];
  for (const id of ['survivor', 'generator', 'military']) {
    const camp = world.campById(id), seen = new Set();
    const cloth = all.filter(c => c.radius >= 0.34 && c.radius <= 0.5 && Math.hypot(c.x - camp.position.x, c.z - camp.position.z) < camp.radius);
    for (const c of cloth) {
      if (seen.has(c)) continue;
      const group = [c];
      seen.add(c);
      for (let i = 0; i < group.length; i++) for (const o of cloth)
        if (!seen.has(o) && Math.hypot(o.x - group[i].x, o.z - group[i].z) < 0.7) { seen.add(o); group.push(o); }
      if (group.length >= 14) tents.push(cluster(group));
    }
  }
  add('tent', tents);
  add('bunker', world.network.landmarks.filter(p => p.exit).map(p => ({ x: p.x, z: p.z, r: 12 })));
  return out;
}
function cluster(list) {
  const x = list.reduce((s, c) => s + c.x, 0) / list.length, z = list.reduce((s, c) => s + c.z, 0) / list.length;
  return { x, z, r: Math.max(...list.map(c => Math.hypot(c.x - x, c.z - z) + c.radius)) };
}

/** Walk one zombie through the obstacle. Returns { t, straight } or null when no clear pair of ends exists. */
export function cross(A, o, angle, opts = {}, limit = 40) {
  const { zombies, player, world } = A;
  let ends = null;
  for (let k = 0; k < 12 && !ends; k++) {
    const a = angle + k * 0.26, d = o.r + 2.2;
    const p = { x: o.x + Math.sin(a) * d, z: o.z + Math.cos(a) * d }, q = { x: o.x - Math.sin(a) * d, z: o.z - Math.cos(a) * d };
    if (!zombies.isBlocked(p.x, p.z, 0.8) && !zombies.isBlocked(q.x, q.z, 0.8)) ends = [p, q];
  }
  if (!ends) return null;
  zombies.despawnAll();
  A.place(ends[0].x, ends[0].z);
  const z = zombies.spawn(ends[1].x, ends[1].z, { type: 'shambler', character: 'ch10', aggro: true, rise: false, personality: 'relentless', force: true, ...opts });
  const straight = Math.hypot(ends[0].x - z.position.x, ends[0].z - z.position.z);
  let t = 0, height = 0;
  while (t < limit && z.state !== 'attack') {
    zombies.update(1 / 30, t += 1 / 30);
    height = Math.max(height, z.position.y - world.getHeightAt(z.position.x, z.position.z));
  }
  return { t, straight, reached: z.state === 'attack', budget: straight / z.speed, height };
}

if (process.argv[1]?.endsWith('obstacles.mjs')) {
  const A = await arena();
  for (const [kind, list] of Object.entries(findObstacles(A.world))) {
    const runs = list.flatMap(o => [0.1, 2.2].map(a => cross(A, o, a))).filter(Boolean);
    const ok = runs.filter(r => r.reached), slow = runs.map(r => r.t / r.budget).sort((a, b) => a - b);
    console.log(kind.padEnd(11), `${list.length} obstacles`, `reached ${ok.length}/${runs.length}`,
      `median ${slow[slow.length >> 1]?.toFixed(2)}x worst ${slow.at(-1)?.toFixed(2)}x straight-line time`, `rise ${Math.max(...runs.map(r => r.height)).toFixed(2)} m`);
  }
  process.exit();
}

// Before/after balance probe: approach time from 40 m and melee damage rate of one zombie next to a still
// (god-mode) player.  ENEMIES_DIR=<dir> node tools/boss_sim/t_balance.mjs   (default: src/enemies)
import { boot } from './harness.mjs';
const H = await boot({ bossFile: 'missing', game: false, trees: false });
const { zombies, player, step } = H;
player.god = true;
zombies.reseed?.(+(process.env.SEED ?? 7));
const out = {};
for (const type of ['shambler', 'runner']) {
  // approach: 12 rounds x 8 zombies from 40 m
  const times = [];
  for (let r = 0; r < 25; r++) {
    zombies.despawnAll();
    player.teleport(0, 120, 0);
    const zs = [];
    for (let i = 0; i < 8; i++) { const a = (i / 8 - 0.5) * 1.2; zs.push(zombies.spawn(Math.sin(a) * 40, 120 - Math.cos(a) * 40, { type, aggro: true, force: true })); }
    const t0 = H.clock.t, got = new Map();
    step(60, 1 / 30, () => {
      for (const z of zs) if (!got.has(z) && Math.hypot(z.position.x, z.position.z - 120) < 2.5) got.set(z, H.clock.t - t0);
      return got.size === zs.length;
    });
    for (const z of zs) times.push(got.get(z) ?? 60);
  }
  times.sort((a, b) => a - b);
  const mean = times.reduce((a, b) => a + b, 0) / times.length;
  // melee: one zombie, 900 s
  let dmg = 0, hits = 0;
  for (let r = 0; r < 6; r++) {
    zombies.despawnAll();
    player.teleport(0, 120, 0);
    player.damageLog.length = 0;
    zombies.spawn(0, 118.8, { type, aggro: true, force: true, heading: 0 });
    step(5);
    player.damageLog.length = 0;
    step(300);
    dmg += player.damageLog.reduce((a, d) => a + d.n, 0); hits += player.damageLog.length;
  }
  out[type] = { approachMean: +mean.toFixed(2), approachMedian: +times[times.length >> 1].toFixed(2), approachP90: +times[Math.floor(times.length * 0.9)].toFixed(2), dps: +(dmg / 1800).toFixed(3), perHit: +(dmg / hits).toFixed(2), hits };
}
console.log(JSON.stringify(out, null, 1));

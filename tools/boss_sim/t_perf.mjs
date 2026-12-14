// Update cost of 24 chasing zombies (Node; mixer + AI + separation, no rendering). Compare before/after with
// ENEMIES_DIR=tools/boss_sim/_orig_enemies.     node tools/boss_sim/t_perf.mjs
import { boot } from './harness.mjs';
const H = await boot({ bossFile: 'missing', game: false });
const { zombies, player, ctx } = H;
player.god = true;
player.teleport(0, 120, 0);
const res = [];
for (let round = 0; round < 3; round++) {
  zombies.despawnAll();
  for (let i = 0; i < 24; i++) { const a = (i / 24) * Math.PI * 2; zombies.spawn(Math.sin(a) * (25 + (i % 4) * 4), 120 + Math.cos(a) * (25 + (i % 4) * 4), { type: i % 6 === 0 ? 'runner' : i % 7 === 0 ? 'crawler' : 'shambler', aggro: true, force: true }); }
  for (let i = 0; i < 60; i++) zombies.update(1 / 60, 0);
  const t0 = performance.now(); let n = 0, maxF = 0;
  for (let i = 0; i < 1200; i++) { // 20 s of game time at 60 fps
    const a = performance.now();
    zombies.update(1 / 60, i / 60);
    maxF = Math.max(maxF, performance.now() - a);
    n++;
    // keep them chasing (no melee pile-up): kill anyone who reaches the player, respawn far
    for (const z of zombies.list) if (z.isAlive && z.distToPlayer() < 2) { zombies.despawn(z); const b = Math.random() * 6.28; zombies.spawn(Math.sin(b) * 38, 120 + Math.cos(b) * 38, { type: 'shambler', aggro: true, force: true }); }
  }
  res.push({ msPerFrame: +((performance.now() - t0) / n).toFixed(3), maxMs: +maxF.toFixed(2), alive: zombies.aliveCount, mixerActions: Math.max(...zombies.list.map((z) => z.mixer._actions.length)) });
}
console.log(JSON.stringify(res));

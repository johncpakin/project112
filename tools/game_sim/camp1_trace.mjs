// Camp-1 regression trace. Runs a fully scripted, seeded playthrough of the original flow (trail with a death,
// camp entry, waves 1-5 with a camp death and a boss-wave death, boss kill, "Camp secured", restart, ?skip=camp,
// ?skip=boss) and writes the canonical event trace (game events, HUD objective/callout/toast, waypoint, every
// zombie spawn with position, respawns) to a file.
//   node tools/game_sim/camp1_trace.mjs <before|src> <out.json> [snap|src]
// Compare: node tools/game_sim/camp1_compare.mjs
import { boot } from './harness.mjs';
import fs from 'fs';

const which = process.argv[2] ?? 'src';
const out = process.argv[3] ?? `/tmp/camp1_${which}.json`;
const enemies = process.argv[4] ?? 'snap';

const sections = {};

async function scenarioMain() {
  // This historical scenario scripts three deaths and a win. Give it a fourth
  // life to reach the win. watchtower.mjs tests the real three-life limit.
  const H = await boot({ game: which, enemies, seed: 12345, settings: { respawn: { lives: 4 } } });
  const { player, zombies, game, step, world } = H;
  const trail = world.trail;
  // simulated shooting: every 0.5 s, kill the nearest live regular within 28 m; hurt the boss 150
  let shootT = 0;
  const shoot = (dt, bossDmg = 150) => {
    shootT -= dt;
    if (shootT > 0) return;
    shootT = 0.5;
    let best = null, bd = 28;
    for (const z of zombies.list) {
      if (!z.isAlive) continue;
      const d = Math.hypot(z.position.x - player.position.x, z.position.z - player.position.z);
      if (d < bd) { bd = d; best = z; }
    }
    if (!best) return;
    if (best.isBoss) best.takeDamage(bossDmg, { part: 'body', direction: { x: 0, y: 0, z: -1 } });
    else best.kill({ part: 'body' });
  };
  // walk the trail from s0 to the end at 1.8 m/s
  const walk = (s0, s1, each) => {
    let s = s0;
    return step(200, 1 / 30, () => {
      s = Math.min(s1, s + 1.8 / 30);
      const p = trail.sample(s);
      player.position.set(p.x, 0, p.z);
      player.yaw = Math.atan2(-p.dirX, -p.dirZ);
      shoot(1 / 30);
      if (each?.(s)) return true;
      return s >= s1;
    });
  };
  // 1. trail, die at s = 55
  walk(0, 55);
  player.takeDamage(1000, { x: player.position.x + 1, z: player.position.z });
  step(2);
  player.respawn();
  step(0.5);
  // 2. walk the whole trail, then walk into the camp
  walk(0, trail.length);
  step(10, 1 / 30, () => {
    const c = world.camp.position;
    const dx = c.x + 2 - player.position.x, dz = c.z + 2 - player.position.z, l = Math.hypot(dx, dz);
    if (l > 0.1) { player.position.x += dx / l * 0.06; player.position.z += dz / l * 0.06; }
    shoot(1 / 30);
    return game.phase === 'camp' && l < 0.2;
  });
  // 3. waves: die once in wave 2, once in the boss wave
  let diedW2 = false, diedBoss = false;
  const done = step(900, 1 / 30, () => {
    shoot(1 / 30);
    if (!diedW2 && zombies.waveNumber === 2 && zombies.wavePhase === 'active' && zombies.aliveCount >= 3) {
      diedW2 = true; player.takeDamage(1000, { x: 0, z: 0 });
    }
    if (!diedBoss && zombies.boss && zombies.boss.health < zombies.boss.maxHealth * 0.8) {
      diedBoss = true; player.takeDamage(1000, { x: 0, z: 0 });
    }
    if (player.isDead && !player._resp) { player._resp = H.clock.t + 2; }
    if (player.isDead && H.clock.t >= player._resp) {
      player._resp = 0; player.respawn();
      // Compare the same fight after checking the actual new retry position.
      if (which === 'src' && player.position.distanceTo(world.camp.position) >= world.camp.triggerRadius) {
        throw Error('Camp retry outside the active camp');
      }
      player.teleport(world.camp.position.x + 2, world.camp.position.z + 2, 0);
    }
    return game.phase === 'cleared' || game.debug?.st?.campaign?.cleared?.has?.('survivor') || H.events.some((e) => e.t === 'campCleared');
  });
  step(3);
  sections.main = { done, diedW2, diedBoss, t: +H.clock.t.toFixed(2), trace: H.trace.filter((l) => !String(l[1]).startsWith('hud.wp') || true) };
  // cut the trace at 'campCleared' + its immediate HUD effects (the campaign intentionally continues afterwards)
  const i = H.trace.findIndex((l) => l[1] === 'g.campCleared');
  sections.main.cutAt = i;
  sections.main.trace = i >= 0 ? H.trace.slice(0, i + 1) : H.trace;
  // restart from cleared
  const n0 = H.trace.length;
  game.restart();
  step(5);
  sections.restart = H.trace.slice(n0).filter((l) => l[1] !== 'hud.wp');
}

async function scenarioSkip(skip) {
  const H = await boot({ game: which, enemies, seed: 777, skip });
  H.step(8);
  sections['skip_' + skip] = { trace: H.trace, pos: [+H.player.position.x.toFixed(2), +H.player.position.z.toFixed(2)], phase: H.game.phase };
}

await scenarioMain();
await scenarioSkip('camp');
await scenarioSkip('boss');
fs.writeFileSync(out, JSON.stringify(sections, null, 0));
console.log(`wrote ${out}: main ${sections.main.trace.length} lines (done=${sections.main.done}, t=${sections.main.t}), restart ${sections.restart.length}, skip_camp ${sections.skip_camp.trace.length}, skip_boss ${sections.skip_boss.trace.length}`);

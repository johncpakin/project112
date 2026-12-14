// Director with the new behaviour: scripted waves 1-5 with the boss on wave 5, and endless mode, while the
// "player" shoots zombies (non-lethal hits first, so knockdowns happen) — every wave must still clear,
// knocked-down zombies must keep the wave open, HUD counts must not flicker.   node tools/boss_sim/t_waves.mjs
import { boot, check, summary } from './harness.mjs';
const H = await boot({ bossFile: process.env.BOSS || 'real', game: false });
const { zombies, player, step, events } = H;
player.god = true;
if (process.env.SEED) zombies.reseed(+process.env.SEED);
player.teleport(0, 3, 0);
let kd = 0, getups = 0, flicker = 0, deaths = 0, downAtClear = 0;
zombies.on('knockdown', () => kd++);
zombies.on('getup', (e) => { if (e.phase === 'end') getups++; });
let frameDeaths = 0, frameSpawns = 0;
zombies.on('death', () => { deaths++; frameDeaths++; });
zombies.on('spawn', () => frameSpawns++);
zombies.on('waveCleared', () => { if (zombies.list.some((z) => z.isAlive)) downAtClear++; });
const table = [
  { count: { shambler: 6, crawler: 1 } }, { count: { shambler: 8, crawler: 2, runner: 1 } },
  { count: { shambler: 9, crawler: 2, runner: 3 } }, { count: { shambler: 10, crawler: 3, runner: 5 } },
  { count: { shambler: 8, crawler: 2, runner: 4 } },
];
let prevAlive = 0;
function shoot() {
  // every zombie inside 32 m gets one body hit every ~0.6 s; dies after ~3 hits
  for (const z of zombies.list) {
    if (!z.isAlive || z.isDown) continue; // the 'player' takes a lying zombie for dead
    const d = Math.hypot(z.position.x - player.position.x, z.position.z - player.position.z);
    z._shotT = (z._shotT ?? 0) - 1 / 30;
    // (the harness world has two collider pockets that trap a zombie forever with the OLD code as well, at
    // (16.4,-10.4) and (28.4,10.4): shoot out to 32 m so a trapped one doesn't hold the wave open)
    if (d < 32 && z._shotT <= 0) {
      z._shotT = 0.6;
      if (z.isBoss) z.takeDamage(z.maxHealth * 0.06, { part: 'body' });
      else z.takeDamage(z.maxHealth * 0.36, { part: Math.random() < 0.3 ? 'limb' : 'body', limb: 'leg' });
    }
  }
  // alive count only changes by spawns (+1) or deaths (-1): never because a zombie went down
  const a = zombies.aliveCount;
  if (a !== prevAlive + frameSpawns - frameDeaths) flicker++;
  prevAlive = a; frameDeaths = 0; frameSpawns = 0;
}
zombies.startWaves({ maxWaves: 5, waves: table, anchor: { x: 0, z: 0 }, ringMin: 30, ringMax: 40, firstDelay: 1, breather: 2,
  boss: { wave: 5, triggerKillFrac: 0.4, incomingDelay: 2 }, quiet: true });
step(600, 1 / 30, () => { shoot(); return events.some((e) => e.t === 'wavesComplete'); });
console.log('alive at end:', zombies.list.filter((z) => z.isAlive).map((z) => `${z.position.x.toFixed(1)},${z.position.z.toFixed(1)} ${z.type}/${z.personality}/${z.state}/${z.gait}/d${z.distToPlayer().toFixed(1)}/t${z.stateTime.toFixed(1)}/sp${z.speed.toFixed(2)}/cs${z.curSpeed.toFixed(2)}/${z.currentName}`).join(' '));
const cleared = events.filter((e) => e.t === 'waveCleared').map((e) => e.number);
check('scripted waves 1-5 (+ boss) complete with knockdowns in play', events.some((e) => e.t === 'wavesComplete') && cleared.join(',') === '1,2,3,4,5', `cleared ${cleared}, t ${H.clock.t.toFixed(0)} s`);
check('boss spawned and died on wave 5', events.some((e) => e.t === 'bossSpawn') && events.some((e) => e.t === 'bossDeath'));
check('knockdowns happened during the waves, zombies got back up', kd > 5 && getups > 0, `${kd} knockdowns, ${getups} get-ups, ${deaths} deaths`);
check('no wave cleared while a zombie was still alive (down counts as alive)', downAtClear === 0);
check('alive count changes only by spawns / deaths (no HUD flicker from knockdowns)', flicker === 0, String(flicker));
// endless legacy waves
zombies.despawnAll();
events.length = 0;
zombies.startWaves();
step(400, 1 / 30, () => { shoot(); return zombies.waveNumber >= 4 && zombies.wavePhase === 'breather'; });
check('endless waves keep going (reached wave 4)', zombies.waveNumber >= 4, `wave ${zombies.waveNumber} ${zombies.wavePhase}`);
zombies.stop();
summary();

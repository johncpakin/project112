// Game flow: wave-5 boss schedule + clear condition, respawn rules, O / B debug, restart, waves 1-4, endless.
import { boot, check, summary } from './harness.mjs';

const H = await boot({ bossFile: process.env.BOSS || 'missing', game: true });
const { zombies, player, game, events, step, ctx } = H;
player.god = true;
const G = game.settings;

// helper: kill regulars as they arrive (simulated shooting), optionally sparing the boss
function killRegulars(maxN = Infinity) {
  let n = 0;
  for (const z of zombies.list) if (z.isAlive && !z.isBoss && n < maxN) { z.kill({ part: 'body' }); n++; }
  return n;
}
const waveNo = () => zombies.waveNumber;

// ---------------------------------------------------------------- waves 1-4 unchanged
const W = G.camp.waves;
check('waves 1-4 table unchanged', JSON.stringify(W.slice(0, 4).map((w) => w.count)) === JSON.stringify([
  { shambler: 6, crawler: 1 }, { shambler: 8, crawler: 2, runner: 1 }, { shambler: 9, crawler: 2, runner: 3 }, { shambler: 10, crawler: 3, runner: 5 }]));
check('wave 5 rebalanced', JSON.stringify(W[4].count) === JSON.stringify({ shambler: 8, crawler: 2, runner: 4 }), JSON.stringify(W[4]));

// ---------------------------------------------------------------- full camp run, waves 1-4 then the boss wave
game.debug.teleportNearCamp();
player.teleport(0, 5, 0);
step(0.2);
check('entered camp', game.phase === 'camp');
let spawnedPerWave = {};
zombies.on('spawn', ({ zombie }) => { if (!zombie.isBoss && !zombie.isAdd) spawnedPerWave[waveNo()] = (spawnedPerWave[waveNo()] ?? 0) + 1; });
// waves 1..4: kill everything as it appears
for (let w = 1; w <= 4; w++) {
  step(40, 1 / 30, () => { killRegulars(); return events.some((e) => e.t === 'waveCleared' && e.number === w); });
}
check('waves 1-4 cleared with no boss events', [1, 2, 3, 4].every((w) => events.some((e) => e.t === 'waveCleared' && e.number === w)) && !events.some((e) => e.t.startsWith('boss')));
check('waves 1-4 spawned their table counts', [1, 2, 3, 4].every((w) => spawnedPerWave[w] === Object.values(W[w - 1].count).reduce((a, b) => a + b, 0)), JSON.stringify(spawnedPerWave));

// wave 5: kill slowly; boss must come after 40 % of 14 = 6 kills (or 25 s)
step(20, 1 / 30, () => waveNo() === 5);
check('wave 5 started', waveNo() === 5);
const t5 = H.clock.t;
let kills = 0;
step(30, 1 / 30, () => {
  if (kills < 6 && zombies.list.some((z) => z.isAlive && !z.isBoss)) { kills += killRegulars(1); }
  return events.some((e) => e.t === 'bossIncoming');
});
const inc = events.find((e) => e.t === 'bossIncoming');
check('bossIncoming after 40 % of the regulars died', !!inc && kills >= 6, `kills ${kills}, t+${(inc.time - t5).toFixed(1)} s`);
check('no text announces the boss before it appears', !H.hudLog.some((l) => l[0] === 'callout' && /something big/i.test(l[1])));
step(6, 1 / 30, () => !!zombies.boss);
const boss = zombies.boss;
check('boss spawned ~4.5 s later', !!boss, boss ? `t+${(events.find((e) => e.t === 'bossSpawn').time - inc.time).toFixed(1)} s after the roar` : '');
const c = ctx.world.camp.position, e = ctx.world.trail.sample(ctx.world.trail.length);
const side = Math.atan2(boss.position.x - c.x, boss.position.z - c.z), want = Math.atan2(c.x - e.x, c.z - e.z);
const dAng = Math.abs(Math.atan2(Math.sin(side - want), Math.cos(side - want)));
check('boss spawns at the tree line opposite the trail', dAng < 0.8 && Math.hypot(boss.position.x, boss.position.z) > 28, `angle off ${dAng.toFixed(2)} rad, ${Math.hypot(boss.position.x, boss.position.z).toFixed(1)} m out`);
check('ammo boxes restocked once on boss spawn', ctx.ammoBoxes.restocks === 1, String(ctx.ammoBoxes.restocks));
check('objective reads Kill the monster', game.objective.text === 'Kill the monster', `${game.objective.text} | ${game.objective.sub}`);
// kill ALL regulars (incl. not-yet-spawned): wave must NOT clear while the boss lives
step(40, 1 / 30, () => { killRegulars(); return zombies.waveRemaining === 0 && zombies.aliveCount === 1; });
step(3);
check('regulars dead, boss alive -> wave 5 not cleared', !events.some((e) => e.t === 'waveCleared' && e.number === 5) && zombies.wavePhase === 'active', `alive ${zombies.aliveCount}, remaining ${zombies.waveRemaining}`);
// boss dies with a couple of adds alive -> they collapse, then the wave clears, then "Camp secured" after a beat
zombies.spawnAround({ x: 0, z: 0 }, 25, 30, 0, { type: 'runner', aggro: true, force: true, add: true });
zombies.spawnAround({ x: 0, z: 0 }, 25, 30, 2, { type: 'shambler', aggro: true, force: true });
boss.health = 1; boss.takeDamage(5, { part: 'body' });
const tDeath = H.clock.t;
check('bossDeath', events.some((e) => e.t === 'bossDeath'));
step(0.5);
check('others still standing right after the boss falls', zombies.aliveCount >= 2, String(zombies.aliveCount));
step(1.4);
check('the rest of the wave collapses ~1.6 s later', zombies.aliveCount === 0, String(zombies.aliveCount));
step(0.2);
check('wave 5 cleared after boss + regulars dead', events.some((e) => e.t === 'waveCleared' && e.number === 5 && true));
check('camp not yet secured (death beat)', game.phase === 'camp');
step(2.2);
check('still the death beat at ~4 s', game.phase === 'camp', `t+${(H.clock.t - tDeath).toFixed(1)}`);
step(2);
check('camp secured ~5.5 s after the boss death', game.phase === 'cleared', `${game.phase} at t+${(H.clock.t - tDeath).toFixed(1)}`);

// ---------------------------------------------------------------- B key: jump straight to the boss, from 'cleared'
events.length = 0;
game.debug.jumpToBoss();
check('B: camp phase, waves restarted at 5', game.phase === 'camp' && zombies.wavesRunning);
step(4, 1 / 30, () => !!zombies.boss);
check('B: boss spawns within ~2.5 s', !!zombies.boss && waveNo() === 5, `wave ${waveNo()}`);
const bd = Math.hypot(zombies.boss.position.x, zombies.boss.position.z);
check('B: boss at the debug ring', bd > 18 && bd < 30, bd.toFixed(1));

// ---------------------------------------------------------------- O key during the boss fight
const n0 = H.hudLog.length;
game.debug.skipWave();
check('O kills the boss too', !zombies.boss && events.some((e) => e.t === 'bossDeath'));
step(6);
check('O on wave 5 -> camp secured', game.phase === 'cleared', game.phase);

// O before the boss arrives (waiting) cancels it
game.debug.jumpToBoss();
zombies.director; // noop
game.settings.camp.boss.triggerTime = 999;
events.length = 0;
// restart waves at 5 without bossNow
zombies.resetAll(); ctx.game.debug.st.phase = 'trail';
ctx.game.debug.enterCamp('survivor', { startWave: 5, firstDelay: 0.5 });
step(1.5);
check('wave 5 active, boss waiting', waveNo() === 5 && !zombies.boss && zombies.director.boss?.state === 'waiting', zombies.director.boss?.state);
game.debug.skipWave();
step(1);
check('O before the boss: wave clears, boss cancelled', events.some((e) => e.t === 'waveCleared' && e.number === 5) && !events.some((e) => e.t === 'bossSpawn'));
game.settings.camp.boss.triggerTime = 25;

// ---------------------------------------------------------------- respawn rule: bossDeath 'wave5'
function dieDuringBoss() {
  game.debug.jumpToBoss();
  step(4, 1 / 30, () => !!zombies.boss);
  player.god = false;
  player.takeDamage(500, null);
  player.god = true;
  step(0.5);
  player.respawn();
}
G.respawn.bossDeath = 'wave5';
dieDuringBoss();
check('respawn (wave5): boss + adds gone, bar reset', !zombies.boss && zombies.aliveCount === 0 && game.debug.bossBar == null || !game.debug.bossBar?.visible);
step(12, 1 / 30, () => zombies.wavePhase === 'active');
check('respawn (wave5): restarts at wave 5', waveNo() === 5, `wave ${waveNo()}`);
check('respawn (wave5): boss scheduled fresh', zombies.director.boss?.state === 'waiting', zombies.director.boss?.state);
check('respawn: back at the checkpoint', Math.hypot(player.position.x, player.position.z) > 14);

G.respawn.bossDeath = 'wave1';
dieDuringBoss();
step(12, 1 / 30, () => zombies.wavePhase === 'active');
check('respawn (wave1): restarts at wave 1', waveNo() === 1, `wave ${waveNo()}`);
G.respawn.bossDeath = 'wave5';

// death on wave 2 still restarts from 1
zombies.resetAll(); game.debug.st.phase = 'trail'; game.debug.enterCamp({ startWave: 2, firstDelay: 0.3 });
step(1);
player.god = false; player.takeDamage(500); player.god = true; step(0.3); player.respawn();
step(12, 1 / 30, () => zombies.wavePhase === 'active');
check('death on wave 2 -> waves restart from 1 (unchanged rule)', waveNo() === 1, `wave ${waveNo()}`);

// ---------------------------------------------------------------- restart()
game.debug.jumpToBoss();
step(4, 1 / 30, () => !!zombies.boss);
const theBoss = zombies.boss;
game.restart();
check('restart(): trail phase, no boss, nothing alive', game.phase === 'trail' && !zombies.boss && zombies.list.every((z) => !z.isBoss || z.state === 'pooled'), `${game.phase}`);
check('restart(): boss instance back in the pool', theBoss.state === 'pooled' && !theBoss.root.parent);
check('restart(): no waves running', !zombies.wavesRunning);
check('restart(): no shockwave left in the scene', !ctx.scene.getObjectByName('boss_shockwave'));

// ---------------------------------------------------------------- endless N mode: no boss
zombies.despawnAll();
events.length = 0;
zombies.startWaves();
step(4);
for (let i = 0; i < 3; i++) step(60, 1 / 30, () => { killRegulars(); return zombies.waveNumber > i + 1 && zombies.wavePhase === 'active'; });
check('endless waves run, no boss', zombies.waveNumber >= 3 && !events.some((e) => e.t.startsWith('boss')), `wave ${zombies.waveNumber}`);
zombies.stop();

summary();
process.exit(process.exitCode ?? 0);

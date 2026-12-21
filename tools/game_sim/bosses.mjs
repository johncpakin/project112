// node tools/game_sim/bosses.mjs [camp] — every camp, start to finish: its waves, its boss, a death and
// retry during the boss, the boss's own mechanic, the kill and "Camp secured".
// Real spider map, encounters, director and AI, with the real camp geometry for routes B-G.
import assert from 'node:assert/strict';
import { boot } from './harness.mjs';
import { BOSS_KINDS } from '../../src/enemies/bossKinds.js';
import { createSpiderNetwork } from '../../src/world/network.js';
import { createTrailAPI } from '../../src/world/trail.js';
import { LOOK } from '../../src/world/settings.js';
import { createOuterCamp } from '../../src/world/outerCamps.js';
import { createWatchtower } from '../../src/world/watchtower.js';
import { createMilitaryCamp } from '../../src/world/militaryCamp.js';
import { createGeneratorCamp } from '../../src/world/generatorCamp.js';

const builders = { generator: createGeneratorCamp, military: createMilitaryCamp, watchtower: createWatchtower,
  lakeside: createOuterCamp, bridge: createOuterCamp, lodge: createOuterCamp };
const only = process.argv[2];
const net = createSpiderNetwork(LOOK);
const H = await boot({
  enemies: 'src', trees: false, seed: 91,
  worldMod(w, T) {
    w.network = net;
    w.spawn = net.legacy.spawn;
    w.size = LOOK.size;
    w.colliders.length = 0;
    const map = { map: null, normal: null, arm: null };
    const tex = new Proxy({}, { get: () => map });
    const real = [];
    w.camps = net.camps.map(c => {
      const position = new T.Vector3(c.x, 0, c.z);
      let features = {};
      if (builders[c.kind]) {
        const site = builders[c.kind]({ ...w, camp: c, scene: new T.Scene(), settings: { ...LOOK, look: { seed: 112 } }, network: net,
          pool: { register: r => r }, tex, fog: { color: new T.Color(), density: 0 }, props: null, campScene: null, campJson: null });
        features = site.features;
        real.push(c.id);
      }
      return { ...c, triggerRadius: c.radius - 4, position, features };
    });
    const lodge = w.camps.find(c => c.id === 'lodge').features.lodge;
    w.getHeightAt = (x, z) => lodge.heightAt(x, z) ?? 0;
    w.camp = w.camps[0];
    w.campById = id => w.camps.find(c => c.id === id);
    w.trails = net.trails.map(t => ({ ...createTrailAPI(t, () => 0), id: t.id, from: t.from, to: t.to }));
    w.trail = w.trails[0];
    console.log('real geometry:', real.join(', '));
  },
});
const { world, player, zombies, game, step, ctx, hudLog } = H;
player.spawnPoint = world.spawn;
player.heal = () => {};
player.setSurface = f => { player.surface = f; };
const respawn = player.respawn;
player.respawn = () => { player.surface = null; respawn(); };
ctx.weapons = { addAmmo() { return 0; }, setHolstered() {} };

const kinds = { survivor: 'bloodthirsty', generator: 'blackout', military: 'ironhide', lakeside: 'drowned',
  bridge: 'tolltaker', lodge: 'houndmaster', watchtower: 'feller' };
const press = t => { game.interact.debug.press(); step(t); game.interact.debug.release(); };

/** Do whatever this camp asks before its waves start, through the same prompts as a player. */
function begin(id) {
  const f = world.campById(id).features, enc = game.encounter;
  if (id === 'generator') {
    const p = f.generator.interactPoint;
    player.teleport(p.x, p.z);
    press(3.3);
    assert.equal(enc.st.state, 'waves');
  } else if (id === 'watchtower') {
    player.teleport(f.tower.buildPoint.x, f.tower.buildPoint.z);
    step(0.1);
    press(4.3);
    player.teleport(f.tower.stairs.bottom.x, f.tower.stairs.bottom.z);
    press(14.5);
    assert.equal(enc.st.state, 'waves');
  }
}
const reach = (id, t) => {
  assert(step(t, 1/30, () => {
    for (const z of zombies.list) if (z.isAlive && !z.isBoss) z.kill({ part: 'body' });
    if (id === 'generator' && game.encounter.st.dark && !zombies.boss) game.encounter.restart('debug');
    return !!zombies.boss;
  }), id + ' boss arrives');
  return zombies.boss;
};

for (const { id } of world.camps) {
  if (only && only !== id) continue;
  const kind = kinds[id], K = BOSS_KINDS[kind];
  player.god = true;
  game.restart(); // each camp costs one of the run's three lives
  step(0.1);
  game.debug.goto(id);
  const c = world.campById(id), f = c.features;
  const home = f.lodge?.entry ?? (id === 'military' ? f.gun.position : c.position);
  player.teleport(home.x, home.z);
  step(0.1);
  assert.equal(game.encounter?.id, id);
  const enc = game.encounter;
  begin(id);
  const total = zombies.director.totalWaves;
  const waves = [], swings = [], events = [];
  const off = [
    zombies.on('wave', e => waves.push(e.number)),
    zombies.on('attack', e => { if (e.boss && e.phase === 'hit') swings.push(e.target); }),
    zombies.on('bossCharge', e => events.push('charge-' + (e.result ?? e.phase))),
    zombies.on('bossDive', e => events.push(e.phase)),
    zombies.on('bossInterrupted', e => events.push('stop-' + e.state)),
    zombies.on('bossAdds', e => events.push('adds-' + e.count)),
  ];
  const mark = hudLog.length;

  // ---- it only comes on the last wave, by name
  let boss = reach(id, 400);
  assert.equal(zombies.waveNumber, total, id + ' final wave');
  assert.deepEqual(waves, Array.from({ length: total }, (_, i) => i + 1));
  assert.equal(boss.kind, kind);
  assert.equal(boss.maxHealth, K.hp);
  assert(hudLog.slice(mark).some(l => l[0] === 'callout' && l[1] === K.name), 'named on arrival');
  assert(!hudLog.some(l => /something big/i.test(l.join(' '))));
  const start = boss.position.distanceTo(c.position);

  // ---- it gets to its target without help. The player stays put.
  const inTouch = () => boss.isAlive && (id === 'watchtower'
    ? enc.st.integrity <= 82 : swings.includes('player') || events.includes('erupt') || events.includes('charge-hit'));
  const t0 = H.clock.t;
  const arrived = step(80, 1/30, () => {
    for (const z of zombies.list) if (z.isAlive && !z.isBoss) z.kill({ part: 'body' });
    return inTouch();
  });
  assert(arrived, `${id}: boss never reached its target (${boss.state} at ${boss.position.distanceTo(player.position).toFixed(1)} m, ${events})`);
  const reached = (H.clock.t - t0).toFixed(1);
  if (id === 'bridge' || id === 'lodge') assert(enc.st.hits.includes(0), `broke through the boards: ${enc.st.hits} ${events} ${swings}`);
  if (id === 'bridge') assert(events.includes('charge-crash'), 'rammed the barricade');

  // ---- dying during the boss retries the last wave only, with a fresh boss
  boss.takeDamage(200, { part: 'body', weapon: 'mg' });
  assert(boss.health < boss.maxHealth);
  player.god = false;
  player.takeDamage(1000);
  step(1);
  assert(player.isDead);
  player.respawn();
  step(0.1);
  assert(!zombies.boss && game.phase === 'camp' && game.encounter === enc, id + ' retry');
  player.god = true;
  if (f.lodge) player.position.copy(f.lodge.entry);
  waves.length = 0;
  begin(id);
  boss = reach(id, 90);
  assert.deepEqual(waves, [total], id + ' restarts at the boss wave');
  assert.equal(boss.health, boss.maxHealth);

  // ---- what sets this one apart
  step(3.2);
  const hurt = (n, o) => { const h = boss.health; boss.takeDamage(n, { part: 'body', ...o }); return h - boss.health; };
  if (kind === 'blackout') {
    assert(enc.st.dark && boss.shrouded, 'arrival kills the power');
    assert(Math.abs(hurt(50) - 20) < 0.01, 'the dark shields it');
    enc.restart('debug');
    assert(!boss.shrouded && boss.state === 'stagger');
    assert.equal(hurt(50), 50);
  } else if (kind === 'ironhide') {
    assert(Math.abs(hurt(100) - 35) < 0.01);
    assert.equal(hurt(100, { weapon: 'mg' }), 100);
    assert.equal(hurt(100, { part: 'head' }), 150);
  } else if (kind === 'drowned') {
    assert(step(25, 1/30, () => boss.state === 'under' && !!boss.mark), 'dives and marks the ground');
    assert.equal(hurt(100), 0);
    const { x, z } = boss.mark;
    player.damageLog.length = 0;
    player.teleport(x + 5, z);
    step(1.3);
    assert.equal(player.damageLog.length, 0, 'stepping out of the ring avoids it');
    assert(boss.state !== 'under' && Math.abs(boss.position.x - x) < 0.5);
  } else if (kind === 'houndmaster') {
    assert(step(30, 1/30, () => boss.state === 'howl'));
    events.length = 0;
    hurt(150); hurt(150);
    assert.equal(boss.state, 'stagger');
    step(2);
    assert.deepEqual(events, ['stop-howl'], 'no pack');
    assert(step(40, 1/30, () => events.some(e => /adds-[1-3]/.test(e))), 'pack arrives when it is left alone');
  } else if (kind === 'feller') {
    assert(step(40, 1/30, () => boss.state === 'swipe' && !!boss.swipeAt));
    const before = enc.st.integrity;
    for (const z of zombies.list) if (z.isAlive && !z.isBoss) z.kill({});
    hurt(120); hurt(120);
    step(1.2);
    assert(events.includes('stop-swipe') && enc.st.integrity === before, 'the swing never lands');
  } else if (kind === 'tolltaker') {
    assert(step(20, 1/30, () => boss.state === 'stagger'));
    assert.equal(hurt(100), 160);
  }

  // ---- steady fire kills it, the rest collapse and the camp clears
  const t1 = H.clock.t, phases = new Set([boss.phase]);
  assert(step(200, 1/30, () => {
    if (id === 'generator' && enc.st.dark) enc.restart('debug');
    if (id === 'watchtower' && enc.st.integrity < 40) { enc.st.repaired = false; enc.st.integrity = 80; }
    if (H.clock.frame % 15 === 0 && boss.isAlive) boss.takeDamage(45, { part: 'body', weapon: 'mg' });
    phases.add(boss.phase);
    return !boss.isAlive;
  }), id + ' boss dies');
  assert.deepEqual([...phases], [1, 2, 3]);
  if (f.lodge) player.position.copy(f.lodge.entry);
  assert(step(20, 1/30, () => game.phase !== 'camp'), id + ' clears');
  assert(game.cleared.includes(id));
  for (const u of off) u();
  zombies.resetAll();
  console.log(`${id.padEnd(10)} ${K.name}: ${K.hp} hp, starts ${start.toFixed(0)} m out, reached its target in ${reached} s, retry and mechanic ok, killed in ${(H.clock.t - t1).toFixed(0)} s`);
}

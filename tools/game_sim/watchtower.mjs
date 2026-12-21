// node tools/game_sim/watchtower.mjs
import { boot, check, summary } from './harness.mjs';
import { createWatchtower } from '../../src/world/watchtower.js';
import { createNetwork } from '../../src/world/network.js';
import { LOOK } from '../../src/world/settings.js';
import { campYaw } from '../../src/world/camp.js';
import { createController } from '../../src/player/controller.js';
import campJson from '../../public/models/camp/camp.json' with { type: 'json' };

const H = await boot({
  enemies: 'src', trees: false, seed: 14, skip: 'watchtower',
  worldMod(world, T, poly) {
    const net = createNetwork(LOOK, { campRadius: campJson.radius + 5.4, campJson, campYaw });
    world.camps = net.camps.map(c => ({ ...c, triggerRadius: c.radius - 4, features: {}, position: new T.Vector3(c.x, 0, c.z) }));
    world.camp = world.camps[0];
    world.trails = net.trails.map(t => Object.assign(poly(Array.from(t.xs, (x,i) => new T.Vector3(x, 0, t.zs[i]))),
      { id: t.id, from: t.from, to: t.to }));
    world.trail = world.trails[0];
    const site = world.camps.at(-1);
    const tex = Object.fromEntries(['greenMetal', 'rustyPaint', 'linen', 'concrete'].map(k => [k, {normal:null,arm:null,map:null}]));
    site.features = createWatchtower({ ...world, camp: site, scene: new T.Scene(), pool: { register() {} }, tex }).features;
  },
});
const { player, game, zombies, step, world } = H;
const ctl = createController(world, { emit() {} });
player.position = ctl.position;
player.velocity = ctl.velocity;
player.setSurface = ctl.setSurface;
const idle = { x: 0, y: 0, yaw: 0 };
player.step = dt => ctl.step(dt, idle);
const tower = world.camps.at(-1).features.tower, pt = tower.buildPoint;
const use = time => { game.interact.debug.press(); step(time); game.interact.debug.release(); };
const visit = () => { player.teleport(pt.x, pt.z); step(0.1); };
visit();
const enc = game.encounter;
check('last site follows the fork', game.cleared.length === 3 && enc.id === 'watchtower');
check('six stories and continuous stair path', tower.stories === 6 && tower.height === 18 &&
  tower.stairs.sample(0, pt.clone()).equals(tower.stairs.bottom) &&
  tower.stairs.sample(1, pt.clone()).distanceTo(tower.stairs.top) < 1e-6);
use(1);
check('release cancels building', enc.st.state === 'build' && !zombies.wavesRunning);
use(4.1);
check('tower built, no premature wave', enc.st.state === 'ready' && !zombies.wavesRunning);
use(2);
check('player climbs in world space', player.position.y > 1 && player.position.y < tower.floor.y);
step(8.4);
check('standing on platform', enc.st.state === 'waves' && player.position.y === tower.floor.y);
for (let i = 0; i < 120; i++) ctl.step(1/30, { ...idle, x: 1 });
check('catwalk reaches past the feet and stops at the rail', player.position.x > tower.supports.at(-1).x + 1 &&
  player.position.x < pt.x + tower.floor.edge && player.position.y === tower.floor.y);
for (const {x, z} of tower.supports) check('catwalk over support ' + x + ',' + z, !tower.floor.outside(x, z, 0.35));
check('ladder and stair openings stay clear', tower.ladders.every(l => tower.floor.outside(l.bottom.x, l.bottom.z, 0)) &&
  tower.floor.outside(tower.stairs.top.x, game.camp.position.z, 0));
const seen = new Set(), sides = new Set(), impacts = [];
const starts = new Map(), durations = [];
let crawlerHits = 0, crawlerClimbs = 0;
zombies.on('attack', e => {
  if (e.phase === 'hit' && e.zombie.type === 'crawler' && e.target === 'support') crawlerHits++;
});
zombies.on('attack', e => { if (e.phase === 'hit') impacts.push(e.target); });
player.god = true;
step(90, 1/30, () => {
  for (const z of zombies.list) {
    seen.add(z.currentName);
    if (z.climb?.access.kind === 'ladder') sides.add(z.climb.access.side);
    if (z.type === 'crawler' && (z.climb || z.floor || z.position.y > 0)) crawlerClimbs++;
    if (z.climb && !starts.has(z)) starts.set(z, { t: H.clock.t, kind: z.climb.access.kind });
    if (z.floor && starts.has(z)) {
      const { t, kind } = starts.get(z);
      durations.push({ kind, seconds: H.clock.t - t });
      starts.delete(z);
    }
    if (z.floor && z.position.y === tower.floor.y) seen.add('deck');
  }
  return enc.st.state === 'collapse';
});
check('both ladders used with the two captured clips', sides.size === 2 && seen.has('ladder') && seen.has('mantle'));
check('crawlers only damage supports', crawlerHits > 0 && !crawlerClimbs);
check('stairs and ladders both take at least 15 seconds', durations.some(d => d.kind === 'stairs') &&
  durations.some(d => d.kind === 'ladder') && durations.every(d => d.seconds >= 15),
  durations.map(d => d.kind + ' ' + d.seconds.toFixed(1) + ' s').join(', '));
check('zombies walk and attack on the deck', seen.has('deck') && impacts.includes('player'));
check('support attacks trigger collapse', impacts.filter(t => t === 'support').length === 25 && enc.st.state === 'collapse');
player.god = false;
step(2.2);
check('collapse consumes exactly one life', player.isDead && player.position.y === 0 && game.lives === 2);
player.respawn(); step(0.1);
check('retry at the timber stacks keeps prior clears and no boss', player.position.distanceTo(pt) < 2 &&
  game.camp.id === 'watchtower' && game.encounter === enc && !zombies.boss && !zombies.wavesRunning &&
  game.cleared.join(',') === 'survivor,generator,military');
check('checkpoint resets tower and enemies', enc.st.state === 'build' && enc.st.integrity === 100 && zombies.aliveCount === 0);
visit(); use(4.1);
player.teleport(tower.stairs.bottom.x, tower.stairs.bottom.z);
use(6);
check('player ascends via switchbacks', player.position.y > 6 && player.position.y < 9);
step(8.2);
check('player reaches deck at the stair opening', player.position.distanceTo(tower.stairs.top) < 0.01);
const extra = Array.from({ length: 3 }, () => zombies.spawn(pt.x, pt.z - 3, { aggro: true }));
const stairWalker = extra.find(z => z.huntTarget?.access === tower.stairs);
stairWalker?.cripple();
check('an attacker crippled on the way to the stairs goes for a support', stairWalker?.huntTarget?.id === 'support');
const ladderWalker = extra.find(z => z.huntTarget?.access?.kind === 'ladder');
ladderWalker?.cripple();
check('an attacker crippled on the way to a ladder goes for a support', ladderWalker?.huntTarget?.id === 'support');
zombies.despawnAll();
let count = 0, crawlerCount = 0, wrongTarget = 0;
zombies.on('spawn', ({ zombie }) => {
  if (zombie.isBoss) return; // see bosses.mjs
  count++;
  if (zombie.type === 'crawler') {
    crawlerCount++;
    if (zombie.huntTarget?.id !== 'support') wrongTarget++;
  }
});
// Let every enemy reach its destination. Finishing from the far corner
// exercises deck navigation around the stairwell and cabin posts.
player.god = true;
player.position.copy(tower.stairs.top);
player.position.z = tower.ladders[1].top.z;
step(480, 1/30, () => {
  for (const z of zombies.list) {
    if (!z.isAlive) continue;
    const reachedDeck = z.floor && z.position.distanceTo(player.position) < 1.8;
    const reachedFoot = z.huntTarget?.id === 'support' && z.position.distanceTo(z.huntTarget.aimAt()) < 1.6;
    if (reachedDeck || reachedFoot || z.isBoss && z.swipeAt) z.kill();
  }
  return game.phase === 'complete';
});
check('four waves and campaign summary', count === 49 && game.phase === 'complete' && game.cleared.at(-1) === 'watchtower', String(count));
check('all seven scheduled crawlers target the base', crawlerCount === 7 && !wrongTarget);
game.restart(); step(0.1);
check('restart removes elevated floor', player.position.y === 0 && enc.st.state === 'idle' && game.cleared.length === 0);
// Die in the arrival clearing before the trigger. This must still save the tower.
game.debug.goto('watchtower');
const centre = world.camps.at(-1).position;
player.god = false;
player.teleport(centre.x, centre.z - 17);
player.takeDamage(1000); step(0.1);
player.respawn(); step(0.1);
check('death inside camp perimeter saves that camp', game.lives === 2 && player.position.distanceTo(pt) < 2 &&
  game.phase === 'camp' && game.camp.id === 'watchtower');
use(4.1); use(10.2);
player.god = true;
// Leave a single live crawler, then face straight down. Follow its body from any angle.
step(35, 1/30, () => {
  for (const z of zombies.list) if (z.isAlive && z.type !== 'crawler') z.kill();
  return zombies.wavePhase === 'active' && !zombies.waveRemaining;
});
player.pitch = -1.51;
const crawler = zombies.list.find(z => z.isAlive && z.crawling);
const last = enc.markers().find(m => m.label === 'Last crawler');
check('last crawler is marked when looking down', last?.keepName && last.threat &&
  last.pos.distanceTo(crawler.position) < 2 && last.pos.y < tower.floor.y);
step(40, 1/30, () => enc.st.integrity <= 64);
const before = enc.st.integrity;
check('repair station marked when damaged', enc.markers().some(m => m.key === 'repair'));
player.position.copy(tower.repairPoint);
use(2);
check('repair restores integrity', enc.st.repaired && enc.st.integrity > before);
use(2); check('repairs are limited to one per wave', game.interact.focus?.id !== 'repairTower');
crawler.kill();
step(12, 1/30, () => zombies.waveNumber === 2);
check('next wave renews repair', zombies.waveNumber === 2 && !enc.st.repaired);
player.god = false;
player.takeDamage(1000); step(1);
player.respawn(); step(0.1);
check('second death retries the same camp with one life', game.lives === 1 && enc.st.state === 'build' &&
  player.position.distanceTo(pt) < 2 && !zombies.boss);
let endings = 0;
game.on('gameOver', () => endings++);
player.takeDamage(1000); player.takeDamage(1000); step(6);
check('third death ends run once and stops waves', game.lives === 0 && game.phase === 'gameOver' &&
  player.isDead && endings === 1 && !zombies.wavesRunning);
game.restart(); step(0.1);
check('new run restores all three lives at initial spawn', game.lives === 3 && !player.isDead && !game.gameOver &&
  game.phase === 'trail' && !game.cleared.length && player.position.z === world.spawn.z);
summary();

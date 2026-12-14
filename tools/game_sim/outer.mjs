// node tools/game_sim/outer.mjs — real D–F geometry, director and enemy AI.
import assert from 'node:assert/strict';
import { makePlayer, seedRandom, THREE as T } from './harness.mjs';
import { createZombies } from '../../src/enemies/index.js';
import { routes } from '../../src/world/routes.js';
import { createOuterCamp } from '../../src/world/outerCamps.js';
import { createOuterEncounter } from '../../src/game/camps/outer.js';

seedRandom(245);
const scene = new T.Scene();
const world = { size: 410, colliders: [], raycastTargets: [], getHeightAt: () => 0, spawn: { x: 0, z: 0 } };
const player = makePlayer(world);
player.god = true;
const camera = new T.PerspectiveCamera();
const ctx = { scene, world, player, camera };
const set = { map: null, normal: null, arm: null };
const sites = routes.slice(3, 6).map(route => {
  const camp = { ...route, gaps: [route.stops[1]] };
  const site = createOuterCamp({ scene, camp, ...world, pool: { register() {} },
    tex: { linen: set, concrete: set, greenMetal: set, rustyPaint: set } });
  const centre = site.centre;
  const clear = (a, b) => {
    const line = new T.Line3(a, b);
    for (const c of world.colliders) {
      const p = new T.Vector3(c.x, 0, c.z);
      assert(line.closestPointToPoint(p, true, new T.Vector3()).distanceTo(p) > c.radius + 0.7);
    }
  };
  clear(new T.Vector3(camp.gaps[0].x, 0, camp.gaps[0].z), centre);
  for (const lane of site.features.assault.lanes) {
    clear(lane.spawn, lane.barrier);
    clear(lane.barrier, centre);
  }
  return { ...site, radius: 22, position: centre };
});

const zombies = await createZombies(ctx, { baseUrl: 'http://local/', loadBoss: false, prewarm: false });
let t = 0;
for (const site of sites) {
  const { id, position: c } = site;
  let cleared = 0;
  const waves = [], spawns = [];
  const svc = { ctx, player, zombies, camp: () => site, isActive: () => true, strayed: () => false,
    setObjective() {}, giveAmmo() {}, hud: () => null, cleared: () => cleared++,
    emit: (type, event) => { if (type === 'wave') waves.push(event.count); } };
  const enc = createOuterEncounter(svc);
  const off = zombies.on('spawn', ({ zombie }) => spawns.push(zombie.state));
  player.teleport(c.x, c.z);
  camera.position.copy(c);
  camera.position.y += 1.7;
  camera.updateMatrixWorld();
  player.damageLog.length = 0;
  function step(seconds, fn) {
    const dt = 1 / 30;
    for (let i = 0; i < seconds / dt; i++) {
      zombies.update(dt, t += dt);
      enc.update(dt);
      site.update(dt, t, c, true);
      if (fn?.()) return;
    }
  }
  enc.start();
  const initial = enc.snapshot();
  step(65, () => player.damageLog.length && enc.st.hits.every(h => !h));
  assert(player.damageLog.length, id + ' attackers reach player');
  assert(enc.st.hits.every(h => !h), id + ' all lanes breach');
  assert.equal(spawns.every(state => state === 'rise'), id === 'lakeside');
  const breached = enc.snapshot();
  zombies.resetAll();
  enc.onRespawn();
  assert.deepEqual(enc.snapshot(), initial);
  waves.length = 0;
  spawns.length = 0;
  step(130, () => {
    zombies.killAll({ instant: true });
    return cleared > 0;
  });
  assert.equal(cleared, 1);
  assert.deepEqual(waves, [8, 12, 16]);
  assert.equal(spawns.length, 36);
  enc.onCleared();
  enc.receive(breached);
  assert.deepEqual(enc.snapshot(), breached);
  enc.receive(null);
  assert.deepEqual(enc.snapshot(), initial);
  off();
  enc.dispose();
  zombies.resetAll();
  console.log(id, 'OK • clear paths, attack, breach, respawn, three waves, guest state');
}

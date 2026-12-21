// node tools/game_sim/outer.mjs — real D–F geometry, director and enemy AI.
import assert from 'node:assert/strict';
import { makePlayer, seedRandom, THREE as T } from './harness.mjs';
import { createZombies } from '../../src/enemies/index.js';
import { routes } from '../../src/world/routes.js';
import { createOuterCamp } from '../../src/world/outerCamps.js';
import { GAME } from '../../src/game/config.js';
import { createOuterEncounter } from '../../src/game/camps/outer.js';
import { createInteractions } from '../../src/game/interact.js';
import { createController } from '../../src/player/controller.js';
import { createColliderGrid } from '../../src/player/collision.js';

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
      if (c.disabled) continue;
      const p = new T.Vector3(c.x, 0, c.z);
      assert(line.closestPointToPoint(p, true, new T.Vector3()).distanceTo(p) > c.radius + 0.7);
    }
  };
  clear(new T.Vector3(camp.gaps[0].x, 0, camp.gaps[0].z), centre);
  for (const lane of site.features.assault.lanes) {
    clear(lane.spawn, lane.barrier);
    if (site.features.lodge) {
      assert(!site.features.lodge.inside(lane.spawn));
      clear(lane.barrier, lane.barrier.clone().lerp(lane.spawn, -0.18));
    } else clear(lane.barrier, centre);
  }
  return { ...site, radius: 22, position: centre };
});

const lodge = sites.find(s => s.id === 'lodge');
world.campById = id => sites.find(s => s.id === id);
world.getHeightAt = (x, z) => lodge.features.lodge.heightAt(x, z) ?? 0;
const zombies = await createZombies(ctx, { baseUrl: 'http://local/', loadBoss: false, prewarm: false });
const playerGrid = createColliderGrid(() => world.colliders);
const interact = createInteractions(ctx, { player });
let t = 0;
for (const site of sites) {
  const { id, position: c } = site;
  let cleared = 0;
  const waves = [], spawns = [];
  const svc = { ctx, player, zombies, interact, camp: () => site, settings: GAME, isActive: () => true, running: () => true, strayed: () => false,
    setObjective() {}, giveAmmo() {}, hud: () => null, cleared: () => cleared++,
    emit: (type, event) => { if (type === 'wave') waves.push(event.count); } };
  const enc = createOuterEncounter(svc);
  const off = zombies.on('spawn', ({ zombie }) => {
    if (zombie.isBoss) return; // see bosses.mjs
    if (site.features.lodge) assert(!site.features.lodge.inside(zombie.position), 'outside spawn');
    spawns.push(zombie.state);
  });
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
  const cabin = site.features.lodge;
  const at = (x, z) => site.group.localToWorld(new T.Vector3(x, 0, z));
  if (cabin) {
    // Cross the landing with the real movement controller. The same edge
    // must let a player drop from above and block a jump from below.
    const ctl = createController(world, { emit() {} });
    const foot = at(-5.6, 0.8);
    ctl.reset(foot.x, foot.z);
    function walk(frames, turn, jump = false) {
      for (let n = 0; n < frames; n++) {
        ctl.step(1 / 60, { x: 0, y: 1, yaw: cabin.yaw + turn, jump: jump && !n });
      }
    }
    walk(134, 0);
    assert(ctl.position.y > 2.5);
    walk(144, -Math.PI / 2);
    assert(ctl.position.y > 2.5);
    walk(15, Math.PI, true);
    assert(ctl.position.y > 3);
    walk(76, Math.PI);
    assert(ctl.state.grounded && ctl.position.y < 0.1);
    walk(100, 0, true);
    assert(ctl.state.grounded && ctl.position.y < 0.1);

    player.position.copy(at(0, 7));
    enc.start();
    step(7);
    assert.equal(enc.st.state, 'waiting');
    assert(!zombies.aliveCount);
    const waiting = enc.snapshot();
    enc.receive(waiting);
    assert.equal(enc.st.state, 'waiting');
    assert(!zombies.spawn(c.x, c.z));
    assert(!site.group.children.some(m => m.name.startsWith('lodge_board') && m.visible));
    assert(!playerGrid.resolve(at(0, 4), null, 0.4));
    player.position.copy(cabin.entry);
    step(0.1);
    assert.equal(enc.st.state, 'waves');
    assert(playerGrid.resolve(at(0, 4), null, 0.4));
    player.position.copy(at(0, 5));
    interact.debug.press(); interact.update(1); interact.debug.release();
    assert(cabin.inside(player.position));
    player.position.copy(c);
  } else enc.start();
  const initial = enc.snapshot();
  const { barrier, spawn } = site.features.assault.lanes[0];
  function blocked(expected) {
    assert.equal(zombies.isBlocked(barrier.x, barrier.z, 0.4), expected);
    assert.equal(playerGrid.resolve(barrier.clone(), null, 0.4), expected);
    assert.equal(zombies.pathClear(spawn.x, spawn.z, barrier.x, barrier.z, 0.4), !expected);
  }
  blocked(id !== 'lakeside');
  if (id !== 'lakeside') {
    assert.deepEqual(initial.hits, [6, 6, 6]);
    step(10, () => zombies.list.some(z => z.huntTarget));
    const attacker = zombies.list.find(z => z.huntTarget);
    const target = attacker.huntTarget;
    const visible = () => site.group.children.filter(m => m.name.startsWith(id + '_board_0_') && m.visible).length;
    for (let left = 5; left >= 0; left--) {
      target.takeDamage(999);
      site.update(1, t, c, true);
      assert.deepEqual(enc.snapshot().hits, [left, 6, 6]);
      assert.equal(visible(), left);
      blocked(left > 0);
    }
    assert.equal(attacker.huntTarget, null);
    const action = { kind: 'repair', lane: 0, wave: 1 };
    enc.remoteAction(2, action, player); // too far
    if (cabin) {
      player.position.copy(at(-8, 2));
      enc.remoteAction(2, action, player); // close enough, but outside
      assert.equal(visible(), 0);
    }
    player.position.copy(barrier).lerp(c, 0.1);
    enc.remoteAction(2, { ...action, wave: 2 }, player);
    interact.debug.press();
    interact.update(0.9);
    interact.debug.release();
    assert.equal(visible(), 0);
    interact.debug.press();
    interact.update(1);
    interact.update(1);
    interact.debug.release();
    assert.equal(visible(), 1);
    assert.equal(attacker.huntTarget, target);
    blocked(true);
    enc.remoteAction(2, action, player);
    assert.equal(visible(), 2);
    player.position.copy(c);
    enc.skipWave();
    step(2, () => zombies.wavePhase === 'breather');
    assert.deepEqual(enc.snapshot().hits, initial.hits);
    assert.equal(visible(), 6);
    zombies.resetAll();
    enc.onRespawn();
    spawns.length = 0;
  }
  if (cabin) {
    player.position.copy(at(4, -7.4));
    player.position.y = world.getHeightAt(player.position.x, player.position.z);
    assert(player.position.y > 2.5);
  }
  step(65, () => player.damageLog.length && enc.st.hits.every(h => !h));
  if (cabin) {
    assert(player.damageLog.length, 'attack on the loft');
    const upstairs = zombies.list.filter(z => z.position.y > 2.5);
    assert(upstairs.length, 'climbed onto the loft');
    for (const z of [...zombies.list]) if (!upstairs.includes(z)) zombies.despawn(z);
    player.position.copy(c);
    player.damageLog.length = 0;
    step(30, () => player.damageLog.length);
  }
  assert(player.damageLog.length, id + ' attackers reach player');
  assert(enc.st.hits.every(h => !h), id + ' all lanes breach');
  assert.equal(spawns.every(state => state === 'rise'), id === 'lakeside');
  const breached = enc.snapshot();
  blocked(false);
  zombies.resetAll();
  enc.onRespawn();
  assert.deepEqual(enc.snapshot(), initial);
  waves.length = 0;
  spawns.length = 0;
  step(130, () => {
    if (cabin && waves.length === 3) player.position.copy(at(0, 5));
    zombies.killAll({ instant: true });
    return cleared > 0 || zombies.wavePhase === 'complete';
  });
  if (cabin) {
    assert.equal(cleared, 0);
    player.position.copy(cabin.entry);
    step(1 / 30);
  }
  assert.equal(cleared, 1);
  assert.deepEqual(waves, [8, 12, 11]);
  assert.equal(spawns.length, 31);
  enc.onCleared();
  blocked(false);
  if (id !== 'lakeside') {
    enc.receive({ wave: 1, hits: [1, 0, 5] });
    assert.deepEqual(enc.snapshot().hits, [1, 0, 5]);
    blocked(true);
  }
  enc.receive(breached);
  blocked(false);
  assert.deepEqual(enc.snapshot(), breached);
  enc.receive(null);
  assert.deepEqual(enc.snapshot(), initial);
  off();
  enc.dispose();
  assert.equal(interact.count, 0);
  zombies.resetAll();
  console.log(id, 'OK • clear paths, attack, breach, respawn, three waves, guest state');
}

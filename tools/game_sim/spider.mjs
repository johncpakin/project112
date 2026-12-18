// Traverse the actual network and all campaign transitions. Individual wave
// mechanics are tested separately in checkpoint, generator, outer and watchtower.
import assert from 'node:assert/strict';
import { boot } from './harness.mjs';
import { createSpiderNetwork } from '../../src/world/network.js';
import { createTrailAPI } from '../../src/world/trail.js';
import { LOOK } from '../../src/world/settings.js';
import { createOuterCamp } from '../../src/world/outerCamps.js';
import { createWatchtower } from '../../src/world/watchtower.js';

const net = createSpiderNetwork(LOOK);
const { routes, links } = net.spider;
const { world, player, zombies, game, step, ctx } = await boot({
  enemies: 'src', trees: false, settings: { campaign: { nextDelay: 0.05 } },
  worldMod(w, T) {
    w.network = net;
    w.landmarks = { exits: new Map() };
    for (const pad of net.landmarks.filter(p => p.exit)) {
      const point = v => { const p = pad.point(0, v); return new T.Vector3(p.x, 0, p.z); };
      const aim = point(2.78), position = point(5.7);
      w.landmarks.exits.set(pad.id, {
        position, aim, normal: position.clone().sub(aim).normalize(),
        set(ready, progress) { this.ready = ready; this.progress = progress; },
      });
    }
    w.spawn = net.legacy.spawn;
    w.size = LOOK.size;
    w.colliders.length = 0;
    w.camps = net.camps.map(c => {
      const position = new T.Vector3(c.x, 0, c.z);
      const features = {};
      if (c.kind === 'generator') features.generator = { position, setRunning() {} };
      if (['lakeside','bridge'].includes(c.kind)) {
        features.assault = { lanes: [{ barrier: position, spawn: position, capacity: c.kind === 'lakeside' ? 0 : 6, setBoards() {} }] };
      }
      if (c.kind === 'watchtower' || c.kind === 'lodge') {
        const tex = Object.fromEntries(['greenMetal','rustyPaint','linen','concrete'].map(k => [k, { normal:null, arm:null, map:null }]));
        const build = c.kind === 'lodge' ? createOuterCamp : createWatchtower;
        Object.assign(features, build({ ...w, camp: c, scene: new T.Scene(), pool: { register() {} }, tex }).features);
      }
      return { ...c, triggerRadius: c.radius - 4, position, features };
    });
    w.camp = w.camps[0];
    w.campById = id => w.camps.find(c => c.id === id);
    w.trails = net.trails.map(t => ({ ...createTrailAPI(t, () => 0), id: t.id, from: t.from, to: t.to }));
    w.trail = w.trails[0];
  },
});
player.god = true;
player.spawnPoint = world.spawn;
player.setSurface = () => {};
player.heal = () => {};
ctx.weapons = { addAmmo() { return 0; } };
const visit = p => { player.teleport(p.x, p.z); step(0.1); };
const waypoints = routes.flatMap(r => r.stops);
assert.equal(routes.length, 7);
assert.equal(game.phase, 'choose');
for (const { from, to } of links) {
  const t = world.trails.find(x => x.from === from && x.to === to);
  for (const [id, s] of [[from,0],[to,t.length]]) {
    const p = waypoints.find(o => o.id === id), q = t.sample(s);
    assert.ok(Math.hypot(q.x - p.x, q.z - p.z) < 0.35);
  }
  visit(waypoints.find(s => s.id === from));
  visit(t.sample(t.length / 2));
  visit(waypoints.find(s => s.id === to));
  assert.deepEqual(game.destinations, [waypoints.find(s => s.id === to).route]);
  visit(world.spawn);
}
game.restart();
for (const index of [6, 2, 3, 0, 1, 5, 4]) {
  const route = routes[index];
  const t = world.trails[index];
  assert.ok(game.destinations.includes(route.id));
  visit(t.sample(24));
  assert.deepEqual(game.destinations, [route.id]);
  const [a, b] = route.stops;
  assert.ok(t.closest(a.x, a.z).dist < 0.1 && t.closest(b.x, b.z).dist < 0.1);
  visit(a);
  game.interact.debug.press(); step(1.6); game.interact.debug.release();
  assert.ok(game.visitedStops.includes(a.id));
  visit(b);
  const leader = zombies.list.find(z => z.scale === 1.32);
  assert.ok(leader);
  leader.kill();
  assert.ok(game.visitedStops.includes(b.id));
  if (route.id === 'lodge') {
    const { assault, lodge } = world.campById(route.id).features;
    visit(assault.lanes[1].spawn);
    assert.equal(game.encounter.st.state, 'waiting');
    visit(lodge.entry);
    assert.equal(game.encounter.st.state, 'waves');
  } else visit(route);
  assert.equal(game.encounter.id, route.id);
  const gate = world.landmarks.exits.get(route.id);
  assert.ok(!gate.ready);
  zombies.resetAll();
  game.debug.enterCleared();
  step(6);
  assert.equal(game.phase, 'cleared', 'no automatic regroup');
  assert.ok(gate.ready);
  game.gate.act({ kind: 'open', id: route.id }, player);
  step(0.1);
  assert.equal(game.gate.progress, 0, 'reject distant access');
  visit(gate.position);
  assert.equal(game.interact.focus.id, 'bunker');
  game.interact.debug.press(); step(0.5); game.interact.debug.release();
  assert.ok(gate.progress > 0 && gate.progress < 1);
  game.gate.act({ kind: 'return', id: route.id }, player);
  assert.equal(game.phase, 'cleared', 'wait for the doors');
  step(2);
  assert.equal(gate.progress, 1);
  game.gate.act({ kind: 'return', id: 'wrong' }, player);
  assert.equal(game.phase, 'cleared', 'reject stale requests');
  game.interact.debug.press(); step(0.12); game.interact.debug.release();
  assert.ok(!gate.ready);
  assert.equal(player.position.length(), 0);
  if (game.cleared.length < routes.length) {
    assert.equal(game.phase, 'choose');
    assert.equal(player.position.length(), 0);
    assert.ok(!game.destinations.includes(route.id));
  }
}
assert.equal(game.phase, 'complete');
assert.equal(game.visitedStops.length, 14);
game.restart();
assert.equal(game.cleared.length + game.visitedStops.length, 0);
assert.equal(game.destinations.length, 7);
console.log('Seven routes in arbitrary order, both crossings, 14 stops, seven return bunkers, finish and reset passed');

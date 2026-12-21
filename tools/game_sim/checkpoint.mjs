// node tools/game_sim/checkpoint.mjs — real camp geometry, AI and wave director.
import { boot, check, summary, THREE } from './harness.mjs';
import { createMilitaryCamp } from '../../src/world/militaryCamp.js';
import { createSpiderNetwork } from '../../src/world/network.js';

const camp = createSpiderNetwork({ size: 400 }).camps.find(c => c.id === 'military');
const { apex, dirX, dirZ } = camp.fieldShape;
const lane = (side, forward) => ({
  x: apex.x + forward * dirX - side * dirZ,
  z: apex.z + forward * dirZ + side * dirX,
});

function build(world, _, polyline) {
  // Only the canvas flag, texture maps and lighting are stubbed. Keep the
  // physical tent walls, wire, barriers, wrecks and sandbags from the game.
  const create = document.createElement;
  document.createElement = tag => tag === 'canvas'
    ? { getContext: () => ({ fillRect() {}, fillText() {}, arc() {}, beginPath() {}, fill() {} }) }
    : create(tag);
  const texture = { map: null, normal: null, arm: null };
  const { features, centre } = createMilitaryCamp({
    camp, scene: new THREE.Scene(), settings: { look: { seed: 112 } },
    getHeightAt: world.getHeightAt, colliders: world.colliders, raycastTargets: [],
    pool: { register() {} }, tex: new Proxy({}, { get: () => texture }),
  });
  document.createElement = create;
  // Fallen log across the centre and two large trees in the approach.
  for (let x = -3; x < 3; x += 0.5) world.colliders.push({ ...lane(x, 28), radius: 0.4 });
  for (const x of [-11, 12]) world.colliders.push({ ...lane(x, 36), radius: 0.65 });
  world.camps = [{ ...world.camp, id: 'survivor' }, { ...camp, features, position: centre, triggerRadius: 19 }];
  const trail = polyline([world.camp.position, centre], 3);
  world.trails = [world.trail, Object.assign(trail, { id: 'survivor-military', from: 'survivor', to: 'military' })];
}

const H = await boot({ enemies: 'src', worldMod: build, skip: 'military', seed: 18 });
const { ctx, player, game, zombies, step } = H;
const enc = game.debug.encounter('military'), gun = enc.gunFeature;
player.god = true;
player.teleport(gun.position.x, gun.position.z);
const stray = zombies.spawn(camp.x, camp.z, { type: 'shambler' });
step(0.1);
check('trail leftovers removed', !stray.isAlive && zombies.aliveCount === 0);
check('checkpoint arc extends eight degrees past either clearing edge', Math.abs(gun.yawRange * 180 / Math.PI - 58) < 0.01);
const arrivals = [];
zombies.on('spawn', ({ zombie: z }) => {
  if (z.isBoss) return; // see bosses.mjs
  const dx = z.position.x - apex.x, dz = z.position.z - apex.z;
  const x = dz * dirX - dx * dirZ, fwd = dx * dirX + dz * dirZ;
  arrivals.push({ wave: zombies.waveNumber, time: H.clock.t, type: z.type, x, fwd, free: !zombies.isBlocked(z.position.x, z.position.z, 0.8) });
});
const clear = zombies.isBlocked;
zombies.isBlocked = () => true;
step(15);
check('blocked field retries without side or rear fallback', !arrivals.length && zombies.waveRemaining === 52);
zombies.isBlocked = clear;
step(60, 1/30, () => {
  // Only remove enemies that get past the field clutter, all the way up to camp.
  for (const z of zombies.list) if (z.isAlive && z.position.distanceTo(gun.position) < 6 && (zombies.waveRemaining || zombies.aliveCount > 1)) z.kill({});
  return !zombies.waveRemaining && zombies.aliveCount === 1;
});
check('wave one arrives quickly through field obstacles', arrivals.length === 52 && arrivals.at(-1).time - arrivals[0].time < 22);
check('last survivor of the wave is marked', enc.markers().some(m => m.key === 'last-zombie'));
const last = zombies.list.find(z => z.isAlive);
if (last) {
  const saved = last.steer;
  const jam = lane(1, 21);
  last.position.set(jam.x, 0, jam.z);
  last.steer = () => {};
  last.enterChase(0);
  step(7);
  last.steer = saved;
  check('stalled runner returns to the field without adding to the wave', last.isAlive && last.position.distanceTo(gun.position) > 33 && arrivals.length === 52);
}
step(250, 1/30, () => {
  for (const z of zombies.list) if (z.isAlive && z.position.distanceTo(gun.position) < 6) z.kill({});
  return game.phase !== 'camp';
});
check('all four waves reach the defences', game.cleared.includes('military') && arrivals.length === 284, arrivals.length + ' arrivals');
check('only runners spawn in the forward fan on clear ground', arrivals.every(a => a.type === 'runner' && a.free && a.fwd > 30 && Math.abs(Math.atan2(a.x, a.fwd)) < Math.PI * 33 / 180));

const guest = await boot({ enemies: 'src', worldMod: build, skip: 'military', seed: 21 });
const cockpit = guest.game.debug.encounter('military');
const remote = { position: guest.player.position, isDead: false, pose: {} };
const remotes = new Map([[2, remote]]);
ctx.multiplayer = { active: true, guest: false, remotes, nearestPlayer: () => player };
guest.ctx.session = { state: { id: 2 } };
guest.ctx.multiplayer = {
  active: true, guest: true, currentCamp: cockpit,
  requestCamp: (_, data) => enc.remoteAction(2, data, remote),
};
game.debug.goto('military');
game.debug.enterCamp('military');
const sync = () => cockpit.receive(enc.snapshot());
sync();
const interact = guest.game.interact;
function use(position, seconds = 0.05) {
  guest.player.position.copy(position);
  interact.debug.press();
  interact.update(seconds);
  interact.debug.release();
  sync();
}
use(gun.position);
check('guest owns the only seat', cockpit.mg.mounted && !enc.mg.mounted && enc.st.owner === 2 && !enc.debugMount());
cockpit.mg.debug.shoot();
check('guest spent one shared round', enc.mg.rounds === 149);
cockpit.mg.dismount();
sync();
use(enc.st.crates[0].position);
check('guest picks up shared stock', !enc.st.crates[0].belt && cockpit.st.carrying);
use(gun.position, 3.2);
check('shared reload reserves seat and consumes stock once', cockpit.mg.mounted && !cockpit.st.carrying && enc.mg.rounds === 150);
remotes.delete(2);
enc.update(0.05);
sync();
check('disconnect releases the seat', !enc.st.owner && !cockpit.mg.mounted);
step(240, 1/30, () => {
  zombies.killAll({ instant: true });
  return game.phase !== 'camp';
});
const waves = H.events.filter(e => e.t === 'wave').slice(-4).map(e => e.e.count);
check('party receives a flat 50% more across all four waves', waves.join() === '78,114,138,96', waves.join());
summary();

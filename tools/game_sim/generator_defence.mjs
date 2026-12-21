// Run with node tools/game_sim/generator_defence.mjs. Real wave director, AI and encounter.
import { boot, check, summary } from './harness.mjs';

const H = await boot({ enemies: 'src', skip: 'generator', seed: 34 });
const { player, game, zombies, step } = H;
player.god = true;
const site = game.campaign.camp('generator'), c = site.position;
const enc = game.debug.encounter('generator');
const far = zombies.spawn(c.x + 40, c.z, { aggro: true });
player.teleport(c.x, c.z);
step(0.1);
check('a distant trail survivor cannot hold the encounter open', !far.isAlive);
const alive = () => zombies.list.filter(b => b.isAlive);
const boosted = b => !b.huntTarget && b.huntSpeed === 1.5 && b.huntDamage === 1.5;
const spawns = [], hits = [];
zombies.on('spawn', ({ zombie: b }) => {
  if (b.isBoss) return; // see bosses.mjs
  spawns.push({ d: b.position.distanceTo(c), rise: b.state === 'rise', boosted: boosted(b), wave: zombies.waveNumber });
});
zombies.on('attack', e => {
  if (e.phase === 'hit') hits.push({ target: e.target, damage: e.damage, dark: enc.st.dark,
    base: Math.round(e.zombie.damage * e.zombie.attackDef.damageScale) });
});
step(4.2);
check('the unlit camp attracts the first arrivals to the player', spawns.length && spawns.every(s => s.boosted));
zombies.killAll({ instant: true });
enc.startGenerator('debug');
// Simulate several seconds of placement failures. The generic out-of-sight fallback must never run.
const unblocked = zombies.isBlocked;
zombies.isBlocked = () => true;
step(10);
check('blocked placement retries without consuming the queue or escaping to the woods',
  zombies.waveRemaining === 10 && zombies.aliveCount === 0);
zombies.isBlocked = unblocked;
step(10, 1/30, () => zombies.aliveCount === 4);
check('lit wave divides evenly between player and machine', alive().length === 4 && alive().filter(b => b.huntTarget).length === 2);
step(50, 1/30, () => enc.st.dark);
check('ten real melee impacts knock out power during wave one', enc.st.dark && enc.st.integrity === 0 &&
  hits.filter(h => h.target === 'generator').length === 10 && enc.st.log.some(l => l.ev === 'fail' && l.cause === 'damage'));
check('existing enemies retarget immediately', alive().every(boosted));
step(7);
check('blackout reinforcements share the boost', spawns.some(s => s.wave === 1 && s.boosted) && alive().every(boosted));
const darkHits = hits.filter(h => h.dark && h.target === 'player');
check('blackout melee applies exactly 150% damage', darkHits.length && darkHits.every(h => h.damage === h.base * 1.5));
enc.restart('debug');
check('restart restores condition and evenly reassigns survivors', enc.st.integrity === 100 &&
  alive().filter(b => b.huntTarget).length === Math.ceil(alive().length / 2) &&
  alive().every(b => b.huntSpeed === 1 && b.huntDamage === 1));
enc.fail('debug');
check('the second blackout does not compound bonuses', alive().every(boosted));
enc.restart('debug');
for (const b of alive().slice(1)) b.kill({ part: 'body' });
step(0.1);
const pin = enc.markers().find(m => m.key === 'last-zombie');
check('last enemy has a marker on its position', pin && pin.pos.x === alive()[0].position.x && pin.pos.z === alive()[0].position.z);
zombies.killAll();
step(0.2);
check('last kill releases the wave and removes its marker', zombies.wavePhase === 'breather' && !enc.markers().some(m => m.key === 'last-zombie'));
step(300, 1/30, () => {
  if (enc.st.dark) enc.restart('debug');
  zombies.killAll();
  return game.phase !== 'camp';
});
check('five complete waves with the increased counts', game.cleared.includes('generator') &&
  H.events.filter(e => e.t === 'wave').map(e => e.e.count).join(',') === '10,14,18,20,16');
check('every arrival rises inside the perimeter, including extras and trickle', spawns.length >= 70 && spawns.every(s => s.rise && s.d < site.radius), spawns.length + ' arrivals');
zombies.despawnAll();
const fresh = zombies.spawn(c.x, c.z, { aggro: true });
check('pooled bodies leave camp without special targeting or buffs', !fresh.huntTarget && !fresh.huntRoute && fresh.huntSpeed === 1 && fresh.huntDamage === 1);
summary();

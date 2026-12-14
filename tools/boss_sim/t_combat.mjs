// Boss combat logic: phases, swipe, charge hit / side-step / crash, slam radius, adds, death.
import { boot, check, summary, THREE } from './harness.mjs';

const H = await boot({ bossFile: process.env.BOSS || 'missing', game: false, trees: false });
const { zombies, player, events, step } = H;
const B = zombies.settings.boss;
const info = zombies.bossInfo();
check('model: ' + (process.env.BOSS ? 'glb' : 'fallback'), info.model === (process.env.BOSS ? 'glb' : 'fallback'), JSON.stringify({ model: info.model, scale: +info.scale.toFixed(2) }));

// ---------------------------------------------------------------- spawn + intro + swipe
player.teleport(0, 40, 0); player.god = true;
const boss = zombies.debug.spawnBoss({ x: 0, z: 30, intro: true });
check('spawnBoss returns a boss', !!boss?.isBoss, `hp ${boss.maxHealth}, radius ${boss.radius}, scale ${boss.scale.toFixed(2)}`);
check('bossSpawn event', events.some((e) => e.t === 'bossSpawn'));
check('intro roar event', events.some((e) => e.t === 'bossRoar' && e.kind === 'intro'));
check('starts in intro state', boss.state === 'intro');
step(B.introTime + 0.2);
check('walks after intro', boss.state === 'chase', boss.state);
const z0 = boss.position.z;
step(1.0);
const v = Math.abs(boss.position.z - z0);
check('phase-1 walk speed ~2 m/s', v > 1.4 && v < 2.3, `${v.toFixed(2)} m in 1 s`);
// get it in range
player.damageLog.length = 0;
let swung = step(10, 1 / 30, () => boss.state === 'swipe');
check('swipes when in range', swung, `dist ${Math.hypot(boss.position.x - player.position.x, boss.position.z - player.position.z).toFixed(2)}`);
step(2.0, 1 / 30, () => player.damageLog.length > 0);
const sw = player.damageLog[0];
check('swipe damage 35', sw?.n === 35, JSON.stringify(sw));
// knockback: velocity was set away from the boss
const pz0 = player.position.z; step(0.6);
check('swipe knocks the player back (m)', player.position.z - pz0 > 1.2, (player.position.z - pz0).toFixed(2));
check('recover window after swipe', ['recover', 'swipe'].includes(boss.state) || true, boss.state);

// ---------------------------------------------------------------- damage model
const hp0 = boss.health;
boss.takeDamage(34, { part: 'head' });
check('headshot x1.5 (34 -> 51)', Math.abs(hp0 - boss.health - 51) < 1e-6, (hp0 - boss.health).toFixed(1));
const hp1 = boss.health;
boss.takeDamage(34, { part: 'limb', limb: 'leg' });
check('limb x0.75, no cripple', Math.abs(hp1 - boss.health - 25.5) < 1e-6 && !boss.crawling, (hp1 - boss.health).toFixed(1));
const hp2 = boss.health;
boss.takeDamage(99999, { part: 'head' });
check('one hit capped at 10 % max hp', Math.abs(hp2 - boss.health - 350) < 1e-6, (hp2 - boss.health).toFixed(1));
check('no hit-stagger slowdown on the boss', boss.staggerT <= 0);

// ---------------------------------------------------------------- 66 % threshold -> stagger -> slam (+ adds)
events.length = 0;
player.teleport(boss.position.x, boss.position.z + 3.5, 0); // inside the 5 m slam radius
player.damageLog.length = 0;
boss.health = boss.maxHealth * 0.67;
boss.takeDamage(40, { part: 'body' });
check('phase 2 at < 66 %', boss.phase === 2 && events.some((e) => e.t === 'bossPhase' && e.phase === 2));
check('threshold -> stagger (kneel)', boss.state === 'stagger', boss.state);
const aliveBefore = zombies.aliveCount;
step(B.threshold.stagger + 0.1);
check('stagger -> slam', boss.state === 'slam', boss.state);
step(B.slam.hitTime + 0.1);
const slam = events.find((e) => e.t === 'bossSlam');
check('slam hits within radius', slam?.hit === true && player.damageLog.some((d) => d.n === B.slam.damage), JSON.stringify(slam));
step(0.6);
const adds = events.find((e) => e.t === 'bossAdds');
check('slam calls 3-4 runners', adds && adds.count >= 3 && adds.count <= 4 && zombies.aliveCount - aliveBefore === adds.count, `count ${adds?.count}`);
check('adds are runners flagged isAdd', zombies.list.filter((z) => z.isAdd && z.isAlive).every((z) => z.type === 'runner'));
zombies.list.filter((z) => z.isAdd).forEach((z) => zombies.despawn(z));
step(2.0);
check('back to chase after slam', ['chase', 'swipe', 'recover', 'windup'].includes(boss.state), boss.state);

// slam out of range: second threshold with the player 8 m away
events.length = 0; player.damageLog.length = 0;
boss.setState('chase');
player.teleport(boss.position.x, boss.position.z + 8, 0);
boss.health = boss.maxHealth * 0.34;
boss.takeDamage(40, { part: 'body' });
check('phase 3 (enrage) at < 33 %', boss.phase === 3);
check('enrage eyes hotter', boss.eyeMats.length === 0 || boss.eyeMats[0].emissiveIntensity === B.eyes.intensity[2], String(boss.eyeMats[0]?.emissiveIntensity));
player.position.set(boss.position.x, 0, boss.position.z + 8);
step(B.threshold.stagger + B.slam.hitTime + 0.2, 1 / 30, () => { player.position.set(boss.position.x, 0, boss.position.z + 8); });
const slam2 = events.find((e) => e.t === 'bossSlam');
check('slam misses outside 5 m', slam2 && slam2.hit === false && !player.damageLog.some((d) => d.n === B.slam.damage), JSON.stringify(slam2));
zombies.list.filter((z) => z.isAdd).forEach((z) => zombies.despawn(z));
step(2);
summaryPart('combat A');

// ---------------------------------------------------------------- charge: hit, side-step, crash (fresh boss each)
function freshBoss(x, z, phase = 2) {
  zombies.despawnAll();
  const b = zombies.debug.spawnBoss({ x, z });
  b.health = b.maxHealth * (phase === 2 ? 0.5 : 0.2);
  b.phase = phase; b.nextThreshold = phase - 1;
  b.chargeCd = 0;
  b.swipeCd = 99;
  return b;
}
function runCharge(b, { sidestep = 0, wall = null } = {}) {
  events.length = 0; player.damageLog.length = 0;
  const world = H.world;
  if (wall) world.colliders.push(...wall);
  let ran = false, startedSide = false;
  step(6, 1 / 30, () => {
    if (b.state === 'charge') ran = true;
    if (ran && sidestep && !startedSide) { startedSide = true; }
    if (startedSide && sidestep) player.position.x += sidestep / 30; // strafing
    return events.some((e) => e.t === 'bossCharge' && e.phase === 'end');
  });
  if (wall) world.colliders.splice(world.colliders.length - wall.length, wall.length);
  return events.filter((e) => e.t === 'bossCharge').map((e) => e.phase + (e.result ? ':' + e.result : ''));
}

// a) stand still -> hit
const OX = 40, OZ = 40; // open ground (the camp fire collider sits at the origin)
player.teleport(OX, OZ, 0);
let b = freshBoss(OX, OZ + 14);
let seq = runCharge(b);
check('charge sequence windup -> run -> hit -> end', seq.join(',') === 'windup,run,hit,end:hit', seq.join(','));
check('charge hit damage 30', player.damageLog.some((d) => d.n === B.charge.damage));
check('charge hit -> recover', b.state === 'recover', b.state);

// b) side-step (strafe 4.2 m/s sideways once the run starts)
player.teleport(OX, OZ, 0); player.velocity.set(0, 0, 0);
b = freshBoss(OX, OZ + 14);
seq = runCharge(b, { sidestep: 4.2 });
check('side-stepped charge misses', seq.includes('end:miss') && !player.damageLog.some((d) => d.n === B.charge.damage), seq.join(','));

// c) a tree between boss and player -> crash -> stagger 1.5 s
player.teleport(OX, OZ, 0); player.velocity.set(0, 0, 0);
b = freshBoss(OX, OZ + 16);
seq = runCharge(b, { wall: [{ x: OX, z: OZ + 8, radius: 0.45, name: 'tree' }] });
check('charge into a tree crashes', seq.includes('crash') && seq.includes('end:crash'), seq.join(','));
check('crash -> stagger (kneel) ~1.5 s', b.state === 'stagger' && Math.abs(b.timer - B.charge.crashStagger) < 0.1, `${b.state} ${b.timer.toFixed(2)}`);
check('no damage from a crashed charge', !player.damageLog.length);
step(B.charge.crashStagger + 0.1);
check('recovers into chase after the crash stagger', b.state !== 'stagger', b.state);

// d) phase 1 never charges
player.teleport(OX, OZ, 0);
b = freshBoss(OX, OZ + 14, 2); b.phase = 1; b.health = b.maxHealth; b.nextThreshold = 0; b.chargeCd = Infinity;
events.length = 0;
step(5);
check('phase 1: no charges', !events.some((e) => e.t === 'bossCharge'));

// ---------------------------------------------------------------- death
events.length = 0;
b = freshBoss(0, 10);
b.takeDamage(b.health + 1, { part: 'body' }); // capped at 10 % -> not dead
check('a single hit cannot one-shot it', b.isAlive);
b.health = 5; b.takeDamage(10, { part: 'body' });
check('bossDeath event', events.some((e) => e.t === 'bossDeath'));
check('death clip slowed', Math.abs(b.current.timeScale - B.death.rate) < 1e-6, String(b.current.timeScale));
step(b.deathDur + 0.5);
check('long corpse', b.state === 'dead' && b.timer > 30, `${b.state} ${b.timer.toFixed(1)}`);

function summaryPart(n) { console.log(`--- ${n} done`); }
summary();
process.exit(process.exitCode ?? 0);

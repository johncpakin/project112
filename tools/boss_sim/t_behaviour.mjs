// Regular-zombie behaviour (Lane A, 2026-12-12): personalities, approach beats, scream chains, knockdown /
// get-up, kill while down, revive mechanism, pooling reset, prone hitboxes, attack balance, stagger gap,
// intro transition, manifest-driven skins, RNG determinism.        node tools/boss_sim/t_behaviour.mjs
import { boot, check, summary, THREE, overrides, ROOT } from './harness.mjs';
import fs from 'fs';

const H = await boot({ bossFile: 'missing', game: false });
const { zombies, player, step } = H;
const S = zombies.settings;
const { TYPES, PERSONALITIES, CHARACTERS } = await import(`${process.env.ENEMIES_DIR || ROOT + '/src/enemies'}/config.js`);
player.god = true;
const ev = [];
for (const t of ['knockdown', 'getup', 'death', 'scream', 'chain', 'beat', 'attack', 'revive', 'aggro', 'hit'])
  zombies.on(t, (e) => ev.push({ t, z: e.zombie, e, time: H.clock.t }));
const far = (d = 40) => { player.teleport(0, 120, 0); return { x: 0, z: 120 - d }; };
const reset = () => { zombies.despawnAll(); ev.length = 0; player.damageLog.length = 0; zombies.debug.setPersonality(null); };

// ---------------------------------------------------------------- 1. personality distribution
// Keep the statistical sample reproducible across runs.
zombies.reseed(12345);
for (const type of ['shambler', 'runner', 'crawler']) {
  reset();
  const n = 3000, count = {};
  for (let i = 0; i < n; i++) {
    const z = zombies.spawn(0, 60, { type, force: true });
    count[z.personality] = (count[z.personality] ?? 0) + 1;
    zombies.despawn(z);
  }
  const W = TYPES[type].personalities, tot = Object.values(W).reduce((a, b) => a + b, 0);
  const worst = Math.max(...Object.keys(W).map((k) => Math.abs((count[k] ?? 0) / n - W[k] / tot)));
  check(`${type}: personalities distribute as configured`, worst < 0.025 && Object.keys(count).every((k) => k in W),
    Object.entries(count).map(([k, v]) => `${k} ${(v / n * 100).toFixed(1)}%/${(W[k] / tot * 100).toFixed(0)}%`).join(' '));
}

// ---------------------------------------------------------------- 2. knockdown -> down 1.0-1.5 s -> get up -> chase
reset();
let p = far(15);
const lies = [];
for (let k = 0; k < 12; k++) {
  reset();
  const z = zombies.spawn(p.x, p.z, { type: 'shambler', aggro: true, personality: 'relentless', heading: 0 });
  step(0.5);
  const alive0 = zombies.aliveCount;
  check.quiet = k > 0;
  const ok = z.knockdown('debug', { playingDead: false });
  const kx = z.position.x, kz = z.position.z;
  let rootDrift = 0;
  let downAt = null, upStart = null, upEnd = null, deathSeen = false, aliveDip = false;
  step(8, 1 / 30, () => {
    if (z.state === 'down' && downAt === null) downAt = H.clock.t;
    if (z.state === 'getup' && upStart === null) upStart = H.clock.t;
    if (upStart !== null && upEnd === null && z.state !== 'getup') upEnd = H.clock.t;
    if (z.isDown) rootDrift = Math.max(rootDrift, Math.hypot(z.position.x - kx, z.position.z - kz));
    if (ev.some((e) => e.t === 'death')) deathSeen = true;
    if (zombies.aliveCount !== alive0) aliveDip = true;
    return upEnd !== null && H.clock.t - upEnd > 0.5;
  });
  lies.push(upStart - downAt);
  if (k === 0) {
    check('knockdown starts (debug)', ok && ev.some((e) => e.t === 'knockdown' && e.e.reason === 'debug'));
    check('falls, then lies still', downAt !== null, `ground after ${(downAt - (ev.find((e) => e.t === 'knockdown').time)).toFixed(2)} s`);
    check('gets back up and hunts again', upEnd !== null && ['chase', 'scream', 'attack'].includes(z.state), `${z.state}, rise ${(upEnd - upStart).toFixed(2)} s`);
    check('getup start + end events', ev.filter((e) => e.t === 'getup').map((e) => e.e.phase).join(',') === 'start,end');
    check('no death event, alive count steady, isAlive throughout', !deathSeen && !aliveDip && z.isAlive);
    check('root stays put while down (dying -> stand_up keep the hips in place)', rootDrift < 1e-6, `${rootDrift.toFixed(3)} m`);
  }
}
check('lies still for 1.0-1.5 s (owner\'s number) every time', lies.every((t) => t >= 0.98 && t <= 1.55), lies.map((t) => t.toFixed(2)).join(' '));

// playing dead: low health -> 2-4 s
reset();
{
  const z = zombies.spawn(p.x, p.z, { type: 'shambler', aggro: true, personality: 'feigner', heading: 0 });
  step(0.3);
  z.health = z.maxHealth * 0.2;
  z.knockdown('debug', { playingDead: true });
  let downAt = null, upAt = null;
  step(10, 1 / 30, () => { if (z.state === 'down' && downAt === null) downAt = H.clock.t; if (z.state === 'getup' && upAt === null) upAt = H.clock.t; return upAt !== null; });
  check('playing dead: stays down 2-4 s', upAt - downAt >= 1.95 && upAt - downAt <= 4.05, (upAt - downAt).toFixed(2));
}

// cannot attack while down; cannot be knocked down again while down; cooldown after
reset();
{
  player.teleport(0, 120, 0);
  const z = zombies.spawn(0, 118.9, { type: 'shambler', aggro: true, personality: 'relentless', heading: Math.PI });
  step(0.2);
  z.setState('chase');
  z.knockdown('debug', { playingDead: false, lie: 1.2 });
  ev.length = 0;
  let attacked = false, second = false;
  step(3, 1 / 30, () => {
    if (ev.some((e) => e.t === 'attack' && e.z === z)) attacked = true;
    if (z.isDown && z.knockdown('debug')) second = true;
  });
  check('no attack while down (player in reach)', !attacked);
  check('no knockdown while already down', !second);
  step(4, 1 / 30, () => !z.isDown);
  check('cooldown after getting up', z.kdCooldown > 0 && !z.canKnockdown(), z.kdCooldown.toFixed(1));
}

// ---------------------------------------------------------------- 3. killed while down (each phase) never gets up
for (const when of ['knockdown', 'down', 'getup-early', 'getup-late']) {
  reset();
  p = far(15);
  const z = zombies.spawn(p.x, p.z, { type: 'shambler', aggro: true, personality: 'relentless', heading: 0 });
  step(0.3);
  z.knockdown('debug', { playingDead: false, lie: 1.2 });
  const target = when.startsWith('getup') ? 'getup' : when;
  step(8, 1 / 30, () => z.state === target && (when !== 'getup-late' || z.stateTime > 1.2) && (when !== 'knockdown' || z.stateTime > 0.4));
  const st = z.state;
  const dmg = z.takeDamage(30, { part: 'body' });
  const killedDmg = z.takeDamage(500, { part: 'body' });
  const dEv = ev.find((e) => e.t === 'death');
  check(`kill during ${when}: dies (death event, wasDown)`, st === target && z.isDead && dEv?.e.wasDown === true, `${st} -> ${z.state}, clip ${dEv?.e.clip}`);
  check(`kill during ${when}: down-damage multiplier`, Math.abs(dmg - 30 * S.knockdown.downDamageMul) < 1e-6, dmg.toFixed(1));
  let rose = false;
  step(25, 1 / 30, () => { if (z.isAlive || ev.some((e) => e.t === 'getup' && e.time > dEv.time)) rose = true; });
  check(`kill during ${when}: never stands up again`, !rose && (z.state === 'pooled' || z.state === 'sinking' || z.state === 'dead'), z.state);
  void killedDmg;
}

// truly dead zombies never revive by themselves (long run, many kills)
reset();
{
  let rose = 0;
  const dead = new Set();
  zombies.on('getup', (e) => { if (dead.has(e.zombie)) rose++; });
  zombies.on('death', (e) => dead.add(e.zombie));
  zombies.on('despawn', (e) => dead.delete(e.zombie));
  player.teleport(0, 120, 0);
  for (let i = 0; i < 20; i++) zombies.spawn(-15 + i * 1.5, 100 - (i % 3) * 4, { type: i % 5 === 0 ? 'runner' : 'shambler', aggro: true, force: true });
  step(30, 1 / 30, () => { for (const z of zombies.list) if (z.isAlive && Math.hypot(z.position.x, z.position.z - 120) < 6) z.takeDamage(rng01() < 0.5 ? 40 : 200, { part: 'body' }); });
  check('dead zombies never get up on their own', rose === 0, `${dead.size} deaths tracked`);
}
function rng01() { return Math.random(); }

// ---------------------------------------------------------------- 4. revive mechanism (unused by the game)
reset();
{
  p = far(20);
  const z = zombies.spawn(p.x, p.z, { type: 'shambler', aggro: true, heading: 0 });
  step(0.3);
  check('revive() refuses a living zombie', z.revive() === false);
  z.kill({ part: 'body', direction: new THREE.Vector3(0, 0, 1) }); // from behind -> falls forward (face down)
  step(4);
  const before = zombies.aliveCount;
  const r = zombies.reviveNear(z.position, 5, 1);
  check('reviveNear brings a corpse back', r.length === 1 && r[0] === z && z.isAlive && z.state === 'getup' && zombies.aliveCount === before + 1, `${z.state}`);
  step(4, 1 / 30, () => !z.isDown);
  check('revived zombie hunts again', ['chase', 'scream', 'attack'].includes(z.state), z.state);
}

// ---------------------------------------------------------------- 5. pooling resets everything
reset();
{
  p = far(15);
  const z = zombies.spawn(p.x, p.z, { type: 'shambler', aggro: true, heading: 0, personality: 'feigner' });
  step(0.3);
  z.knockdown('debug');
  step(1.8);
  const wasState = z.state;
  zombies.despawn(z);
  zombies.debug.setPersonality('relentless');
  const z2 = zombies.spawn(p.x, p.z, { type: 'shambler', character: z.character, intro: false });
  zombies.debug.setPersonality(null);
  check('pool reuses the instance', z2 === z, wasState);
  check('pooled reset: no knockdown state', !z2.isDown && z2.kd === null && z2.kdPending === null && z2.kdCooldown === 0 && z2.state === 'idle', z2.state);
  check('pooled reset: personality re-rolled / forced', z2.personality === 'relentless' && !z2.didScreamBeat && !z2.didCloseDrop && !z2.answered);
  check('pooled reset: model offset zero', z2.model.position.length() === 0);
  check('pooled reset: mixer actions bounded', z2.mixer._actions.length <= z2.template.clips.size, `${z2.mixer._actions.length} actions`);
}

// ---------------------------------------------------------------- 6. hitboxes follow a prone body
reset();
{
  p = far(12);
  const z = zombies.spawn(p.x, p.z, { type: 'shambler', aggro: true, heading: 0, personality: 'relentless' });
  step(0.3);
  z.knockdown('debug', { playingDead: true, lie: 6 });
  step(3, 1 / 30, () => z.state === 'down' && z.stateTime > 0.5);
  z.root.updateWorldMatrix(true, true);
  const hips = z.bones.Hips.getWorldPosition(new THREE.Vector3());
  const head = z.bones.Head.getWorldPosition(new THREE.Vector3());
  const ray = (to) => { const o = new THREE.Vector3(0, 1.7, 120); return new THREE.Raycaster(o, to.clone().sub(o).normalize(), 0, 200); };
  const hB = zombies.raycast(ray(hips)), hH = zombies.raycast(ray(head));
  check('prone: body lies on the ground ahead of the root', hips.y < 0.4 && Math.hypot(hips.x - z.position.x, hips.z - z.position.z) > 0.8, `hips y ${hips.y.toFixed(2)}, ${Math.hypot(hips.x - z.position.x, hips.z - z.position.z).toFixed(2)} m out`);
  check('prone: shot at the hips hits the body', hB?.zombie === z && (hB.part === 'body' || hB.part === 'limb'), `${hB?.part}`);
  check('prone: shot at the head hits (head is ~1.7 m from the root)', hH?.zombie === z, `${hH?.part}, head ${Math.hypot(head.x - z.position.x, head.z - z.position.z).toFixed(2)} m out`);
  // shot from above (camera looking down)
  const top = zombies.raycast(new THREE.Raycaster(new THREE.Vector3(hips.x + 0.01, 3, hips.z), new THREE.Vector3(0, -1, 0), 0, 10));
  check('prone: shot from above hits', top?.zombie === z, top?.part);
  // other zombies keep out of the body
  const w = zombies.spawn(z.position.x + Math.sin(z.heading) * 0.95, z.position.z + Math.cos(z.heading) * 0.95 + 0.05, { type: 'shambler', aggro: true, force: true, personality: 'relentless' });
  step(0.2);
  const dBody = Math.hypot(w.position.x - (z.position.x + Math.sin(z.heading) * 0.95), w.position.z - (z.position.z + Math.cos(z.heading) * 0.95));
  check('others are pushed off a lying body', dBody >= 0.8 * z.scale + w.radius - 0.05, dBody.toFixed(2));
  const zp = z.position.clone();
  step(0.5);
  check('the lying zombie itself is not shoved', zp.distanceTo(z.position) < 1e-6);
}

// ---------------------------------------------------------------- 7. chains: a scream sets off at most N nearby
reset();
{
  p = far(30);
  const src = zombies.spawn(p.x, p.z, { type: 'shambler', personality: 'relentless', heading: 0, intro: false });
  const others = [];
  for (let i = 0; i < 6; i++) others.push(zombies.spawn(p.x + (i - 3) * 2.2, p.z - 3, { type: 'shambler', personality: 'relentless', force: true, intro: false }));
  step(0.2);
  src.aggro = true;
  S.chain.chance = 1;
  src.tryScream('beat', 'run');
  const answers = ev.filter((e) => e.t === 'chain');
  check('scream chain: answered by <= chain.max nearby', answers.length >= 1 && answers.length <= S.chain.max, answers.map((a) => a.e.kind).join(','));
  check('scream chain: answerers hunt (run or scream)', answers.every((a) => a.e.target.aggro && (a.e.target.gait === 'run' || a.e.target.state === 'scream')));
  src.setState('chase');
  src.tryScream('beat', null);
  check('scream chain: global cooldown', ev.filter((e) => e.t === 'chain').length === answers.length);
  S.chain.chance = 0.75;
}

// ---------------------------------------------------------------- 8. approach beats happen at range, not in melee
reset();
{
  player.teleport(0, 120, 0);
  const beats = [];
  zombies.on('beat', (e) => beats.push({ kind: e.kind, d: e.zombie.distToPlayer() }));
  const screams = [];
  zombies.on('scream', (e) => screams.push({ reason: e.reason, d: e.zombie.distToPlayer() }));
  for (let r = 0; r < 4; r++) {
    zombies.despawnAll();
    for (let i = 0; i < 16; i++) zombies.spawn(-24 + i * 3.2, 80 - (i % 4) * 3, { type: i % 4 === 3 ? 'runner' : 'shambler', aggro: true, force: true });
    step(30, 1 / 30, () => { for (const z of zombies.list) if (z.isAlive && z.distToPlayer() < 1.6) z.kill({ part: 'head' }); });
  }
  check('scream slots: counter matches zombies screaming (no leak / double release)', zombies.stats().screaming === zombies.list.filter((z) => z.state === 'scream').length && screams.length > 0,
    `${zombies.stats().screaming} vs ${zombies.list.filter((z) => z.state === 'scream').length}`);
  const stops = beats.filter((b) => b.kind === 'pause' || b.kind === 'hesitate');
  check('approach beats fire (pauses / stumbles / feints / prowls)', ['pause', 'stumble', 'feint'].every((k) => beats.some((b) => b.kind === k)),
    Object.entries(beats.reduce((a, b) => ((a[b.kind] = (a[b.kind] ?? 0) + 1), a), {})).map(([k, v]) => `${k} ${v}`).join(', '));
  check('pauses only at range (>= beats.minDist)', stops.every((b) => b.d >= S.beats.minDist - 0.01), `min ${Math.min(...stops.map((b) => b.d)).toFixed(1)} m`);
  const stopScreams = screams.filter((s) => s.reason === 'beat');
  check('stop-and-scream at range', stopScreams.length > 0 && stopScreams.every((s) => s.d >= S.beats.minDist - 0.01), `${stopScreams.length}, min ${Math.min(...stopScreams.map((s) => s.d)).toFixed(1)} m`);
}

// ---------------------------------------------------------------- 9. close drop happens sometimes (feigners)
reset();
{
  let drops = 0, n = 0;
  zombies.on('knockdown', (e) => { if (e.reason === 'close') drops++; });
  player.teleport(0, 120, 0);
  zombies.debug.setPersonality('feigner');
  for (let r = 0; r < 6; r++) {
    zombies.despawnAll();
    for (let i = 0; i < 10; i++) { zombies.spawn(-14 + i * 3, 100, { type: 'shambler', aggro: true, force: true }); n++; }
    step(20, 1 / 30, () => { for (const z of zombies.list) if (z.isAlive && z.distToPlayer() < 1.6) z.kill({ part: 'head' }); });
  }
  zombies.debug.setPersonality(null);
  check('feigners sometimes drop by themselves when close', drops > 0 && drops < n * 0.6, `${drops}/${n} (closeDrop ${PERSONALITIES.feigner.closeDrop})`);
}

// ---------------------------------------------------------------- 10. knockdown chance from hits (by part / pellets)
reset();
{
  const rate = (hit, n = 400) => {
    let k = 0;
    for (let i = 0; i < n; i++) {
      zombies.despawnAll();
      const z = zombies.spawn(0, 100, { type: 'shambler', aggro: true, force: true, personality: 'relentless', heading: 0 });
      z.setState('chase');
      z.takeDamage(hit.dmg, hit.info);
      step(0.15);
      if (z.isDown) k++;
    }
    return k / n;
  };
  player.teleport(0, 120, 0);
  const legR = rate({ dmg: 34, info: { part: 'limb', limb: 'leg' } }), bodyR = rate({ dmg: 34, info: { part: 'body' } }), armR = rate({ dmg: 34, info: { part: 'limb', limb: 'arm' } });
  const shotR = rate({ dmg: 60, info: { part: 'body', pellets: 6 } });
  check('knockdown chance: leg > body > arm, shotgun burst highest', legR > bodyR && bodyR > armR && shotR > bodyR,
    `leg ${(legR * 100).toFixed(0)}%, body ${(bodyR * 100).toFixed(0)}%, arm ${(armR * 100).toFixed(0)}%, shotgun ${(shotR * 100).toFixed(0)}%`);
}

// ---------------------------------------------------------------- 11. stagger gap intact + attack variety + combos
reset();
{
  player.teleport(0, 120, 0);
  const starts = [];
  zombies.on('attack', (e) => { if (e.phase === 'start') starts.push({ t: H.clock.t, clip: e.clip, combo: e.combo }); });
  for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2; zombies.spawn(Math.sin(a) * 1.4, 120 + Math.cos(a) * 1.4, { type: 'shambler', aggro: true, force: true, personality: 'relentless' }); }
  step(150);
  let minGap = Infinity;
  for (let i = 1; i < starts.length; i++) minGap = Math.min(minGap, starts[i].t - starts[i - 1].t);
  check('stagger gap: no two attacks start within attackStaggerGap', minGap >= S.attackStaggerGap - 1e-6, `min gap ${minGap.toFixed(3)} s over ${starts.length} attacks`);
  const byClip = starts.reduce((a, s) => ((a[s.clip] = (a[s.clip] ?? 0) + 1), a), {});
  check('attack variety: attack / attack_2 both used, combos happen', byClip.attack && byClip.attack_2 && starts.some((s) => s.combo),
    Object.entries(byClip).map(([k, v]) => `${k} ${v}`).join(', ') + `, combos ${starts.filter((s) => s.combo).length}`);
}

// ---------------------------------------------------------------- 12. intro transition
reset();
{
  player.teleport(0, 120, 0);
  const z = zombies.spawn(0, 90, { type: 'shambler', intro: 'transition', heading: 0 });
  step(3);
  check('intro: stands like a person while the player is far', z.state === 'intro' && z.introPhase === 'hold' && z.current?.time === 0);
  check('intro: walkTo is ignored while posing', z.walkTo(0, 95) === false);
  player.teleport(0, 97, 0);
  let turned = false;
  step(4, 1 / 30, () => { if (z.introPhase === 'turn') turned = true; return z.state !== 'intro'; });
  check('intro: player comes close -> it turns, then hunts', turned && z.aggro && ['chase', 'scream'].includes(z.state), z.state);
  const z2 = zombies.spawn(10, 70, { type: 'shambler', intro: 'transition', heading: 0 });
  step(0.5);
  zombies.alert(new THREE.Vector3(0, 0, 102), 70);
  step(0.2);
  check('intro: a gunshot makes it turn too', z2.introPhase === 'turn' || z2.state !== 'intro');
  // trail-style spawns (unaware, not rising) sometimes use the intro
  let intro = 0;
  for (let i = 0; i < 500; i++) { const q = zombies.spawn(0, 40, { type: 'shambler', force: true }); if (q.state === 'intro') intro++; zombies.despawn(q); }
  check('intro: ~transitionChance of unaware trail spawns', Math.abs(intro / 500 - S.intro.transitionChance) < 0.04, `${(intro / 5).toFixed(1)}%`);
}

// ---------------------------------------------------------------- 13. death variety: agonize-then-collapse at range
reset();
{
  player.teleport(0, 120, 0);
  let ag = 0, n = 0;
  for (let i = 0; i < 300; i++) {
    zombies.despawnAll();
    const z = zombies.spawn(0, 95, { type: 'shambler', aggro: true, force: true, heading: Math.PI });
    z.setState('chase');
    z.kill({ part: 'body', direction: new THREE.Vector3(0, 0, -1) }); // from behind -> 'dying' (forward)
    n++; if (z.deathPrelude > 0) ag++;
  }
  check('agonize-then-collapse on some ranged body kills', ag > 0 && Math.abs(ag / n - S.deathVariety.agonizeChance) < 0.06, `${ag}/${n}`);
}

// ---------------------------------------------------------------- 14. skins: manifest-driven, weighted, varied
reset();
{
  zombies.reseed(2412);
  const counts = {};
  const scales = [], rates = [];
  for (let i = 0; i < 2000; i++) { const z = zombies.spawn(0, 40, { type: 'shambler', force: true }); counts[z.character] = (counts[z.character] ?? 0) + 1; scales.push(z.scale); rates.push(z.animRate); zombies.despawn(z); }
  const skins = zombies.stats().characters;
  const weight = k => S.skins.weights?.[k] ?? CHARACTERS[k]?.weight ?? S.skins.defaultWeight;
  const total = skins.reduce((sum, k) => sum + weight(k), 0);
  check('all four skins spawn in proportion to their weights',
    ['deadman', 'ch10', 'girl', 'possessed'].every(k => skins.includes(k)) &&
    skins.every(k => Math.abs((counts[k] ?? 0) / 2000 - weight(k) / total) < 0.03), JSON.stringify(counts));
  check('per-zombie scale within ±6 %, anim rate within ±7 %', Math.min(...scales) >= 0.94 && Math.max(...scales) <= 1.06 && Math.min(...rates) >= 0.93 && Math.max(...rates) <= 1.07);
}

// ---------------------------------------------------------------- 15. RNG determinism
{
  const run = () => {
    zombies.despawnAll();
    zombies.reseed(1234);
    const out = [];
    for (let i = 0; i < 30; i++) { const z = zombies.spawn(-20 + i, 60, { type: i % 3 ? 'shambler' : 'runner', force: true, aggro: true }); out.push(`${z.character}/${z.personality}/${z.scale.toFixed(4)}/${z.speed.toFixed(3)}`); }
    return out.join('|');
  };
  check('reseed(n) reproduces skins / personalities / scales / speeds', run() === run());
  zombies.reseed(null);
}

summary();

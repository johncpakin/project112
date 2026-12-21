// Campaign simulations (real src/game + live src/enemies, headless): path choice both ways, commitment / fade,
// shared-stem ambiguity, each encounter start -> clear, generator failure / restart timing (incl. interruption and the
// no-failure-early rule), blackout spawns, gun arc clamps (real camera rig), heat lockout, belt bookkeeping incl.
// fetch / load, forced dismount, death / respawn in every phase, restart() cleanup, ?skip=generator|military,
// the end state + summary hook, and the flood's live count / CPU cost.
//   node tools/game_sim/campaign_sim.mjs [fallback|contract]   (default: both)
import { boot, check, summary, THREE, ROOT } from './harness.mjs';

const which = process.argv[2] ?? 'both';
const { createCameraRig } = await import(`${ROOT}/src/player/cameraRig.js`);
const { buildDevWorld } = await import(`${ROOT}/src/game/devWorld.js`);
const { createPolyTrail } = await import(`${ROOT}/src/game/trail.js`);

const ENEMIES = process.env.ENEMIES ?? 'src';
const near = (p, q) => Math.hypot(p.x - q.x, p.z - q.z);
function killWithin(H, r = 1e9, filter = () => true) {
  let n = 0;
  for (const z of H.zombies.list) if (z.isAlive && near(z.position, H.player.position) < r && filter(z)) { z.kill({ part: 'body' }); n++; }
  return n;
}
/** Clear camp 1 fast: enter, skip waves via killing everything that appears. */
function clearCamp1(H) {
  const { game, player, zombies, step } = H;
  player.god = true;
  game.debug.enterCamp('survivor');
  step(400, 1 / 30, () => { killWithin(H); if (zombies.boss) zombies.boss.takeDamage(500, { part: 'body' }); return game.phase !== 'camp'; });
  return game.phase;
}
function walkTrail(H, trail, s0, s1, speed = 3, each) {
  let s = s0;
  return H.step(300, 1 / 30, () => {
    s = Math.min(s1, s + speed / 30);
    const p = trail.sample(s);
    H.player.position.set(p.x, 0, p.z);
    H.player.yaw = Math.atan2(-p.dirX, -p.dirZ);
    if (each?.(s)) return true;
    return s >= s1;
  });
}
const wpList = (H) => { const l = H.ctx.hud_api._wp ?? []; return l; };

function contractWorld(world, THREE_, cp) {
  // "real" world: run the dev builder to get geometry + features, then publish them through the contract fields
  const scene = new THREE_.Scene();
  const c1 = { id: 'survivor', name: 'Survivor Camp', kind: 'survivor', position: world.camp.position, radius: world.camp.radius, triggerRadius: world.camp.triggerRadius, fire: world.camp.fire, entrances: [], features: {} };
  const dev = buildDevWorld(world, { scene }, c1, world.trail);
  for (const c of dev.camps) delete c._dev;
  // give the generator route a shared 30 m stem with the military route (tests the commitment ambiguity rule)
  const [tg, tm, tc] = dev.trails;
  const stem = [tm.points[0]];
  for (let i = 1, L = 0; i < tm.points.length && L < 30; i++) { L += Math.hypot(tm.points[i].x - tm.points[i - 1].x, tm.points[i].z - tm.points[i - 1].z); stem.push(tm.points[i]); }
  const gp = [...stem];
  const last = stem[stem.length - 1];
  const gEnd = tg.points[tg.points.length - 1];
  const n = Math.ceil(Math.hypot(gEnd.x - last.x, gEnd.z - last.z));
  for (let i = 1; i <= n; i++) { const t = i / n; gp.push(new THREE_.Vector3(last.x + (gEnd.x - last.x) * t, 0, last.z + (gEnd.z - last.z) * t)); }
  const tg2 = Object.assign(createPolyTrail(gp, 3), { id: 'survivor-generator', from: 'survivor', to: 'generator' });
  world.trail.id = 'spawn-survivor'; world.trail.from = 'spawn'; world.trail.to = 'survivor';
  world.camps = [c1, ...dev.camps];
  world.trails = [world.trail, tg2, tm, tc];
  world.trailFrom = (id) => world.trails.filter((t) => t.from === id);
}

async function run(mode) {
  console.log(`\n================ ${mode.toUpperCase()} world ================`);
  const mk = async (o = {}) => {
    const H = await boot({ game: 'src', enemies: ENEMIES, seed: o.seed ?? 99, worldMod: mode === 'contract' ? contractWorld : undefined, skip: o.skip, settings: o.settings });
    // capture the multi-marker list the game sends
    const ha = H.ctx.hud_api; const prev = ha.setWaypoints;
    ha.setWaypoints = (l) => { ha._wp = (l ?? []).map((m) => ({ key: m.key, label: m.label, color: m.color, distance: m.distance })); prev(l); };
    const prev1 = ha.setWaypoint; ha.setWaypoint = (p, o2) => { ha._wp = p ? [{ key: '_', ...o2 }] : []; prev1(p, o2); };
    return H;
  };

  // ---------------------------------------------------------------- path choice A
  let H = await mk();
  let { game, player, zombies, step } = H;
  check(`[${mode}] boot: trail to camp 1`, game.phase === 'trail' && game.objective.text === 'Reach the camp');
  check(`[${mode}] graph fallback flag`, game.campaign.fallback === (mode === 'fallback'), `fallback=${game.campaign.fallback}`);
  const ph = clearCamp1(H);
  check(`[${mode}] camp 1 cleared`, ph === 'cleared' && H.events.some((e) => e.t === 'campCleared'));
  step(game.settings.campaign.nextDelay + 0.2);
  check(`[${mode}] CHOOSE YOUR PATH after the beat`, game.phase === 'choose' && game.objective.text === 'Choose a path', `${game.phase} · ${game.objective.text} | ${game.objective.sub}`);
  check(`[${mode}] choose callout`, H.hudLog.some((l) => l[0] === 'callout' && l[1] === 'Choose your path'));
  let wps = wpList(H);
  check(`[${mode}] two markers, labels + distances + distinct colours`, wps.length === 2 && wps.every((w) => w.label && Number.isFinite(w.distance)) && wps[0].color !== wps[1].color,
    wps.map((w) => `${w.label} · ${Math.round(w.distance)} m (${w.color})`).join(' / '));
  const choice = H.events.find((e) => e.t === 'pathChoice');
  check(`[${mode}] pathChoice event lists both camps`, choice && choice.e.options.length === 2, JSON.stringify(choice?.e.options));
  const optGen = game.debug.st.options.find((o) => o.camp.id === 'generator');
  const optMil = game.debug.st.options.find((o) => o.camp.id === 'military');
  // walk the military trail: not committed at 15 m, committed by ~25 m
  walkTrail(H, optMil.edge.trail, 0, 15);
  check(`[${mode}] not committed 15 m in`, game.phase === 'choose' && wpList(H).length === 2);
  walkTrail(H, optMil.edge.trail, 15, 27);
  if (mode === 'contract') {
    check(`[${mode}] shared stem (both routes overlap for 30 m): still choosing at 27 m`, game.phase === 'choose');
    walkTrail(H, optMil.edge.trail, 27, 42, 3, () => game.phase !== 'choose');
  }
  check(`[${mode}] committed to the military trail at ~25 m (past the stem in the contract world)`, game.phase === 'trail' && game.debug.st.leg?.camp.id === 'military', `phase ${game.phase}`);
  const pc = H.events.find((e) => e.t === 'pathCommit');
  check(`[${mode}] pathCommit event`, pc?.e.to === 'military', JSON.stringify(pc?.e));
  wps = wpList(H);
  check(`[${mode}] the other marker is gone (fades), one left`, wps.length === 1 && wps[0].label === 'Checkpoint Echo', wps.map((w) => w.label).join(','));
  check(`[${mode}] objective: reach the military camp (+ route flavour)`, /Reach Checkpoint Echo/.test(game.objective.text) && game.objective.sub.length > 5, game.objective.text + ' | ' + game.objective.sub);
  // route seeding: military profile (nastier): runners in the mix, budget higher
  const legSt = game.debug.st.leg.spawner.stats();
  step(6);
  const legTypes = [...game.debug.st.leg.spawner.tracked].map((z) => z.type);
  check(`[${mode}] military route seeding running ('${game.debug.st.leg.route?.kind}', budget ${game.debug.st.leg.spawner.budget(0)}-${game.debug.st.leg.spawner.budget(1)})`, legTypes.length > 0, `types ${legTypes.join(',')}`);
  // trail death -> back at camp 1, choose again
  player.god = false;
  player.takeDamage(1000, { x: player.position.x + 1, z: player.position.z });
  step(1); player.respawn(); step(0.5);
  const c1 = game.campaign.camp('survivor').position;
  check(`[${mode}] trail death -> respawn in camp 1, choice re-offered`, game.phase === 'choose' && near(player.position, c1) < 8, `phase ${game.phase}, ${near(player.position, c1).toFixed(1)} m from camp 1`);
  player.god = true;
  // walk the military trail all the way and arrive
  walkTrail(H, optMil.edge.trail, 0, optMil.edge.trail.length, 6, () => game.phase === 'camp');
  if (game.phase !== 'camp') { const c = game.campaign.camp('military').position; player.position.set(c.x, 0, c.z); step(0.2); }
  check(`[${mode}] arrived: military encounter`, game.phase === 'camp' && game.encounter?.id === 'military');
  check(`[${mode}] encounterStart + title`, H.events.some((e) => e.t === 'encounterStart' && e.e.id === 'military'));
  check(`[${mode}] live cap raised for the flood`, zombies.settings.maxAlive === game.settings.military.maxAlive, String(zombies.settings.maxAlive));

  // ---------------------------------------------------------------- military: gun
  const mil = game.debug.encounter('military');
  const mg = mil.gun;
  check(`[${mode}] gun rig present`, !!mg, mg ? `rest yaw ${mg.baseYaw.toFixed(2)} arc ${mg.clamp.yawCenter.toFixed(2)}±${mg.clamp.yawRange.toFixed(2)}` : '');
  // mount via the interaction (E at the gun)
  const gp = game.campaign.camp('military').features.gun.position;
  player.position.set(gp.x, 0, gp.z); step(0.1);
  check(`[${mode}] prompt at the gun`, game.interact.focus?.id === 'gun' && game.interact.focus.label() === 'Mount gun', game.interact.focus?.label?.());
  game.interact.debug.press(); step(0.05); game.interact.debug.release();
  check(`[${mode}] mounted: movement locked, look clamped, view override, interactions suppressed`, mg.mounted && player.movementLocked && !!player.lookClamp && game.interact.focus === null);
  // gun mechanics in isolation: pause the waves (restarted for the flood test below)
  zombies.stop(); zombies.despawnAll();
  // heat lockout: hold the trigger
  mg.debug.setTrigger(true);
  let lockedAt = -1, shotsAtLock = 0;
  const t0 = H.clock.t;
  step(10, 1 / 60, () => { if (mg.locked && lockedAt < 0) { lockedAt = H.clock.t - t0; shotsAtLock = mg.state.shots; } return lockedAt >= 0; });
  check(`[${mode}] overheat lock after sustained fire`, lockedAt > 4 && lockedAt < 8, `locked after ${lockedAt.toFixed(2)} s, ${shotsAtLock} rounds (${(shotsAtLock / lockedAt * 60).toFixed(0)} rpm)`);
  const roundsLock = mg.rounds;
  step(1.0, 1 / 60);
  check(`[${mode}] no fire while locked`, mg.rounds === roundsLock && mg.locked);
  step(1.7, 1 / 60);
  check(`[${mode}] unlocks after ~2.5 s, fires again`, !mg.locked && mg.rounds < roundsLock, `heat ${mg.heat.toFixed(2)}`);
  check(`[${mode}] overheat event`, H.events.some((e) => e.t === 'overheat'));
  // belt runs dry (keep zombies off the gunner so nothing knocks him off)
  const dmg0 = player.damageLog.length;
  if (process.env.TRACE_DISMOUNT) { const orig = mg.dismount; mg.dismount = (f) => { console.log('    dismount called', f, new Error().stack.split('\n').slice(2, 6).join(' | ')); return orig(f); }; }
  step(40, 1 / 60, () => { killWithin(H); if (!mg.mounted && !player.movementLocked) { console.log('    (knocked off during the dry-fire test — re-mounting; damage:', JSON.stringify(player.damageLog.slice(dmg0).map((d) => [d.n, d.from && +Math.hypot(d.from.x - player.position.x, d.from.z - player.position.z).toFixed(1)])), ')'); mg.mount(); } return mg.rounds === 0; });
  if (!mg.mounted) console.log('    (dismounted during the dry-fire test; damage since:', JSON.stringify(player.damageLog.slice(dmg0)), 'events:', H.events.filter((e) => e.t === 'dismount').map((e) => JSON.stringify(e.e)).join(','), ')');
  mg.debug.setTrigger(false);
  check(`[${mode}] belt runs dry (150 rounds)`, mg.rounds === 0 && mg.state.shots === 150, `shots ${mg.state.shots}`);
  // dismount, fetch, load
  mg.dismount(false); step(0.1);
  check(`[${mode}] dismount restores movement / look / holster`, !mg.mounted && !player.movementLocked && !player.lookClamp);
  const crate = mil.st.crates[0];
  check(`[${mode}] markers point at belt crates when empty`, (mil.markers() ?? []).every((m) => m.label === 'Belt') && (mil.markers() ?? []).length === mil.st.crates.length);
  player.position.set(crate.position.x, 0, crate.position.z); step(0.1);
  check(`[${mode}] crate prompt`, game.interact.focus?.id === 'crate' && game.interact.focus.label() === 'Take ammo belt');
  game.interact.debug.press(); step(0.05); game.interact.debug.release();
  check(`[${mode}] belt picked up, crate empty, carrying`, mil.st.carrying && !crate.belt && H.events.some((e) => e.t === 'beltPicked'));
  const crate2 = mil.st.crates[1];
  player.position.set(crate2.position.x, 0, crate2.position.z); step(0.1);
  check(`[${mode}] one belt at a time`, game.interact.focus?.label() === 'Hands full — load the belt first' && !game.interact.focus.enabled());
  player.position.set(gp.x, 0, gp.z); step(0.1);
  check(`[${mode}] load prompt (hold)`, game.interact.focus?.label() === 'Load belt' && game.interact.focus.hold >= 2.5);
  game.interact.debug.press(); step(1.5); game.interact.debug.release(); step(0.1);
  check(`[${mode}] releasing early cancels the load`, mil.st.carrying && mg.rounds === 0);
  game.interact.debug.press(); step(3.2); game.interact.debug.release();
  check(`[${mode}] load completes -> 150 rounds, re-mounted`, !mil.st.carrying && mg.rounds === 150 && mg.mounted && H.events.some((e) => e.t === 'beltLoaded'));
  // arc clamp through the real camera rig
  {
    const cam = new THREE.PerspectiveCamera();
    const rig = createCameraRig(cam, { emit() {} });
    rig.setLookClamp(mg.clamp);
    rig.look.yaw = mg.clamp.yawCenter;
    let maxRel = 0, minP = 9, maxP = -9;
    for (let i = 0; i < 400; i++) { rig.addLook(25, 0); maxRel = Math.max(maxRel, Math.abs(Math.atan2(Math.sin(rig.look.yaw - mg.clamp.yawCenter), Math.cos(rig.look.yaw - mg.clamp.yawCenter)))); }
    const atEdge = rig.look.yaw;
    rig.addLook(-25, 0);
    const back = rig.look.yaw;
    for (let i = 0; i < 400; i++) { rig.addLook(0, 25); minP = Math.min(minP, rig.look.pitch); }
    for (let i = 0; i < 400; i++) { rig.addLook(0, -25); maxP = Math.max(maxP, rig.look.pitch); }
    // soft stop: near the edge the same mouse motion moves less
    rig.look.yaw = mg.clamp.yawCenter; rig.look.pitch = 0;
    const y0 = rig.look.yaw; rig.addLook(-20, 0); const mid = Math.abs(rig.look.yaw - y0);
    rig.look.yaw = mg.clamp.yawCenter + mg.clamp.yawRange - 0.04; const y1 = rig.look.yaw; rig.addLook(-20, 0); const edge = Math.abs(rig.look.yaw - y1);
    check(`[${mode}] yaw never leaves yawCenter±yawRange`, maxRel <= mg.clamp.yawRange + 1e-6, `max |rel| ${maxRel.toFixed(4)} / ${mg.clamp.yawRange.toFixed(4)}`);
    check(`[${mode}] pitch limits`, minP >= mg.clamp.pitchMin - 1e-6 && maxP <= mg.clamp.pitchMax + 1e-6, `${minP.toFixed(3)}..${maxP.toFixed(3)}`);
    check(`[${mode}] soft stop damps motion near the edge`, edge < mid * 0.5, `mid ${mid.toFixed(4)} rad, edge ${edge.toFixed(4)} rad`);
    check(`[${mode}] can always turn back from the edge`, Math.abs(back - atEdge) > 1e-4);
  }
  // gun pivots follow the (clamped) look
  player.yaw = mg.clamp.yawCenter + 0.3; player.pitch = 0.05; step(0.05);
  const fdir = new THREE.Vector3(0, 0, -1).applyQuaternion(game.campaign.camp('military').features.gun.pitchPivot.getWorldQuaternion(new THREE.Quaternion()));
  const fyaw = Math.atan2(-fdir.x, -fdir.z);
  check(`[${mode}] barrel follows the look`, Math.abs(Math.atan2(Math.sin(fyaw - player.yaw), Math.cos(fyaw - player.yaw))) < 0.03 && Math.abs(Math.asin(fdir.y) - 0.05) < 0.03, `barrel yaw ${fyaw.toFixed(3)} vs look ${player.yaw.toFixed(3)}, pitch ${Math.asin(fdir.y).toFixed(3)}`);
  // forced dismount: hits from behind
  const behind = { x: player.position.x + Math.sin(player.yaw) * 1.2, z: player.position.z + Math.cos(player.yaw) * 1.2 };
  player.takeDamage(12, behind); step(0.2); player.takeDamage(14, behind); step(0.05);
  check(`[${mode}] heavy hits from behind knock you off the gun`, !mg.mounted && H.events.some((e) => e.t === 'dismount' && e.e.forced) && player.movementLocked, 'stagger keeps movement locked briefly');
  step(1);
  check(`[${mode}] stagger ends`, !player.movementLocked);
  mg.mount();
  player.takeDamage(30, { x: player.position.x - Math.sin(player.yaw) * 3, z: player.position.z - Math.cos(player.yaw) * 3 });
  step(0.1);
  check(`[${mode}] hits from the front do not`, mg.mounted);

  // ---------------------------------------------------------------- the flood
  mil.onRespawn(); mg.mount(); // waves from 1 again (same path as a death in the camp), back on the gun
  const perf = { ms: 0, frames: 0, maxAlive: 0, runners: 0, inArc: 0 };
  const A = mg.clamp;
  zombies.on('spawn', ({ zombie }) => {
    if (zombie.isBoss || zombie.isAdd) return; // see bosses.mjs
    const dx = zombie.position.x - gp.x, dz = zombie.position.z - gp.z;
    const b = Math.atan2(-dx, -dz);
    const rel = Math.abs(Math.atan2(Math.sin(b - A.yawCenter), Math.cos(b - A.yawCenter)));
    perf.total = (perf.total ?? 0) + 1;
    if (zombie.type === 'runner') perf.runners++;
    if (rel <= A.yawRange + 0.15 && Math.hypot(dx, dz) > 25) perf.inArc++;
  });
  const waveStart = {};
  zombies.on('wave', (e) => { waveStart[e.number] = H.clock.t; });
  mg.debug.setTrigger(false);
  // jump to the final wave, let the flood build without shooting (measure the cost with a full live count)
  step(120, 1 / 30, () => { if (zombies.waveNumber < 4 || zombies.wavePhase !== 'active') { killWithin(H); if (zombies.wavePhase === 'active' && zombies.waveNumber < 4) game.debug.skipWave(); } return zombies.waveNumber === 4 && zombies.wavePhase === 'active'; });
  step(60, 1 / 30, () => zombies.aliveCount >= game.settings.military.maxAlive - 2);
  let tsum = 0; const N = 150;
  for (let i = 0; i < N; i++) { const t = performance.now(); step(1 / 30); tsum += performance.now() - t; perf.maxAlive = Math.max(perf.maxAlive, zombies.aliveCount); }
  check(`[${mode}] flood reaches the raised cap`, perf.maxAlive >= game.settings.military.maxAlive - 4, `max alive ${perf.maxAlive}; sim step (zombies + game) ${(tsum / N).toFixed(2)} ms/frame in Node`);
  // mow: aim the gun at the nearest zombie inside the arc and hold the trigger (the rest is killed by "personal
  // weapons" when it gets within 6 m) — counts MG kills and hits per kill
  if (!mg.mounted) mg.mount();
  if (mg.rounds < 150) mg.loadBelt();
  const mgKills0 = mg.state.kills, mgHits = new Map();
  const offHit = zombies.on('hit', (e) => { if (mg.debug.st.trigger) mgHits.set(e.zombie, (mgHits.get(e.zombie) ?? 0) + 1); });
  const killsByGun = [];
  zombies.on('death', (e) => { if (mgHits.has(e.zombie)) killsByGun.push(mgHits.get(e.zombie)); });
  mg.debug.setTrigger(true);
  step(25, 1 / 60, () => {
    let best = null, bd = 1e9;
    const eye = new THREE.Vector3(); game.campaign.camp('military').features.gun.eye.getWorldPosition(eye);
    for (const z of zombies.list) {
      if (!z.isAlive) continue;
      const dx = z.position.x - eye.x, dz = z.position.z - eye.z, d = Math.hypot(dx, dz);
      const b = Math.atan2(-dx, -dz), rel = Math.atan2(Math.sin(b - A.yawCenter), Math.cos(b - A.yawCenter));
      if (Math.abs(rel) > A.yawRange || d < 3) continue;
      if (d < bd) { bd = d; best = { z, b, d }; }
    }
    if (best) { player.yaw = best.b; player.pitch = Math.atan2(best.z.position.y + 1.1 - eye.y, best.d); }
    killWithin(H, 6);
    if (mg.rounds < 20) mg.loadBelt();
    return false;
  });
  mg.debug.setTrigger(false);
  offHit();
  const kg = mg.state.kills - mgKills0;
  const avgHits = killsByGun.length ? killsByGun.reduce((a, b) => a + b, 0) / killsByGun.length : 0;
  check(`[${mode}] the MG mows the flood (1-3 hits per kill)`, kg >= 15 && avgHits >= 1 && avgHits <= 3, `${kg} MG kills in 25 s, ${avgHits.toFixed(2)} hits per kill, hit rate ${(mg.state.hits / mg.state.shots * 100).toFixed(0)} %`);
  step(600, 1 / 30, () => { killWithin(H); return game.phase !== 'camp'; });
  check(`[${mode}] military encounter cleared`, game.cleared.includes('military'), `${game.phase} · ${game.cleared}`);
  check(`[${mode}] the entire finale consists of runners`, perf.runners === perf.total && perf.total === 64, `${perf.runners} runners`);
  check(`[${mode}] all spawns enter from the field`, perf.inArc === perf.total, `${perf.inArc} of ${perf.total} in the forward arc beyond 25 m`);
  check(`[${mode}] cap restored after the camp`, zombies.settings.maxAlive === 24, String(zombies.settings.maxAlive));
  check(`[${mode}] not mounted / panel off after clear`, !mg.mounted && !player.movementLocked);

  // ---------------------------------------------------------------- connecting trail -> generator
  step(game.settings.campaign.nextDelay + 0.3);
  check(`[${mode}] next: trail to the remaining camp (no choice)`, game.phase === 'trail' && game.debug.st.leg?.camp.id === 'generator' && /Reach Blackwood/.test(game.objective.text), `${game.phase} ${game.objective.text}`);
  check(`[${mode}] one marker to it`, wpList(H).length === 1);
  const legT = game.debug.st.leg.trail;
  walkTrail(H, legT, 0, legT.length, 8, () => game.phase === 'camp');
  if (game.phase !== 'camp') { const c = game.campaign.camp('generator').position; player.position.set(c.x, 0, c.z); step(0.2); }
  check(`[${mode}] arrived: generator encounter`, game.phase === 'camp' && game.encounter?.id === 'generator');
  const gen = game.debug.encounter('generator');
  const G = game.campaign.camp('generator').features.generator;
  check(`[${mode}] generator OFF + dark on arrival, objective`, G.running === false && game.objective.text === 'Start the generator');
  check(`[${mode}] generator marker`, wpList(H).some((w) => w.label === 'Generator'));
  // trickle while starting
  step(10);
  check(`[${mode}] zombies trickle in while it is off`, gen.st.log.filter((l) => l.ev === 'trickle').length >= 1, `${gen.st.log.filter((l) => l.ev === 'trickle').length} trickled`);
  // In-perimeter arrivals can now reach the player during the hold. Clear the
  // approach before testing release. Damage interruption is exercised below.
  killWithin(H);
  // start: hold E 3 s (interrupt once by releasing)
  player.position.set(G.position.x + 1, 0, G.position.z); step(0.1);
  check(`[${mode}] prompt: Start generator (hold)`, game.interact.focus?.label() === 'Start generator' && game.interact.focus.hold === 3);
  game.interact.debug.press(); step(1.5);
  check(`[${mode}] progress ring advances`, game.interact.progress > 0.4 && game.interact.progress < 0.6, game.interact.progress.toFixed(2));
  game.interact.debug.release(); step(0.1);
  check(`[${mode}] interrupted by release`, G.running === false && game.interact.progress === 0);
  game.interact.debug.press(); step(3.1); game.interact.debug.release();
  check(`[${mode}] lights slam on, waves begin`, G.running === true && gen.st.state === 'waves' && H.events.some((e) => e.t === 'generator' && e.e.running && e.e.cause === 'start'));
  // run all waves, logging failures
  killWithin(H);
  const fails = [];
  let blackoutSpawnD = [], blackoutRel = [];
  let interruptedByDamage = false, restartsDone = 0;
  step(1500, 1 / 30, () => {
    // "shoot" what gets close (waves last like real ones); during blackouts let the extras arrive first
    if (!gen.st.dark) killWithin(H, 14);
    if (gen.st.dark && gen.st.darkT > 4.5) {
      // go restart it: first attempt interrupted by a hit, then completed
      player.position.set(G.position.x + 1, 0, G.position.z);
      if (!interruptedByDamage) {
        game.interact.debug.press(); step(1); player.takeDamage(12, { x: player.position.x + 1, z: player.position.z }); step(0.1);
        interruptedByDamage = gen.st.dark && gen.st.log.some((l) => l.ev === 'holdInterrupted');
        game.interact.debug.release();
      }
      killWithin(H, 14);
      game.interact.debug.press(); step(3); game.interact.debug.release();
      if (!gen.st.dark) restartsDone++;
      killWithin(H, 1e9);
    }
    return game.phase !== 'camp';
  });
  for (const l of gen.st.log) if (l.ev === 'fail' && l.cause !== 'boss') fails.push(l);
  const extras = gen.st.log.filter((l) => l.ev === 'extra');
  check(`[${mode}] generator camp cleared`, game.cleared.includes('generator'), game.phase);
  check(`[${mode}] failures happened (from wave 2)`, fails.length >= 3 && fails.every((f) => f.wave >= 2), fails.map((f) => `w${f.wave}@${f.waveT}s`).join(' '));
  check(`[${mode}] never in the first 12 s of a wave`, fails.every((f) => f.waveT >= game.settings.generator.failures.quietStart - 0.05));
  const sch = gen.st.log.filter((l) => l.ev === 'schedule');
  check(`[${mode}] per-wave counts follow the table`, sch.every((s) => { const r = game.settings.generator.failures.perWave[Math.min(s.wave, 5) - 1]; return s.times.length >= r[0] && s.times.length <= r[1]; }), sch.map((s) => `w${s.wave}:${s.times.length}`).join(' '));
  const sp = gen.st.log.filter((l) => l.ev === 'sputter' && !l.debug);
  check(`[${mode}] ~2 s sputter telegraph before each failure`, fails.every((f) => sp.some((s) => Math.abs((f.t - s.t) - game.settings.generator.failures.telegraph) < 0.1)), sp.map((s) => s.t).join(','));
  check(`[${mode}] blackout extras spawned away from the light`, extras.length >= 4 && extras.filter((e) => Math.abs(e.bearing) < Math.PI - game.settings.generator.dark.awayFromLight + 0.5).length >= extras.length * 0.8, `${extras.length} extras, bearings off 'behind': ${extras.map((e) => e.bearing).join(',')}`);
  check(`[${mode}] restart interrupted by a hit`, interruptedByDamage);
  check(`[${mode}] restarts completed by holding E`, restartsDone >= 3 && H.events.some((e) => e.t === 'generator' && e.e.cause === 'restart'), `${restartsDone}`);
  check(`[${mode}] lights stay on when cleared`, G.running === true);

  // ---------------------------------------------------------------- end state
  check(`[${mode}] all camps secured -> complete + summary hook`, game.phase === 'complete' || (step(game.settings.campaign.nextDelay + 0.3), game.phase === 'complete'));
  const done = H.events.find((e) => e.t === 'campaignComplete');
  check(`[${mode}] campaignComplete { stats, route }`, done && done.e.route.join(',') === 'survivor,military,generator' && done.e.stats.kills > 0 && done.e.stats.mgShots > 0 && Number.isFinite(done.e.stats.time), JSON.stringify(done?.e.stats ?? null).slice(0, 260));
  check(`[${mode}] objective: All camps secured`, game.objective.text === 'All camps secured');

  // ---------------------------------------------------------------- restart() cleanup
  game.restart(); step(0.5);
  check(`[${mode}] restart: trail to camp 1, nothing cleared`, game.phase === 'trail' && game.cleared.length === 0 && game.objective.text === 'Reach the camp');
  check(`[${mode}] restart: one marker (camp), no prompt focus, not mounted, unlocked, cap 24, generator dark`,
    wpList(H).length === 1 && game.interact.focus === null && !mg.mounted && !player.movementLocked && !player.lookClamp && zombies.settings.maxAlive === 24 && G.running === false,
    `wp ${wpList(H).length}, focus ${game.interact.focus?.id}`);
  check(`[${mode}] restart: no leaked view override`, !player._viewOverride);

  // ---------------------------------------------------------------- path B (generator first) + deaths in encounters
  H = await mk({ seed: 5 });
  ({ game, player, zombies, step } = H);
  clearCamp1(H); step(game.settings.campaign.nextDelay + 0.2);
  const oG = game.debug.st.options.find((o) => o.camp.id === 'generator');
  const oM = game.debug.st.options.find((o) => o.camp.id === 'military');
  if (mode === 'contract') {
    // shared stem: 28 m down the shared part -> still ambiguous
    walkTrail(H, oG.edge.trail, 0, 28);
    check(`[${mode}] shared stem: no commitment while both trails overlap`, game.phase === 'choose', `phase ${game.phase}`);
    walkTrail(H, oG.edge.trail, 28, 45);
  } else walkTrail(H, oG.edge.trail, 0, 27);
  check(`[${mode}] committed to the generator route (path B)`, game.phase === 'trail' && game.debug.st.leg.camp.id === 'generator');
  {
    const longer = oG.edge.trail.length >= oM.edge.trail.length;
    const kind = game.debug.st.leg.route?.kind;
    check(`[${mode}] the longer route is the quiet one, the shorter the nasty one`, kind === (longer ? 'quiet' : 'nasty') && (longer ? game.debug.st.leg.spawner.budget(1) < 10 : game.debug.st.leg.spawner.budget(1) >= 10),
      `gen ${oG.edge.trail.length.toFixed(0)} m vs mil ${oM.edge.trail.length.toFixed(0)} m -> generator route '${kind}'`);
  }
  walkTrail(H, oG.edge.trail, 27, oG.edge.trail.length, 8, () => game.phase === 'camp');
  if (game.phase !== 'camp') { const c = game.campaign.camp('generator').position; player.position.set(c.x, 0, c.z); step(0.2); }
  const gen2 = game.debug.encounter('generator');
  const G2 = game.campaign.camp('generator').features.generator;
  gen2.startGenerator('debug');
  step(30, 1 / 30, () => { killWithin(H); return zombies.waveNumber >= 2 && zombies.wavePhase === 'active'; });
  // death mid-encounter -> checkpoint inside, encounter restarts dark
  player.god = false; player.takeDamage(1000, { x: player.position.x + 1, z: player.position.z }); step(1); player.respawn(); step(0.3);
  const cG = game.campaign.camp('generator').position;
  check(`[${mode}] generator death -> checkpoint inside, encounter restarts dark`, game.phase === 'camp' && gen2.st.state === 'power' && G2.running === false && near(player.position, cG) < game.camp.triggerRadius && game.lives === 2,
    `${near(player.position, cG).toFixed(1)} m from the centre, state ${gen2.st.state}`);
  player.god = true;
  // debug L toggles: start, fail, restart
  gen2.startGenerator('debug'); step(8, 1 / 30, () => { killWithin(H); return zombies.wavePhase === 'active'; });
  gen2.debugToggle(); step(1);
  check(`[${mode}] L forces a failure`, gen2.st.dark && G2.running === false);
  gen2.debugToggle(); step(0.1);
  check(`[${mode}] L again restarts it`, !gen2.st.dark && G2.running === true);
  // O skips: finish the generator camp
  step(600, 1 / 30, () => { if (zombies.wavePhase !== 'active' || zombies.waveRemaining > 0 || zombies.aliveCount > 0) game.debug.skipWave(); return game.phase !== 'camp'; });
  check(`[${mode}] O skips every wave in the generator camp`, game.cleared.includes('generator'));
  step(game.settings.campaign.nextDelay + 0.3);
  check(`[${mode}] connecting trail toward the military camp`, game.phase === 'trail' && game.debug.st.leg?.camp.id === 'military');
  // military death -> belts reset, waves restart
  game.debug.goto('military', { alsoCleared: ['generator'], from: 'generator' });
  const cM = game.campaign.camp('military');
  player.position.set(cM.position.x, 0, cM.position.z); step(0.2);
  const mil2 = game.debug.encounter('military');
  const mg2 = mil2.gun;
  mg2.mount(); mg2.debug.setTrigger(true); step(4, 1 / 60); mg2.debug.setTrigger(false);
  const usedRounds = 150 - mg2.rounds;
  player.god = false; player.takeDamage(1000, { x: player.position.x + 1, z: player.position.z }); step(1);
  check(`[${mode}] death while mounted dismounts`, !mg2.mounted && !player.movementLocked);
  player.respawn(); step(0.3);
  check(`[${mode}] military death -> belts + crates reset, waves restart`, mg2.rounds === 150 && mil2.st.crates.every((c) => c.belt) && usedRounds > 20 && zombies.wavesRunning && near(player.position, cM.position) < cM.triggerRadius && game.lives === 1, `used ${usedRounds}`);
  player.god = true;
  step(600, 1 / 30, () => { if (zombies.wavePhase !== 'active' || zombies.waveRemaining > 0 || zombies.aliveCount > 0) game.debug.skipWave(); return game.phase !== 'camp'; });
  step(game.settings.campaign.nextDelay + 0.3);
  check(`[${mode}] O skips every wave in the military camp -> complete`, game.phase === 'complete', game.phase);

  // ---------------------------------------------------------------- ?skip= params
  for (const sk of ['generator', 'military']) {
    const S = await mk({ skip: sk, seed: 3 });
    const c = S.game.campaign.camp(sk);
    S.step(0.5);
    check(`[${mode}] ?skip=${sk}: just outside it, camp 1 cleared, heading there`, S.game.phase === 'trail' && S.game.cleared.join() === 'survivor' && S.game.debug.st.leg?.camp.id === sk && near(S.player.position, c.position) < 40,
      `${near(S.player.position, c.position).toFixed(1)} m out`);
    S.step(8, 1 / 30, () => { const p = S.game.debug.st.leg?.trail; if (!p) return true; S.player.position.lerp(new THREE.Vector3(c.position.x, 0, c.position.z), 0.08); return S.game.phase === 'camp'; });
    check(`[${mode}] ?skip=${sk}: walking in starts the encounter`, S.game.phase === 'camp' && S.game.encounter?.id === sk);
  }
}

if (which === 'both' || which === 'fallback') await run('fallback');
if (which === 'both' || which === 'contract') await run('contract');
summary();

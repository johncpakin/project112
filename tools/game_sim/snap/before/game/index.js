// Game flow / objective controller (docs/PLAN.md "Stage 5").
//
//   const game = await createGame(ctx)        ctx: { world, player, zombies, weapons?, camera, hud_api }
//   game.update(dt, elapsed)                  (every frame, after the other systems)
//   game.phase                                'trail' | 'camp' | 'cleared'
//   game.objective                            { text, sub }
//   game.on(type, fn) -> unsubscribe          'phase' { phase, prev }  'objective' { text, sub }
//                                             'wave' { number, total, count }  'waveCleared' { number, total, last, kills }
//                                             'campReached' { position }  'campCleared' {}  'checkpoint' { x, z, yaw }
//                                             boss (final wave): 'bossIncoming' { delay }  'bossSpawn' { zombie, name }
//                                             'bossPhase' { phase }  'bossCharge' { phase }  'bossSlam' { position, radius, hit }
//                                             'bossDeath' { position }
//   game.restart()                            back to the trail start (full reset)
//   game.settings                             live tunables (./config.js)
//   game.debug                                spawner, trail/camp, teleportNearCamp(), skipWave(), enterCamp() …
//
// Flow: 'trail' (reach the camp; ambient zombies seeded ahead along the trail) -> entering
// camp.triggerRadius -> 'camp' (5 escalating waves from the tree line) -> 'cleared' (camp secured;
// emits 'campCleared' as the hook for the next objective).
// Final wave: the boss (src/enemies/boss.js) arrives part-way through; the wave only clears once it is
// dead. Boss bar: src/ui/bossBar.js (created here). Dying during the boss wave restarts only that wave
// (settings.respawn.bossDeath = 'wave5'; 'wave1' = the normal camp rule).
// Debug keys: P teleport ~15 m before the camp, O skip to the next wave (kills the boss too),
// B jump straight to the boss (camp, final wave, boss spawns at once). URL: ?skip=camp | ?skip=boss.
import { GAME } from './config.js';
import { resolveTrailAndCamp } from './trail.js';
import { createTrailSpawner } from './trailSpawner.js';
import { createBossBar } from '../ui/bossBar.js';

function createEmitter() {
  const map = new Map();
  return {
    on(type, fn) {
      if (!map.has(type)) map.set(type, new Set());
      map.get(type).add(fn);
      return () => map.get(type)?.delete(fn);
    },
    off(type, fn) { map.get(type)?.delete(fn); },
    emit(type, payload) {
      const set = map.get(type);
      if (!set) return;
      for (const fn of [...set]) {
        try { fn(payload); } catch (e) { console.error(`[game] '${type}' listener failed`, e); }
      }
    },
  };
}

function makeSettings(over = {}) {
  return {
    ...GAME, ...over,
    trail: { ...GAME.trail, ...(over.trail ?? {}) },
    camp: { ...GAME.camp, ...(over.camp ?? {}), boss: { ...GAME.camp.boss, ...(over.camp?.boss ?? {}) } },
    respawn: { ...GAME.respawn, ...(over.respawn ?? {}) },
    waypoint: { ...GAME.waypoint, ...(over.waypoint ?? {}) },
  };
}

/**
 * @param ctx  { world, player, zombies, weapons?, camera, hud_api }
 * @param opts { settings?: partial overrides, skip?: 'camp' (default: ?skip= URL param) }
 */
export async function createGame(ctx, opts = {}) {
  const { world, player, zombies } = ctx;
  if (!world || !player || !zombies) throw new Error('[game] ctx.world, ctx.player and ctx.zombies are required');
  const hud = () => ctx.hud_api ?? player.hud;
  const settings = makeSettings(opts.settings);
  const emitter = createEmitter();
  const tc = resolveTrailAndCamp(world);
  if (tc.fallback) console.info('[game] world.trail / world.camp missing — using the DEV FALLBACK trail + camp');

  // The game owns the respawn reset (zombies' own reset would fight ours).
  const prevResetOnRespawn = zombies.settings.resetOnRespawn;
  zombies.settings.resetOnRespawn = false;

  const spawner = createTrailSpawner({ zombies, tc, player, world, settings });

  const st = {
    phase: null,
    objective: { text: '', sub: '' },
    offTrail: false,
    strayed: false,
    restarting: false,
    waveTotal: settings.camp.maxWaves,
    clearedAt: -1,
    diedOnBossWave: false,
    boss: null,          // { state: 'incoming'|'alive'|'dead', zombie, deadT } during the boss wave
    clearT: -1,          // pending "Camp secured" (s) after the boss death
  };
  const bossBar = typeof document !== 'undefined'
    ? createBossBar(ctx, { thresholds: zombies.settings.boss?.thresholds })
    : null;

  // ------------------------------------------------------------------ helpers
  const campCentre = () => tc.camp.position;
  const distToCamp = () => Math.hypot(player.position.x - campCentre().x, player.position.z - campCentre().z);
  const yawToward = (fromX, fromZ, toX, toZ) => Math.atan2(-(toX - fromX), -(toZ - fromZ)); // camera forward = (-sin, -cos)

  function setPhase(phase) {
    if (st.phase === phase) return;
    const prev = st.phase;
    st.phase = phase;
    emitter.emit('phase', { phase, prev });
  }

  function setObjective(text, sub = '') {
    if (st.objective.text === text && st.objective.sub === sub) return;
    st.objective = { text, sub };
    hud()?.setObjective?.(text, sub);
    emitter.emit('objective', { text, sub });
  }

  function checkpoint() {
    const t = tc.trail, c = campCentre();
    const p = t.sample(Math.max(0, t.length - settings.respawn.checkpointBack));
    return { x: p.x, z: p.z, yaw: yawToward(p.x, p.z, c.x, c.z) };
  }

  function giveAmmo(amount, why) {
    if (!(amount > 0) || !ctx.weapons?.addAmmo) return 0;
    const added = ctx.weapons.addAmmo(amount);
    if (added > 0) hud()?.toast?.(`+${added} reserve ammo${why ? ' · ' + why : ''}`);
    return added;
  }

  /**
   * Spawn side for the boss: across the camp from where the trail comes in, turned to the nearest
   * bearing with an open line into the camp (a gap between the tents), so it is seen walking in.
   */
  function bossAngle() {
    const B = settings.camp.boss, c = campCentre();
    if (B.side === 'random') return Math.random() * Math.PI * 2;
    const e = tc.trail.sample(tc.trail.length);
    const base = Math.atan2(c.x - e.x, c.z - e.z);
    const R = tc.camp.radius ?? 11;
    const open = (a) => {
      for (let r = 3; r <= R + 2; r += 0.5) if (zombies.isBlocked?.(c.x + Math.sin(a) * r, c.z + Math.cos(a) * r, 1.0)) return false;
      return true;
    };
    let pick = base;
    for (let k = 0; k <= 16; k++) {
      const a1 = base + k * 0.087, a2 = base - k * 0.087; // 5 deg steps out to +-80 deg
      if (open(a1)) { pick = a1; break; }
      if (open(a2)) { pick = a2; break; }
    }
    return pick + (Math.random() - 0.5) * 2 * (B.sideJitter ?? 0);
  }

  function waveOpts(extraDelay = 0, o = {}) {
    const c = settings.camp, B = c.boss;
    const anchor = { x: campCentre().x, z: campCentre().z };
    return {
      maxWaves: c.maxWaves, waves: c.waves,
      anchor,
      ringMin: c.ringMin, ringMax: c.ringMax, ringByType: c.ringByType, sectors: c.sectors,
      firstDelay: (o.firstDelay ?? c.firstDelay) + extraDelay, breather: c.breather, maxAlive: c.maxAlive,
      quiet: true,
      startWave: o.startWave ?? 1,
      boss: B?.wave ? {
        wave: B.wave, triggerKillFrac: B.triggerKillFrac, triggerTime: B.triggerTime, incomingDelay: B.incomingDelay,
        anchor, angle: bossAngle(),
        ringMin: o.bossNow ? B.debugRing[0] : B.ringMin, ringMax: o.bossNow ? B.debugRing[1] : B.ringMax,
        now: !!o.bossNow,
      } : null,
    };
  }
  const bossWave = () => settings.camp.boss?.wave || null;

  // ------------------------------------------------------------------ phases
  function enterTrail() {
    st.offTrail = false;
    st.strayed = false;
    spawner.clear();
    player.setRespawnPoint?.(null);
    hud()?.callout?.(null);
    setPhase('trail');
    setObjective('Reach the camp');
    spawner.preseed();
    spawner.start();
  }

  function enterCamp(o = {}) {
    if (st.phase === 'camp' || st.phase === 'cleared') return;
    st.boss = null; st.clearT = -1;
    spawner.stop();
    // leftover trail zombies: the near ones join the fight, the rest are dropped
    const c = campCentre();
    for (const zb of [...spawner.tracked]) {
      if (!zb.isAlive) continue;
      if (Math.hypot(zb.position.x - c.x, zb.position.z - c.z) < settings.camp.leftoverRadius) zb.becomeAggro?.(false);
      else zombies.despawn?.(zb);
    }
    spawner.clear();
    st.strayed = false;
    setPhase('camp');
    emitter.emit('campReached', { position: c.clone?.() ?? { ...c } });
    if (settings.respawn.campDeath === 'checkpoint') {
      const cp = checkpoint();
      player.setRespawnPoint?.(cp);
      emitter.emit('checkpoint', cp);
    }
    const first = o.startWave ?? 1;
    if (first > 1) hud()?.callout?.('Defend the camp', first >= settings.camp.maxWaves ? 'Final wave' : `Wave ${first} of ${settings.camp.maxWaves}`, 3000);
    else hud()?.callout?.('Defend the camp', `Hold out for ${settings.camp.maxWaves} waves`, 4200);
    setObjective('Defend the camp', `Wave ${first} of ${settings.camp.maxWaves} incoming`);
    zombies.startWaves(waveOpts(0, o));
  }

  function enterCleared() {
    setPhase('cleared');
    hud()?.callout?.('Camp secured', 'The forest goes quiet… for now', 5500);
    setObjective('Camp secured');
    hud()?.setWaypoint?.(null);
    giveAmmo(settings.camp.ammoOnClear, 'camp secured');
    emitter.emit('campCleared', {});
  }

  // ------------------------------------------------------------------ zombie / player events
  const unsub = [];
  unsub.push(zombies.on('wave', (e) => {
    if (st.phase !== 'camp') return;
    st.waveTotal = Number.isFinite(e.total) ? e.total : settings.camp.maxWaves;
    const final = e.number >= st.waveTotal;
    hud()?.callout?.(`Wave ${e.number} of ${st.waveTotal}`, final ? 'Final wave' : '', 3000);
    emitter.emit('wave', { number: e.number, total: st.waveTotal, count: e.count });
  }));
  unsub.push(zombies.on('waveCleared', (e) => {
    if (st.phase !== 'camp') return;
    emitter.emit('waveCleared', { number: e.number, total: e.total, last: !!e.last, kills: e.kills });
    if (!e.last) {
      hud()?.callout?.(`Wave ${e.number} cleared`, `Next wave in ${Math.round(settings.camp.breather)} s`, 2800);
      giveAmmo(settings.camp.ammoPerBreak, 'resupply');
    }
  }));
  unsub.push(zombies.on('wavesComplete', () => {
    if (st.phase !== 'camp') return;
    // let the boss death breathe before "Camp secured"
    const B = settings.camp.boss;
    if (st.boss?.state === 'dead' && st.boss.deadT < (B?.clearedDelay ?? 0)) st.clearT = B.clearedDelay - st.boss.deadT;
    else enterCleared();
  }));

  // ---- boss
  const reemit = (type, map = (e) => e) => unsub.push(zombies.on(type, (e) => { if (st.phase === 'camp') emitter.emit(type, map(e)); }));
  unsub.push(zombies.on('bossIncoming', (e) => {
    if (st.phase !== 'camp') return;
    st.boss = { state: 'incoming', zombie: null, deadT: 0 };
    hud()?.callout?.('Something big is coming', '', Math.max(3000, (e.delay ?? 4) * 1000));
    emitter.emit('bossIncoming', { delay: e.delay });
  }));
  unsub.push(zombies.on('bossSpawn', (e) => {
    const B = settings.camp.boss;
    if (st.phase === 'camp' && zombies.director?.boss) { // the scheduled boss (not a debug spawn)
      st.boss = { state: 'alive', zombie: e.zombie, deadT: 0 };
      if (B.restockAmmo && ctx.ammoBoxes?.restock) { ctx.ammoBoxes.restock(); hud()?.toast?.('Ammo boxes restocked'); }
      hud()?.callout?.(B.name, 'Kill the monster', 3400);
    }
    bossBar?.show(B.name);
    bossBar?.setHealth(e.zombie.health / e.zombie.maxHealth, false);
    emitter.emit('bossSpawn', { zombie: e.zombie, name: B.name });
  }));
  unsub.push(zombies.on('hit', (e) => {
    if (e.zombie?.isBoss) bossBar?.setHealth(e.zombie.health / e.zombie.maxHealth, true);
  }));
  unsub.push(zombies.on('bossPhase', (e) => {
    bossBar?.setPhase(e.phase);
    if (e.phase >= 3) hud()?.toast?.('It is enraged', 3000);
    emitter.emit('bossPhase', { phase: e.phase });
  }));
  reemit('bossCharge', (e) => ({ phase: e.phase, result: e.result }));
  reemit('bossSlam', (e) => ({ position: e.position, radius: e.radius, hit: e.hit }));
  unsub.push(zombies.on('bossDeath', (e) => {
    bossBar?.defeat();
    if (st.phase === 'camp' && st.boss) {
      st.boss = { state: 'dead', zombie: e.zombie, deadT: 0 };
      hud()?.callout?.('The monster is dead', 'The rest of them collapse', 3200);
    }
    emitter.emit('bossDeath', { position: e.position });
  }));
  unsub.push(zombies.on('reset', () => { bossBar?.hide(true); st.boss = null; st.clearT = -1; }));
  unsub.push(player.on('death', () => {
    st.diedOnBossWave = st.phase === 'camp' && !!bossWave() && zombies.waveNumber === bossWave() && zombies.wavePhase === 'active';
  }));

  unsub.push(player.on('respawn', () => {
    if (zombies.resetAll) zombies.resetAll(); else { zombies.despawnAll(); zombies.stop(); }
    spawner.clear();
    const toStart = st.restarting || st.phase === 'trail' || st.phase === null ||
      (st.phase === 'camp' && settings.respawn.campDeath !== 'checkpoint');
    if (toStart) {
      enterTrail();
    } else if (st.phase === 'camp') {
      st.strayed = false;
      st.boss = null; st.clearT = -1;
      if (st.diedOnBossWave && settings.respawn.bossDeath !== 'wave1') {
        // died during the boss wave: only that wave restarts (its regulars + a fresh boss)
        const n = bossWave();
        hud()?.callout?.('Defend the camp', `Final wave restarts`, 4200);
        setObjective('Defend the camp', `Wave ${n} of ${settings.camp.maxWaves} incoming`);
        zombies.startWaves(waveOpts(4, { startWave: n }));
      } else {
        // respawned at the checkpoint just outside the camp: waves restart from 1
        hud()?.callout?.('Defend the camp', `Waves restart · ${settings.camp.maxWaves} to go`, 4200);
        setObjective('Defend the camp', `Wave 1 of ${settings.camp.maxWaves} incoming`);
        zombies.startWaves(waveOpts(4)); // a few extra seconds to walk back in
      }
    }
    st.diedOnBossWave = false;
    // 'cleared': stays cleared, player is back at the checkpoint
  }));

  // ------------------------------------------------------------------ waypoint + objective per frame
  const _wp = { x: 0, y: 0, z: 0 };
  function updateWaypoint() {
    const h = hud();
    if (!h?.setWaypoint) return;
    const W = settings.waypoint;
    const t = tc.trail, c = tc.camp;
    const px = player.position.x, pz = player.position.z;
    if (player.isDead) { h.setWaypoint(null); return; }

    if (st.phase === 'trail') {
      const cl = t.closest(px, pz);
      const direct = Math.hypot(c.position.x - px, c.position.z - pz);
      if (!st.offTrail && cl.dist > W.offTrail && direct > c.radius + 8) st.offTrail = true;
      else if (st.offTrail && (cl.dist < W.backOnTrail || direct <= c.radius + 8)) st.offTrail = false;
      if (st.offTrail) {
        const p = t.sample(Math.min(t.length, cl.s + W.trailLead));
        _wp.x = p.x; _wp.y = p.y + 1.2; _wp.z = p.z;
        h.setWaypoint(_wp, { label: 'Back to the trail', color: W.strayColor, distance: Math.hypot(p.x - px, p.z - pz), hideWithin: 0 });
        return;
      }
      let dist = direct;
      if (W.distance === 'trail' && cl.s < t.length - 0.5) {
        const end = t.sample(t.length);
        dist = Math.max(direct, (t.length - cl.s) + Math.hypot(c.position.x - end.x, c.position.z - end.z));
      }
      _wp.x = c.position.x; _wp.y = c.position.y + W.height; _wp.z = c.position.z;
      h.setWaypoint(_wp, { label: 'Camp', color: W.color, distance: dist, hideWithin: c.radius });
      return;
    }
    if (st.phase === 'camp' && st.strayed) {
      _wp.x = c.position.x; _wp.y = c.position.y + W.height; _wp.z = c.position.z;
      h.setWaypoint(_wp, { label: 'Return to camp', color: W.strayColor, hideWithin: c.radius });
      return;
    }
    h.setWaypoint(null);
  }

  function updateCampObjective() {
    const total = st.waveTotal;
    const n = zombies.waveNumber;
    const ph = zombies.wavePhase;
    if (st.strayed) { setObjective('Return to the camp', n > 0 ? `Wave ${n} of ${total}` : ''); return; }
    const b = st.boss;
    if (b && (b.state === 'incoming' || b.state === 'alive' || (b.state === 'dead' && ph === 'active'))) {
      const others = zombies.waveRemaining + zombies.aliveCount - (zombies.boss ? 1 : 0);
      const sub = `Wave ${n} of ${total}${others > 0 ? ` · ${others} other${others === 1 ? '' : 's'}` : ''}`;
      setObjective(b.state === 'dead' ? 'The monster is dead' : 'Kill the monster', sub);
      return;
    }
    if (ph === 'countdown') setObjective('Defend the camp', `Wave ${n + 1} of ${total} in ${Math.ceil(zombies.waveTimer)} s`);
    else if (ph === 'breather') setObjective('Defend the camp', `Wave ${n + 1} of ${total} in ${Math.ceil(zombies.waveTimer)} s`);
    else if (ph === 'active') setObjective('Defend the camp', `Wave ${n} of ${total} — ${zombies.waveRemaining + zombies.aliveCount} remaining`);
  }

  // ------------------------------------------------------------------ frame
  function update(dt /* , elapsed */) {
    if (settings.pauseWhenUnlocked && !player.enabled && !player.isDead) { updateWaypoint(); return; }
    bossBar?.update(dt);
    if (st.boss?.state === 'dead') st.boss.deadT += dt;
    if (st.clearT >= 0) {
      st.clearT -= dt;
      if (st.clearT < 0 && st.phase === 'camp') enterCleared();
    }
    if (st.phase === 'trail') {
      spawner.update(dt);
      if (!player.isDead && distToCamp() < tc.camp.triggerRadius) enterCamp();
    } else if (st.phase === 'camp') {
      const d = distToCamp();
      if (!st.strayed && d > settings.camp.strayDist) {
        st.strayed = true;
        hud()?.toast?.('Return to the camp');
      } else if (st.strayed && d < settings.camp.strayDist - 5) st.strayed = false;
      if (!player.isDead) updateCampObjective();
    }
    updateWaypoint();
  }

  // ------------------------------------------------------------------ debug
  function teleportNearCamp(back = settings.skipCampOffset) {
    const t = tc.trail, c = campCentre();
    const p = t.sample(Math.max(0, t.length - back));
    player.teleport?.(p.x, p.z, yawToward(p.x, p.z, c.x, c.z));
  }
  function skipWave() {
    if (st.phase !== 'camp') return false;
    return zombies.skipWave?.() ?? false;
  }
  /** Debug: camp phase at the boss wave, boss spawns at once (B key / ?skip=boss). */
  function jumpToBoss() {
    const n = bossWave() ?? settings.camp.maxWaves;
    zombies.resetAll?.();
    spawner.stop();
    spawner.clear();
    st.boss = null; st.clearT = -1;
    if (st.phase !== 'camp') {
      const c = campCentre(), e = tc.trail.sample(tc.trail.length);
      const l = Math.hypot(e.x - c.x, e.z - c.z) || 1;
      const k = settings.bossSkipSpot ?? 4;
      const x = c.x + ((e.x - c.x) / l) * k, z = c.z + ((e.z - c.z) / l) * k;
      if (!player.isDead) player.teleport?.(x, z, yawToward(x, z, c.x, c.z));
      st.phase = st.phase === 'cleared' ? 'trail' : st.phase; // enterCamp refuses from 'cleared'
      enterCamp({ startWave: n, bossNow: true, firstDelay: 1.5 });
    } else {
      setObjective('Defend the camp', `Wave ${n} of ${settings.camp.maxWaves} incoming`);
      zombies.startWaves(waveOpts(0, { startWave: n, bossNow: true, firstDelay: 1.5 }));
    }
    return true;
  }
  function onKey(e) {
    if (!settings.debugKeys || e.repeat || e.ctrlKey || e.metaKey) return;
    const tag = e.target?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    if (e.code === 'KeyP') { teleportNearCamp(); hud()?.toast?.('Debug · near the camp'); }
    else if (e.code === 'KeyO') { if (skipWave()) hud()?.toast?.('Debug · next wave'); }
    else if (e.code === 'KeyB') { if (jumpToBoss()) hud()?.toast?.('Debug · boss'); }
  }
  if (typeof window !== 'undefined') window.addEventListener('keydown', onKey);

  function restart() {
    st.restarting = true;
    try {
      player.setRespawnPoint?.(null);
      player.respawn();
      if (st.phase !== 'trail') { zombies.resetAll?.(); enterTrail(); } // safety: respawn listener didn't run
    } finally { st.restarting = false; }
  }

  // ------------------------------------------------------------------ init
  zombies.despawnAll();
  enterTrail();
  const skip = opts.skip ?? (typeof location !== 'undefined' ? new URLSearchParams(location.search).get('skip') : null);
  if (skip === 'camp') teleportNearCamp();
  else if (skip === 'boss') jumpToBoss();

  return {
    get phase() { return st.phase; },
    get objective() { return { ...st.objective }; },
    get trail() { return tc.trail; },
    get camp() { return tc.camp; },
    update,
    on: emitter.on,
    off: emitter.off,
    restart,
    settings,
    debug: {
      st, spawner, tc,
      get usingFallback() { return tc.fallback; },
      teleportNearCamp, skipWave, enterCamp, enterCleared, checkpoint, jumpToBoss, bossBar,
      stats: () => ({ phase: st.phase, ...spawner.stats(), wave: zombies.waveNumber, wavePhase: zombies.wavePhase, alive: zombies.aliveCount }),
    },
    dispose() {
      for (const u of unsub) u?.();
      spawner.dispose();
      bossBar?.dispose();
      zombies.settings.resetOnRespawn = prevResetOnRespawn;
      if (typeof window !== 'undefined') window.removeEventListener('keydown', onKey);
      hud()?.setWaypoint?.(null);
      hud()?.setObjective?.(null);
    },
  };
}

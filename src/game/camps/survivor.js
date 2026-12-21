// Camp 1 encounter ("Survivor Camp"): 5 escalating waves from the tree line, the boss on wave 5.
// Moved verbatim from the original src/game/index.js (behaviour unchanged — tools/game_sim/camp1_compare.mjs
// replays a seeded playthrough against the pre-refactor code and requires an identical event trace).
// Tunables: GAME.camp + GAME.respawn in ../config.js. Boss bar: src/ui/bossBar.js (created here).
//
// Encounter interface (all encounters, see ../index.js):
//   start(o)  tick(dt)  update(dt)  onDeath()  onRespawn()  skipWave()  stop()  objective()  dispose()
import { createBossBar } from '../../ui/bossBar.js';

export function createSurvivorEncounter(svc) {
  const { zombies, player, ctx, settings } = svc;
  const hud = svc.hud;
  const C = () => settings.camp;
  const st = {
    waveTotal: settings.camp.maxWaves,
    diedOnBossWave: false,
    boss: null,          // { state: 'incoming'|'alive'|'dead', zombie, deadT } during the boss wave
    clearT: -1,          // pending "Camp secured" (s) after the boss death
  };
  const bossBar = typeof document !== 'undefined'
    ? createBossBar(ctx, { thresholds: zombies.settings.boss?.thresholds })
    : null;

  const campCentre = () => svc.camp().position;
  const active = () => svc.isActive(enc);
  const bossWave = () => settings.camp.boss?.wave || null;

  /**
   * Spawn side for the boss: across the camp from where the trail comes in, turned to the nearest
   * bearing with an open line into the camp (a gap between the tents), so it is seen walking in.
   */
  function bossAngle() {
    const B = settings.camp.boss, c = campCentre();
    if (B.side === 'random') return Math.random() * Math.PI * 2;
    const t = svc.trail();
    const e = t.sample(t.length);
    const base = Math.atan2(c.x - e.x, c.z - e.z);
    const R = svc.camp().radius ?? 11;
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
    const c = C(), B = c.boss;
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

  // ------------------------------------------------------------------ zombie events
  const unsub = [];
  unsub.push(zombies.on('wave', (e) => {
    if (!active()) return;
    st.waveTotal = Number.isFinite(e.total) ? e.total : settings.camp.maxWaves;
    const final = e.number >= st.waveTotal;
    hud()?.callout?.(`Wave ${e.number} of ${st.waveTotal}`, final ? 'Final wave' : '', 3000);
    svc.emit('wave', { number: e.number, total: st.waveTotal, count: e.count });
  }));
  unsub.push(zombies.on('waveCleared', (e) => {
    if (!active()) return;
    svc.emit('waveCleared', { number: e.number, total: e.total, last: !!e.last, kills: e.kills });
    if (!e.last) {
      hud()?.callout?.(`Wave ${e.number} cleared`, `Next wave in ${Math.round(settings.camp.breather)} s`, 2800);
      svc.giveAmmo(settings.camp.ammoPerBreak, 'resupply');
    }
  }));
  unsub.push(zombies.on('wavesComplete', () => {
    if (!active()) return;
    // let the boss death breathe before "Camp secured"
    const B = settings.camp.boss;
    if (st.boss?.state === 'dead' && st.boss.deadT < (B?.clearedDelay ?? 0)) st.clearT = B.clearedDelay - st.boss.deadT;
    else svc.cleared();
  }));

  // ---- boss
  const reemit = (type, map = (e) => e) => unsub.push(zombies.on(type, (e) => { if (active()) svc.emit(type, map(e)); }));
  unsub.push(zombies.on('bossIncoming', (e) => {
    if (!active()) return;
    st.boss = { state: 'incoming', zombie: null, deadT: 0 };
    svc.emit('bossIncoming', { delay: e.delay });
  }));
  unsub.push(zombies.on('bossSpawn', (e) => {
    const B = settings.camp.boss;
    if (active() && zombies.director?.boss) { // the scheduled boss (not a debug spawn)
      st.boss = { state: 'alive', zombie: e.zombie, deadT: 0 };
      if (B.restockAmmo && ctx.ammoBoxes?.restock) { ctx.ammoBoxes.restock(); hud()?.toast?.('Ammo boxes restocked'); }
      hud()?.callout?.(e.name, e.hint, 3400);
    }
    if (ctx.multiplayer?.guest) hud()?.callout?.(e.name, e.hint, 5200);
    bossBar?.show(e.name);
    bossBar?.setHealth(e.zombie.health / e.zombie.maxHealth, false);
    svc.emit('bossSpawn', { zombie: e.zombie, name: e.name });
  }));
  unsub.push(zombies.on('hit', (e) => {
    if (e.zombie?.isBoss) bossBar?.setHealth(e.zombie.health / e.zombie.maxHealth, true);
  }));
  unsub.push(zombies.on('bossPhase', (e) => {
    bossBar?.setPhase(e.phase);
    if (e.phase >= 3) hud()?.toast?.('It is enraged', 3000);
    svc.emit('bossPhase', { phase: e.phase });
  }));
  reemit('bossCharge', (e) => ({ phase: e.phase, result: e.result }));
  reemit('bossSlam', (e) => ({ position: e.position, radius: e.radius, hit: e.hit }));
  unsub.push(zombies.on('bossDeath', (e) => {
    bossBar?.defeat();
    if (active() && st.boss) {
      st.boss = { state: 'dead', zombie: e.zombie, deadT: 0 };
      hud()?.callout?.('The monster is dead', 'The rest of them collapse', 3200);
    }
    svc.emit('bossDeath', { position: e.position });
  }));
  unsub.push(zombies.on('reset', () => { bossBar?.hide(true); st.boss = null; st.clearT = -1; }));

  // ------------------------------------------------------------------ objective line
  function updateObjective() {
    const total = st.waveTotal;
    const n = zombies.waveNumber;
    const ph = zombies.wavePhase;
    if (svc.strayed()) { svc.setObjective('Return to the camp', n > 0 ? `Wave ${n} of ${total}` : ''); return; }
    const b = st.boss;
    if (b && (b.state === 'incoming' || b.state === 'alive' || (b.state === 'dead' && ph === 'active'))) {
      const others = zombies.waveRemaining + zombies.aliveCount - (zombies.boss ? 1 : 0);
      const sub = `Wave ${n} of ${total}${others > 0 ? ` · ${others} other${others === 1 ? '' : 's'}` : ''}`;
      svc.setObjective(b.state === 'dead' ? 'The monster is dead' : 'Kill the monster', sub);
      return;
    }
    if (ph === 'countdown') svc.setObjective('Defend the camp', `Wave ${n + 1} of ${total} in ${Math.ceil(zombies.waveTimer)} s`);
    else if (ph === 'breather') svc.setObjective('Defend the camp', `Wave ${n + 1} of ${total} in ${Math.ceil(zombies.waveTimer)} s`);
    else if (ph === 'active') svc.setObjective('Defend the camp', `Wave ${n} of ${total} — ${zombies.waveRemaining + zombies.aliveCount} remaining`);
  }

  // ------------------------------------------------------------------ lifecycle
  const enc = {
    id: 'survivor',
    bossBar,
    get st() { return st; },
    /** After 'campReached' + checkpoint: callout, objective, waves (o: { startWave, bossNow, firstDelay }). */
    start(o = {}) {
      st.boss = null; st.clearT = -1;
      const first = o.startWave ?? 1;
      if (first > 1) hud()?.callout?.('Defend the camp', first >= settings.camp.maxWaves ? 'Final wave' : `Wave ${first} of ${settings.camp.maxWaves}`, 3000);
      else hud()?.callout?.('Defend the camp', `Hold out for ${settings.camp.maxWaves} waves`, 4200);
      svc.setObjective('Defend the camp', `Wave ${first} of ${settings.camp.maxWaves} incoming`);
      zombies.startWaves(waveOpts(0, o));
    },
    /** Every frame, any phase (bar animation + the delayed "Camp secured" after the boss death). */
    tick(dt) {
      if (zombies.boss) bossBar?.setNote(zombies.boss.note);
      bossBar?.update(dt);
      if (st.boss?.state === 'dead') st.boss.deadT += dt;
      if (st.clearT >= 0) {
        st.clearT -= dt;
        if (st.clearT < 0 && active()) svc.cleared();
      }
    },
    update() { if (!player.isDead || ctx.multiplayer?.active) updateObjective(); },
    onDeath() {
      st.diedOnBossWave = active() && !!bossWave() && zombies.waveNumber === bossWave() && zombies.wavePhase === 'active';
    },
    onRespawn() {
      st.boss = null; st.clearT = -1;
      if (st.diedOnBossWave && settings.respawn.bossDeath !== 'wave1') {
        // died during the boss wave: only that wave restarts (its regulars + a fresh boss)
        const n = bossWave();
        hud()?.callout?.('Defend the camp', `Final wave restarts`, 4200);
        svc.setObjective('Defend the camp', `Wave ${n} of ${settings.camp.maxWaves} incoming`);
        zombies.startWaves(waveOpts(4, { startWave: n }));
      } else {
        // respawned inside the camp: waves restart from 1
        hud()?.callout?.('Defend the camp', `Waves restart · ${settings.camp.maxWaves} to go`, 4200);
        svc.setObjective('Defend the camp', `Wave 1 of ${settings.camp.maxWaves} incoming`);
        zombies.startWaves(waveOpts(4)); // a few extra seconds to walk back in
      }
      st.diedOnBossWave = false;
    },
    clearFlags() { st.diedOnBossWave = false; },
    skipWave() { return zombies.skipWave?.() ?? false; },
    /** Debug (B / ?skip=boss) while already in this camp: straight to the boss wave, boss at once. */
    restartAtBoss() {
      const n = bossWave() ?? settings.camp.maxWaves;
      svc.setObjective('Defend the camp', `Wave ${n} of ${settings.camp.maxWaves} incoming`);
      zombies.startWaves(waveOpts(0, { startWave: n, bossNow: true, firstDelay: 1.5 }));
    },
    resetBoss() { st.boss = null; st.clearT = -1; },
    stop() { st.boss = null; st.clearT = -1; st.diedOnBossWave = false; },
    hideUi() { bossBar?.hide(true); },
    markers() { return null; },
    dispose() { for (const u of unsub) u?.(); bossBar?.dispose(); },
  };
  return enc;
}

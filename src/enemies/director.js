// Wave director: escalating waves with a breather in between, trickling zombies in while
// respecting a live cap.
//
// Two modes:
//  - legacy / endless (start() with no options, debug key N): waves forever, spawned out of sight
//    around the player, composition from settings.waves.mix(wave).
//  - scripted (start({ maxWaves, anchor, waves, ... }), used by src/game for the camp defence):
//    a fixed number of waves with an explicit per-wave composition table, spawned from the tree line
//    on a ring around `anchor` from several directions, all converging on the player.
//
// start(opts):
//   maxWaves     number of waves (default Infinity)
//   waves        [{ count: { shambler, crawler, runner }, interval: [a, b], hpScale, speedScale }] per wave
//                (wave n uses waves[min(n, len) - 1]); omit for the legacy formula
//   anchor       { x, z } ring centre (default: around the player, out of sight)
//   ringMin/ringMax  ring radii around the anchor (m)        sectors   spawn directions per wave
//   spawnInSector(angle, opts)  optional encounter placement, retry in bounds on failure
//   firstDelay / breather   s before wave 1 / between waves   maxAlive  live cap during the waves
//   quiet        true = no HUD messages from the director (the caller does its own callouts)
//   startWave    first wave number (default 1; e.g. restart straight at the boss wave)
//   boss         { wave, triggerKillFrac, triggerTime, incomingDelay, now?, anchor?, angle?, ringMin?, ringMax? }
//                on that wave the boss is scheduled: after triggerKillFrac of the wave's regulars are dead
//                (or triggerTime s, whichever first) -> 'bossIncoming' -> incomingDelay s -> sys.spawnBoss().
//                `now` = skip the wait (debug). The wave only clears once the boss is dead too; when the boss
//                dies the rest of the wave collapses (settings.boss.death.collapseDelay later).
//
// Events (through the zombie system): 'wave' { number, count, total }, 'waveCleared' { number, kills,
// total, last }, 'wavesComplete' { number }, 'wavesStopped' { number }, 'bossIncoming' { wave, delay }.

import { rng } from './rng.js';

const lerp = (a, b, t) => a + (b - a) * t;
const randIn = (r) => (Array.isArray(r) ? r[0] + rng() * (r[1] - r[0]) : r);

function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = (rng() * (i + 1)) | 0;
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function createDirector(sys) {
  const st = {
    running: false,
    phase: 'idle',      // 'idle' | 'countdown' | 'active' | 'breather' | 'complete'
    wave: 0,
    timer: 0,
    toSpawn: 0,
    spawnedThisWave: 0,
    killsThisWave: 0,
    spawnTimer: 0,
    queue: null,        // scripted mode: types still to spawn this wave (popped from the end)
    sectorBase: 0,
    sectorIdx: 0,
    fails: 0,
    cfg: {},
    waveT: 0,           // s since the current wave began
    regulars: 0,        // scripted regular count of the current wave
    boss: null,         // boss wave only: { state: 'waiting'|'incoming'|'alive'|'dead', t, zombie, collapseT }
  };

  const W = () => sys.settings.waves;
  const msg = (text, ms) => { if (!st.cfg.quiet) sys.hud?.setMessage?.(text, ms); };
  const waveDef = (n) => {
    const t = st.cfg.waves;
    return t?.length ? t[Math.min(n, t.length) - 1] : null;
  };
  const maxAlive = () => st.cfg.maxAlive ?? sys.settings.maxAlive;

  function pickType(wave) {
    const mix = W().mix(wave);
    let total = 0;
    for (const k in mix) total += Math.max(0, mix[k]);
    let r = rng() * total;
    for (const k in mix) { r -= Math.max(0, mix[k]); if (r <= 0) return k; }
    return 'shambler';
  }

  function beginWave() {
    st.wave++;
    const w = W();
    const def = waveDef(st.wave);
    if (def) {
      // spawn order: slow ones shuffled, runners slotted into the back ~65 % so each wave builds up
      const q = [];
      for (const k in def.count) if (k !== 'runner') for (let i = 0; i < (def.count[k] | 0); i++) q.push(k);
      shuffle(q);
      for (let i = 0; i < (def.count.runner | 0); i++) {
        const lo = Math.floor(q.length * 0.35);
        q.splice(lo + Math.floor(rng() * (q.length - lo + 1)), 0, 'runner');
      }
      st.queue = q.reverse(); // pop() from the end = first to spawn
      st.toSpawn = q.length;
    } else {
      st.queue = null;
      st.toSpawn = Math.min(w.maxCount, w.baseCount + w.perWave * (st.wave - 1));
    }
    st.spawnedThisWave = 0;
    st.killsThisWave = 0;
    st.spawnTimer = 0.5;
    st.sectorBase = rng() * Math.PI * 2;
    st.sectorIdx = 0;
    st.fails = 0;
    st.phase = 'active';
    st.waveT = 0;
    st.regulars = st.toSpawn;
    st.boss = null;
    const B = st.cfg.boss;
    if (B && st.wave === B.wave) {
      st.boss = { state: 'waiting', t: 0, zombie: null, collapseT: -1, tries: 0 };
      sys.prepareBoss?.(B.kind); // re-check the boss asset (it may have landed since boot)
    }
    const total = st.cfg.maxWaves ?? Infinity;
    msg(Number.isFinite(total) ? `Wave ${st.wave} of ${total}` : `Wave ${st.wave}`, 3000);
    sys.emit('wave', { number: st.wave, count: st.toSpawn, total });
  }

  function start(opts = {}) {
    st.cfg = { ...opts };
    st.running = true;
    st.wave = Math.max(0, (opts.startWave ?? 1) - 1);
    st.boss = null;
    st.queue = null;
    st.toSpawn = 0;
    st.phase = 'countdown';
    st.timer = opts.firstDelay ?? W().firstDelay;
    msg('They are coming…', 2500);
  }

  function stop() {
    if (!st.running) return;
    st.running = false;
    st.phase = 'idle';
    st.queue = null;
    st.toSpawn = 0;
    st.boss = null;
    sys.emit('wavesStopped', { number: st.wave });
  }

  /** Debug: jump ahead — ends the countdown / breather, or kills the rest of the current wave. */
  function skip() {
    if (!st.running) return false;
    if (st.phase === 'countdown' || st.phase === 'breather') { st.timer = 0; return true; }
    if (st.phase === 'active') {
      st.toSpawn = 0;
      if (st.queue) st.queue.length = 0;
      if (st.boss && st.boss.state !== 'alive') st.boss.state = 'dead'; // not spawned yet: cancelled
      sys.killAllAlive?.(); // includes the boss
      return true;
    }
    return false;
  }

  function onDeath({ zombie } = {}) {
    if (st.phase === 'active' && !zombie?.isBoss && !zombie?.isAdd) st.killsThisWave++;
  }

  /** The boss died: the wave holds no more and the rest of it collapses a moment later. */
  function onBossDeath({ zombie } = {}) {
    if (!st.boss || (st.boss.zombie && st.boss.zombie !== zombie)) return;
    st.boss.state = 'dead';
    st.boss.collapseT = sys.settings.boss?.death?.collapseDelay ?? 1.5;
  }

  function spawnBossNow() {
    const B = st.cfg.boss;
    const zb = sys.spawnBoss?.({
      anchor: B.anchor ?? st.cfg.anchor, angle: B.angle, ringMin: B.ringMin, ringMax: B.ringMax, wave: st.wave,
      ...B.spawn?.(), // kind, spot and hooks from the encounter
    });
    if (zb) { st.boss.state = 'alive'; st.boss.zombie = zb; }
    else if (++st.boss.tries > 20) { console.warn('[zombies] boss could not be spawned; wave continues without it'); st.boss.state = 'dead'; }
    else st.boss.t = -0.5; // retry shortly
  }

  function updateBoss(dt) {
    const b = st.boss, B = st.cfg.boss;
    if (!b) return;
    if (b.state === 'waiting') {
      const need = Math.ceil((B.triggerKillFrac ?? 0.4) * st.regulars);
      if (B.now || st.killsThisWave >= need || st.waveT >= (B.triggerTime ?? 25)) {
        b.state = 'incoming';
        b.t = 0;
        const delay = B.now ? (B.nowDelay ?? 0.6) : (B.incomingDelay ?? 4);
        sys.emit('bossIncoming', { wave: st.wave, delay });
      }
    } else if (b.state === 'incoming') {
      b.t += dt;
      if (b.t >= (B.now ? (B.nowDelay ?? 0.6) : (B.incomingDelay ?? 4))) spawnBossNow();
    } else if (b.state === 'alive') {
      if (b.zombie && !b.zombie.isAlive && b.zombie.state === 'pooled') b.state = 'dead'; // despawned externally
    } else if (b.state === 'dead' && b.collapseT >= 0) {
      b.collapseT -= dt;
      if (b.collapseT < 0) {
        st.toSpawn = 0;
        if (st.queue) st.queue.length = 0;
        sys.killAllAlive?.();
      }
    }
  }

  function spawnOne() {
    const w = W();
    const def = waveDef(st.wave);
    let type = st.queue ? st.queue[st.queue.length - 1] : pickType(st.wave);
    // Crawlers only rise among a camp's tents. Without room there for a while, a walker comes instead.
    if (type === 'crawler' && st.fails >= 8) { type = 'shambler'; st.fails = 0; }
    const hpScale = def ? (def.hpScale ?? 1) : 1 + w.hpPerWave * (st.wave - 1);
    const speedScale = def ? (def.speedScale ?? 1) : Math.min(w.speedCap, 1 + w.speedPerWave * (st.wave - 1));
    const o = { type, aggro: true, hpScale, speedScale, wave: st.wave };
    let z = null;
    const a = st.cfg.anchor;
    if (st.cfg.spawnInSector || (a && st.fails < 8)) {
      const sectors = Math.max(1, st.cfg.sectors ?? 3);
      const ang = st.sectorBase + (st.sectorIdx % sectors) * (Math.PI * 2 / sectors) + (rng() - 0.5) * 0.7;
      if (st.cfg.spawnInSector) z = st.cfg.spawnInSector(ang, o);
      else {
        // Per-type rings (crawlers close, shamblers mid, runners far) so everything reaches the
        // player in roughly the same time; falls back to the single ring.
        const ring = st.cfg.ringByType?.[type];
        const rMin = ring ? ring[0] : st.cfg.ringMin ?? 35, rMax = ring ? ring[1] : st.cfg.ringMax ?? 55;
        z = sys.spawnAround?.(a, rMin, rMax, ang, ring ? { ...o, ringMinPlayer: ring[2], ringSeenOk: true } : o);
      }
    }
    if (!z && !st.cfg.spawnInSector && (!a || (st.fails >= 4 && type !== 'crawler'))) z = sys.spawnOutOfSight(o); // no ring spot for a while -> anywhere out of sight
    if (z) {
      st.sectorIdx++;
      st.fails = 0;
      if (st.queue) st.queue.pop();
    } else st.fails++;
    return z;
  }

  function update(dt, { playerDead }) {
    if (!st.running || playerDead) return;
    const w = W();
    if (st.phase === 'countdown' || st.phase === 'breather') {
      st.timer -= dt;
      if (st.timer <= 0) beginWave();
      return;
    }
    if (st.phase !== 'active') return;
    st.waveT += dt;
    updateBoss(dt);
    const bossHold = !!st.boss && (st.boss.state !== 'dead' || st.boss.collapseT >= 0);

    if (st.toSpawn > 0) {
      st.spawnTimer -= dt;
      if (st.spawnTimer <= 0 && sys.aliveCount() < maxAlive()) {
        const def = waveDef(st.wave);
        const k = Math.min(1, (st.wave - 1) / 8);
        const base = def?.interval !== undefined ? randIn(def.interval) : lerp(w.spawnInterval[0], w.spawnInterval[1], k);
        st.spawnTimer = base * (0.6 + rng() * 0.8);
        if (spawnOne()) { st.toSpawn--; st.spawnedThisWave++; }
        else st.spawnTimer = 0.5; // no valid spot this frame, retry soon
      }
    } else if (sys.aliveCount() === 0 && !bossHold) {
      const total = st.cfg.maxWaves ?? Infinity;
      const last = st.wave >= total;
      msg(`Wave ${st.wave} cleared`, 3000);
      sys.emit('waveCleared', { number: st.wave, kills: st.killsThisWave, total, last });
      if (last) {
        st.running = false;
        st.phase = 'complete';
        sys.emit('wavesComplete', { number: st.wave });
      } else {
        st.phase = 'breather';
        st.timer = st.cfg.breather ?? w.breather;
      }
    }
  }

  return {
    start, stop, update, onDeath, onBossDeath, skip,
    /** Boss wave state: null | { state, zombie } (read-only view). */
    get boss() { return st.boss ? { state: st.boss.state, zombie: st.boss.zombie } : null; },
    get bossWave() { return st.cfg.boss?.wave ?? null; },
    get running() { return st.running; },
    get waveNumber() { return st.wave; },
    get phase() { return st.phase; },
    get remaining() { return st.toSpawn; },
    /** s left in the countdown / breather (0 otherwise). */
    get timer() { return st.phase === 'countdown' || st.phase === 'breather' ? Math.max(0, st.timer) : 0; },
    get totalWaves() { return st.cfg.maxWaves ?? Infinity; },
    get spawnedThisWave() { return st.spawnedThisWave; },
  };
}

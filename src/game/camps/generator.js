// Generator Camp encounter ("woodland camp: generator powers lights but randomly shuts off").
//
//   arrive -> camp dark, objective "Start the generator" (hold E ~3 s at it, interruptible; zombies trickle in)
//   -> lights slam on, 5 waves rise inside the clearing. Half go for each light.
//   -> during the waves hits can knock out power. Scheduled failures also start from wave 2: never in the first `quietStart` s of a wave,
//      1-2 per wave from wave 2 (config table), ~2 s sputter / flicker telegraph, then every powered light dies
//      (world camp features.generator.setRunning(false)): "POWER LOST", objective "Restart the generator" with a
//      waypoint on it; the dark is nastier (every zombie nearby hunts you, a few extra spawn close and fast from
//      the side your flashlight isn't pointing); restart = hold E ~2.75 s (getting hit interrupts)
//   -> optional fuel twist (GENERATOR.fuel.enabled): each restart costs a jerry can (3 hidden around the camp)
//   -> the last wave brings The Blackout. It kills the power as it arrives and at each phase, and the dark
//      shields it. Restarting the generator brings it to its knees.
//   -> last wave cleared: lights stay on, "Camp secured".
// Tunables: GENERATOR in ../config.js (live: game.settings.generator). deterministic: true = seeded schedule.
import * as THREE from 'three';
import { createCampRoutes, openGround } from './approach.js';
import { createBossWave, openSpot } from './bossWave.js';
import { createGeneratorAudio } from './generatorAudio.js';

function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

export function createGeneratorEncounter(svc) {
  const { zombies, player, settings, interact, campUi } = svc;
  const hud = svc.hud;
  const G = () => settings.generator;
  let rng = G().deterministic ? mulberry32(G().seed) : Math.random;
  const rand = (a, b) => a + rng() * (b - a);
  const randInt = ([a, b]) => a + Math.floor(rng() * (b - a + 1));
  const pick = (mix) => { let t = 0; for (const k in mix) t += mix[k]; let r = rng() * t; for (const k in mix) { r -= mix[k]; if (r <= 0) return k; } return 'shambler'; };

  const camp = () => svc.camp();
  const gen = () => camp()?.features?.generator ?? null;
  const genPos = () => gen()?.interactPoint ?? gen()?.position ?? camp()?.position;

  let snd = null;
  const sound = () => (snd ??= createGeneratorAudio(svc.ctx, () => genPos()));
  const st = {
    state: 'idle',        // 'idle' | 'power' (dark, start it) | 'waves' | 'cleared'
    running: true,        // our view of the generator
    integrity: 0, nextGenerator: true,
    dark: false,          // lights out during the waves (needs a restart)
    sputter: -1,          // s left in the telegraph flicker (>= 0 while sputtering)
    waveT: 0, wave: 0, waveTotal: 5,
    failTimes: [],        // pending failure times (s into the current wave)
    lastRestartT: -999,   // wave time of the last restart (minGap)
    failures: 0, restarts: 0,
    trickleT: 0, trickled: new Set(),
    extras: [],           // pending dark extras: [{ t, type }]
    darkT: 0, startWave: 1, bossNow: false,
    cans: 0, canItems: [],
    holdKind: null,
    log: [],              // { t, ev } (tests)
    clock: 0,
  };
  const log = (ev, extra) => { st.log.push({ t: +st.clock.toFixed(2), wave: st.wave, waveT: +st.waveT.toFixed(2), ev, ...(extra ?? {}) }); };

  function setRunning(on, cause) {
    const g = gen();
    st.running = !!on;
    try { g?.setRunning?.(!!on); } catch (e) { console.warn('[game/generator] setRunning failed', e); }
    if (cause) svc.emit('generator', { running: !!on, cause });
  }

  // ------------------------------------------------------------------ interactables
  const active = () => svc.isActive(enc);
  const guest = () => !!svc.ctx.multiplayer?.guest;
  const accessible = () => active() || (guest() && svc.ctx.multiplayer.currentCamp === enc);
  const offs = [];
  offs.push(interact.add({
    id: 'generator', priority: 2,
    position: () => genPos(),
    get range() { return Math.max(G().useRange, gen()?.interactRadius ?? 0); },
    get hold() { return st.state === 'power' ? G().holdStart : G().holdRestart; },
    visible: () => accessible() && (st.state === 'power' || (st.state === 'waves' && st.dark)),
    label: () => {
      if (G().fuel.enabled && st.cans <= 0) return 'Needs fuel — find a jerry can';
      return st.state === 'power' ? 'Start generator' : 'Restart generator';
    },
    enabled: () => !(G().fuel.enabled && st.cans <= 0),
    state: () => (G().fuel.enabled && st.cans <= 0 ? 'warn' : ''),
    onHoldStart: () => { st.holdKind = st.state; log('holdStart'); },
    onHoldCancel: () => { log('holdCancel'); },
    onUse() {
      if (guest()) svc.ctx.multiplayer.requestCamp('generator', { state: st.state, failures: st.failures });
      else if (st.state === 'power') startGenerator('start');
      else if (st.dark) restart('restart');
    },
  }));
  offs.push(player.on?.('damage', (e) => {
    if (!accessible() || interact.holding?.id !== 'generator') return;
    if ((e?.amount ?? 0) >= 5 && interact.cancel()) { hud()?.toast?.('Interrupted'); log('holdInterrupted'); }
  }));

  const canMeshes = [];
  function placeCans() {
    for (const off of st.canItems) off();
    st.canItems = [];
    for (const m of canMeshes.splice(0)) m.removeFromParent();
    const F = G().fuel;
    if (!F.enabled) return;
    const c = camp().position, R = camp().radius ?? 12;
    for (let i = 0; i < F.cans; i++) {
      const a = (i / F.cans) * Math.PI * 2 + 0.7, r = R * 0.75;
      const pos = { x: c.x + Math.sin(a) * r, z: c.z + Math.cos(a) * r, taken: false };
      let mesh = null;
      if (svc.ctx.scene) {
        mesh = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.44, 0.18), new THREE.MeshStandardMaterial({ color: 0x8a1c12, roughness: 0.5, metalness: 0.4 }));
        const h = svc.ctx.world?.getHeightAt?.(pos.x, pos.z);
        mesh.position.set(pos.x, (Number.isFinite(h) ? h : 0) + 0.22, pos.z); mesh.rotation.y = a;
        mesh.castShadow = true;
        svc.ctx.scene.add(mesh); canMeshes.push(mesh);
      }
      st.canItems.push(interact.add({
        id: 'fuel' + i, position: pos, range: F.pickupRange, hold: 0,
        visible: () => active() && !pos.taken,
        label: () => 'Pick up jerry can',
        onUse: () => { pos.taken = true; st.cans++; if (mesh) mesh.visible = false; hud()?.toast?.(`Fuel can · ${st.cans}`); },
      }));
    }
  }

  // Attack the nearest part of the long generator, not its interaction prompt.
  const aim = new THREE.Vector3();
  const machine = {
    id: 'generator', reach: 0.45,
    aimAt(pos) {
      const g = gen(), c = g.position, a = g.halfAxis;
      if (!a) return c;
      const t = THREE.MathUtils.clamp(((pos.x - c.x) * a.x + (pos.z - c.z) * a.z) / (a.x * a.x + a.z * a.z), -1, 1);
      return aim.set(c.x + t * a.x, c.y, c.z + t * a.z);
    },
    takeDamage() {
      if (st.state !== 'waves' || st.dark) return;
      st.integrity = Math.max(0, st.integrity - G().hitCost);
      if (!st.integrity) fail('damage');
      else if (st.integrity === G().integrity - G().hitCost || st.integrity === 3 * G().hitCost)
        hud()?.toast?.('Generator under attack');
    },
  };

  // Each attacker keeps its assignment until the power changes. Sputtering
  // only flickers the lamps, so it cannot multiply stats or cancel attacks.
  let route;
  function assign(z) {
    if (st.state === 'power' || st.dark) {
      z.setHunt(null, G().dark.speedScale, G().dark.damageScale, route);
    } else {
      z.setHunt(st.nextGenerator ? machine : null, 1, 1, route);
      st.nextGenerator = !st.nextGenerator;
    }
  }
  function retarget() {
    st.nextGenerator = true;
    for (const z of zombies.list) if (z.isAlive && !z.isBoss) assign(z);
  }

  // All three spawn sources share the same perimeter and ground rise. Prefer
  // the requested sector, then search the clearing. Never fall back to the woods.
  function spawnInSector(angle, opts) {
    const g = G(), site = camp(), c = site.position, m = gen().position, p = player.position;
    const outer = Math.min(g.ringMax, site.radius - 1);
    for (let i = 0; i < 48; i++) {
      const a = i < 20 ? angle + rand(-0.4, 0.4) : rand(0, 2 * Math.PI);
      const r = rand(Math.min(g.ringMin, outer), outer);
      const x = c.x + Math.sin(a) * r, z = c.z + Math.cos(a) * r;
      const d = Math.hypot(x - m.x, z - m.z);
      if (d < 5 || Math.hypot(x - p.x, z - p.z) < g.minPlayerDistance || !openGround(zombies, x, z, 0.75)) continue;
      // Require a clear approach past the tents and crates to the generator.
      if (!zombies.pathClear(x, z, m.x + (x - m.x) * 2.4 / d, m.z + (z - m.z) * 2.4 / d, 0.45)) continue;
      if (zombies.list.some(b => b.isAlive && Math.hypot(x - b.position.x, z - b.position.z) < 1.4)) continue;
      return zombies.spawn(x, z, { ...opts, rise: true, aggro: true });
    }
    return null;
  }

  const boss = createBossWave(svc, {
    kind: 'blackout', wave: () => G().waves.length, intro: 'rise', route: () => route,
    spot: () => openSpot(svc, { min: 9, max: Math.min(16, camp().radius - 2) }),
    summon: () => spawnInSector(rng() * Math.PI * 2, { type: 'runner', add: true, force: true }),
  });

  function waveOpts() {
    const g = G();
    return {
      maxWaves: g.waves.length, waves: g.waves, spawnInSector, sectors: g.sectors,
      firstDelay: g.firstDelay, breather: g.breather, maxAlive: g.maxAlive, quiet: true, startWave: st.startWave, boss: boss.options(st.bossNow),
    };
  }

  function scheduleFailures(n) {
    const F = G().failures;
    const range = F.perWave[Math.min(n, F.perWave.length) - 1] ?? [0, 0];
    const k = randInt(range);
    // inside the part of the wave where zombies are still arriving: [quietStart, before the last arrivals]
    const w = G().waves[Math.min(n, G().waves.length) - 1];
    const cnt = w ? Object.values(w.count).reduce((a, b) => a + b, 0) : 10;
    const spawnDur = w ? cnt * (w.interval[0] + w.interval[1]) / 2 : 20;
    const lo = Math.max(F.quietStart, F.window[0]);
    const hi = Math.max(lo + 4, Math.min(F.window[1], spawnDur - 3));
    const times = [];
    for (let i = 0; i < k; i++) times.push(rand(lo, hi));
    times.sort((a, b) => a - b);
    for (let i = 1; i < times.length; i++) times[i] = Math.max(times[i], times[i - 1] + F.minGap);
    st.failTimes = times;
    log('schedule', { times: times.map((t) => +t.toFixed(2)) });
  }

  const unsub = [];
  unsub.push(zombies.on('spawn', ({ zombie }) => {
    if (active() && !zombie.isBoss && (st.state === 'power' || st.state === 'waves')) assign(zombie);
  }));
  unsub.push(zombies.on('wave', (e) => {
    if (!active()) return;
    st.wave = e.number;
    st.nextGenerator = true;
    st.waveTotal = Number.isFinite(e.total) ? e.total : G().waves.length;
    st.waveT = 0;
    st.lastRestartT = -999;
    scheduleFailures(e.number);
    const final = e.number >= st.waveTotal;
    hud()?.callout?.(`Wave ${e.number} of ${st.waveTotal}`, final ? 'Final wave' : st.dark ? 'In the dark' : '', 3000);
    svc.emit('wave', { number: e.number, total: st.waveTotal, count: e.count });
  }));
  unsub.push(zombies.on('waveCleared', (e) => {
    if (!active()) return;
    st.failTimes = [];
    st.extras = [];
    if (!st.dark) {
      st.integrity = G().integrity;
      if (st.sputter >= 0) {
        st.sputter = -1;
        setRunning(true);
        sound().set('running');
        campUi.blackout(false);
      }
    }
    svc.emit('waveCleared', { number: e.number, total: e.total, last: !!e.last, kills: e.kills });
    if (!e.last) hud()?.callout?.(`Wave ${e.number} cleared`, st.dark ? 'Get the lights back on' : `Next wave in ${Math.round(G().breather)} s`, 2800);
  }));
  unsub.push(zombies.on('wavesComplete', () => {
    if (!active()) return;
    if (st.dark || !st.running || st.sputter >= 0) { st.sputter = -1; st.dark = false; setRunning(true, 'cleared'); campUi.blackout(false); }
    sound().set('running');
    st.state = 'cleared';
    log('cleared');
    boss.finish(() => svc.cleared());
  }));
  // The boss drains the lights itself, so the scheduled failures stop when it arrives.
  unsub.push(zombies.on('bossIncoming', () => { if (active()) st.failTimes = []; }));
  unsub.push(zombies.on('bossRoar', (e) => {
    if (active() && boss.alive && e.kind === 'slam') fail('boss');
  }));
  unsub.push(zombies.on('bossSpawn', () => {
    if (!active() || !boss.alive) return;
    fail('boss');
    boss.st.boss.shrouded = true; // also when it walks into an existing blackout
  }));

  // ------------------------------------------------------------------ generator events
  function startGenerator(cause = 'start') {
    if (st.state !== 'power') return false;
    if (G().fuel.enabled && cause !== 'debug') { if (st.cans <= 0) return false; st.cans--; }
    setRunning(true, cause);
    sound().start();
    sound().awaken();
    campUi.blackout(false);
    st.state = 'waves';
    st.dark = false;
    st.wave = st.startWave - 1;
    st.integrity = G().integrity;
    retarget();
    hud()?.callout?.('Lights on', st.startWave > 1 ? 'Final wave' : `Guard the generator · ${G().waves.length} waves`, 4200);
    svc.setObjective('Defend the generator', `Wave ${st.startWave} of ${G().waves.length} incoming`);
    zombies.startWaves(waveOpts());
    log('started', { cause });
    return true;
  }

  function fail(cause = 'fail') {
    if (st.state !== 'waves' || st.dark) return false;
    st.sputter = -1;
    st.dark = true;
    st.darkT = 0;
    retarget();
    if (boss.alive) boss.st.boss.shrouded = true;
    st.failures++;
    setRunning(false, cause);
    sound().die();
    svc.emit('blackout', { on: true });
    campUi.blackout(true);
    hud()?.callout?.('', '', 0);
    hud()?.toast?.(cause === 'boss' ? `${boss.name} killed the power` : cause === 'damage' ? 'Zombies knocked out the generator' : 'The generator died');
    // extra zombies close in, from the side the light isn't pointing
    const D = G().dark, n = randInt(D.extra);
    let t = rand(0.6, 1.4);
    st.extras = [];
    for (let i = 0; i < n; i++) { st.extras.push({ t, type: pick(D.types) }); t += rand(D.extraInterval[0], D.extraInterval[1]); }
    log('fail', { cause, extras: n });
    return true;
  }

  function restart(cause = 'restart') {
    if (!st.dark) return false;
    if (G().fuel.enabled && cause !== 'debug') { if (st.cans <= 0) return false; st.cans--; }
    st.dark = false;
    st.extras = [];
    st.restarts++;
    st.integrity = G().integrity;
    retarget();
    st.lastRestartT = st.waveT;
    if (boss.alive) {
      boss.st.boss.shrouded = false;
      if (boss.st.boss.stun(G().bossStun)) hud()?.toast?.('The light brings it to its knees');
    }
    setRunning(true, cause);
    sound().start();
    svc.emit('blackout', { on: false });
    campUi.blackout(false);
    hud()?.callout?.('Power restored', '', 1800);
    log('restart', { cause });
    return true;
  }

  function spawnExtra(type) {
    const behind = player.yaw ?? 0;
    const spread = Math.max(0, Math.PI - G().dark.awayFromLight);
    const zb = spawnInSector(behind + rand(-spread, spread), { type, force: true, wave: st.wave });
    if (zb) { log('extra', { type, bearing: +wrap(Math.atan2(zb.position.x - player.position.x, zb.position.z - player.position.z) - behind).toFixed(2) }); }
    return zb;
  }

  function trickle(dt) {
    const T = G().trickle;
    for (const z of st.trickled) if (!z.isAlive) st.trickled.delete(z);
    st.trickleT -= dt;
    if (st.trickleT > 0 || st.trickled.size >= T.max) return;
    st.trickleT = rand(T.interval[0], T.interval[1]);
    const zb = spawnInSector(rng() * Math.PI * 2, { type: pick(T.types) });
    if (zb) { st.trickled.add(zb); log('trickle'); }
  }

  // ------------------------------------------------------------------ objective + markers
  function updateObjective() {
    const total = st.waveTotal, n = zombies.waveNumber, ph = zombies.wavePhase;
    const left = zombies.waveRemaining + zombies.aliveCount;
    if (svc.strayed()) { svc.setObjective('Return to the camp', n > 0 ? `Wave ${n} of ${total}` : ''); return; }
    if (st.state === 'power') { svc.setObjective('Start the generator', 'The camp is dark'); return; }
    const fight = boss.objective();
    if (fight) {
      if (st.dark && boss.alive) svc.setObjective('Restart the generator', `${boss.name} is shielded by the dark`);
      else svc.setObjective(fight[0], `${fight[1]} · Generator ${condition()}%`);
      return;
    }
    if (st.dark) { svc.setObjective('Restart the generator', ph === 'active' ? `Wave ${n} of ${total} — ${left} remaining` : `Wave ${n + 1} of ${total} next`); return; }
    if (ph === 'countdown' || ph === 'breather') svc.setObjective('Defend the generator', `Wave ${n + 1} of ${total} in ${Math.ceil(zombies.waveTimer)} s`);
    else if (ph === 'active') svc.setObjective(`Defend generator · ${condition()}%`, `Wave ${n} of ${total} — ${left} remaining`);
  }
  const _m = { key: 'gen', pos: { x: 0, y: 0, z: 0 }, label: '', color: '#f0c25a', glyph: '⚡', hideWithin: 2.5, keepName: true };
  const condition = () => Math.ceil(st.integrity / G().integrity * 100);
  const last = { key: 'last-zombie', pos: new THREE.Vector3(), label: 'Last zombie', color: '#ff7955', glyph: '!', hideWithin: 3, keepName: true };
  const pins = [];
  function markers() {
    pins.length = 0;
    if (st.state !== 'power' && st.state !== 'waves') return pins;
    const p = st.state === 'power' || st.dark ? genPos() : gen().position;
    _m.pos.x = p.x; _m.pos.y = (p.y ?? 0) + 2.2; _m.pos.z = p.z;
    _m.label = st.state === 'power' ? 'Generator' : st.dark ? 'Restart generator' : `Generator · ${condition()}%`;
    _m.color = st.dark || st.integrity <= G().integrity * 0.3 ? '#ff8a4a' : '#f0c25a';
    pins.push(_m);
    const threat = boss.marker();
    if (threat) pins.push(threat);
    else if (zombies.wavePhase === 'active' && !zombies.waveRemaining && zombies.aliveCount === 1) {
      const z = zombies.list.find(b => b.isAlive);
      if (z) {
        last.pos.copy(z.position);
        last.pos.y += z.crawling || z.isDown ? 1 : 2.3;
        pins.push(last);
      }
    }
    return pins;
  }

  // ------------------------------------------------------------------ lifecycle
  const enc = {
    id: 'generator',
    snapshot() {
      return { state: st.state, dark: st.dark, integrity: st.integrity, failures: st.failures, cans: st.cans, warning: st.sputter >= 0 };
    },
    remoteAction(id, action, remote) {
      if (!active() || action.state !== st.state || action.failures !== st.failures) return;
      const p = genPos(), q = remote.position;
      if (Math.hypot(p.x - q.x, p.z - q.z) > Math.max(G().useRange, gen()?.interactRadius ?? 0) + 0.35) return;
      if (st.state === 'power') startGenerator('start');
      else if (st.dark) restart('restart');
    },
    receive(data) {
      if (!data) { enc.stop(); return; }
      if (!['power','waves'].includes(data.state) || !Number.isFinite(data.integrity)) return;
      if (st.state !== 'waves' && data.state === 'waves') { sound().start(); sound().awaken(); }
      if (data.dark && !st.dark) sound().die();
      if (st.dark && !data.dark) sound().start();
      if (st.dark !== data.dark || st.warning !== data.warning) campUi.blackout(!!data.dark, { warn: !!data.warning });
      st.state = data.state; st.dark = !!data.dark; st.warning = !!data.warning;
      st.integrity = data.integrity; st.failures = data.failures; st.cans = data.cans;
      sound().set(st.state === 'power' || st.dark ? 'off' : st.warning ? 'sputter' : 'running');
    },
    guestUpdate(dt) {
      enc.tick(dt);
      if (!player.isDead) hud()?.setWaypoints?.(markers());
    },
    tagline: 'The generator is dead',
    get strayDist() { return settings.campaign.strayDist; },
    get st() { return st; },
    /** Camps 2/3 exist: the generator camp starts dark if configured. */
    init() { if (G().startOff && st.state === 'idle') setRunning(false); },
    start({ startWave = 1, bossNow = false } = {}) {
      boss.reset();
      st.startWave = startWave;
      st.bossNow = bossNow;
      rng = G().deterministic ? mulberry32(G().seed) : Math.random;
      st.state = 'power';
      st.dark = false; st.sputter = -1; st.failTimes = []; st.extras = []; st.wave = 0; st.waveT = 0;
      snd?.set('off');
      st.cans = G().fuel.startCans ?? 0;
      st.trickleT = rand(2, 4);
      st.trickled.clear();
      st.integrity = G().integrity;
      // The campaign normally keeps trail stragglers up to 90 m away.
      // None outside the clearing should hold a defence wave open.
      const site = camp();
      route = createCampRoutes(site, zombies);
      for (const z of [...zombies.list]) {
        if (!z.isAlive) continue;
        if (Math.hypot(z.position.x - site.position.x, z.position.z - site.position.z) > site.radius) zombies.despawn(z);
        else { z.becomeAggro(false); assign(z); }
      }
      placeCans();
      setRunning(false);
      campUi.blackout(false);
      svc.setObjective('Start the generator', 'The camp is dark');
      log('arrive');
    },
    tick(dt) { boss.tick(dt); st.clock += dt; snd?.update(dt, player.position); },
    update(dt) {
      if (player.isDead && !svc.ctx.multiplayer?.active) return;
      if (st.state === 'power') { trickle(dt); updateObjective(); return; }
      if (st.state !== 'waves') return;
      const F = G().failures;
      const ph = zombies.wavePhase;
      if (ph === 'active') st.waveT += dt;
      // telegraph -> failure
      if (st.sputter >= 0) {
        st.sputter -= dt;
        const t = F.telegraph - st.sputter;
        // sputter: the lights stutter (via setRunning) harder toward the end
        const k = Math.floor(t * 14);
        const off = (Math.sin(k * 12.9898) * 43758.5453) % 1;
        const on = Math.abs(off) > Math.min(0.85, 0.25 + t * 0.35);
        if (on !== st.running) setRunning(on);
        campUi.blackout(false, { warn: true });
        if (st.sputter < 0) fail('fail');
      } else if (!st.dark && ph === 'active' && st.failTimes.length) {
        const next = st.failTimes[0];
        const okGap = st.waveT - st.lastRestartT >= F.minGap;
        if (st.waveT >= next - F.telegraph && st.waveT >= F.quietStart - F.telegraph && okGap) {
          st.failTimes.shift();
          st.sputter = F.telegraph;
          sound().set('sputter');
          hud()?.toast?.('The generator is sputtering…');
          log('sputter');
        } else if (!okGap && st.waveT >= next - F.telegraph) st.failTimes[0] = st.lastRestartT + F.minGap; // push it back
        else if (okGap && zombies.waveRemaining === 0 && zombies.aliveCount >= 3 && st.waveT >= F.quietStart - F.telegraph) {
          // everything has spawned but the wave isn't over: don't let a scheduled failure slip away
          st.failTimes.shift();
          st.sputter = F.telegraph;
          sound().set('sputter');
          hud()?.toast?.('The generator is sputtering…');
          log('sputter', { early: true });
        }
      }
      // the dark: extras close in
      if (st.dark) {
        st.darkT += dt;
        for (let i = st.extras.length - 1; i >= 0; i--) {
          const x = st.extras[i];
          x.t -= dt;
          if (x.t <= 0) { if (spawnExtra(x.type) || x.tries > 6) st.extras.splice(i, 1); else { x.t = 0.4; x.tries = (x.tries ?? 0) + 1; } }
        }
      }
      updateObjective();
    },
    onDeath() { boss.onDeath(); },
    onRespawn() {
      // the encounter restarts: generator off again, start it from the in-camp checkpoint
      const startWave = boss.retryWave();
      enc.start({ startWave });
      hud()?.callout?.('The generator died', startWave > 1 ? 'Start it again · Final wave restarts' : 'Start it again', 4200);
    },
    restartAtBoss() {
      enc.start({ startWave: G().waves.length, bossNow: true });
      return startGenerator('debug');
    },
    skipWave() {
      if (!active()) return false;
      if (st.state === 'power') return startGenerator('debug');
      st.extras = [];
      return zombies.skipWave?.() ?? false;
    },
    /** L key: running -> immediate failure (short telegraph); dark -> instant restart. */
    debugToggle() {
      if (!active() || st.state !== 'waves') return false;
      if (st.dark) return restart('debug');
      if (st.sputter >= 0) { st.sputter = 0.001; return true; }
      st.sputter = 0.6;
      sound().set('sputter');
      log('sputter', { debug: true });
      return true;
    },
    fail, restart, startGenerator, scheduleFailures,
    markers,
    onCleared() { campUi.blackout(false); },
    stop() {
      if (st.state !== 'idle') {
        for (const z of zombies.list) if (z.isAlive && !z.isBoss) z.setHunt();
        route = null;
      }
      boss.reset();
      snd?.set('off');
      st.state = 'idle'; st.dark = false; st.sputter = -1; st.failTimes = []; st.extras = [];
      st.trickled.clear();
      for (const off of st.canItems) off();
      st.canItems = [];
      for (const m of canMeshes.splice(0)) m.removeFromParent();
      campUi.blackout(false);
    },
    reset() { enc.stop(); st.log.length = 0; st.failures = 0; st.restarts = 0; if (G().startOff) setRunning(false); },
    dispose() { boss.dispose(); for (const u of unsub) u?.(); for (const o of offs) o?.(); enc.stop(); snd?.dispose(); },
  };
  return enc;
}

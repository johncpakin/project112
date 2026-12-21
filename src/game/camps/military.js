// Checkpoint Echo. Ironhide walks in with the last wave. Only the belt gun and
// headshots get through its plates until they break. Four waves through the field, one shared seat and a
// finite stock of belts. The host arbitrates seat and crate ownership.
import * as THREE from 'three';
import { createField } from './field.js';
import { createBossWave } from './bossWave.js';
import { createMountedGun } from '../../weapons/mounted.js';
import { createMountedPanel } from '../../ui/mountedPanel.js';
import { buildStandInGun } from '../devWorld.js';

export function createMilitaryEncounter(svc) {
  const { zombies, player, settings, interact, ctx } = svc;
  const hud = svc.hud;
  const M = () => settings.military;
  const camp = () => svc.camp();
  // DEV FALLBACK: a real Military Camp without features.gun yet gets a primitive stand-in rig (devWorld.js),
  // facing away from the trail it is reached by; the world's own gun wins as soon as it exists.
  let standIn = null;
  function ensureStandIn() {
    const c = camp();
    if (!c || c.features?.gun || standIn || !ctx.scene) return standIn;
    const t = svc.trail() ?? svc.graph.edgesFrom(c.id)[0]?.trail;
    let fx = 0, fz = 1;
    if (t) { const e = t.sample(t.length); const s0 = t.sample(0); const ex = Math.hypot(e.x - c.position.x, e.z - c.position.z) < Math.hypot(s0.x - c.position.x, s0.z - c.position.z) ? e : s0; fx = c.position.x - ex.x; fz = c.position.z - ex.z; const l = Math.hypot(fx, fz) || 1; fx /= l; fz /= l; }
    const at = { x: c.position.x + fx * (c.radius ?? 14) * 0.15, z: c.position.z + fz * (c.radius ?? 14) * 0.15 };
    standIn = buildStandInGun(ctx.world, ctx.scene, at, Math.atan2(-fx, -fz));
    console.info(`[game/military] ${c.id} has no features.gun — using the DEV FALLBACK stand-in gun rig`);
    return standIn;
  }
  const gunF = () => camp()?.features?.gun ?? ensureStandIn()?.gun ?? null;
  const cratesF = () => (camp()?.features?.gun ? camp()?.features?.ammoCrates : standIn?.ammoCrates ?? camp()?.features?.ammoCrates) ?? [];
  let mg = null;
  const panel = createMountedPanel(ctx.hud);

  const st = {
    state: 'idle',       // 'idle' | 'arrive' (before wave 1) | 'waves' | 'cleared'
    wave: 0, total: M().waves.length,
    crates: [],          // [{ position, object3d, belt: bool }]
    carrying: false,
    owner: 0, prevMaxAlive: null,
    loading: null,       // hold progress 0..1 while loading a belt
    log: [], clock: 0,
    perf: { frames: 0, maxAlive: 0 },
  };
  const log = (ev, x) => st.log.push({ t: +st.clock.toFixed(2), wave: st.wave, ev, ...(x ?? {}) });
  const guest = () => !!ctx.multiplayer?.guest;
  const localId = () => guest() ? ctx.session.state.id : 1;
  const active = () => guest() ? st.state === 'arrive' || st.state === 'waves' : svc.isActive(enc);
  const occupied = () => st.owner !== 0 && st.owner !== localId();
  const request = data => ctx.multiplayer.requestCamp('military', data);
  let field;

  function ensureGun() {
    if (mg || !gunF()) return mg;
    mg = createMountedGun(ctx, gunF());
    mg.on('mount', () => { st.owner = localId(); interact.setSuppressed(true); svc.emit('mount', {}); log('mount'); });
    mg.on('dismount', (e) => {
      if (guest() && st.owner === localId()) request({ action: 'leave' });
      if (!guest()) st.owner = 0;
      interact.setSuppressed(false);
      svc.emit('dismount', { forced: !!e.forced });
      log('dismount', { forced: !!e.forced });
      if (e.forced) { hud()?.callout?.('Knocked off the gun', '', 1800); }
    });
    mg.on('overheat', () => { svc.emit('overheat', {}); hud()?.toast?.('Overheated'); log('overheat'); });
    mg.on('fire', (e) => {
      const s = svc.stats(); s.mgShots++; if (e.hits) s.mgHits++;
      if (guest()) request({ action: 'spent', ...mg.snapshot() });
      ctx.multiplayer?.broadcastShot?.({ ...e, weapon: 'mg', mounted: true });
    });
    mg.on('empty', () => { hud()?.toast?.('Belt empty — fetch another from the crates', 3200); log('empty'); });
    return mg;
  }

  // ------------------------------------------------------------------ interactables
  const offs = [];
  offs.push(interact.add({
    id: 'gun', range: 1.9,
    get priority() { return st.carrying || (mg?.rounds ?? 1) > 0 ? 3 : 0; }, // an empty gun doesn't steal a nearby crate's prompt
    position: () => gunF()?.position,
    get hold() { return st.carrying ? (mg?.settings.loadTime ?? 3) : 0; },
    visible: () => active() && !!gunF() && !mg?.mounted && !occupied(),
    label: () => (st.carrying ? 'Load belt' : (mg?.rounds ?? 1) > 0 ? 'Mount gun' : 'Belt empty — fetch one from a crate'),
    enabled: () => st.carrying || (mg?.rounds ?? 1) > 0,
    onProgress: (f) => { st.loading = f; },
    onHoldCancel: () => { st.loading = null; },
    onUse: () => {
      ensureGun();
      if (!mg || occupied()) return;
      st.loading = null;
      if (guest()) return request({ action: st.carrying ? 'load' : 'mount' });
      if (st.carrying) {
        st.carrying = false;
        mg.loadBelt();
        svc.emit('beltLoaded', { rounds: mg.rounds });
        log('beltLoaded');
        hud()?.toast?.(`Belt loaded · ${mg.rounds} rounds`);
      }
      if (mg.rounds > 0) mg.mount();
    },
  }));
  function addCrateItems() {
    for (const [i, c] of st.crates.entries()) {
      offs.push(interact.add({
        id: 'crate', range: 1.8, hold: 0,
        // The four crates sit inside the seat's range. At a crate, allow
        // picking up a fresh belt even before the current one is empty.
        get priority() { return c.belt && !st.carrying ? 3 : 0; },
        position: c.position,
        visible: () => active(),
        label: () => (!c.belt ? 'Empty crate' : st.carrying ? 'Hands full — load the belt first' : 'Take ammo belt'),
        enabled: () => c.belt && !st.carrying,
        onUse: () => {
          if (guest()) return request({ action: 'crate', i });
          c.belt = false; st.carrying = true;
          if (c.object3d) c.object3d.visible = true; // (crate stays; the belt is gone)
          svc.emit('beltPicked', {});
          log('beltPicked');
          hud()?.toast?.('Ammo belt · load it at the gun');
          ctx.weapons?.services?.audio?.play?.('ak_mag_out', { volume: 0.8, rate: 0.75 });
        },
      }));
    }
  }
  // E while mounted = dismount (the interaction prompt is suppressed then)
  function onKey(e) {
    if (e.code !== 'KeyE' || e.repeat || !mg?.mounted || !player.enabled) return;
    mg.dismount(false);
  }
  if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('keydown', onKey);

  // ------------------------------------------------------------------ waves
  const boss = createBossWave(svc, {
    kind: 'ironhide', wave: () => M().waves.length,
    spot: () => field.bossSpot(), route: () => field.route, summon: () => field.spawn(0, {
      add: true, force: true, hpScale: 0.6, speedScale: 1.2,
    }),
  });
  function startWaves(delay, { startWave = 1, bossNow = false } = {}) {
    const W = M();
    // Clear incoming trail followers before the field encounter. The director
    // counts every living enemy, including ones stranded behind camp.
    zombies.despawnAll();
    field = createField(svc, gunF());
    const waves = W.waves.map(w => ({
      ...w, count: { runner: Math.round(w.count.runner * (ctx.multiplayer?.active ? W.partyScale : 1)) },
    }));
    zombies.startWaves({
      maxWaves: waves.length, waves, spawnInSector: field.spawn,
      firstDelay: delay, breather: W.breather, maxAlive: W.maxAlive, quiet: true, startWave, boss: boss.options(bossNow),
    });
  }
  function raiseCap() {
    if (st.prevMaxAlive === null) st.prevMaxAlive = zombies.settings.maxAlive;
    zombies.settings.maxAlive = Math.max(st.prevMaxAlive, M().maxAlive);
  }
  function restoreCap() {
    if (st.prevMaxAlive !== null) { zombies.settings.maxAlive = st.prevMaxAlive; st.prevMaxAlive = null; }
  }

  const unsub = [];
  unsub.push(zombies.on('wave', (e) => {
    if (!active()) return;
    st.state = 'waves';
    st.wave = e.number; st.total = e.total;
    const final = e.number >= st.total;
    hud()?.callout?.(final ? 'Here they all come' : `Wave ${e.number} of ${st.total}`, final ? 'Final wave' : e.number === 1 ? 'Mow them down' : '', 3000);
    svc.emit('wave', { number: e.number, total: st.total, count: e.count });
    log('wave', { n: e.number, field: e.count });
  }));
  unsub.push(zombies.on('waveCleared', (e) => {
    if (!active()) return;
    svc.emit('waveCleared', { number: e.number, total: e.total, last: !!e.last, kills: e.kills });
    if (!e.last) {
      hud()?.callout?.(`Wave ${e.number} cleared`, `Next wave in ${Math.round(M().breather)} s · restock the gun`, 2800);
    }
  }));
  unsub.push(zombies.on('wavesComplete', () => {
    if (!active()) return;
    st.state = 'cleared';
    if (mg?.mounted) mg.dismount(false);
    restoreCap();
    log('cleared');
    boss.finish(() => svc.cleared());
  }));
  // It hits hard enough to throw a gunner out of the seat.
  const unseat = () => {
    if (!active() || guest()) return;
    if (st.owner === 1 && zombies.boss?.player === player) mg?.dismount(true);
    else if (st.owner > 1 && zombies.boss?.player === ctx.multiplayer?.remotes.get(st.owner)) st.owner = 0;
  };
  unsub.push(zombies.on('attack', e => { if (e.boss && e.phase === 'hit') unseat(); }));
  unsub.push(zombies.on('bossCharge', e => { if (e.phase === 'hit') unseat(); }));

  // ------------------------------------------------------------------ objective + markers + panel
  function updateObjective() {
    const n = zombies.waveNumber, ph = zombies.wavePhase, total = st.total;
    const left = zombies.waveRemaining + zombies.aliveCount;
    if (svc.strayed()) { svc.setObjective('Return to the camp', n > 0 ? `Wave ${n} of ${total}` : ''); return; }
    const waveSub = ph === 'active' ? `Wave ${n} of ${total} — ${left} remaining` : `Wave ${Math.min(total, n + 1)} of ${total} in ${Math.ceil(zombies.waveTimer)} s`;
    const fight = boss.objective();
    if (fight) {
      const plated = zombies.boss?.armoured;
      svc.setObjective(fight[0], plated ? 'Plated · Use the mounted gun or hit its head' : fight[1]);
      return;
    }
    if (!gunF() || occupied()) { svc.setObjective('Defend the checkpoint', waveSub); return; }
    if (mg?.mounted) { svc.setObjective(mg.rounds > 0 ? 'Hold the line' : 'Belt empty — dismount (E)', waveSub); return; }
    if (st.carrying) { svc.setObjective('Load the belt at the gun', waveSub); return; }
    if ((mg?.rounds ?? 1) <= 0) { svc.setObjective(st.crates.some((c) => c.belt) ? 'Fetch an ammo belt' : 'Out of belts — use your weapons', waveSub); return; }
    svc.setObjective(st.state === 'arrive' ? 'Man the gun' : 'Get back on the gun', st.state === 'arrive' ? 'They are coming down the field' : waveSub);
  }
  const mks = [];
  const mkr = (i) => (mks[i] ??= { key: '', pos: { x: 0, y: 0, z: 0 } });
  const last = { key: 'last-zombie', label: 'Last runner', pos: new THREE.Vector3(), color: '#ff8167', keepName: true };
  function markers() {
    const out = [];
    const threat = boss.marker();
    if (threat) out.push(threat);
    else if (zombies.wavePhase === 'active' && !zombies.waveRemaining && zombies.aliveCount === 1) {
      const runner = zombies.list.find(z => z.isAlive);
      if (runner) {
        last.pos.copy(runner.position);
        last.pos.y += runner.crawling || runner.isDown ? 1 : 2.3;
        out.push(last);
      }
    }
    if (!gunF() || mg?.mounted || occupied()) return out;
    const g = gunF().position;
    const needBelt = !st.carrying && (mg?.rounds ?? 1) <= 0;
    if (!needBelt) {
      const m = mkr(0);
      m.key = 'gun'; m.pos.x = g.x; m.pos.y = (g.y ?? 0) + 2.2; m.pos.z = g.z; m.label = st.carrying ? 'Load belt' : 'Gun'; m.color = '#e0745a'; m.glyph = '✚'; m.hideWithin = 1.6; m.keepName = true; m.distance = undefined;
      out.push(m);
    } else {
      let i = 1;
      for (const c of st.crates) {
        if (!c.belt) continue;
        const m = mkr(i++);
        m.key = 'crate' + i; m.pos.x = c.position.x; m.pos.y = (c.position.y ?? 0) + 1.2; m.pos.z = c.position.z; m.label = 'Belt'; m.color = '#d8b765'; m.glyph = ''; m.hideWithin = 1.2; m.keepName = true; m.distance = undefined;
        out.push(m);
      }
    }
    return out;
  }
  function updatePanel() {
    const spare = st.crates.filter((c) => c.belt).length;
    panel.set({
      mounted: !!mg?.mounted && active(), rounds: mg?.rounds ?? 0, beltSize: mg?.settings.beltSize ?? 150, spare,
      heat: mg?.heat ?? 0, locked: !!mg?.locked, carrying: st.carrying && active(), loading: st.loading,
      hint: (mg?.rounds ?? 1) > 0 ? '<b>LMB</b> fire · <b>E</b> dismount' : '<b>E</b> dismount · fetch a belt',
    });
  }

  function resetBelts() {
    gunF();
    const crates = cratesF();
    if (!st.crates.length && crates.length) { st.crates = crates.map((c) => ({ position: c.position, object3d: c.object3d, belt: true })); addCrateItems(); }
    for (const c of st.crates) { c.belt = true; c.carrier = 0; }
    st.owner = 0;
    st.carrying = false;
    st.loading = null;
    ensureGun();
    if (mg) { mg.reset(); }
  }

  // Clients request a seat or crate via the same prompt as solo. Delay the
  // camera switch until ownership arrives, so two survivors can't both sit.
  function near(remote, p) {
    return Math.hypot(remote.position.x - p.x, remote.position.z - p.z) <= 2.5;
  }
  function remoteAction(id, data, remote) {
    if (guest() || !active() || !mg || !remote || remote.isDead || !data) return;
    if (data.action === 'leave' && id === st.owner) { st.owner = 0; return; }
    if (data.action === 'spent') {
      if (id === st.owner && mg.rounds > 0 && data.rounds === mg.rounds - 1) {
        mg.receive(data);
        svc.stats().mgShots++;
      }
      return;
    }
    const carrying = st.crates.find(c => c.carrier === id);
    if (data.action === 'crate' && Number.isInteger(data.i)) {
      const crate = st.crates[data.i];
      if (crate?.belt && !carrying && id !== st.owner && near(remote, crate.position)) {
        crate.belt = false;
        crate.carrier = id;
      }
      return;
    }
    if (st.owner || !near(remote, gunF().position)) return;
    if (data.action === 'load' && carrying) {
      carrying.carrier = 0;
      mg.rounds = mg.settings.beltSize;
    } else if (data.action !== 'mount' || carrying || !mg.rounds) return;
    st.owner = id;
  }
  function snapshot() {
    if (!active() || !mg) return null;
    return {
      state: st.state, owner: st.owner, rig: mg.snapshot(),
      crates: st.crates.map(c => c.belt ? -1 : c.carrier),
    };
  }
  function receive(data) {
    if (!guest()) return;
    if (!data) {
      if (active()) enc.stop();
      return;
    }
    if (!['arrive', 'waves'].includes(data.state) || !data.rig || !Array.isArray(data.crates) ||
        !Number.isInteger(data.owner) || data.owner < 0 || data.owner > 4) return;
    if (!active()) resetBelts();
    if (!mg) return;
    const previous = st.owner;
    st.owner = data.owner;
    st.state = data.state;
    st.crates.forEach((c, i) => { c.belt = data.crates[i] === -1; });
    const carrying = data.crates.includes(localId());
    if (carrying && !st.carrying) hud()?.toast?.('Ammo belt · load it at the gun');
    st.carrying = carrying;
    if (st.owner !== localId() && mg.mounted) mg.dismount(false);
    // The seated player's local counter is ahead of the host by up to a
    // round trip. Don't roll it back on every snapshot or auto-remount
    // while waiting for the acknowledgement of a voluntary dismount.
    if (st.owner !== localId() || previous !== st.owner) mg.receive(data.rig);
    if (st.owner === localId() && previous !== st.owner && !mg.mount()) request({ action: 'leave' });
  }

  // ------------------------------------------------------------------ lifecycle
  const enc = {
    id: 'military',
    tagline: 'Hold the checkpoint',
    get strayDist() { return settings.campaign.strayDist; },
    get st() { return st; },
    get gun() { return ensureGun(); },
    get mg() { return mg; },
    get standIn() { return !!standIn; },
    get gunFeature() { return gunF(); },
    panel,
    remoteAction, snapshot, receive,
    guestUpdate(dt) {
      if (!active()) return;
      enc.tick(dt);
      hud()?.setWaypoints?.(markers());
    },
    init() { ensureGun(); },
    start(o = {}) {
      boss.reset();
      st.state = 'arrive';
      st.wave = (o.startWave ?? 1) - 1; st.total = M().waves.length;
      resetBelts();
      raiseCap();
      svc.setObjective('Man the gun', 'They are coming down the field');
      startWaves(o.bossNow ? 1.5 : M().firstDelay, o);
      log('arrive');
    },
    tick(dt) {
      boss.tick(dt);
      st.clock += dt;
      if (mg) mg.update(dt);
      updatePanel();
    },
    update(dt) {
      if (zombies.wavePhase === 'active') field?.update(dt);
      if (ctx.multiplayer?.active) {
        const remotes = ctx.multiplayer.remotes;
        const alive = id => remotes.has(id) && !remotes.get(id).isDead;
        for (const c of st.crates) {
          if (c.carrier && !alive(c.carrier)) { c.belt = true; c.carrier = 0; }
        }
        if (st.owner > 1) {
          const remote = remotes.get(st.owner);
          if (!alive(st.owner) || !near(remote, gunF().position)) st.owner = 0;
          else if (remote.pose) mg.receive({ yaw: remote.pose.yaw, pitch: remote.pose.pitch });
        }
      }
      st.perf.maxAlive = Math.max(st.perf.maxAlive, zombies.aliveCount);
      updateObjective();
    },
    onDeath() { boss.onDeath(); if (mg?.mounted) mg.dismount(false); },
    restartAtBoss() { enc.start({ startWave: M().waves.length, bossNow: true }); return true; },
    onRespawn() {
      // restart the encounter from the checkpoint: fresh belts, waves from 1
      const startWave = boss.retryWave(), total = M().waves.length;
      st.state = 'arrive'; st.wave = startWave - 1;
      resetBelts();
      raiseCap();
      hud()?.callout?.('Hold the line', startWave > 1 ? 'Final wave restarts' : `Waves restart · ${total} to go`, 4200);
      svc.setObjective('Get back on the gun', `Wave ${startWave} of ${total} incoming`);
      startWaves(M().firstDelay + 4, { startWave });
    },
    skipWave() {
      if (!active()) return false;
      return zombies.skipWave?.() ?? false;
    },
    /** M key: teleport to the gun and mount it. */
    debugMount() {
      ensureGun();
      if (!mg || occupied()) return false;
      if (mg.rounds <= 0) mg.loadBelt();
      return mg.mount() || mg.mounted;
    },
    markers,
    onCleared() { enc.stop(); st.state = 'cleared'; },
    stop() {
      boss.reset();
      if (mg?.mounted) mg.dismount(false);
      st.state = 'idle'; st.owner = 0; field = null; st.carrying = false; st.loading = null;
      interact.setSuppressed(false);
      panel.set({ mounted: false, carrying: false });
      restoreCap();
    },
    reset() { enc.stop(); if (mg) mg.reset(); for (const c of st.crates) c.belt = true; st.log.length = 0; },
    dispose() {
      enc.stop();
      boss.dispose();
      for (const u of unsub) u?.();
      for (const o of offs) o?.();
      mg?.dispose();
      panel.dispose();
      if (typeof window !== 'undefined' && window.removeEventListener) window.removeEventListener('keydown', onKey);
    },
  };
  return enc;
}

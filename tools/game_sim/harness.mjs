// Lane C2 game-flow harness: the REAL src/game (or a snapshot) + the REAL zombie system (live src/enemies or the
// frozen snapshot in ./snap/enemies) running headless in Node with a fake world / player / camera / HUD.
// Adapted from tools/boss_sim/harness.mjs (Lane A's), copied — not shared — so neither lane breaks the other.
//
//   const H = await boot({ game: 'src' | 'before', enemies: 'snap' | 'src', world: 'basic' | 'camps', seed })
//   H.step(seconds, dt?, eachFrame?)   H.events (game events)  H.hudLog  H.trace (canonical event trace)
import { overrides, ROOT } from './shim.mjs';
import fs from 'fs';
import * as THREE from 'three';
export { THREE, ROOT };

// ---------------------------------------------------------------- deterministic Math.random
export function seedRandom(seed = 1) {
  let a = seed >>> 0;
  Math.random = () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const paths = {
  game: { src: `${ROOT}/src/game`, before: `${ROOT}/tools/game_sim/snap/before/game` },
  enemies: { src: `${ROOT}/src/enemies`, snap: `${ROOT}/tools/game_sim/snap/enemies` },
};

export function makeWorld({ trees = true, camps = false } = {}) {
  const colliders = [];
  for (const a of [Math.PI * 0.5, Math.PI * 0.5 + 2.09, Math.PI * 0.5 + 4.19]) {
    const cx = Math.cos(a) * 6, cz = Math.sin(a) * 6;
    const tx = -Math.sin(a), tz = Math.cos(a);
    for (let i = -4; i <= 4; i++) colliders.push({ x: cx + tx * i * 0.48, z: cz + tz * i * 0.48, radius: 0.35, name: 'tent' });
  }
  colliders.push({ x: 0, z: 0, radius: 0.85, name: 'fire' });
  if (trees) {
    let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 260; i++) {
      const a = rnd() * Math.PI * 2, r = 16 + rnd() * 50;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      if (Math.abs(x) < 4 && z > 10) continue; // keep the trail open
      colliders.push({ x, z, radius: 0.3 + rnd() * 0.25, name: 'tree' });
    }
  }
  const pts = [];
  for (let s = 0; s <= 110; s++) pts.push(new THREE.Vector3(Math.sin(s / 15) * 2, 0, 122 - s));
  return {
    size: 400, colliders, raycastTargets: [],
    getHeightAt: () => 0,
    _pts: pts,
    camp: { position: new THREE.Vector3(0, 0, 0), radius: 11.6, triggerRadius: 14, fire: new THREE.Vector3(0, 0, 0) },
    spawn: { x: 0, z: 120, yaw: 0 },
  };
}

export function makePlayer(world) {
  const map = new Map();
  const emit = (t, p) => { for (const f of [...(map.get(t) ?? [])]) f(p); };
  let respawnPoint = null;
  const p = {
    position: new THREE.Vector3(world.spawn.x, 0, world.spawn.z),
    velocity: new THREE.Vector3(),
    radius: 0.35, health: 100, maxHealth: 100, isDead: false, enabled: true, yaw: 0, pitch: 0,
    isSprinting: false, isCrouching: false, god: false, movementLocked: false,
    damageLog: [], recoil: 0, lookClamp: null,
    flashlight: { on: true },
    on(t, f) { if (!map.has(t)) map.set(t, new Set()); map.get(t).add(f); return () => map.get(t).delete(f); },
    off(t, f) { map.get(t)?.delete(f); },
    emit,
    takeDamage(n, from) {
      if (p.isDead) return 0;
      p.damageLog.push({ n, from: from ? { x: from.x, z: from.z } : null });
      if (p.god) { emit('damage', { amount: n, fromPosition: from, health: p.health }); return n; }
      p.health -= n;
      emit('damage', { amount: n, fromPosition: from, health: p.health });
      if (p.health <= 0) { p.health = 0; p.isDead = true; emit('death', {}); }
      return n;
    },
    respawn() {
      const at = respawnPoint ?? world.spawn;
      p.health = 100; p.isDead = false; p.position.set(at.x, 0, at.z); p.velocity.set(0, 0, 0); p.yaw = at.yaw ?? 0;
      emit('respawn', {});
    },
    setRespawnPoint(q) { respawnPoint = q ? { ...q } : null; },
    get respawnPoint() { return respawnPoint ?? world.spawn; },
    teleport(x, z, yaw = p.yaw, pitch = 0) { p.position.set(x, 0, z); p.yaw = yaw; p.pitch = pitch; emit('teleport', {}); },
    addRecoil(a, b) { p.recoil += Math.abs(a) + Math.abs(b); },
    setMovementLocked(v) { p.movementLocked = !!v; },
    setLookClamp(c) { p.lookClamp = c ? { ...c } : null; },
    setViewOverride(fn) { p._viewOverride = fn ?? null; },
    setLook(y, pt = p.pitch) { p.yaw = y; p.pitch = pt; },
    step(dt) {
      p.position.x += p.velocity.x * dt; p.position.z += p.velocity.z * dt;
      const h = Math.hypot(p.velocity.x, p.velocity.z);
      if (h > 0) { const k = Math.max(0, h - 32 * dt) / h; p.velocity.x *= k; p.velocity.z *= k; }
      p.velocity.y = 0;
    },
  };
  return p;
}

const r2 = (v) => Math.round(v * 100) / 100;

/**
 * opts: { game: 'src'|'before', enemies: 'snap'|'src', world: 'basic'|'camps', seed, skip, settings, worldMod(world, THREE, createPolyTrail) }
 */
export async function boot(o = {}) {
  const gameDir = paths.game[o.game ?? 'src'];
  const enDir = paths.enemies[o.enemies ?? 'snap'];
  overrides.clear();
  overrides.set('/models/zombie_boss.glb', null); // deterministic: fallback boss
  seedRandom(o.seed ?? 1);
  const { createZombies } = await import(`${enDir}/index.js`);
  const { createGame } = await import(`${gameDir}/index.js`);
  const { createPolyTrail } = await import(`${gameDir}/trail.js`);
  const world = makeWorld({ trees: o.trees ?? true });
  world.trail = createPolyTrail(world._pts, 3);
  if (o.worldMod) o.worldMod(world, THREE, createPolyTrail);
  const player = makePlayer(world);
  const camera = new THREE.PerspectiveCamera(70, 16 / 9, 0.05, 600);
  const syncCam = () => {
    camera.position.set(player.position.x, 1.7, player.position.z);
    camera.rotation.set(player.pitch ?? 0, player.yaw ?? 0, 0, 'YXZ');
    camera.updateMatrixWorld(); camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
  };
  syncCam();
  const scene = new THREE.Scene();
  const clock = { t: 0, frame: 0 };
  const trace = [];
  const T = (...a) => trace.push([clock.frame, ...a]);
  const hudLog = [];
  const wp = { last: '' };
  const canonWp = (list) => list.map((m) => `${m.label ?? ''}|${m.color ?? ''}|${Number.isFinite(m.distance) ? Math.round(m.distance) : '-'}|${r2(m.pos.x)},${r2(m.pos.z)}`).join(' ; ');
  const hud_api = {
    setMessage: () => {},
    setObjective: (t, s) => { hudLog.push(['obj', t, s]); T('hud.obj', t ?? null, s ?? ''); },
    callout: (t, s) => { if (t) { hudLog.push(['callout', t, s]); T('hud.callout', t, s ?? ''); } },
    toast: (t) => { hudLog.push(['toast', t]); T('hud.toast', t); },
    setWaypoint: (pos, opt = {}) => { wp.cur = pos ? canonWp([{ ...opt, pos }]) : ''; },
    setWaypoints: (list) => { wp.cur = list?.length ? canonWp(list) : ''; },
    root: null,
  };
  const ctx = { scene, camera, world, player, hud_api };
  const zombies = await createZombies(ctx, { baseUrl: 'http://local/', prewarm: false, loadBoss: false, settings: o.zsettings });
  zombies.settings.pauseWhenUnlocked = false;
  zombies.settings.debugKeys = false;
  for (const t of ['wave', 'waveCleared', 'wavesComplete', 'wavesStopped', 'reset', 'bossIncoming', 'bossDeath'])
    zombies.on(t, (e) => T('z.' + t, e?.number ?? null));
  zombies.on('spawn', ({ zombie }) => T('z.spawn', zombie.type, r2(zombie.position.x), r2(zombie.position.z), zombie.isBoss ? 'boss' : ''));
  player.on('respawn', () => T('p.respawn', r2(player.position.x), r2(player.position.z), r2(player.yaw)));
  player.on('death', () => T('p.death'));
  const g = await createGame(ctx, { skip: o.skip ?? null, settings: o.settings });
  g.settings.pauseWhenUnlocked = false;
  g.settings.debugKeys = false;
  ctx.game = g;
  ctx.ammoBoxes = { restocks: 0, restock() { this.restocks++; T('ammo.restock'); } };
  const events = [];
  const GAME_EVENTS = ['phase', 'objective', 'wave', 'waveCleared', 'campReached', 'campCleared', 'checkpoint', 'bossIncoming', 'bossSpawn', 'bossPhase', 'bossDeath',
    'pathChoice', 'pathCommit', 'encounterStart', 'encounterCleared', 'campaignComplete', 'generator', 'blackout', 'mount', 'dismount', 'overheat', 'beltLoaded', 'beltPicked'];
  for (const t of GAME_EVENTS) g.on(t, (e) => {
    events.push({ t, e, time: clock.t });
    if (t === 'objective' || t === 'phase' || t === 'checkpoint') return; // already captured via hud / respawn trace
    T('g.' + t, JSON.stringify(e, (k, v) => (k === 'zombie' ? undefined : typeof v === 'number' ? r2(v) : v)) ?? '');
  });
  const step = (sec, dt = 1 / 30, each) => {
    const n = Math.round(sec / dt);
    for (let i = 0; i < n; i++) {
      clock.t += dt; clock.frame++;
      player.step(dt);
      syncCam();
      zombies.update(dt, clock.t);
      g.update(dt, clock.t);
      if (wp.cur !== wp.last && clock.frame % 15 === 0) { wp.last = wp.cur; T('hud.wp', wp.cur); }
      if (each && each() === true) return true;
    }
    return false;
  };
  return { ctx, world, player, zombies, game: g, events, step, clock, hudLog, trace, THREE, createPolyTrail };
}

let fails = 0, passes = 0;
export function check(name, cond, info = '') {
  if (cond) { passes++; console.log(`  ok   ${name}${info ? '  — ' + info : ''}`); }
  else { fails++; console.log(`  FAIL ${name}${info ? '  — ' + info : ''}`); }
}
export function summary() { console.log(`\n${passes} passed, ${fails} failed`); if (fails) process.exitCode = 1; return fails; }

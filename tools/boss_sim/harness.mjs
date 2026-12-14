// Shared harness: real src/enemies + src/game modules, fake world / player / camera (Node).
import { overrides, ROOT } from './shim.mjs';
import fs from 'fs';
import * as THREE from 'three';
const R = (p) => `${ROOT}/src/${p}`;
// src/game is imported lazily (another lane may be mid-edit; the enemy-only sims don't need it)
const ENEMIES = process.env.ENEMIES_DIR || R('enemies');
const { createZombies } = await import(`${ENEMIES}/index.js`);
let createGame = null, createPolyTrail = null;
try { ({ createPolyTrail } = await import(R('game/trail.js'))); } catch (e) { console.warn('[harness] game/trail.js unavailable:', e.message); }
export { THREE, overrides, ROOT };

export function makeWorld({ trees = true } = {}) {
  const colliders = [];
  // camp: three tent-ish walls of small circles + fire, like camp.json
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
  const trail = createPolyTrail ? createPolyTrail(pts, 3) : null;
  return {
    size: 400, colliders, raycastTargets: [],
    getHeightAt: () => 0,
    trail,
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
    isSprinting: false, isCrouching: false, god: false,
    damageLog: [], recoil: 0,
    on(t, f) { if (!map.has(t)) map.set(t, new Set()); map.get(t).add(f); return () => map.get(t).delete(f); },
    off(t, f) { map.get(t)?.delete(f); },
    takeDamage(n, from) {
      if (p.isDead) return 0;
      p.damageLog.push({ n, from: from ? { x: from.x, z: from.z } : null });
      if (p.god) return n;
      p.health -= n;
      if (p.health <= 0) { p.health = 0; p.isDead = true; emit('death', {}); }
      return n;
    },
    respawn() {
      const at = respawnPoint ?? world.spawn;
      p.health = 100; p.isDead = false; p.position.set(at.x, 0, at.z); p.velocity.set(0, 0, 0);
      emit('respawn', {});
    },
    setRespawnPoint(q) { respawnPoint = q ? { ...q } : null; },
    teleport(x, z, yaw = p.yaw) { p.position.set(x, 0, z); p.yaw = yaw; },
    addRecoil(a, b) { p.recoil += Math.abs(a) + Math.abs(b); },
    // integrate the velocity a knockback sets (like the controller: friction 32 m/s^2)
    step(dt) {
      p.position.x += p.velocity.x * dt; p.position.z += p.velocity.z * dt;
      const h = Math.hypot(p.velocity.x, p.velocity.z);
      if (h > 0) { const k = Math.max(0, h - 32 * dt) / h; p.velocity.x *= k; p.velocity.z *= k; }
      p.velocity.y = 0;
    },
  };
  return p;
}

export async function boot({ bossFile = 'missing', game = true, trees = true, settings, files = {} } = {}) {
  overrides.clear();
  for (const [k, v] of Object.entries(files)) overrides.set(k, v);
  if (bossFile === 'missing') overrides.set('/models/zombie_boss.glb', null);
  else if (bossFile && bossFile !== 'real') overrides.set('/models/zombie_boss.glb', fs.readFileSync(`${ROOT}/public/${bossFile}`));
  const world = makeWorld({ trees });
  const player = makePlayer(world);
  const camera = new THREE.PerspectiveCamera(70, 16 / 9, 0.05, 600);
  camera.position.set(0, 1.7, 120); camera.updateMatrixWorld(); camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
  const scene = new THREE.Scene();
  const hudLog = [];
  const hud_api = {
    setMessage: () => {}, setObjective: (t, s) => hudLog.push(['obj', t, s]), callout: (t, s) => t && hudLog.push(['callout', t, s]),
    toast: (t) => hudLog.push(['toast', t]), setWaypoint: () => {},
  };
  const ctx = { scene, camera, world, player, hud_api };
  const zombies = await createZombies(ctx, { baseUrl: 'http://local/', prewarm: false, settings });
  await new Promise((r) => setTimeout(r, 30));
  await zombies.loadBoss();
  zombies.settings.pauseWhenUnlocked = false;
  const events = [];
  for (const t of ['bossIncoming', 'bossSpawn', 'bossPhase', 'bossCharge', 'bossSlam', 'bossRoar', 'bossDeath', 'bossAdds', 'wave', 'waveCleared', 'wavesComplete', 'reset'])
    zombies.on(t, (e) => events.push({ t, phase: e?.phase, number: e?.number, result: e?.result, hit: e?.hit, count: e?.count, kind: e?.kind, time: clock.t }));
  const clock = { t: 0 };
  let g = null;
  if (game) {
    if (!createGame) ({ createGame } = await import(R('game/index.js')));
    g = await createGame(ctx, { skip: null });
    g.settings.pauseWhenUnlocked = false;
    ctx.game = g;
    ctx.ammoBoxes = { restocks: 0, restock() { this.restocks++; } };
  }
  const step = (sec, dt = 1 / 30, each) => {
    const n = Math.round(sec / dt);
    for (let i = 0; i < n; i++) {
      clock.t += dt;
      player.step(dt);
      camera.position.set(player.position.x, 1.7, player.position.z); camera.updateMatrixWorld(); camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
      zombies.update(dt, clock.t);
      g?.update(dt, clock.t);
      if (each && each() === true) return true;
    }
    return false;
  };
  return { ctx, world, player, zombies, game: g, events, step, clock, hudLog };
}

let fails = 0, passes = 0;
export function check(name, cond, info = '') {
  if (cond) { passes++; console.log(`  ok   ${name}${info ? '  — ' + info : ''}`); }
  else { fails++; console.log(`  FAIL ${name}${info ? '  — ' + info : ''}`); }
}
export function summary() { console.log(`\n${passes} passed, ${fails} failed`); if (fails) process.exitCode = 1; }

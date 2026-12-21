// Ambient trail spawns (phase 'trail'): zombies are seeded AHEAD of the player's progress along the
// trail, off to the sides in the trees, out of sight; a live budget that ramps with progress; stragglers
// far behind are culled so the budget recycles. A few are already shambling down the trail toward the
// player. Tunables: GAME.trail in ./config.js.
import * as THREE from 'three';
import { openGround } from './camps/approach.js';

const rand = (a, b) => a + Math.random() * (b - a);
const randIn = (r) => (Array.isArray(r) ? rand(r[0], r[1]) : r);
const lerp = (a, b, t) => a + (b - a) * t;
const _p = new THREE.Vector3();

function pickWeighted(mix) {
  let total = 0;
  for (const k in mix) total += Math.max(0, mix[k]);
  let r = Math.random() * total;
  for (const k in mix) { r -= Math.max(0, mix[k]); if (r <= 0) return k; }
  return 'shambler';
}

/**
 * Pure placement: a spot `ahead` metres along the trail past progress `s0`, `lateral` metres off the
 * centreline, satisfying every invariant. Returns { x, z, s, lateral, side } or null.
 *   env: { trail, camp, px, pz, half, isBlocked(x, z, r), inView(x, y, z) -> bool, heightAt(x, z) }
 *   cfg: GAME.trail (ahead, lateral, minPlayerDist, sightDist, campClearance, endMargin)
 *   o:   { ahead?, lateral?, tries?, ignoreView? } overrides (pre-seeding uses its own ranges)
 */
export function pickTrailSpot(env, cfg, s0, o = {}) {
  const { trail, camp, px, pz } = env;
  const ahead = o.ahead ?? cfg.ahead, lateral = o.lateral ?? cfg.lateral;
  const sMax = Math.min(s0 + ahead[1], trail.length - (cfg.endMargin ?? 0));
  const sMin = s0 + ahead[0];
  if (sMin > sMax) return null;
  const tries = o.tries ?? 14;
  const half = env.half ?? Infinity;
  const latMin = lateral[0];
  for (let i = 0; i < tries; i++) {
    const s = rand(sMin, sMax);
    const p = trail.sample(s);
    const side = Math.random() < 0.5 ? -1 : 1;
    const lat = rand(lateral[0], lateral[1]);
    const x = p.x - p.dirZ * lat * side, z = p.z + p.dirX * lat * side; // left normal = (-dirZ, dirX)
    if (Math.abs(x) > half || Math.abs(z) > half) continue;
    if (Math.hypot(x - px, z - pz) < cfg.minPlayerDist) continue;
    // stay off the trail (a winding trail can bring another section close)
    if (trail.closest(x, z).dist < latMin * 0.9) continue;
    if (camp && Math.hypot(x - camp.position.x, z - camp.position.z) < camp.radius + (cfg.campClearance ?? 0)) continue;
    if (env.isBlocked(x, z, 0.6)) continue;
    if (!o.ignoreView) {
      const y = env.heightAt ? env.heightAt(x, z) : p.y;
      if (Math.hypot(x - px, z - pz) < cfg.sightDist && env.inView(x, y + 0.9, z)) continue;
    }
    return { x, z, s, lateral: lat, side };
  }
  return null;
}

export function createTrailSpawner({ zombies, tc, player, world, settings }) {
  const C = () => settings.trail;
  const tracked = new Set();        // live trail zombies (pruned on death / despawn)
  const walkers = new Map();        // zombie -> seconds until next walk leg
  const st = { active: false, timer: 1.5, progress: 0, spawned: 0, culled: 0, rejected: 0 };

  const heightAt = (x, z) => { const h = world.getHeightAt?.(x, z); return Number.isFinite(h) ? h : 0; };
  const env = () => ({
    trail: tc.trail, camp: tc.camp,
    px: player.position.x, pz: player.position.z,
    half: (world.size ?? 400) / 2 - 3,
    isBlocked: (x, z, r) => !openGround(zombies, x, z, r),
    inView: (x, y, z) => zombies.inView?.(_p.set(x, y, z), 1.2) ?? false,
    heightAt,
  });

  const unsub = [
    zombies.on('despawn', ({ zombie }) => { tracked.delete(zombie); walkers.delete(zombie); }),
    zombies.on('death', ({ zombie }) => { tracked.delete(zombie); walkers.delete(zombie); }),
  ];

  function aliveCount() { let n = 0; for (const z of tracked) if (z.isAlive) n++; return n; }
  function budget(p) { const b = C().budget; return Math.round(lerp(b[0], b[1], THREE.MathUtils.clamp(p, 0, 1))); }

  function sendWalker(zb) {
    const trail = tc.trail;
    const zs = trail.closest(zb.position.x, zb.position.z).s;
    // head down the trail toward the player's side (lower arc length), landing on/near the path
    const target = trail.sample(Math.max(0, zs - C().walkerStep));
    const j = 1.5;
    return zb.walkTo?.(target.x + rand(-j, j), target.z + rand(-j, j));
  }

  function spawnAt(spot, type, walker) {
    const trail = tc.trail;
    const p = trail.sample(spot.s);
    // face back down the trail (toward where the player comes from) with some variation
    const heading = Math.atan2(-p.dirX, -p.dirZ) + rand(-0.9, 0.9);
    const zb = zombies.spawn(spot.x, spot.z, { type, rise: false, heading });
    if (!zb) return null;
    tracked.add(zb);
    st.spawned++;
    if (walker && sendWalker(zb)) walkers.set(zb, C().walkerRetarget * rand(0.8, 1.2));
    return zb;
  }

  /** Pre-seeded first encounter ~25-35 m down the trail (idle, may already be in view: they were always there). */
  function preseed() {
    const P = C().preseed;
    if (!P || !P.count) return 0;
    const e = env();
    const s0 = tc.trail.closest(e.px, e.pz).s;
    let n = 0;
    for (let i = 0; i < P.count; i++) {
      const spot = pickTrailSpot(e, C(), s0, { ahead: P.s, lateral: P.lateral, ignoreView: true, tries: 24 });
      if (!spot) continue;
      if (spawnAt(spot, P.types?.[i] ?? 'shambler', false)) n++;
    }
    return n;
  }

  function start() { st.active = true; st.timer = 2 + Math.random(); }
  function stop() { st.active = false; }
  /** Forget tracked zombies (the caller despawns them, e.g. zombies.despawnAll()). */
  function clear() { tracked.clear(); walkers.clear(); }

  function update(dt) {
    const trail = tc.trail;
    const px = player.position.x, pz = player.position.z;
    st.progress = trail.closest(px, pz).s;
    const p = st.progress / trail.length;
    const c = C();

    // cull stragglers far behind (not visible) so the budget recycles
    for (const zb of tracked) {
      if (!zb.isAlive) { tracked.delete(zb); walkers.delete(zb); continue; }
      const d = Math.hypot(zb.position.x - px, zb.position.z - pz);
      if (d < c.cullBehind) continue;
      const zs = trail.closest(zb.position.x, zb.position.z).s;
      if (zs > st.progress - c.cullProgressLag) continue;
      if (zb.visible && zombies.inView?.(_p.set(zb.position.x, zb.position.y + 0.9, zb.position.z), 1.2)) continue;
      tracked.delete(zb); walkers.delete(zb);
      zombies.despawn?.(zb);
      st.culled++;
    }

    // walkers: keep them shambling down the trail until they notice the player
    for (const [zb, t] of walkers) {
      if (!zb.isAlive || zb.aggro) { walkers.delete(zb); continue; }
      const nt = t - dt;
      if (nt <= 0) { sendWalker(zb); walkers.set(zb, c.walkerRetarget * rand(0.8, 1.2)); }
      else walkers.set(zb, nt);
    }

    if (!st.active || player.isDead) return;
    st.timer -= dt;
    if (st.timer > 0) return;
    st.timer = lerp(c.spawnInterval[0], c.spawnInterval[1], THREE.MathUtils.clamp(p, 0, 1)) * rand(0.7, 1.3);
    if (aliveCount() >= budget(p)) return;
    const spot = pickTrailSpot(env(), c, st.progress);
    if (!spot) { st.rejected++; st.timer = 0.6; return; }
    // composition follows where on the trail the zombie is placed (runners lurk in the last third)
    const ps = spot.s / trail.length;
    const type = pickWeighted(c.mix(ps));
    const walker = Math.random() < lerp(c.walkerChance[0], c.walkerChance[1], ps);
    spawnAt(spot, type, walker);
  }

  return {
    update, start, stop, clear, preseed, budget, aliveCount,
    tracked, walkers,
    get active() { return st.active; },
    get progress() { return st.progress; },
    stats() { return { alive: aliveCount(), budget: budget(st.progress / tc.trail.length), ...st }; },
    dispose() { for (const u of unsub) u?.(); },
  };
}

// Enemies module — zombie loading, pooling, AI, hit detection and the wave director.
// Contract: docs/PLAN.md "Module contracts". Tunables: ./config.js (live copy in .settings).
//
//   const zombies = await createZombies(ctx)
//   zombies.update(dt, elapsed)                       (every frame, after the player)
//   zombies.spawn(x, z, opts|type) -> Zombie | null   opts: { type, character, rise, aggro, heading, scale, hpScale, speedScale, crawling, force,
//                                                            personality, intro: 'transition' | false, walkId (gaits.js) }
//   zombies.raycast(raycaster) -> { zombie, point, distance, part, limb } | null
//   zombies.alert(position, radius)                   (gunshot noise etc.)
//   zombies.on(type, fn) -> unsubscribe               'spawn' 'hit' 'death' 'attack' 'aggro' 'scream' 'cripple'
//                                                     'knockdown' 'getup' 'beat' 'chain' 'revive'
//                                                     'despawn' 'wave' 'waveCleared' 'wavesComplete' 'wavesStopped' 'reset'
//   zombies.startWaves(opts?) / stop() / skipWave() / waveNumber / killAll(opts) / despawnAll() / despawn(zombie)
//   zombies.spawnAround(center, rMin, rMax, angle?, opts) -> Zombie | null   (ring spawn, out of sight)
//   zombies.canSpawn(x, z, r) / isBlocked(x, z, r) / inView(point, radius)  (placement helpers)
//   startWaves(opts): see director.js (maxWaves, waves table, anchor ring, quiet, startWave, boss …); no opts = endless legacy waves
//
// Boss (./boss.js, tunables SETTINGS.boss / TYPES.boss):
//   zombies.spawnBoss({ kind? (./bossKinds.js), siegeOf?, summon?, place?, route?, anchor?, angle?, ringMin?, ringMax?, x?, z?, dist?, intro? }) -> Boss | null
//   zombies.boss -> the live boss (or null)       zombies.bossInfo() -> { model: 'glb'|'fallback', ... }
//   zombies.debug.spawnBoss(opts?)                (default: 16 m ahead of the player)
//   events: 'bossIncoming' { wave, delay }  'bossSpawn' { zombie, maxHealth, source }  'bossPhase' { zombie, phase }
//           'bossCharge' { zombie, phase: 'windup'|'run'|'hit'|'crash'|'end', result? }  'bossSlam' { zombie, position, radius, hit }
//           'bossRoar' { zombie, kind: 'intro'|'charge'|'slam'|'gloat' }  'bossDeath' { zombie, position }
//   The boss model (models/zombie_boss.glb) loads in the background after boot and is re-checked when the
//   boss wave begins; if it is missing / static / incomplete, a scaled-up tinted deadman is used instead.
//   ?bossModel=fallback (or settings.bossModel = 'fallback') forces the fallback.
//
//   zombies.reviveNear(position, radius, n) -> Zombie[]   (mechanism for a future Reanimator / Rising Dead; unused)
//   zombies.reseed(seed) -> seed                     (all regular-zombie / director randomness: ./rng.js)
//
// Zombie: { object3d, position, health, maxHealth, state, type, character, crawling, isDead, isAlive, isDown,
//           personality, gait, takeDamage(amount, { part, limb, point, direction, pellets }) -> damage dealt,
//           knockdown(reason?) -> bool, revive({ healthFrac }) -> bool }
//
// ---- EVENTS (payloads; `zombie` is always the Zombie) — for the voices / HUD lanes --------------------------
//   'spawn'     { zombie }
//   'aggro'     { zombie }                                   first notices the player (also intro zombies)
//   'scream'    { zombie, reason }                           reason: 'aggro' | 'beat' (stop-and-scream at range)
//                                                            | 'chain' (answering another) | 'getup' | 'intro'
//   'chain'     { zombie, target, kind }                     `zombie` screamed, `target` answers: kind 'scream' | 'run'
//   'beat'      { zombie, kind, clip?, time? }               approach beats: kind 'pause' | 'hesitate' | 'stumble'
//                                                            | 'feint' | 'prowl' | 'transition' (intro figure turns)
//   'attack'    { zombie, phase: 'start'|'hit'|'miss', clip, damage?, combo }   clip: attack | attack_2 | neck_bite | bite_2
//   'hit'       { zombie, amount, part, limb, point, killed, headshot, down }   down = it was lying / getting up
//   'knockdown' { zombie, reason: 'hit'|'close'|'debug', part, playingDead, lieTime }   falls, NOT dead (no 'death')
//   'getup'     { zombie, phase: 'start'|'end', crawling? }  starts rising / upright again (or crawls off)
//   'cripple'   { zombie }                                   leg shot: now crawls
//   'death'     { zombie, position, part, headshot, clip, wasDown, personality }
//   'revive'    { zombie }                                   corpse rises (only via revive()/reviveNear())
//   'despawn'   { zombie }
//   + director / boss events below. A knocked-down zombie still counts as alive: no 'death', aliveCount unchanged.
import * as THREE from 'three';
import { SETTINGS, CHARACTERS, TYPES, PERSONALITIES } from './config.js';
import { loadZombieAssets, loadBossTemplate, buildFallbackBossTemplate } from './assets.js';
import { createZombieColliderGrid } from './grid.js';
import { createNav } from './nav.js';
import { createGaitDeck, WALK_IDS } from './gaits.js';
import { rayZombie, proxiesFor } from './hitboxes.js';
import { faceBudget } from './hollowRuntime.js';
import { Zombie, precomputeHips } from './zombie.js';
import { compileAsync, uploadTextures, drawnOnce, forceDraw } from '../game/gpuWarm.js';
import { Boss } from './boss.js';
import { BOSS_KINDS } from './bossKinds.js';
import { createDirector } from './director.js';
import { createWardrobe, dress } from './wardrobe.js';
import { rng, reseed, currentSeed, pickKey } from './rng.js';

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
        try { fn(payload); } catch (e) { console.error(`[zombies] '${type}' listener failed`, e); }
      }
    },
  };
}

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const _frustum = new THREE.Frustum();
const _pv = new THREE.Matrix4();
const _sphere = new THREE.Sphere();
const _c = new THREE.Vector3();
const _camPos = new THREE.Vector3();
const _body = { x: 0, z: 0, r: 0 };

/**
 * @param ctx  { scene, camera, world, player, renderer?, hud_api? }
 * @param opts { baseUrl?: string (default Vite BASE_URL), settings?: partial overrides, prewarm?: bool }
 */
export async function createZombies(ctx, opts = {}) {
  const { scene, camera, world, player } = ctx;
  if (!world || !player) throw new Error('[zombies] ctx.world and ctx.player are required');

  const settings = {
    ...SETTINGS, ...(opts.settings ?? {}),
    faces: { ...SETTINGS.faces, ...opts.settings?.faces },
    waves: { ...SETTINGS.waves, ...(opts.settings?.waves ?? {}) },
    boss: { ...SETTINGS.boss, ...(opts.settings?.boss ?? {}) },
  };
  try { const q = new URLSearchParams(location.search).get('bossModel'); if (q) settings.bossModel = q; } catch { /* non-browser */ }
  const params = new URLSearchParams(globalThis.location?.search);
  settings.wardrobe ??= params.get('wardrobe') === 'field';
  // Field wardrobe is the old civilian experiment. Explicit creature spawns
  // and the boss keep their own rigs. The regular campaign uses Hollow.
  settings.hollow = !settings.wardrobe || params.get('body') === 'hollow' ? params : null;
  const previewBody = (settings.hollow || settings.wardrobe) && params.get('body');
  const previewLook = settings.wardrobe && params.get('look');
  let wardrobe = createWardrobe(reseed(settings.rngSeed));
  function costume(zb, o, area) {
    if (!settings.wardrobe && !o.outfit && !zb.garment) return;
    const override = previewLook && (zb.isBoss ? !previewBody : previewBody === zb.character);
    const look = o.outfit ?? (override ? previewLook : settings.wardrobe ? wardrobe.next(area) : 'original');
    dress(zb, look);
  }
  const { templates } = await loadZombieAssets(settings, { baseUrl: opts.baseUrl });

  const hollow = templates.get('hollow')?.face;
  const faces = hollow?.config.motion ? faceBudget(hollow, settings.faces) : null;
  let faceSerial = 0;
  const walks = createGaitDeck();
  walks.reset(currentSeed());
  const emitter = createEmitter();
  const grid = createZombieColliderGrid(() => world.colliders);
  const nav = createNav(world, grid);
  const list = [];                 // active zombies (alive + corpses)
  const pools = new Map();         // character -> Zombie[] (released)
  const bossPools = new Map();     // boss template -> Boss[] (released)
  const bossSys = { bodies: new Map(), glb: null, fallback: null, loading: null, active: null, anchor: null };
  let knock = null;                // player knockback in progress { x, z, speed, t, time }
  let shakeSt = null;              // camera shake in progress { amp, t, dur }
  let frame = 0;
  const perf = { updateMs: 0, mixerUpdates: 0, visible: 0 };

  const heightAt = (x, z) => {
    const h = world.getHeightAt?.(x, z);
    return Number.isFinite(h) ? h : 0;
  };
  const halfExtent = () => Math.max(2, (world.size ?? 400) / 2 - settings.boundsMargin);
  const aliveCount = () => { let n = 0; for (const z of list) if (z.isAlive) n++; return n; };

  const clock = { t: 0 };           // game time (s) — attack de-sync gap, chain cooldown
  let chainAt = -1e9;
  const sys = {
    settings, world, player, grid, nav, heightAt, halfExtent, aliveCount, clock,
    get multiplayer() { return ctx.multiplayer; },
    screaming: 0,
    forcedPersonality: null,
    screamChain: (zb) => screamChain(zb),
    get hud() { return ctx.hud_api; },
    emit: (type, payload) => {
      if (type === 'death') director.onDeath(payload);
      else if (type === 'bossDeath') director.onBossDeath(payload);
      emitter.emit(type, payload);
    },
    spawnOutOfSight: (o) => spawnOutOfSight(o),
    spawnAround: (c, a, b, ang, o) => spawnAround(c, a, b, ang, o),
    killAllAlive: () => killAll(),
    spawnBoss: (o) => spawnBoss(o),
    prepareBoss: (kind) => prepareBoss(kind),
    summonAdds: (n, boss) => summonAdds(n, boss),
    knockPlayer: (x, z, k, fx, fz) => knockPlayer(x, z, k, fx, fz),
    shake: (amount, from) => shake(amount, from),
  };
  const director = createDirector(sys);

  // ------------------------------------------------------------------ spawning / pooling
  const bunkers = (world.network?.landmarks ?? []).filter((p) => p.exit);
  /**
   * May a zombie appear at (x, z)? Not touching anything solid, not inside a tent or a building, not in, behind
   * or on the doorstep of a return bunker, and only where it can walk to the squad.
   */
  function canSpawn(x, z, r = 0.6) {
    if (grid.blocked(x, z, r)) return false;
    for (const b of bunkers) {
      // Bunker space: +v faces the camp, the doors are at v = 3.
      const c = Math.cos(b.yaw), s = Math.sin(b.yaw), dx = x - b.x, dz = z - b.z;
      const u = c * dx - s * dz, v = s * dx + c * dz;
      if (Math.abs(u) < 14 && v < 8.5 && v > -40) return false;
    }
    return nav.reachable(x, z) && !nav.enclosed(x, z);
  }
  /** Crawlers belong to the camps: inside the clearing, among the tents. */
  function crawlerGround(x, z) {
    for (const c of world.camps ?? (world.camp ? [world.camp] : [])) {
      if (Math.hypot(x - c.position.x, z - c.position.z) <= (c.radius ?? 15) - settings.crawlerMargin) return true;
    }
    return false;
  }

  /** Skin per spawn: weights settings.skins.weights > CHARACTERS[k].weight > the template's (manifest) default. */
  function skinWeights() {
    const w = {};
    for (const [k, t] of templates) w[k] = settings.skins?.weights?.[k] ?? CHARACTERS[k]?.weight ?? t.def.weight ?? settings.skins?.defaultWeight ?? 0.3;
    return w;
  }
  function chooseCharacter(want) {
    if (want && templates.has(want)) return want;
    if (previewBody && templates.has(previewBody)) return previewBody;
    return pickKey(skinWeights(), templates.keys().next().value);
  }

  function acquire(key) {
    const pool = pools.get(key);
    if (pool?.length) return pool.pop();
    return new Zombie(sys, templates.get(key));
  }

  function enforceCorpseCap() {
    let corpses = 0;
    for (const z of list) if ((z.state === 'dead' || z.state === 'dying') && !z.isBoss) corpses++;
    for (let i = 0; i < list.length && corpses > settings.maxCorpses; i++) {
      if (list[i].state === 'dead' && !list[i].isBoss) { list[i].setState('sinking'); corpses--; }
    }
  }

  /** Spawn at (x, z). Returns the zombie, or null if maxAlive is reached (pass opts.force to ignore). */
  function spawn(x, z, o = {}) {
    if (typeof o === 'string') o = { type: o };
    if (o.type === 'boss') return spawnBoss({ x, z, ...o });
    if (!o.force && aliveCount() >= settings.maxAlive) return null;
    let type = o.type && TYPES[o.type] && !TYPES[o.type].boss ? o.type : 'shambler';
    // A crawler anywhere but in a camp becomes a walker. Copies of the host's horde and test spawns are exempt.
    if (type === 'crawler' && !o.force && !crawlerGround(x, z)) type = 'shambler';
    const p = { x, z };
    grid.resolve(p, TYPES[type].radius * 1.1, 2, true); // never start inside a trunk/rock
    // Replicas may first see a real attacker after it has crossed a breach.
    if (!ctx.multiplayer?.guest && world.campById?.('lodge')?.features?.lodge?.inside(p)) return null;
    const area = ctx.game?.phase === 'camp' ? ctx.game.camp?.id : 'trail';
    const look = o.outfit ?? (settings.wardrobe && !previewBody ? wardrobe.next(area) : null);
    const chosen = chooseCharacter(o.character);
    const regular = hollow && !o.character && !previewBody && !settings.wardrobe;
    const civilian = !o.character && !previewBody && look && look !== 'original' && templates.has('civilian');
    const zb = acquire(regular ? 'hollow' : civilian ? 'civilian' : chosen);
    // a few unaware trail zombies stand like a person and turn when the player comes close
    let intro = o.intro;
    if (intro === undefined && !o.aggro && !o.rise && type === 'shambler' && rng() < (settings.intro?.transitionChance ?? 0)) intro = 'transition';
    // Keep the seeded director's previous skin and idle draws. Hollow only
    // has one idle, so both branches of the alternate idle roll use it.
    const variants = templates.get(chosen).def.idleVariants;
    const idleVariants = regular && variants.length > 1 ? ['idle', 'idle'] : civilian ? variants : undefined;
    const walkId = Number.isInteger(o.walkId) && o.walkId >= -1 && o.walkId < WALK_IDS ? o.walkId : walks.next(list);
    zb.reset(p.x, p.z, { ...o, type, intro, idleVariants, walkId });
    if (zb.template.face) {
      zb.faceSeed = o.faceSeed ?? (currentSeed() ^ Math.imul(++faceSerial, 0x9e3779b9));
      zb.face = null;
      hollow.dress(zb, zb.faceSeed);
    }
    if (!zb.template.face) costume(zb, look ? { outfit: look } : o, area);
    zb.isAdd = !!o.add;
    if (o.heading === undefined) zb.root.rotation.y = Math.atan2(player.position.x - p.x, player.position.z - p.z) + (rng() - 0.5) * 1.2;
    scene.add(zb.root);
    list.push(zb);
    enforceCorpseCap();
    emitter.emit('spawn', { zombie: zb });
    return zb;
  }

  /** Spawn on a ring around the player beyond fog range, preferring spots behind the camera. */
  function spawnOutOfSight(o = {}) {
    const half = halfExtent() - 1;
    const p = player.position;
    const yaw = player.yaw ?? 0;
    const behind = yaw; // camera forward is (-sin yaw, -cos yaw) -> behind = angle of (+sin, +cos)
    let best = null, bestScore = -Infinity;
    for (let i = 0; i < 24; i++) {
      const a = i < 12 ? behind + (rng() - 0.5) * 2.6 : rng() * Math.PI * 2;
      const r = settings.spawnMinDist + rng() * (settings.spawnMaxDist - settings.spawnMinDist);
      let x = p.x + Math.sin(a) * r, z = p.z + Math.cos(a) * r;
      const clamped = Math.abs(x) > half || Math.abs(z) > half;
      x = THREE.MathUtils.clamp(x, -half, half);
      z = THREE.MathUtils.clamp(z, -half, half);
      if (!canSpawn(x, z)) continue;
      const d = Math.hypot(x - p.x, z - p.z);
      if (d < 20) continue;
      let score = Math.min(d, settings.spawnMaxDist);
      if (clamped) score -= 15;
      _c.set(x, heightAt(x, z) + 0.9, z);
      if (inView(_c, 1.2)) score -= 40;
      if (score > bestScore) { bestScore = score; best = { x, z }; if (!clamped && i < 12 && score > settings.spawnMinDist - 1) break; }
    }
    if (!best) return null;
    return spawn(best.x, best.z, o);
  }

  /**
   * Spawn on a ring [rMin, rMax] around `center` (e.g. the camp's tree line), preferring the
   * direction `angle` (radians, atan2(dx, dz) convention), never inside colliders / outside the map /
   * near the player, and preferably out of view (in-view spots beyond fog range rise from the ground).
   */
  function spawnAround(center, rMin, rMax, angle = rng() * Math.PI * 2, o = {}) {
    const half = halfExtent() - 1;
    const p = player.position;
    const minPlayer = o.ringMinPlayer ?? settings.ringMinPlayerDist;
    let best = null, bestScore = -Infinity;
    for (let i = 0; i < 18; i++) {
      const a = i < 10 ? angle + (rng() - 0.5) * 0.9 : rng() * Math.PI * 2;
      const r = rMin + rng() * (rMax - rMin);
      const x = center.x + Math.sin(a) * r, z = center.z + Math.cos(a) * r;
      if (Math.abs(x) > half || Math.abs(z) > half) continue;
      if (!canSpawn(x, z) || (o.type === 'crawler' && !o.force && !crawlerGround(x, z))) continue;
      const d = Math.hypot(x - p.x, z - p.z);
      if (d < minPlayer) continue;
      _c.set(x, heightAt(x, z) + 0.9, z);
      const seen = inView(_c, 1.2);
      let score = i < 10 ? 10 : 0;
      // ringSeenOk: close rings may use an in-view spot (the zombie rises from the ground) rather than fail
      if (seen) score -= o.ringSeenOk ? 15 : d < settings.spawnMinDist ? 60 : 20;
      if (score > bestScore) { bestScore = score; best = { x, z, seen }; if (score >= 10) break; }
    }
    if (!best || bestScore < -40) return null; // only in-view spots inside fog range: try again later
    return spawn(best.x, best.z, { rise: best.seen || o.type === 'crawler', ...o });
  }

  function inView(point, radius) {
    _pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    _frustum.setFromProjectionMatrix(_pv);
    return _frustum.intersectsSphere(_sphere.set(point, radius));
  }

  function releaseToPool(zb) {
    if (zb.template.face) faces?.remove(zb);
    if (zb.isBoss) {
      let bp = bossPools.get(zb.template);
      if (!bp) bossPools.set(zb.template, (bp = []));
      if (!bp.includes(zb)) bp.push(zb);
      return;
    }
    let pool = pools.get(zb.template.key);
    if (!pool) pools.set(zb.template.key, (pool = []));
    pool.push(zb);
  }

  /**
   * A zombie screamed: up to settings.chain.max nearby zombies answer (scream back or break into a run).
   * Cheap (one pass over the list) and capped by a global cooldown so screams don't cascade.
   */
  function screamChain(src) {
    const C = settings.chain;
    if (!C || !(C.max > 0) || clock.t - chainAt < (C.cooldown ?? 2)) return 0;
    const cand = [];
    for (const zb of list) {
      if (zb === src || zb.isBoss || !zb.isAlive || zb.isDown || zb.answered) continue;
      if (zb.state !== 'idle' && zb.state !== 'wander' && zb.state !== 'chase' && zb.state !== 'intro') continue;
      if (zb.state === 'chase' && zb.gait === 'run') continue;
      const d = Math.hypot(zb.position.x - src.position.x, zb.position.z - src.position.z);
      if (d <= C.radius) cand.push([d, zb]);
    }
    if (!cand.length) return 0;
    cand.sort((a, b) => a[0] - b[0]);
    chainAt = clock.t;
    let n = 0;
    for (const [, zb] of cand) {
      if (n >= C.max) break;
      if (rng() >= (C.chance ?? 1)) continue;
      n++;
      zb.answered = true;
      const far = zb.distToPlayer() > (settings.beats?.minDist ?? 8);
      const walker = !zb.crawling && zb.cfg.moveClip !== 'run';
      let kind = 'run';
      if (zb.state === 'intro') { zb.becomeAggro(false); kind = 'turn'; }
      else {
        const wasUnaware = !zb.aggro;
        if (wasUnaware) { zb.aggro = true; emitter.emit('aggro', { zombie: zb }); }
        if (far && !zb.crawling && rng() < (C.scream ?? 0.4) && zb.tryScream('chain', walker ? 'run' : null)) kind = 'scream';
        else {
          if (walker) zb.setGait('run');
          if (zb.state !== 'chase') zb.enterChase(0.3);
        }
      }
      emitter.emit('chain', { zombie: src, target: zb, kind });
    }
    return n;
  }

  /**
   * Revive up to n corpses (state 'dying' / 'dead', regular zombies) within radius of position, nearest first.
   * Mechanism for a future Reanimator boss / "Rising Dead" modifier — nothing in the game calls it yet.
   */
  function reviveNear(position, radius = 10, n = 1, o = {}) {
    const out = [];
    const c = [];
    for (const zb of list) {
      if (zb.isBoss || (zb.state !== 'dead' && zb.state !== 'dying')) continue;
      const d = Math.hypot(zb.position.x - position.x, zb.position.z - position.z);
      if (d <= radius) c.push([d, zb]);
    }
    c.sort((a, b) => a[0] - b[0]);
    for (const [, zb] of c) { if (out.length >= n) break; if (zb.revive(o)) out.push(zb); }
    return out;
  }

  /** Kill every live zombie (death animations play). opts.instant -> despawnAll(). */
  function killAll(o = {}) {
    if (o.instant) return despawnAll();
    for (const zb of list) if (zb.isAlive) zb.kill({ part: 'body' });
  }

  /** Remove one zombie immediately (no animation), back to the pool. */
  function despawn(zb) {
    const i = list.indexOf(zb);
    if (i < 0) return false;
    list.splice(i, 1);
    zb.release(); // setState('pooled') releases its scream slot
    releaseToPool(zb);
    return true;
  }

  /** Remove everything immediately (no animation), back to the pool. */
  function despawnAll() {
    for (const zb of list) { zb.release(); releaseToPool(zb); }
    list.length = 0;
    sys.screaming = 0;
  }

  // ------------------------------------------------------------------ boss
  function fallbackBossTemplate() {
    if (bossSys.fallback) return bossSys.fallback;
    const base = templates.get(CHARACTERS.boss.fallback.from) ?? templates.values().next().value;
    bossSys.fallback = buildFallbackBossTemplate(base, settings);
    return bossSys.fallback;
  }
  /** Kinds with a regular character's body: a scaled-up copy with its own materials. */
  function bossTemplate(kind) {
    const base = templates.get(BOSS_KINDS[kind]?.body);
    if (base) {
      if (!bossSys.bodies.has(base.key)) {
        bossSys.bodies.set(base.key, buildFallbackBossTemplate(base, settings, { tint: [1, 1, 1], emissive: 0, source: base.key }));
      }
      return bossSys.bodies.get(base.key);
    }
    if (settings.bossModel !== 'fallback' && bossSys.glb) return bossSys.glb;
    return fallbackBossTemplate();
  }

  /** Background load of models/zombie_boss.glb (never rejects; null -> fallback). bust = re-check. */
  function loadBoss({ bust = false } = {}) {
    if (bossSys.glb) return Promise.resolve(bossSys.glb);
    if (bossSys.loading) return bossSys.loading;
    if (settings.bossModel === 'fallback') return Promise.resolve(null);
    bossSys.loading = loadBossTemplate(settings, { baseUrl: opts.baseUrl, bust })
      .then((t) => {
        if (t) {
          bossSys.glb = t;
          console.info(`[zombies] boss model loaded (${CHARACTERS.boss.file}, ${t.height.toFixed(2)} m authored, scale ${t.bossScale.toFixed(2)})`);
          prewarmBoss(t);
        }
        return t;
      })
      .catch(() => null)
      .finally(() => { bossSys.loading = null; });
    return bossSys.loading;
  }

  /** Called when the boss wave begins: re-check the asset, compile the boss shaders. */
  function prepareBoss(kind) {
    if (!bossSys.glb) loadBoss({ bust: true });
    prewarmBoss(bossTemplate(kind));
  }

  /** Boss shaders / textures / pipelines (see warmCharacter). Once per template; returns the promise. */
  function prewarmBoss(t) {
    if (!t || !ctx.renderer?.compileAsync) return Promise.resolve();
    precomputeHips(t, settings);
    return (t._warmP ??= warmCharacter(t, true));
  }

  /**
   * GPU warm-up of one character: a pooled instance is drawn for a couple of real frames ~500 m below the
   * camera (frustumCulled = false everywhere, so it is drawn — and its shadow-depth variant too — but every
   * vertex is outside the view and the shadow cameras), after its textures are uploaded and its programs
   * compiled (render-target matched). Includes the boss's eye sprites and slam ring. Nothing shows.
   */
  async function warmCharacter(t, boss) {
    const r = ctx.renderer;
    const zb = boss ? acquireBoss(t) : acquire(t.key); // the pooled boot instance (no reset(): no rng use)
    if (settings.wardrobe) dress(zb, boss ? 'shelf' : 'ranger');
    if (boss) t._warm = true;
    zb.model.scale.setScalar(boss ? (t.bossScale ?? 1.5) : 1);
    zb.root.position.set(camera.position.x, camera.position.y - 500, camera.position.z);
    const ring = boss ? zb.wave?.mesh : null;
    if (ring) zb.root.add(ring);
    scene.add(zb.root);
    const restore = forceDraw(zb.root);
    try {
      zb.mixer.update(0);
      uploadTextures(r, zb.root);
      await compileAsync(r, zb.root, camera, scene);
      await drawnOnce(zb.root);
      // Upload the other outfits on separate loading frames, before a wave.
      if (t.face) {
        const garment = zb.meshes[t.face.clothes];
        for (const suit of t.face.wardrobe) {
          if (suit.material === garment.material) continue;
          garment.material = suit.material;
          garment.geometry = suit.geometries[0];
          uploadTextures(r, garment);
          await drawnOnce(garment);
        }
      }
      if (t.suits) {
        const skin = zb.meshes[0];
        for (const suit of t.suits.values()) {
          if (suit.material === skin.material) continue;
          skin.material = suit.material;
          skin.geometry = suit.geometry;
          uploadTextures(r, skin);
          await drawnOnce(skin);
        }
      }
    } catch (e) { console.warn('[zombies] prewarm failed', e); }
    restore();
    zb.root.visible = false;
    if (ring) { ring.removeFromParent(); ring.visible = false; }
    if (zb.state === 'pooled') { zb.root.removeFromParent(); releaseToPool(zb); }
  }

  function acquireBoss(t) {
    const pool = bossPools.get(t);
    if (pool?.length) return pool.pop();
    return new Boss(sys, t);
  }

  /**
   * Spawn the boss. o: { anchor{x,z}, angle (atan2(dx,dz) from the anchor), ringMin, ringMax } = on a ring
   * around the anchor (tree line); or { x, z }; or nothing = `dist` (16) m ahead of the player.
   * intro: false skips the tree-line roar.
   */
  function spawnBoss(o = {}) {
    const t = bossTemplate(o.kind);
    if (!t) return null;
    const half = halfExtent() - 2;
    const p = player.position;
    const clear = TYPES.boss.radius + 0.5;
    let spot = null;
    if (Number.isFinite(o.x) && Number.isFinite(o.z)) spot = { x: o.x, z: o.z };
    else if (o.anchor) {
      const a0 = Number.isFinite(o.angle) ? o.angle : Math.random() * Math.PI * 2;
      const r0 = o.ringMin ?? 30, r1 = o.ringMax ?? 38;
      let bestScore = -Infinity;
      for (let i = 0; i < 40; i++) {
        const a = a0 + (i < 24 ? (Math.random() - 0.5) * (0.5 + i * 0.04) : (Math.random() - 0.5) * Math.PI);
        const r = r0 + Math.random() * (r1 - r0);
        const x = o.anchor.x + Math.sin(a) * r, z = o.anchor.z + Math.cos(a) * r;
        if (Math.abs(x) > half || Math.abs(z) > half) continue;
        if (!canSpawn(x, z, clear)) continue;
        const d = Math.hypot(x - p.x, z - p.z);
        if (d < settings.ringMinPlayerDist) continue;
        const score = -Math.abs(wrap(a - a0)) * 10 + (grid.blocked(x, z, clear + 1.5) ? -3 : 0);
        if (score > bestScore) { bestScore = score; spot = { x, z }; }
      }
    }
    if (!spot) {
      const yaw = player.yaw ?? 0, dist = o.dist ?? 16;
      spot = { x: p.x - Math.sin(yaw) * dist, z: p.z - Math.cos(yaw) * dist };
    }
    spot.x = THREE.MathUtils.clamp(spot.x, -half, half);
    spot.z = THREE.MathUtils.clamp(spot.z, -half, half);
    for (let i = 0; i < 4; i++) grid.resolve(spot, TYPES.boss.radius + 0.1, 3, true);

    const zb = acquireBoss(t);
    zb.reset(spot.x, spot.z, {
      intro: o.intro, hpScale: o.hpScale, kind: o.kind, scale: o.scale,
      siegeOf: o.siegeOf, summon: o.summon, place: o.place, route: o.route,
    });
    costume(zb, o, 'boss');
    zb.isAdd = false;
    zb.root.rotation.y = Math.atan2(p.x - spot.x, p.z - spot.z);
    zb.root.removeFromParent();
    scene.add(zb.root);
    list.push(zb);
    bossSys.active = zb;
    bossSys.anchor = o.anchor ? { x: o.anchor.x, z: o.anchor.z } : null;
    emitter.emit('spawn', { zombie: zb });
    emitter.emit('bossSpawn', { zombie: zb, maxHealth: zb.maxHealth, position: zb.position.clone(), source: t.source, wave: o.wave ?? null, kind: zb.kind, name: zb.displayName, hint: zb.hint });
    return zb;
  }

  /** The boss calls a pack of runners from the tree line (around the camp anchor, else around itself). */
  function summonAdds(n, boss) {
    const S = settings.boss.slam;
    const c = bossSys.anchor ?? { x: boss.position.x, z: boss.position.z };
    const ang = Math.random() * Math.PI * 2;
    let made = 0;
    for (let i = 0; i < n; i++) {
      const o = { type: 'runner', aggro: true, force: true, add: true, hpScale: S.addsHpScale ?? 1, speedScale: S.addsSpeedScale ?? 1 };
      let zb = spawnAround(c, S.addsRing[0], S.addsRing[1], ang + (i - n / 2) * 0.18, o);
      if (!zb) zb = spawnOutOfSight(o);
      if (zb) made++;
    }
    emitter.emit('bossAdds', { zombie: boss, count: made });
    return made;
  }

  /** Shove the player away from (fromX, fromZ) (optionally blended with direction fx, fz). k: { speed, time, up }. */
  function knockPlayer(fromX, fromZ, k, fx, fz) {
    if (!k || !player.velocity || player.isDead) return;
    let dx = player.position.x - fromX, dz = player.position.z - fromZ;
    let l = Math.hypot(dx, dz) || 1;
    dx /= l; dz /= l;
    if (Number.isFinite(fx)) { dx = dx * 0.4 + fx * 0.6; dz = dz * 0.4 + fz * 0.6; l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l; }
    knock = { x: dx, z: dz, speed: k.speed, t: 0, time: k.time };
    if (k.up) player.velocity.y = Math.max(player.velocity.y, k.up);
  }
  function updateKnock(dt) {
    if (!knock) return;
    if (player.isDead || !player.velocity) { knock = null; return; }
    knock.t += dt;
    const f = 1 - knock.t / knock.time;
    if (f <= 0) { knock = null; return; }
    const v = knock.speed * (0.45 + 0.55 * f);
    player.velocity.x = knock.x * v;
    player.velocity.z = knock.z * v;
  }

  /** Small camera shake via the player's recoil channel (recovers by itself). */
  function shake(amount, from) {
    if (!(amount > 0) || !player.addRecoil) return;
    const d = from ? Math.hypot(from.x - player.position.x, from.z - player.position.z) : 0;
    const amp = amount * THREE.MathUtils.clamp(1.25 - d / 30, 0.2, 1);
    if (!shakeSt || amp > shakeSt.amp * (1 - shakeSt.t / shakeSt.dur)) shakeSt = { amp, t: 0, dur: 0.45 + 0.4 * amount };
  }
  function updateShake(dt) {
    if (!shakeSt) return;
    shakeSt.t += dt;
    const f = 1 - shakeSt.t / shakeSt.dur;
    if (f <= 0 || player.isDead) { shakeSt = null; return; }
    const a = shakeSt.amp * f * f;
    player.addRecoil((Math.random() - 0.5) * 0.02 * a, (Math.random() - 0.5) * 0.014 * a);
  }

  function bossInfo() {
    const t = bossTemplate();
    return {
      model: t?.source ?? null, glbLoaded: !!bossSys.glb, forcedFallback: settings.bossModel === 'fallback',
      scale: t?.bossScale ?? null, authoredHeight: t?.height ?? null, headRadius: t?.headRadius ?? null,
      clips: t ? [...t.clips.keys()] : [],
      active: bossSys.active?.isAlive ? { state: bossSys.active.state, phase: bossSys.active.phase, health: bossSys.active.health, maxHealth: bossSys.active.maxHealth } : null,
    };
  }

  /** Noise at `position` (e.g. gunshot): unaware zombies within `radius` start hunting. */
  function alert(position, radius = settings.gunshotRadius) {
    if (ctx.multiplayer?.guest) return ctx.multiplayer.reportNoise(radius);
    const r2 = radius * radius;
    for (const zb of list) {
      if (!zb.isAlive) continue;
      const dx = zb.position.x - position.x, dz = zb.position.z - position.z;
      if (dx * dx + dz * dz <= r2) zb.becomeAggro(true);
    }
  }

  function nearest(position, maxDist = Infinity) {
    let best = null, bd = maxDist;
    for (const zb of list) {
      if (!zb.isAlive) continue;
      const d = Math.hypot(zb.position.x - position.x, zb.position.z - position.z);
      if (d < bd) { bd = d; best = zb; }
    }
    return best;
  }

  // ------------------------------------------------------------------ hit detection
  /**
   * Nearest zombie hit by raycaster.ray within [near, far], using bone-attached sphere/capsule
   * proxies. Returns { zombie, point, distance, part: 'head'|'body'|'limb', limb: 'arm'|'leg'|null } or null.
   */
  function raycast(raycaster) {
    const ray = raycaster.ray ?? raycaster;
    const near = raycaster.near ?? 0;
    const far = raycaster.far ?? Infinity;
    let best = null, bestT = far;
    for (const zb of list) {
      if (!zb.isAlive) continue;
      const s = zb.scale, tp = zb.template;
      zb.boundCenter(_c);                 // the hips when lying (body up to ~2 m from the root)
      const R = (tp.boundR ?? 1.5) * s;
      if (ray.distanceSqToPoint(_c) > R * R) continue;
      const along = (_c.x - ray.origin.x) * ray.direction.x + (_c.y - ray.origin.y) * ray.direction.y + (_c.z - ray.origin.z) * ray.direction.z;
      if (along < near - R || along > bestT + R) continue;
      zb.root.updateWorldMatrix(true, true); // bones current for this frame
      const hit = rayZombie(ray, zb.bones, tp.headRadius, s, bestT, proxiesFor(tp), tp.headLocal ?? tp.headOffset ?? null);
      if (hit && hit.t >= near && hit.t < bestT) {
        bestT = hit.t;
        best = { zombie: zb, part: hit.part, limb: hit.limb, distance: hit.t };
      }
    }
    if (best) best.point = ray.at(best.distance, new THREE.Vector3());
    return best;
  }

  // ------------------------------------------------------------------ frame
  /** A zombie lying on the ground (`down`) is a fixed obstacle: the others are pushed around its body. */
  function separateFromBody(down, m) {
    if (down.isDown && m.isDown) return;
    const c = down.bodyCircle(_body);
    const dx = m.position.x - c.x, dz = m.position.z - c.z;
    const Rp = c.r + m.radius + 0.35;
    if (Math.abs(dx) > Rp || Math.abs(dz) > Rp) return;
    const d2 = dx * dx + dz * dz;
    if (d2 >= Rp * Rp) return;
    const d = Math.sqrt(d2);
    const nx = d > 1e-4 ? dx / d : 1, nz = d > 1e-4 ? dz / d : 0;
    const w = (Rp - d) / Rp;
    m.sepX += nx * w * 2.5; m.sepZ += nz * w * 2.5;
    const min = c.r + m.radius;
    if (d < min) {
      m.position.x += nx * (min - d); m.position.z += nz * (min - d);
      resolveOverlap(m);
    }
  }

  function resolveOverlap(z) {
    if (z.floor) z.floor.constrain(z.position, z.radius);
    else grid.resolve(z.position, z.radius);
  }

  function separation() {
    const R = settings.separationRadius;
    for (const zb of list) { zb.sepX = 0; zb.sepZ = 0; }
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      if (!a.isAlive) continue;
      for (let j = i + 1; j < list.length; j++) {
        const b = list[j];
        if (!b.isAlive || a.climb || b.climb || a.floor !== b.floor) continue;
        if (a.isDown) { separateFromBody(a, b); continue; }
        if (b.isDown) { separateFromBody(b, a); continue; }
        const Rp = Math.max(R, a.radius + b.radius + 0.15); // the boss is wider than R
        const dx = a.position.x - b.position.x, dz = a.position.z - b.position.z;
        if (Math.abs(dx) > Rp || Math.abs(dz) > Rp) continue;
        const d2 = dx * dx + dz * dz;
        if (d2 >= Rp * Rp) continue;
        const d = Math.sqrt(d2);
        const nx = d > 1e-4 ? dx / d : Math.cos(i * 2.4), nz = d > 1e-4 ? dz / d : Math.sin(i * 2.4);
        const w = (Rp - d) / Rp;
        // heavier one (boss) yields less: shares sum to 1 (0.5 / 0.5 for two regulars)
        const ma = a.mass ?? 1, mb = b.mass ?? 1, sa = mb / (ma + mb), sb = ma / (ma + mb);
        a.sepX += nx * w * 2 * sa; a.sepZ += nz * w * 2 * sa;
        b.sepX -= nx * w * 2 * sb; b.sepZ -= nz * w * 2 * sb;
        // hard overlap: split the correction
        const min = a.radius + b.radius;
        if (d < min) {
          const push = min - d;
          a.position.x += nx * push * sa; a.position.z += nz * push * sa;
          b.position.x -= nx * push * sb; b.position.z -= nz * push * sb;
          resolveOverlap(a);
          resolveOverlap(b);
        }
      }
    }
  }

  function update(dt /* , elapsed */) {
    const squad = ctx.multiplayer;
    if (ctx.game?.gameOver || (!squad?.active && settings.pauseWhenUnlocked && !player.enabled && !player.isDead)) return;
    const t0 = performance.now();
    frame++;
    clock.t += dt;
    const playerDead = !!player.isDead;
    const f = { playerDead, frame };

    // Replicas still run culling, skinning and face animation below.
    if (squad?.guest) squad.updateReplicas(dt);
    else {
      nav.update(dt);
      separation();
      for (let i = list.length - 1; i >= 0; i--) {
        const zb = list[i];
        if (squad?.active) {
          zb.targetPlayer = zb.huntRoute?.defender?.(zb.position) ?? squad.nearestPlayer(zb.position);
          f.playerDead = zb.targetPlayer.isDead;
        }
        if (zb.update(dt, f)) { list.splice(i, 1); releaseToPool(zb); }
      }
    }

    // visibility (manual frustum test — skinned meshes have frustumCulled = false), LOD'd animation
    _pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    _frustum.setFromProjectionMatrix(_pv);
    camera.getWorldPosition(_camPos);
    let mixerUpdates = 0, visible = 0;
    for (const zb of list) {
      const s = zb.scale, tp = zb.template;
      zb.boundCenter(_c);
      const d = _c.distanceTo(_camPos);
      const inFrustum = _frustum.intersectsSphere(_sphere.set(_c, (tp.boundR ?? settings.frustumPad) * s));
      const vis = inFrustum || d < settings.alwaysVisibleDist;
      zb.root.visible = vis;
      zb.visible = vis;
      if (vis) visible++;
      zb.mixerEvery = !vis ? 4 : d > settings.mixerFarDist ? 3 : d > settings.mixerFullRateDist ? 2 : 1;
      zb.setShadows(d < settings.shadowDist);
      if (zb.animate(dt, frame)) mixerUpdates++;
      if (faces && tp.face && inFrustum) faces.consider(zb, _camPos, _frustum, d);
    }

    faces?.update(clock.t);
    if (!squad?.guest) {
      f.playerDead = playerDead && !(squad?.active && squad.livingCount);
      director.update(dt, f);
    }
    updateKnock(dt);
    updateShake(dt);
    perf.mixerUpdates = mixerUpdates;
    perf.visible = visible;
    perf.updateMs += (performance.now() - t0 - perf.updateMs) * 0.1;
  }

  // ------------------------------------------------------------------ player hooks
  const unsubs = [];

  /** Despawn everything, stop the waves, emit 'reset' (src/game calls this on respawn). */
  function resetAll() {
    despawnAll();
    director.stop();
    knock = null; shakeSt = null;
    emitter.emit('reset', {});
  }

  if (player.on) {
    unsubs.push(player.on('respawn', () => {
      if (!settings.resetOnRespawn) return; // src/game sets this false and resets itself
      const wasRunning = director.running;
      despawnAll();
      director.stop();
      knock = null; shakeSt = null;
      emitter.emit('reset', {});
      if (wasRunning) director.start();
    }));
  }

  // ------------------------------------------------------------------ debug keys
  function spawnAhead(dist = 10, o = {}) {
    const yaw = player.yaw ?? 0;
    const p = { x: player.position.x - Math.sin(yaw) * dist, z: player.position.z - Math.cos(yaw) * dist };
    grid.resolve(p, 0.6);
    const h = halfExtent();
    p.x = THREE.MathUtils.clamp(p.x, -h, h); p.z = THREE.MathUtils.clamp(p.z, -h, h);
    const r = rng();
    const type = o.type ?? (r < 0.6 ? 'shambler' : r < 0.8 ? 'runner' : 'crawler');
    return spawn(p.x, p.z, {
      type, rise: true, force: true,
      heading: Math.atan2(player.position.x - p.x, player.position.z - p.z), ...o,
    });
  }

  function damageNearest(amount = 40) {
    const zb = nearest(player.position, 120);
    if (!zb) return null;
    const dir = new THREE.Vector3(zb.position.x - player.position.x, 0, zb.position.z - player.position.z).normalize();
    zb.takeDamage(amount, { part: 'body', direction: dir });
    return zb;
  }

  /** Debug: knock down the nearest standing zombie (ignores chance and cooldown). */
  function knockdownNearest(o = {}) {
    let best = null, bd = 120;
    for (const zb of list) {
      if (!zb.isAlive || zb.isBoss || zb.isDown || zb.crawling) continue;
      const d = Math.hypot(zb.position.x - player.position.x, zb.position.z - player.position.z);
      if (d < bd) { bd = d; best = zb; }
    }
    if (best && !best.knockdown('debug', o)) return null;
    return best;
  }

  function onKey(e) {
    if (ctx.multiplayer?.guest || player.isDead || !settings.debugKeys || e.repeat || e.ctrlKey || e.metaKey) return;
    const tag = e.target?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    if (e.code === 'KeyZ') spawnAhead();
    else if (e.code === 'KeyX') damageNearest(e.shiftKey ? 400 : 40);
    else if (e.code === 'KeyG' && e.shiftKey) knockdownNearest();
    else if (e.code === 'KeyN') {
      if (e.shiftKey) { director.stop(); ctx.hud_api?.setMessage?.('Waves stopped', 1500); }
      else director.start();
    }
  }
  if (typeof window !== 'undefined') window.addEventListener('keydown', onKey);

  // ------------------------------------------------------------------ prewarm
  // Hips samples for the death / get-up code, and one pooled instance per character, built at boot so the
  // first spawn / crawler death doesn't build them in play. The GPU side (textures, programs, pipelines) is
  // prewarm(), run by src/game while the "Click to play" overlay is up.
  for (const t of templates.values()) precomputeHips(t, settings);
  if (opts.prewarm !== false) {
    for (const key of templates.keys()) {
      const zb = acquire(key);
      zb.reset(0, 0, { type: 'shambler' });
      zb.release();
      releaseToPool(zb);
    }
  }
  let prewarmP = null;
  /** Warm every character (+ the boss model once its background load settles). onProgress(done, total). */
  function prewarm(onProgress) {
    return (prewarmP ??= (async () => {
      if (!ctx.renderer?.compileAsync) return;
      if (opts.loadBoss !== false) await loadBoss();
      const list = [...templates.values()];
      let i = 0;
      const total = list.length + 1; // + the boss
      onProgress?.(0, total);
      for (const t of list) { await warmCharacter(t, false); onProgress?.(++i, total); }
      for (const kind of Object.keys(BOSS_KINDS)) await prewarmBoss(bossTemplate(kind));
      onProgress?.(total, total);
    })().catch((e) => { console.warn('[zombies] prewarm failed', e); }));
  }

  // boss model: background load, never blocks boot (falls back to the tinted deadman if unusable)
  if (opts.loadBoss !== false) setTimeout(() => { loadBoss(); }, 0);

  const api = {
    list,
    settings,
    types: TYPES,
    spawn,
    spawnOutOfSight,
    spawnAround,
    spawnAhead,
    despawn,
    canSpawn,
    isBlocked: (x, z, r = 0.6) => grid.blocked(x, z, r),
    pathClear: grid.segmentClear,
    nav,
    inView,
    killAll,
    despawnAll,
    resetAll,
    alert,
    nearest,
    damageNearest,
    shake,
    raycast,
    update,
    on: emitter.on,
    off: emitter.off,
    startWaves: (o) => director.start(o),
    spawnBoss,
    get boss() { return bossSys.active?.isAlive ? bossSys.active : null; },
    bossInfo,
    loadBoss,
    prewarm,
    /** Resolves when prewarm() has finished (null until it is started). */
    get ready() { return prewarmP; },
    debug: {
      /** Spawn the boss (default 16 m ahead of the player, no tree-line roar unless intro: true). */
      spawnBoss: (o = {}) => spawnBoss({ intro: false, ...o }),
      get boss() { return bossSys.active; },
      bossInfo,
      bossTemplate,
      fallbackBossTemplate,
      reloadBoss: () => { bossSys.glb = null; return loadBoss({ bust: true }); },
      knockPlayer, shake,
      /** Force the personality of the next spawns (null = random again). Names: config PERSONALITIES. */
      setPersonality: (name = null) => { sys.forcedPersonality = name && PERSONALITIES[name] ? name : null; return sys.forcedPersonality; },
      get personality() { return sys.forcedPersonality; },
      personalities: () => Object.keys(PERSONALITIES),
      /** Knock down the nearest zombie (key G). o: { playingDead, lie } */
      knockdownNearest,
      reviveNear: (pos = player.position, r = 12, n = 1) => reviveNear(pos, r, n),
      seed: () => currentSeed(),
    },
    reviveNear,
    reseed(seed) {
      const n = reseed(seed);
      wardrobe = createWardrobe(n);
      faceSerial = 0;
      walks.reset(n);
      hollow?.resetWardrobe();
      return n;
    },
    stop: () => director.stop(),
    skipWave: () => director.skip(),
    director,
    get waveNumber() { return ctx.multiplayer?.campaign?.wave ?? director.waveNumber; },
    get wavePhase() { return ctx.multiplayer?.campaign?.wavePhase ?? director.phase; },
    get waveRemaining() { return ctx.multiplayer?.campaign?.remaining ?? director.remaining; },
    get waveTimer() { return ctx.multiplayer?.campaign?.timer ?? director.timer; },
    get wavesRunning() { return director.running; },
    get aliveCount() { return aliveCount(); },
    stats() {
      let pooled = 0;
      for (const p of pools.values()) pooled += p.length;
      for (const p of bossPools.values()) pooled += p.length;
      return {
        alive: aliveCount(), active: list.length, pooled,
        faces: faces?.stats() ?? null,
        visible: perf.visible, mixerUpdates: perf.mixerUpdates, updateMs: +perf.updateMs.toFixed(3),
        wave: director.waveNumber, phase: director.phase, characters: [...templates.keys()],
        screaming: sys.screaming, down: list.filter((z) => z.isDown).length, seed: currentSeed(),
      };
    },
    dispose() {
      despawnAll();
      for (const u of unsubs) u?.();
      if (typeof window !== 'undefined') window.removeEventListener('keydown', onKey);
    },
  };
  ctx.zombies = api;
  return api;
}

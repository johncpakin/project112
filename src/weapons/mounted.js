// Mounted heavy machine gun (Military Camp emplacement). Self-contained controller that drives a world gun rig
// (world contract features.gun: { position, yawPivot, pitchPivot, muzzle, eye, yawCenter, yawRange, pitchRange })
// and reuses the weapons module's plumbing (weapons.services: effects pools, audio chain, hit marker, world trace).
//
//   const mg = createMountedGun(ctx, gun, { settings? })
//   mg.mount() / mg.dismount(forced?)       mg.mounted
//   mg.update(dt)                          every frame (src/game runs it after the player / weapons)
//   mg.loadBelt() -> bool                  (a fresh belt: rounds = beltSize)
//   mg.rounds, mg.heat (0..1), mg.locked, mg.state
//   mg.on(type, fn)                        'mount' | 'dismount' { forced } | 'fire' { hits, killed } | 'overheat' | 'cooled' | 'empty'
//   mg.debug.setTrigger(bool), mg.debug.st
//
// While mounted: camera at gun.eye (player.setViewOverride), player movement locked, look clamped to the arc with
// soft stops (player.setLookClamp; yaw in the camera convention: forward = (-sin, -cos)), personal weapon holstered
// (weapons.setHolstered), the gun's pivots follow the look. Hold LMB: ~850 rpm hitscan along the barrel (zeroed to the
// crosshair at `zero` m), small spread growing with heat, 1-3 hits per regular zombie, penetration through one extra
// zombie, a tracer every Nth round, big flash + muzzle light, casings, camera shake that never accumulates into the aim.
// Heat: sustained fire -> at 100 % the gun locks for `lockTime` s (steam, glowing barrel) — bursts matter.
// Forced dismount: >= forced.damage taken from behind within forced.window s knocks you off the gun.
import * as THREE from 'three';
import { getTextures } from './textures.js';

export const MOUNTED_GUN = {
  rpm: 850,
  damage: 60,                  // body hit; regulars have 100 hp (runner 60, crawler 50) x the camp's hpScale (~0.55)
  headMultiplier: 2,           // on top of zombies.settings.headshotMultiplier? no: replaces it for the MG (3x would be overkill)
  limbMultiplier: 0.75,
  range: 160,
  zero: 45,                    // m: barrel ray converges with the eye line here (crosshair = point of impact)
  spread: 0.009,               // rad half-angle at 0 heat
  spreadHeat: 0.014,           // + at full heat
  penetration: 1,              // extra zombies a round passes through
  penetrationFalloff: 0.65,
  tracerEvery: 3,
  heatPerShot: 0.0118,         // ~85 rounds (6 s) of sustained fire to lock
  coolDelay: 0.3,              // s after the last shot before the barrel starts cooling
  coolRate: 0.34,              // heat / s when not firing
  lockTime: 2.5,               // s locked at 100 % heat
  lockCoolTo: 0.55,            // heat after the lock ends
  beltSize: 150,
  loadTime: 3.0,               // s to load a belt at the gun (hold E)
  noiseRadius: 95, noiseEvery: 0.25,
  kick: { pitch: 0.0042, yaw: 0.0026, recover: 16 },     // per-shot barrel kick (rad), recovers exponentially (not cumulative)
  shake: { perShot: 0.0035, max: 0.012, pos: 0.008, decay: 14 }, // camera-only jitter
  arcSoft: { yaw: 0.16, pitch: 0.07 },                  // rad of soft stop at the arc limits
  pitchDefault: [-0.22, 0.2],  // [min, max] if the rig gives a single pitchRange
  forced: { damage: 24, window: 1.4, behind: 1.9, stagger: 0.6 },
  fx: {
    flashSize: 1.0, flashTime: 0.055, flashColor: [1.0, 0.62, 0.26], flashIntensity: 11,
    lightColor: 0xffa860, lightIntensity: 220, lightDistance: 30, lightTime: 0.07,
    tracerColor: [1.0, 0.6, 0.28], tracerIntensity: 8, tracerWidth: 0.03, tracerLength: 11, tracerSpeed: 380,
    casingColor: 0xa8843c, casingSize: [0.0065, 0.055], casingEvery: 2,
    impactSparkColor: [1.0, 0.7, 0.35],
    smoke: 1,
    barrelGlow: 0xff4a10,
  },
  sounds: {
    shot: ['mg_shot_1', 'mg_shot_2', 'mg_shot_3', 'mg_shot_4'], shotVolume: 1.6, shotRate: [0.97, 1.03], maxShotVoices: 4,
    tail: ['mg_tail_1', 'mg_tail_2'], tailVolume: 1.0, tailEvery: 0.25, maxTailVoices: 3,
    steam: 'mg_steam', beltIn: 'mg_belt_in', charge: 'mg_charge', dry: 'p9_dry',
    // fallbacks if the mg_* files are missing: the AK set pitched down
    fallbackShot: ['ak_shot_1', 'ak_shot_2', 'ak_shot_3', 'ak_shot_4'], fallbackTail: ['ak_tail_1', 'ak_tail_2'],
  },
};

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _q = new THREE.Quaternion(), _e = new THREE.Euler(0, 0, 0, 'YXZ');
const _eye = new THREE.Vector3(), _muz = new THREE.Vector3(), _dir = new THREE.Vector3(), _aim = new THREE.Vector3(), _sd = new THREE.Vector3();
const _shotDir = new THREE.Vector3(), _shotOrigin = new THREE.Vector3(), _end = new THREE.Vector3(), _side = new THREE.Vector3();
const rc = new THREE.Raycaster(); // reused for every round
const _done = new Set();

function createEmitter() {
  const map = new Map();
  return {
    on(t, fn) { if (!map.has(t)) map.set(t, new Set()); map.get(t).add(fn); return () => map.get(t)?.delete(fn); },
    emit(t, p) { for (const fn of [...(map.get(t) ?? [])]) { try { fn(p); } catch (e) { console.error(`[mounted] '${t}' listener failed`, e); } } },
  };
}

/** Uniform direction inside a cone of half-angle ang around dir. */
function cone(dir, ang, out, rnd = Math.random) {
  out.copy(dir);
  if (!(ang > 0)) return out;
  const a = Math.abs(dir.y) > 0.95 ? _v2.set(1, 0, 0) : _v2.set(0, 1, 0);
  const b = _sd.crossVectors(dir, a).normalize();
  a.crossVectors(b, dir).normalize();
  const r = Math.tan(ang) * Math.sqrt(rnd()), ph = rnd() * Math.PI * 2;
  return out.addScaledVector(b, Math.cos(ph) * r).addScaledVector(a, Math.sin(ph) * r).normalize();
}

// Materials / meshes are built by these factories so the boot warm-up (createMountedWarmProxy, drawn out of
// sight while the "Click to play" overlay is up) compiles exactly the programs the real gun uses.
const flashMaterial = (map) => new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, fog: false, side: THREE.DoubleSide });
const sleeveMaterial = () => new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false });
function buildFlash() {
  const tex = getTextures();
  const q = new THREE.PlaneGeometry(1, 1);
  const star = new THREE.Mesh(q, flashMaterial(tex.flashStar)); // facing the gunner
  const core = new THREE.Mesh(q, flashMaterial(tex.softDot));
  const sideA = new THREE.Mesh(q, flashMaterial(tex.flashStar)); sideA.rotation.y = Math.PI / 2; // along the barrel
  const sideB = new THREE.Mesh(q, flashMaterial(tex.flashStar)); sideB.rotation.set(Math.PI / 2, 0, Math.PI / 2);
  const g = new THREE.Group();
  g.add(star, core, sideA, sideB);
  for (const m of g.children) { m.renderOrder = 22; m.frustumCulled = false; }
  return { g, star, core, sideA, sideB };
}

/** Stand-ins with the mounted gun's flash + heat-sleeve materials, for the boot GPU warm-up (never shown). */
export function createMountedWarmProxy() {
  const { g } = buildFlash();
  const sleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.034, 0.7, 10, 1, true).rotateX(Math.PI / 2), sleeveMaterial());
  sleeve.frustumCulled = false;
  g.add(sleeve);
  return g;
}

export function createMountedGun(ctx, gun, opts = {}) {
  const S = { ...MOUNTED_GUN, ...(opts.settings ?? {}) };
  const player = ctx.player, camera = ctx.camera;
  const svc = () => ctx.weapons?.services ?? null;
  const emitter = createEmitter();
  const def = { id: 'mg', kind: 'rigged', fx: S.fx };

  // ---- rig: rest orientation (world yaw of the barrel with the pivots at 0) ----
  const st = {
    mounted: false, trigger: false, cooldown: 0, rounds: S.beltSize, heat: 0, sinceShot: 9, locked: 0,
    kickP: 0, kickY: 0, shake: 0, shakeT: 0, shots: 0, hits: 0, kills: 0, noiseT: 0, lastTail: -9, time: 0,
    dmgWin: [], staggerT: 0, stagger: false, dryLatch: false, prevMove: false,
  };
  gun.yawPivot.updateWorldMatrix(true, false);
  const restQ = new THREE.Quaternion();
  (gun.yawPivot.parent ?? gun.yawPivot).getWorldQuaternion(restQ);
  const restDir = new THREE.Vector3(0, 0, -1).applyQuaternion(restQ);
  const baseYaw = Math.atan2(-restDir.x, -restDir.z);
  const center = gun.yawSpace === 'local' ? wrap(baseYaw + (gun.yawCenter ?? 0)) : (Number.isFinite(gun.yawCenter) ? gun.yawCenter : baseYaw);
  const yawRange = gun.yawRange ?? THREE.MathUtils.degToRad(60);
  const pr = gun.pitchRange;
  const pitchMin = Number.isFinite(gun.pitchMin) ? gun.pitchMin : Array.isArray(pr) ? pr[0] : Number.isFinite(pr) ? -pr : S.pitchDefault[0];
  const pitchMax = Number.isFinite(gun.pitchMax) ? gun.pitchMax : Array.isArray(pr) ? pr[1] : Number.isFinite(pr) ? pr : S.pitchDefault[1];
  const clamp = { yawCenter: center, yawRange, pitchMin, pitchMax, soft: S.arcSoft.yaw };
  const look = { yaw: center, pitch: 0 }; // gun angles when nobody is on it

  // barrel glow: a mesh called *barrel* under the pitch pivot (or gun.barrel); its material is cloned
  let barrel = gun.barrel ?? null;
  if (!barrel) gun.pitchPivot.traverse((o) => { if (!barrel && o.isMesh && /barrel/i.test(o.name)) barrel = o; });
  if (barrel?.material && !barrel.material.isMeshBasicMaterial && barrel.material.emissive) { barrel.material = barrel.material.clone(); }
  const glowColor = new THREE.Color(S.fx.barrelGlow);
  // no separate barrel mesh (e.g. a batched rig): a thin additive heat sleeve along the last ~0.7 m before the muzzle
  let sleeve = null;
  if (!barrel?.material?.emissive) {
    const len = 0.7, mz = gun.muzzle.position.z;
    const geo = new THREE.CylinderGeometry(0.034, 0.034, len, 10, 1, true).rotateX(Math.PI / 2);
    sleeve = new THREE.Mesh(geo, sleeveMaterial());
    sleeve.position.set(gun.muzzle.position.x, gun.muzzle.position.y, mz + Math.sign(-mz || 1) * len / 2 + 0.05);
    sleeve.visible = false; sleeve.renderOrder = 21; sleeve.name = 'mgHeatSleeve';
    (gun.muzzle.parent ?? gun.pitchPivot).add(sleeve);
  }

  // ---- big muzzle flash: additive quads on the muzzle (world space, follows the barrel) ----
  let flash = null;
  if (typeof document !== 'undefined' && document.createElement) {
    try {
      const { g, star, core, sideA, sideB } = buildFlash();
      g.visible = false;
      gun.muzzle.add(g);
      flash = { g, star, core, sideA, sideB, t: -1 };
      // (shaders, pipelines and the textures are warmed at boot with createMountedWarmProxy(): src/weapons prewarm)
    } catch (e) { console.warn('[mounted] flash setup failed', e); }
  }

  // ---- sounds ----
  let shotNames = S.sounds.shot, tailNames = S.sounds.tail, shotRateMul = 1;
  const loaded = svc()?.loadSounds?.([...S.sounds.shot, ...S.sounds.tail, S.sounds.steam, S.sounds.beltIn, S.sounds.charge, ...S.sounds.fallbackShot, ...S.sounds.fallbackTail]);
  loaded?.then?.(() => {
    const a = svc()?.audio;
    if (a?.loaded && !a.loaded.includes(S.sounds.shot[0])) { shotNames = S.sounds.fallbackShot; tailNames = S.sounds.fallbackTail; shotRateMul = 0.86; console.warn('[mounted] mg_* sounds missing — using the AK set pitched down'); }
  });
  const play = (name, o) => svc()?.audio?.play?.(name, o);

  // ------------------------------------------------------------------ pose
  /** Drive the pivots from look angles (+ kick); returns nothing. */
  function pose(yaw, pitch) {
    gun.yawPivot.rotation.y = wrap(yaw + st.kickY - baseYaw);
    gun.pitchPivot.rotation.x = THREE.MathUtils.clamp(pitch + st.kickP, pitchMin - 0.05, pitchMax + 0.08);
    gun.yawPivot.updateMatrixWorld(true);
  }
  const lookYaw = () => (st.mounted ? player.yaw ?? look.yaw : look.yaw);
  const lookPitch = () => (st.mounted ? player.pitch ?? look.pitch : look.pitch);

  /** View override (runs inside player.update, right after the camera rig): camera at the gun's eye. */
  function viewOverride(cam, dt) {
    pose(player.yaw, player.pitch);
    gun.eye.getWorldPosition(_eye);
    const k = st.shake;
    st.shakeT += dt * 60;
    const n1 = Math.sin(st.shakeT * 1.7) * 0.6 + Math.sin(st.shakeT * 3.1 + 1) * 0.4;
    const n2 = Math.sin(st.shakeT * 2.3 + 2) * 0.6 + Math.sin(st.shakeT * 4.3) * 0.4;
    cam.position.set(_eye.x + n2 * k * S.shake.pos / S.shake.max, _eye.y + n1 * k * S.shake.pos / S.shake.max, _eye.z);
    _e.set(player.pitch + st.kickP * 0.6 + n1 * k, player.yaw + st.kickY * 0.6 + n2 * k, n2 * k * 0.5, 'YXZ');
    cam.quaternion.setFromEuler(_e);
    cam.rotation.setFromQuaternion(cam.quaternion, 'YXZ');
    cam.updateMatrixWorld();
  }

  // ------------------------------------------------------------------ mount / dismount
  const unsub = [];
  function mount() {
    if (st.mounted || player.isDead) return false;
    st.mounted = true;
    st.trigger = !!st.debugTrigger; st.dryLatch = false;
    const p = gun.position;
    const yaw = THREE.MathUtils.clamp(wrap(look.yaw - center), -yawRange, yawRange) + center;
    player.teleport?.(p.x, p.z, yaw, THREE.MathUtils.clamp(look.pitch, pitchMin, pitchMax));
    player.setMovementLocked?.(true);
    player.setLookClamp?.(clamp);
    player.setViewOverride?.(viewOverride);
    ctx.weapons?.setHolstered?.(true);
    play(S.sounds.charge, { volume: 0.9, rate: 0.95 });
    emitter.emit('mount', {});
    return true;
  }
  function dismount(forced = false) {
    if (!st.mounted) return false;
    look.yaw = player.yaw ?? look.yaw; look.pitch = player.pitch ?? 0;
    st.mounted = false;
    st.trigger = false;
    player.setViewOverride?.(null);
    player.setLookClamp?.(null);
    ctx.weapons?.setHolstered?.(false);
    if (forced) {
      st.stagger = true; st.staggerT = S.forced.stagger; // movement stays locked a moment (knocked off the gun)
      player.addRecoil?.(0.06, (Math.random() - 0.5) * 0.08);
    } else player.setMovementLocked?.(false);
    // step back off the gun so the rig doesn't clip the camera
    if (!player.isDead) {
      const back = { x: Math.sin(look.yaw) * 0.6, z: Math.cos(look.yaw) * 0.6 };
      player.teleport?.(gun.position.x + back.x, gun.position.z + back.z, look.yaw, 0);
    }
    pose(look.yaw, look.pitch);
    emitter.emit('dismount', { forced });
    return true;
  }
  if (player.on) {
    unsub.push(player.on('death', () => { if (st.mounted) dismount(false); st.stagger = false; player.setMovementLocked?.(false); }));
    unsub.push(player.on('damage', (e) => {
      if (!st.mounted) return;
      let ang = e?.angle;
      if (!Number.isFinite(ang) && e?.fromPosition && Number.isFinite(e.fromPosition.x)) {
        // relative to the view: 0 = ahead, +-PI = behind (same as the player's 'damage' event)
        const dx = e.fromPosition.x - player.position.x, dz = e.fromPosition.z - player.position.z;
        const s = Math.sin(player.yaw ?? 0), c = Math.cos(player.yaw ?? 0);
        ang = Math.atan2(dx * c - dz * s, -dx * s - dz * c);
      }
      if (!Number.isFinite(ang) || Math.abs(ang) < S.forced.behind) return;
      st.dmgWin.push({ t: st.time, n: e.amount ?? 0 });
      const sum = st.dmgWin.filter((d) => st.time - d.t <= S.forced.window).reduce((a, d) => a + d.n, 0);
      if (sum >= S.forced.damage) { st.dmgWin.length = 0; dismount(true); emitter.emit('forced', {}); }
    }));
  }

  // trigger (the personal gun is holstered while mounted, so its handler ignores LMB)
  function onDown(e) { if (st.mounted && e.button === 0 && player.enabled) { st.trigger = true; st.dryLatch = false; } }
  function onUp(e) { if (e.button === 0) st.trigger = false; }
  if (typeof document !== 'undefined' && document.addEventListener) {
    document.addEventListener('mousedown', onDown);
    document.addEventListener('mouseup', onUp);
  }

  // ------------------------------------------------------------------ firing
  function traceWorld(o, d, r) { try { return svc()?.traceWorld?.(o, d, r) ?? null; } catch { return null; } }

  function shoot() {
    const zs = ctx.zombies;
    st.rounds--;
    st.shots++;
    st.sinceShot = 0;
    st.heat = Math.min(1, st.heat + S.heatPerShot);
    // directions: barrel (zeroed to the eye line at S.zero m) with heat-dependent spread
    gun.yawPivot.updateMatrixWorld(true);
    gun.muzzle.getWorldPosition(_muz);
    gun.eye.getWorldPosition(_eye);
    _dir.set(0, 0, -1).applyQuaternion(gun.pitchPivot.getWorldQuaternion(_q));
    _aim.copy(_eye).addScaledVector(_dir, S.zero).sub(_muz).normalize();
    cone(_aim, S.spread + S.spreadHeat * st.heat * st.heat, _v);
    const dir = _shotDir.copy(_v);
    const origin = _shotOrigin.copy(_muz);
    // world first (occlusion), then zombies along the line with penetration
    const w = traceWorld(origin, dir, S.range);
    rc.set(origin, dir);
    let near = 0, mult = 1, hits = 0, killed = 0, end = null;
    const done = _done; done.clear();
    let marker = null;
    const rank = { hit: 0, head: 1, kill: 2 };
    for (let guard = 0; guard < S.penetration + 6 && hits <= S.penetration; guard++) {
      rc.near = near; rc.far = S.range;
      let h = null;
      try { h = zs?.raycast?.(rc) ?? null; } catch { h = null; }
      if (!h || (w && w.distance < h.distance)) break;
      if (done.has(h.zombie)) { near = h.distance + 0.1; continue; }
      done.add(h.zombie);
      const part = h.part ?? 'body';
      const z = h.zombie;
      const was = !!z.isDead;
      // the zombie applies zombies.settings.headshotMultiplier / limbMultiplier itself; scale so the MG's own
      // multipliers win (a 3x head on a 60-damage round is overkill for a belt gun)
      const zm = part === 'head' ? zs.settings?.headshotMultiplier ?? 3 : part === 'limb' ? zs.settings?.limbMultiplier ?? 0.75 : 1;
      const mm = part === 'head' ? S.headMultiplier : part === 'limb' ? S.limbMultiplier : 1;
      const dmg = S.damage * mult * (mm / zm);
      try { z.takeDamage?.(dmg, { point: h.point.clone(), direction: dir.clone(), part, limb: h.limb, weapon: 'mg', source: 'player' }); } catch (e) { console.warn('[mounted] takeDamage failed', e); }
      const k = !was && !!(z.isDead || z.health <= 0);
      if (k) { killed++; st.kills++; }
      svc()?.effects?.blood?.(h.point, dir, { headshot: part === 'head', kill: k, scale: 1.15 });
      const kind = k ? 'kill' : part === 'head' ? 'head' : 'hit';
      if (!marker || rank[kind] > rank[marker]) marker = kind;
      hits++;
      end = _end.copy(h.point);
      near = h.distance + 0.3;
      mult *= S.penetrationFalloff;
    }
    if (hits) st.hits++;
    if (marker) svc()?.hitmarker?.show?.(marker);
    if (hits <= S.penetration && w) { svc()?.effects?.impact?.(def, w.point, w.normal, dir, w.surface); end = _end.copy(w.point); }
    if (!end) end = _end.copy(origin).addScaledVector(dir, S.range);
    // noise
    st.noiseT -= 1;
    if (st.time - (st.lastNoise ?? -9) >= S.noiseEvery) { st.lastNoise = st.time; try { zs?.alert?.(origin, S.noiseRadius); } catch { /* */ } }
    // fx
    const E = svc()?.effects;
    if (E) {
      E.muzzleFlash(def, null, null, origin, dir, { lightOnly: true });
      if (st.shots % S.tracerEvery === 0) E.tracer(def, origin, end);
      if (S.fx.smoke && st.shots % 2 === 0) E.smoke(origin, dir, S.fx.smoke);
      if (S.fx.casingEvery && st.shots % S.fx.casingEvery === 0) {
        _v2.set(0.12, 0.02, 0.25).applyMatrix4(gun.pitchPivot.matrixWorld);
        const side = _side.set(1, 0, 0).applyQuaternion(_q).multiplyScalar(1.4 + Math.random());
        side.y += 1.2;
        E.casing(def, _v2, side);
      }
    }
    if (flash) {
      flash.t = 0;
      const s = S.fx.flashSize * (0.8 + Math.random() * 0.45);
      flash.star.scale.setScalar(s); flash.star.rotation.z = Math.random() * Math.PI * 2;
      flash.core.scale.setScalar(s * 0.5);
      flash.sideA.scale.set(s * (1.3 + Math.random() * 0.6), s * 0.45, 1); flash.sideA.position.z = -s * 0.45;
      flash.sideB.scale.set(s * (1.1 + Math.random() * 0.5), s * 0.4, 1); flash.sideB.position.z = -s * 0.4;
      flash.g.visible = true;
    }
    // sound
    const Sd = S.sounds;
    play(shotNames[(Math.random() * shotNames.length) | 0], { volume: Sd.shotVolume, rate: (Sd.shotRate[0] + Math.random() * (Sd.shotRate[1] - Sd.shotRate[0])) * shotRateMul, group: 'mg', groupMax: Sd.maxShotVoices });
    if (st.time - st.lastTail >= Sd.tailEvery) {
      st.lastTail = st.time;
      play(tailNames[(Math.random() * tailNames.length) | 0], { volume: Sd.tailVolume, rate: shotRateMul * (0.96 + Math.random() * 0.08), group: 'mg_tail', groupMax: Sd.maxTailVoices });
    }
    // kick + shake (recover on their own: the aim is never walked off)
    st.kickP += S.kick.pitch * (0.7 + Math.random() * 0.6);
    st.kickY += (Math.random() - 0.5) * 2 * S.kick.yaw;
    st.shake = Math.min(S.shake.max, st.shake + S.shake.perShot);
    if (st.heat >= 1) {
      st.locked = S.lockTime;
      play(Sd.steam, { volume: 1.0 });
      emitter.emit('overheat', {});
    }
    emitter.emit('fire', { hits, killed, rounds: st.rounds, origin, direction: dir, end });
    if (st.rounds <= 0) emitter.emit('empty', {});
  }

  function update(dt) {
    st.time += dt;
    if (!st.mounted) pose(look.yaw, look.pitch);
    // stagger after a forced dismount
    if (st.stagger) { st.staggerT -= dt; if (st.staggerT <= 0) { st.stagger = false; player.setMovementLocked?.(false); } }
    // heat / lock
    if (st.locked > 0) {
      st.locked -= dt;
      st.heat = Math.max(S.lockCoolTo, st.heat - ((1 - S.lockCoolTo) / S.lockTime) * dt);
      const E = svc()?.effects;
      if (E && Math.random() < dt * 14) { gun.muzzle.getWorldPosition(_muz); _dir.set(0, 1, 0); E.smoke(_muz, _dir, 2); }
      if (st.locked <= 0) { st.locked = 0; emitter.emit('cooled', {}); }
    } else {
      st.sinceShot += dt;
      if (st.sinceShot > S.coolDelay) st.heat = Math.max(0, st.heat - S.coolRate * dt);
    }
    const glow = Math.pow(st.heat, 2.2);
    if (barrel?.material?.emissive) barrel.material.emissive.copy(glowColor).multiplyScalar(glow * 1.6);
    if (sleeve) { sleeve.visible = glow > 0.04; if (sleeve.visible) sleeve.material.color.copy(glowColor).multiplyScalar(glow * 2.2); }
    // kick + shake recovery
    const kr = Math.exp(-S.kick.recover * dt);
    st.kickP *= kr; st.kickY *= kr;
    st.shake *= Math.exp(-S.shake.decay * dt);
    // flash decay
    if (flash && flash.t >= 0) {
      flash.t += dt;
      const k = 1 - flash.t / S.fx.flashTime;
      if (k <= 0) { flash.t = -1; flash.g.visible = false; }
      else for (const m of flash.g.children) m.material.color.setRGB(...S.fx.flashColor).multiplyScalar(S.fx.flashIntensity * k * k * (m === flash.core ? 1.6 : 1));
    }
    // fire
    st.cooldown -= dt;
    const can = st.mounted && !player.isDead && (player.enabled || st.debugTrigger);
    if (!can) { if (!st.debugTrigger) st.trigger = false; st.cooldown = Math.max(st.cooldown, 0); return; }
    pose(player.yaw, player.pitch);
    if (st.trigger && st.locked <= 0) {
      if (st.rounds > 0) {
        const interval = 60 / S.rpm;
        if (st.cooldown < -0.05) st.cooldown = 0;
        for (let k = 0; k < 4 && st.cooldown <= 0 && st.rounds > 0 && st.locked <= 0; k++) { shoot(); st.cooldown += interval; }
      } else if (!st.dryLatch) {
        st.dryLatch = true;
        play(S.sounds.dry, { volume: 0.9, rate: 0.7 });
        svc()?.hitmarker?.flashTag?.('BELT EMPTY');
      }
    }
  }

  function loadBelt(rounds = S.beltSize) {
    st.rounds = rounds;
    st.dryLatch = false;
    play(S.sounds.beltIn, { volume: 1.0 });
    setTimeout?.(() => play(S.sounds.charge, { volume: 0.9 }), 450);
    return true;
  }

  // Snapshot the world rig independently of the local camera / input lock.
  // Only the seated client runs the trigger loop. Observers interpolate via
  // their existing clock and the seated player's replicated look.
  function snapshot() {
    return { rounds: st.rounds, heat: st.heat, locked: st.locked, yaw: lookYaw(), pitch: lookPitch() };
  }
  function receive({ rounds, heat, locked, yaw, pitch }) {
    if (st.mounted) return;
    if (Number.isInteger(rounds)) st.rounds = THREE.MathUtils.clamp(rounds, 0, S.beltSize);
    if (Number.isFinite(heat)) st.heat = THREE.MathUtils.clamp(heat, 0, 1);
    if (Number.isFinite(locked)) st.locked = THREE.MathUtils.clamp(locked, 0, S.lockTime);
    if (Number.isFinite(yaw)) look.yaw = center + THREE.MathUtils.clamp(wrap(yaw - center), -yawRange, yawRange);
    if (Number.isFinite(pitch)) look.pitch = THREE.MathUtils.clamp(pitch, pitchMin, pitchMax);
    pose(look.yaw, look.pitch);
  }

  function reset() {
    if (st.mounted) dismount(false);
    st.rounds = S.beltSize; st.heat = 0; st.locked = 0; st.kickP = 0; st.kickY = 0; st.shake = 0; st.trigger = false;
    st.shots = 0; st.hits = 0; st.kills = 0; st.stagger = false; st.dmgWin.length = 0;
    look.yaw = center; look.pitch = 0;
    pose(look.yaw, look.pitch);
    if (flash) flash.g.visible = false;
  }

  pose(look.yaw, look.pitch);
  return {
    settings: S,
    mount, dismount, update, loadBelt, reset, pose, snapshot, receive,
    on: emitter.on,
    get mounted() { return st.mounted; },
    get rounds() { return st.rounds; },
    set rounds(v) { st.rounds = Math.max(0, v | 0); },
    get heat() { return st.heat; },
    get locked() { return st.locked > 0; },
    get clamp() { return clamp; },
    get baseYaw() { return baseYaw; },
    get state() { return { mounted: st.mounted, rounds: st.rounds, heat: +st.heat.toFixed(3), locked: st.locked > 0, shots: st.shots, hits: st.hits, kills: st.kills, staggered: st.stagger }; },
    debug: {
      st, clamp, viewOverride,
      setTrigger(v) { st.debugTrigger = !!v; st.trigger = !!v; if (v) st.dryLatch = false; },
      shoot,
    },
    dispose() {
      reset();
      for (const u of unsub) u?.();
      if (typeof document !== 'undefined' && document.removeEventListener) {
        document.removeEventListener('mousedown', onDown);
        document.removeEventListener('mouseup', onUp);
      }
      flash?.g.removeFromParent();
      sleeve?.removeFromParent();
    },
  };
}

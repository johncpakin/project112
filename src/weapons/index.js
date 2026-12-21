// Weapons module — first-person view-models, shooting, reloads, effects, weapon audio.
// Contract (docs/PLAN.md): createWeapons(ctx) -> { current, list, switchTo(id), update(dt, elapsed), on(type, fn), settings }
// Reads ctx.player (required), ctx.hud_api, ctx.world and ctx.zombies (lazily, at fire time).
// Tunables: ./config.js (shared) and ./defs/*.js (per gun). Asset notes: docs/WEAPONS.md.
//
// Controls: LMB fire (semi / hold for auto), RMB aim down sights / scope (hold), R reload, T inspect,
// 1/2 and the wheel select equipped guns. Sprinting lowers the gun (or plays the rig's run clip): you cannot fire or
// aim while sprinting.
//
// Data-driven mechanics (see defs/*.js for the fields):
//   fireMode 'semi' | 'auto' | 'bolt' (bolt = semi with a long cycle lockout, fire clip has the bolt work)
//   pellets (+ pelletSpread) with one combined blood / hit-marker pass, damage falloff
//   penetration (repeated raycasts through zombies), headshotKills
//   reload.type 'mag' (tactical / empty clips, optional random variants) | 'shell' (per-shell loop that
//   firing interrupts, + optional 'full' clip from an empty, bolt-locked gun)
//   scope (FOV zoom, overlay, sway, view-model hidden), per-def rig (eye, bones, clips, run, draw, hold-open)
//   recoil climb / drift for automatic fire, fire-clip sound timelines (bolt cycle)
// Weapons other than the first owned one are loaded in the background after boot.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { SETTINGS } from './config.js';
import { gameLoadout, actorFile, rifleVariants } from './defs/index.js';
import { createBlackwoodViewModel, sharedActor } from './viewmodel/blackwood.js';
import { vmUniforms, apparentWorldPosition } from './viewmodel/common.js';
import { createRiggedViewModel } from './viewmodel/rigged.js';
import { actedRig } from './viewmodel/acted.js';
import { createPartsViewModel } from './viewmodel/parts.js';
import { createProcedural } from './procedural.js';
import { createEffects } from './effects.js';
import { createAudio } from './audio.js';
import { createHitMarker } from './hitmarker.js';
import { createScopeOverlay } from './scope.js';
import { MOUNTED_GUN, createMountedWarmProxy } from './mounted.js';
import { compileAsync, uploadTextures, nextFrame, drawnOnce, forceDraw } from '../game/gpuWarm.js';

const BASE = import.meta.env?.BASE_URL ?? '/';
const DEG = Math.PI / 180;

const _ray = new THREE.Ray();
const _dir = new THREE.Vector3();
const _aimDir = new THREE.Vector3();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _n = new THREE.Vector3();
const _p = new THREE.Vector3();
const _p2 = new THREE.Vector3();
const _im = new THREE.Matrix4();
const _hits = [];
const smooth01 = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const pick = (v) => (Array.isArray(v) ? v[Math.floor(Math.random() * v.length)] : v);

function createEmitter() {
  const map = new Map();
  return {
    on(type, fn) {
      if (!map.has(type)) map.set(type, new Set());
      map.get(type).add(fn);
      return () => map.get(type)?.delete(fn);
    },
    emit(type, payload) {
      const set = map.get(type);
      if (!set) return;
      for (const fn of [...set]) {
        try { fn(payload); } catch (e) { console.error(`[weapons] '${type}' listener failed`, e); }
      }
    },
  };
}

function surfaceOf(obj) {
  const name = `${obj?.name ?? ''} ${obj?.material?.name ?? ''}`.toLowerCase();
  if (name.startsWith('terrain') || name.includes('ground')) return 'dirt';
  if (/rock|stone|boulder|cliff/.test(name)) return 'rock';
  return 'wood';
}

/** All sound names a def references (shots, foley in sounds.* and in timelines). */
function soundsOf(d) {
  const s = d.sounds, out = new Set();
  const add = (v) => { for (const n of Array.isArray(v) ? v : [v]) if (typeof n === 'string' && n) out.add(n); };
  for (const [k, v] of Object.entries(s)) if (!/Rate|Volume|Delay|Every|Voices|zap/.test(k)) add(v);
  return [...out];
}

export async function createWeapons(ctx) {
  const { camera, scene } = ctx;
  const S = SETTINGS;
  const emitter = createEmitter();
  const player = () => ctx.player;
  const hud = () => ctx.hud_api;

  camera.updateMatrixWorld();
  if (S.vm.fov == null) S.vm.fov = camera.fov;

  const root = new THREE.Group();
  root.name = 'weaponRoot';
  camera.add(root);
  if (!camera.parent) scene.add(camera);

  const audio = createAudio(S.audio);
  const effects = createEffects(ctx, S);
  const hitmarker = createHitMarker(ctx.hud);
  const scopeUi = createScopeOverlay(ctx.hud);
  const proc = createProcedural(S);
  effects.onTink = () => { if (S.fx.casingTink) audio.tink(S.audio.tink * (0.7 + Math.random() * 0.6)); };

  // ---- inventory: every def gets a slot; view-models load lazily ----
  const params = new URLSearchParams(globalThis.location?.search);
  const preview = params.get('prop');
  const loadout = gameLoadout(preview, params.get('arsenal') ?? (params.has('demo') ? 'full' : null));
  const weapons = loadout.map((def) => ({
    def, vm: null, loading: null, failed: false,
    clip: def.magSize, reserve: def.reserveStart,
    owned: def.owned ?? true,
  }));
  // Artwork in slot 4 is interchangeable. Only the equipped version owns
  // inventory. Other takes stay unloaded until the player requests them.
  const originalVariant = weapons[3];
  const variants = new Map([[originalVariant.def.id, originalVariant]]);
  let requestedVariant = null;
  const loader = new GLTFLoader();
  let actor, hands;
  const loadedSounds = new Set();
  function loadSounds(def) {
    const names = soundsOf(def).filter((n) => !loadedSounds.has(n));
    for (const n of names) loadedSounds.add(n);
    return Promise.all(names.map((n) => audio.load(n)));
  }
  function loadWeapon(w) {
    if (w.vm || w.failed) return Promise.resolve(w);
    if (w.loading) return w.loading;
    const def = w.def;
    if (def.kind === 'shared') actor ??= loader.loadAsync(BASE + 'models/blackwood/' + actorFile(params) + '.glb').then(g => sharedActor(g.scene, S.vm));
    if (def.kind === 'acted') hands ??= loader.loadAsync(BASE + 'models/weapons/hands/hands.glb');
    w.loading = Promise.all([loader.loadAsync(BASE + def.url), loadSounds(def), def.kind === 'shared' ? actor : def.kind === 'acted' ? hands : null, def.motion ? loader.loadAsync(BASE + def.motion) : null]).then(([gltf, , own, motion]) => {
      const vm = def.kind === 'shared' ? createBlackwoodViewModel(def, gltf, S, own)
        : def.kind === 'acted' ? createRiggedViewModel(def, actedRig(def, gltf, own, motion), S)
        : def.kind === 'rigged' ? createRiggedViewModel(def, gltf, S) : createPartsViewModel(def, gltf, S);
      // Remote players clone the prop only, sharing the loaded geometry and texture maps.
      if ((def.kind === 'shared' && !def.imported) || def.kind === 'acted') w.prop = gltf.scene;
      vm.mount.visible = false;
      root.add(vm.mount);
      w.vm = vm;
      if (!prewarmP || prewarmDone) warmUp(vm); // (during prewarm() the warm-up does it, one gun per frame)
      emitter.emit('loaded', { weapon: def.id });
      if (st.pendingSwitch >= 0 && st.pendingSwitch === weapons.indexOf(w)) { st.pendingSwitch = -1; switchTo(weapons.indexOf(w)); }
      return w;
    }).catch((e) => {
      w.failed = true;
      console.warn(`[weapons] failed to load ${def.id} (${def.url}):`, e);
      return w;
    });
    return w.loading;
  }
  // upload textures + compile programs of a view-model loaded outside prewarm() (late / background loads)
  function warmUp(vm) {
    const r = ctx.renderer;
    if (!r) return;
    try {
      uploadTextures(r, vm.mount);
      const vis = vm.mount.visible;
      vm.mount.visible = true;
      compileAsync(r, vm.mount, camera, scene);
      vm.mount.visible = vis;
    } catch (e) { console.warn('[weapons] warm-up failed', e); }
  }

  // ---- GPU warm-up while the "Click to play" overlay is up (src/game runs it; see ../game/gpuWarm.js) ----
  // Every view-model (+ its effects and the mounted gun's) gets its textures uploaded, programs compiled and
  // its first draw done — parked behind the eye, where every vertex clips — one gun per frame, so neither the
  // first minutes of play nor the first switch to each gun / first shot / first mounted burst hitch.
  let prewarmP = null, prewarmDone = false;
  function prewarm(onProgress) {
    return (prewarmP ??= (async () => {
      const r = ctx.renderer;
      const loads = weapons.map((w) => loadWeapon(w)); // all downloads at once; warmed in slot order
      if (!r?.compileAsync) { await Promise.all(loads); return; }
      const holder = new THREE.Group();
      holder.name = 'weaponWarm';
      holder.position.set(0, 0, 50); // 50 m behind the eye
      camera.add(holder);
      const total = weapons.length;
      let done = 0;
      onProgress?.(0, total);
      try {
        for (let i = 0; i < weapons.length; i++) {
          const w = await loads[i];
          if (w.vm && !w.warm) await warmViewModel(w, holder);
          if (i < weapons.length - 1) onProgress?.(++done, total);
        }
        // effects: muzzle flash quads, a tracer, a casing of every colour; the mounted gun's flash + heat sleeve
        const undo = effects.warm(holder, [...weapons.map((w) => w.def.fx?.casingColor), MOUNTED_GUN.fx.casingColor]);
        const mg = createMountedWarmProxy();
        holder.add(mg);
        uploadTextures(r, holder);
        await compileAsync(r, holder, camera, scene);
        await drawnOnce(holder);
        undo();
        mg.removeFromParent();
      } finally {
        camera.remove(holder);
        prewarmDone = true;
      }
      onProgress?.(total, total);
    })().catch((e) => { console.warn('[weapons] prewarm failed', e); }));
  }
  async function warmViewModel(w, holder) {
    const r = ctx.renderer, vm = w.vm, mount = vm.mount;
    w.warm = true;
    uploadTextures(r, mount); // the big synchronous part (one gun per frame)
    await nextFrame();
    if (vm === cur.vm) return; // the gun in hand has been drawn since boot
    const parent = mount.parent;
    holder.add(mount);
    const restore = forceDraw(mount);
    await compileAsync(r, mount, camera, scene);
    await drawnOnce(mount);
    restore();
    parent.add(mount);
    mount.visible = vm === cur.vm;
  }

  // ---- state ----
  const st = {
    index: 0,
    phase: 'raising',      // 'raising' | 'ready' | 'lowering' | 'down'
    draw: 1,               // 0 = up, 1 = fully lowered (procedural)
    drawClip: null,        // { t, duration } while a draw clip plays
    nextIndex: -1,
    pendingSwitch: -1,     // index waiting for its view-model to load
    cooldown: 0,
    fireQueued: 0,
    triggerHeld: false,
    dryLatch: false,       // auto guns: one dry click per trigger press
    adsHeld: false,
    ads: 0,
    sprint: 0,
    reload: null,          // see startReload()
    action: null,          // { clip, t, duration, releaseAt? } non-reload one-shot (fire_last, inspect)
    bloom: 0,
    moveSpread: 0,
    spread: 0,
    gapShown: -1,
    crosshairHidden: false,
    autoReload: -1,
    pendingFx: null,
    lastMsg: null,
    msgUntil: 0,
    fill: 1,
    time: 0,
    burst: 0, lastShotT: -1, burstSeed: 0,
    timeline: [],          // [{ at, sound, volume }] fire-clip foley (bolt work)
    scope: 0,              // overlay opacity 0..1
    swayPrev: [0, 0],
    lookScale: 1,
    debugActive: false,
    holstered: false,      // setHolstered(true): view-model hidden, no fire / ADS / reload (mounted gun)
  };

  // the first owned weapon must load before the game starts
  st.index = Math.max(0, weapons.findIndex((w) => w.owned));
  const previewSlot = weapons.findIndex(w => w.owned && w.def.id === preview);
  if (previewSlot >= 0) st.index = previewSlot;
  const initialIndex = st.index;
  let cur = weapons[st.index];
  await loadSounds({ sounds: { dry: 'p9_dry', magOut: 'reload_mag_out', magIn: 'reload_mag_in', slide: 'reload_slide' } });
  await loadWeapon(cur);
  if (!cur.vm) throw new Error(`[weapons] failed to load ${cur.def.url}`);
  cur.vm.mount.visible = true;
  // everything else: prewarm() (src/game, behind the overlay); without it, in the background, one at a time
  const bgLoad = async () => { for (const w of weapons) { if (!w.vm && !w.failed) await loadWeapon(w); } };
  setTimeout(() => { if (!prewarmP) bgLoad(); }, S.backgroundLoadDelay ?? 600);

  const active = () => { const p = player(); return !!p && (p.enabled || st.debugActive) && !p.isDead && !st.holstered; };

  function setAmmoHud() { hud()?.setAmmo?.(cur.clip, cur.reserve); }
  // HUD prompts: don't re-post the same text while it is still up; only clear our own text.
  function message(text, ms = 1600) {
    const now = performance.now();
    if (text === st.lastMsg && now < st.msgUntil) return;
    st.lastMsg = text; st.msgUntil = now + ms;
    hud()?.setMessage?.(text, ms);
  }
  function clearMessage() {
    if (st.lastMsg && performance.now() < st.msgUntil) hud()?.setMessage?.(null);
    st.lastMsg = null; st.msgUntil = 0;
  }

  // ------------------------------------------------------------------ input
  const canvas = ctx.canvas ?? ctx.renderer?.domElement;
  function onMouseDown(e) {
    if (!active()) return;
    if (e.button === 0) { st.fireQueued = S.fireBuffer; st.triggerHeld = true; st.dryLatch = false; }
    else if (e.button === 2) st.adsHeld = true;
  }
  function onMouseUp(e) {
    if (e.button === 0) st.triggerHeld = false;
    if (e.button === 2) st.adsHeld = false;
  }
  function onKeyDown(e) {
    if (!active() || e.repeat) return;
    if (ctx.inventory && !ctx.inventory.full && e.code.startsWith('Digit')) {
      const { primary, secondary } = ctx.inventory.loadout;
      const id = e.code === 'Digit1' ? primary : e.code === 'Digit2' ? secondary : null;
      if (id) switchTo(id);
      return;
    }
    if (e.code === 'Digit4' && st.index === 3 && !['legacy', 'mixed'].includes(params.get('arsenal'))) {
      cycleVariant();
      return;
    }
    if (e.code === 'KeyR') startReload();
    if (e.code === (S.inspectKey ?? 'KeyT')) startInspect();
    for (let i = 0; i < weapons.length; i++) if (weapons[i].owned && weapons[i].def.key === e.code) switchTo(i);
  }
  function onWheel(e) {
    // Shift-wheel can arrive as horizontal scroll while sprinting.
    const delta = e.deltaY || (e.shiftKey || player()?.isSprinting ? e.deltaX : 0);
    if (!active() || Math.abs(delta) < 1) return;
    const pack = ctx.inventory;
    const owned = pack && !pack.full
      ? [pack.loadout.primary, pack.loadout.secondary].map(id => weapons.findIndex(w => w.owned && w.def.id === id)).filter(i => i >= 0)
      : weapons.map((w, i) => (w.owned ? i : -1)).filter(i => i >= 0);
    if (owned.length < 2) return;
    const target = st.phase === 'lowering' ? st.nextIndex : st.pendingSwitch >= 0 ? st.pendingSwitch : st.index;
    const k = owned.indexOf(target);
    const next = owned[(Math.max(0, k) + (delta > 0 ? 1 : -1) + owned.length) % owned.length];
    switchTo(next);
  }
  const onContext = (e) => e.preventDefault();
  function onLockChange() { if (!document.pointerLockElement) { st.adsHeld = false; st.fireQueued = 0; st.triggerHeld = false; } }
  document.addEventListener('mousedown', onMouseDown);
  document.addEventListener('mouseup', onMouseUp);
  document.addEventListener('keydown', onKeyDown);
  document.addEventListener('wheel', onWheel, { passive: true });
  document.addEventListener('pointerlockchange', onLockChange);
  canvas?.addEventListener('contextmenu', onContext);

  const unsub = [];
  const p0 = player();
  if (p0?.on) {
    unsub.push(p0.on('jump', () => proc.onJump()));
    unsub.push(p0.on('land', (e) => proc.onLand(e?.speed ?? 4)));
    unsub.push(p0.on('step', () => proc.onStep()));
    unsub.push(p0.on('death', () => { cancelReload(); st.action = null; st.adsHeld = false; st.triggerHeld = false; st.phase = 'down'; }));
    unsub.push(p0.on('respawn', () => {
      st.holstered = false;
      cancelReload();
      st.action = null;
      // In a campaign a death keeps the pack. Only a new run restores supplies.
      if (!ctx.inventory) refillLoadout();
      st.phase = 'raising'; st.draw = 1; st.bloom = 0; st.autoReload = -1; st.timeline.length = 0;
      setAmmoHud();
    }));
  }

  function refillLoadout() {
    for (const w of weapons) {
      w.clip = w.def.magSize;
      w.reserve = w.def.reserveStart;
      w.vm?.setEmpty(false);
    }
  }

  function resetInventory(full = false) {
    requestedVariant = null;
    st.pendingSwitch = -1;
    cancelReload();
    st.drawClip = st.action = null;
    weapons[3] = originalVariant; // restore the ID used by the trail pickup
    refillLoadout();
    for (const [i, w] of weapons.entries()) w.owned = full || i === initialIndex;
    st.nextIndex = initialIndex;
    if (cur !== weapons[initialIndex]) finishSwitch();
    else setAmmoHud();
    emitter.emit('inventoryReset', {});
  }

  // ------------------------------------------------------------------ reloads
  // st.reload = { mode: 'mag' | 'shell' | 'shellFull', kind, t, ... } — the clip time / weight is sent to the view-model
  function startReload() {
    const d = cur.def, R = d.reload;
    if (st.reload || st.phase !== 'ready') return false;
    if (cur.clip >= d.magSize) return false;
    if (cur.reserve <= 0) { message('No ammo'); return false; }
    st.action = null; // a reload cancels fire_last / inspect
    if (R.type === 'shell') {
      const partial = R.single && Math.min(d.magSize - cur.clip, cur.reserve) === 1;
      if (partial || (cur.clip === 0 && R.full)) {
        const F = partial ? R.single : R.full;
        st.reload = { mode: 'shellFull', kind: 'full', t: 0, clipT: 0, ev: 0, ins: 0, spec: F, duration: F.duration, from: null, jumped: false, interrupt: false };
        emitter.emit('reload', { weapon: d.id, kind: 'full', phase: 'start', duration: F.duration, shells: true });
      } else {
        const O = pick(R.one);
        st.reload = { mode: 'shell', kind: 'one', t: 0, clipT: 0, ev: 0, given: false, n: 0, last: false, spec: O, clipKey: O.clip, duration: O.duration / (O.rate ?? R.oneRate ?? 1), interrupt: false };
        emitter.emit('reload', { weapon: d.id, kind: 'one', phase: 'start', duration: st.reload.duration, shells: true });
      }
    } else {
      const kind = cur.clip === 0 ? 'empty' : 'tactical';
      const spec = pick(R[kind]);
      st.reload = { mode: 'mag', kind, t: 0, clipT: 0, duration: spec.duration / (spec.rate ?? 1), R: spec, ev: 0, given: false };
      cur.vm.startReload(kind);
      emitter.emit('reload', { weapon: d.id, kind, phase: 'start', duration: spec.duration });
    }
    st.autoReload = -1;
    clearMessage();
    return true;
  }

  function cancelReload() {
    if (!st.reload) return;
    st.reload = null;
    cur.vm.stopReload?.();
    emitter.emit('reload', { weapon: cur.def.id, phase: 'cancel' });
  }

  function playFoley(name, d = cur.def) {
    const snd = d.sounds[name] ?? (name in d.sounds ? null : name);
    if (snd) audio.play(pick(snd), { volume: S.audio.reload, rate: (d.sounds.reloadRate ?? 1) * (0.97 + Math.random() * 0.06) });
  }
  function runEvents(r, evs, t) {
    while (r.ev < evs.length && t >= evs[r.ev][0]) { playFoley(evs[r.ev][1]); r.ev++; }
  }
  function giveRound() {
    if (cur.reserve <= 0 || cur.clip >= cur.def.magSize) return false;
    cur.clip++; cur.reserve--;
    if (cur.clip > 0) cur.vm.setEmpty?.(false);
    setAmmoHud();
    return true;
  }

  function endReload(r, d) {
    st.reload = null;
    cur.vm.stopReload?.();
    emitter.emit('reload', { weapon: d.id, kind: r.kind, phase: 'end' });
  }

  function updateReload(dt) {
    const r = st.reload;
    if (!r) return;
    const d = cur.def;
    r.t += dt;
    if (r.mode === 'mag') {
      r.clipT = r.t * (r.R.rate ?? 1); // clip time (events / ammoAt are in clip time)
      runEvents(r, r.R.events, r.clipT);
      if (!r.given && r.clipT >= r.R.ammoAt) {
        r.given = true;
        const take = Math.min(d.magSize - cur.clip, cur.reserve);
        cur.clip += take; cur.reserve -= take;
        setAmmoHud();
      }
      if (r.t >= r.duration) endReload(r, d);
      return;
    }
    if (r.mode === 'shell') {
      const O = r.spec, rate = O.rate ?? d.reload.oneRate ?? 1;
      r.clipT += dt * rate;
      runEvents(r, O.events ?? [], r.clipT);
      if (!r.given && r.clipT >= O.insertAt) {
        r.given = true;
        if (giveRound()) emitter.emit('reload', { weapon: d.id, kind: 'one', phase: 'shell', clip: cur.clip });
        r.last = cur.clip >= d.magSize || cur.reserve <= 0;
      }
      // A take filmed with several shells: the last one continues from the matching pose near its end.
      if (r.last && O.tail && !r.jumped && r.clipT >= O.tail.at) {
        r.clipT += O.tail.skip; r.jumped = true;
        while (r.ev < O.events.length && O.events[r.ev][0] < r.clipT) r.ev++;
      }
      // The last shell may carry a tail, such as working the pump.
      const dur = r.last ? O.lastDuration ?? O.duration : O.duration;
      // firing interrupts at once, unless the shell is just going in (then right after it)
      if (r.interrupt && cur.clip > 0 && !(r.clipT >= O.insertAt - 0.08 && !r.given)) { endReload(r, d); return; }
      if (r.clipT >= dur) {
        if (!r.last && cur.clip < d.magSize && cur.reserve > 0) {
          r.clipT = Math.max(0, r.clipT - dur) + (O.loopFrom ?? 0); r.ev = 0; r.given = false; r.n++;
          r.spec = pick(d.reload.one); r.clipKey = r.spec.clip;
          emitter.emit('reload', { weapon: d.id, kind: 'one', phase: 'next', duration: r.spec.duration / (r.spec.rate ?? d.reload.oneRate ?? 1) });
        } else endReload(r, d);
      }
      return;
    }
    // shellFull: one long clip with several inserts, then the bolt release; jumps to the release on
    // interrupt / out of reserve / full
    const F = r.spec;
    r.clipT += dt;
    runEvents(r, F.events ?? [], r.clipT);
    while (r.ins < F.inserts.length && r.clipT >= F.inserts[r.ins]) {
      r.ins++;
      if (giveRound()) emitter.emit('reload', { weapon: d.id, kind: 'full', phase: 'shell', clip: cur.clip });
    }
    if (!r.jumped && r.clipT < F.closeFrom) {
      const lastIns = F.inserts[r.ins - 1] ?? -1;
      const noMore = r.ins >= F.inserts.length || cur.reserve <= 0 || cur.clip >= d.magSize;
      const wantStop = noMore || (r.interrupt && cur.clip > 0);
      if (wantStop && r.ins < F.inserts.length && r.clipT >= lastIns + (F.settle ?? 0.15)) {
        // crossfade (0.22 s) from where the hands are to the bolt-release part of the clip
        r.from = { clipT: r.clipT, w: 1 };
        r.clipT = F.closeFrom; r.jumped = true;
        r.ins = F.inserts.length; // the skipped part of the clip loads nothing
        r.ev = (F.events ?? []).findIndex((e) => e[0] >= F.closeFrom); if (r.ev < 0) r.ev = (F.events ?? []).length;
      }
    }
    if (r.from) { r.from.clipT += dt; r.from.w -= dt / 0.22; if (r.from.w <= 0) r.from = null; }
    if (r.clipT >= F.duration) endReload(r, d);
  }

  /** The full-body clip the view-model should show for the current reload / action. */
  function actionState() {
    const d = cur.def;
    const r = st.reload;
    if (r) {
      if (r.mode === 'mag') {
        const R = d.reload, spec = r.R;
        const bi = spec.blendIn ?? R.blendIn ?? 0.14, bo = spec.blendOut ?? R.blendOut ?? 0.22;
        const w = Math.min(1, r.t / bi) * Math.min(1, Math.max(0, (r.duration - r.t) / bo));
        return { clip: spec.clip, t: r.clipT, w, releaseHold: spec.holdReleaseAt != null && r.clipT > spec.holdReleaseAt };
      }
      if (r.mode === 'shell') {
        const O = r.spec, bo = O.blendOut ?? 0.2;
        const first = r.n === 0;
        let w = first ? Math.min(1, r.clipT / (O.blendIn ?? 0.15)) : 1;
        if (r.last) w *= Math.min(1, Math.max(0, ((O.lastDuration ?? O.duration) - r.clipT) / bo));
        return { clip: r.clipKey, t: r.clipT, w };
      }
      const F = r.spec;
      const w = Math.min(1, r.t / (F.blendIn ?? 0.12)) * Math.min(1, Math.max(0, (F.duration - r.clipT) / (F.blendOut ?? 0.25)));
      const a = { clip: F.clip, t: r.clipT, w: r.from ? w * (1 - r.from.w) : w, releaseHold: r.clipT > F.holdReleaseAt };
      if (r.from) a.from = { clip: F.clip, slot: 1, t: r.from.clipT, w: r.from.w };
      return a;
    }
    const a = st.action;
    if (a) {
      const w = Math.min(1, a.t / (a.blendIn ?? 0.001)) * Math.min(1, Math.max(0, (a.duration - a.t) / (a.blendOut ?? 0.2)));
      return { clip: a.clip, t: a.t, w };
    }
    return null;
  }

  function startInspect() {
    const d = cur.def;
    if (st.phase !== 'ready' || st.reload || st.action || !cur.vm.has?.('inspect')) return false;
    st.action = { kind: 'inspect', clip: 'inspect', t: 0, duration: cur.vm.clipDuration('inspect'), blendIn: 0.2, blendOut: 0.3, events: d.rig?.inspectEvents ?? [], ev: 0, cancelable: true };
    return true;
  }

  // ------------------------------------------------------------------ switching
  async function cycleVariant() {
    if (st.phase !== 'ready' || requestedVariant) return;
    const index = rifleVariants.findIndex(d => d.id === cur.def.id);
    if (index < 0) return;
    const def = rifleVariants[(index + 1) % rifleVariants.length];
    let next = variants.get(def.id);
    if (!next || next.failed) {
      next = { def, vm: null, loading: null, failed: false };
      variants.set(def.id, next);
    }
    const request = requestedVariant = { next };
    st.pendingSwitch = -1;
    if (!next.vm) {
      message(`Loading ${def.name}…`, 1200);
      await loadWeapon(next);
    }
    if (requestedVariant !== request) return;
    if (!next.vm || st.phase !== 'ready' || !active()) {
      requestedVariant = null;
      if (!next.vm) message('Model unavailable', 1400);
      return;
    }
    cancelReload();
    st.action = st.drawClip = null;
    st.nextIndex = st.index;
    st.phase = 'lowering';
  }

  function switchTo(id) {
    const idx = typeof id === 'number' ? id : weapons.findIndex((w) => w.def.id === id);
    if (idx < 0 || idx >= weapons.length || !weapons[idx].owned) return false;
    if (st.phase === 'down') return false;
    requestedVariant = null;
    const w = weapons[idx];
    if (!w.vm) {
      if (w.failed) return false;
      st.pendingSwitch = idx;
      message(`Loading ${w.def.name}…`, 1200);
      loadWeapon(w);
      return true;
    }
    st.pendingSwitch = -1; // a later keypress supersedes any outstanding background load
    if (st.phase === 'lowering') { st.nextIndex = idx; if (idx === st.index) st.phase = 'raising'; return true; }
    if (idx === st.index) return false;
    cancelReload();
    st.action = null;
    st.nextIndex = idx;
    st.phase = 'lowering';
    st.drawClip = null;
    return true;
  }

  function finishSwitch() {
    const from = cur;
    from.vm.mount.visible = false;
    from.vm.reset();
    if (requestedVariant && st.nextIndex === st.index) {
      const { next } = requestedVariant;
      requestedVariant = null;
      next.clip = from.clip;
      next.reserve = from.reserve;
      next.owned = from.owned;
      weapons[st.index] = next;
      emitter.emit('variant', { from: from.def.id, id: next.def.id });
    }
    st.index = st.nextIndex;
    cur = weapons[st.index];
    cur.vm.reset();
    cur.vm.setEmpty(cur.clip === 0);
    cur.vm.mount.visible = true;
    st.phase = 'raising';
    st.bloom = 0;
    st.autoReload = -1;
    st.timeline.length = 0;
    st.cooldown = Math.max(st.cooldown, 0);
    // rigs with a draw clip raise with it instead of the procedural motion
    if (cur.vm.has?.('draw')) { st.drawClip = { t: 0, duration: cur.vm.clipDuration('draw') }; st.draw = 0; }
    clearMessage();
    setAmmoHud();
    emitter.emit('switch', { from: from.def.id, to: cur.def.id });
  }

  // ------------------------------------------------------------------ shooting
  const pendingFx = { def: null, hit: new THREE.Vector3(), tracer: false };
  const raycaster = new THREE.Raycaster();
  const _split = { src: null, n: 0, terrain: null, props: null };
  raycaster.firstHitOnly = true; // honoured by three-mesh-bvh if the world ever installs it

  function traceWorld(origin, dir, range) {
    const world = ctx.world;
    const targets = world?.raycastTargets;
    if (targets?.length) {
      // The terrain is a heightfield, so intersect it analytically (march + bisect on getHeightAt,
      // which matches the rendered mesh exactly) instead of testing its ~320k triangles: that mesh
      // test was ~1.4 ms of a ~1.8 ms trace, per bullet. Props are still tested as meshes.
      if (_split.src !== targets || _split.n !== targets.length) {
        _split.src = targets; _split.n = targets.length;
        _split.terrain = targets.find((o) => /^terrain/.test(o.name)) ?? null;
        _split.props = _split.terrain && world.getHeightAt ? targets.filter((o) => !/^terrain/.test(o.name)) : targets;
      }
      let groundT = Infinity;
      if (_split.terrain && world.getHeightAt) {
        let prev = 0, step = 0.5;
        for (let t = 0.5; t <= range; t += step) {
          const x = origin.x + dir.x * t, y = origin.y + dir.y * t, z = origin.z + dir.z * t;
          const gap = y - world.getHeightAt(x, z);
          if (gap < 0) {
            let lo = prev, hi = t;
            for (let i = 0; i < 12; i++) {
              const m = (lo + hi) * 0.5;
              if (origin.y + dir.y * m < world.getHeightAt(origin.x + dir.x * m, origin.z + dir.z * m)) hi = m; else lo = m;
            }
            groundT = hi; break;
          }
          prev = t;
          step = Math.min(2, Math.max(0.5, gap * 0.5)); // far above the ground: longer strides (hills are gentle)
        }
      }
      _hits.length = 0;
      raycaster.set(origin, dir);
      raycaster.near = 0; raycaster.far = Math.min(range, groundT);
      raycaster.intersectObjects(_split.props, false, _hits);
      const h = _hits[0];
      if (!h && groundT <= range) {
        const p = new THREE.Vector3().copy(origin).addScaledVector(dir, groundT);
        const e = 0.25, gh = world.getHeightAt;
        _n.set(gh(p.x - e, p.z) - gh(p.x + e, p.z), 2 * e, gh(p.x, p.z - e) - gh(p.x, p.z + e)).normalize();
        return { point: p, normal: _n.clone(), distance: groundT, surface: surfaceOf(_split.terrain), object: _split.terrain };
      }
      if (h && h.distance <= range) {
        if (h.face) {
          _n.copy(h.face.normal);
          if (h.instanceId !== undefined && h.object.isInstancedMesh) {
            h.object.getMatrixAt(h.instanceId, _im);
            _im.premultiply(h.object.matrixWorld);
          } else _im.copy(h.object.matrixWorld);
          _n.transformDirection(_im);
          if (_n.dot(dir) > 0) _n.negate();
        } else _n.copy(dir).negate();
        return { point: h.point, normal: _n.clone(), distance: h.distance, surface: surfaceOf(h.object), object: h.object };
      }
      return null;
    }
    // fallback: march the heightmap
    if (world?.getHeightAt) {
      let prev = 0;
      for (let t = 0.5; t <= range; t += 0.5) {
        _p.copy(origin).addScaledVector(dir, t);
        if (_p.y < world.getHeightAt(_p.x, _p.z)) {
          let lo = prev, hi = t; // refine
          for (let k = 0; k < 8; k++) {
            const m = (lo + hi) / 2;
            _p.copy(origin).addScaledVector(dir, m);
            if (_p.y < world.getHeightAt(_p.x, _p.z)) hi = m; else lo = m;
          }
          _p.copy(origin).addScaledVector(dir, hi);
          const e = 0.2, h0 = world.getHeightAt(_p.x, _p.z);
          _n.set(h0 - world.getHeightAt(_p.x + e, _p.z), e, h0 - world.getHeightAt(_p.x, _p.z + e)).normalize();
          return { point: _p.clone(), normal: _n.clone(), distance: hi, surface: 'dirt', object: null };
        }
        prev = t;
      }
    }
    return null;
  }

  /** Random direction inside a cone of half-angle `ang` around `dir` (uniform over the disc). */
  function coneDir(dir, ang, target) {
    target.copy(dir);
    if (!(ang > 0)) return target;
    _a.set(0, 1, 0);
    if (Math.abs(dir.y) > 0.95) _a.set(1, 0, 0);
    _b.crossVectors(dir, _a).normalize();
    _a.crossVectors(_b, dir).normalize();
    const r = Math.tan(ang) * Math.sqrt(Math.random()), phi = Math.random() * Math.PI * 2;
    return target.addScaledVector(_b, Math.cos(phi) * r).addScaledVector(_a, Math.sin(phi) * r).normalize();
  }

  /** One hitscan line (pellet / bullet): zombies first (with penetration), then the world. */
  function traceShot(d, origin, dir, acc) {
    const zs = ctx.zombies;
    const pen = d.penetration ?? 0;
    raycaster.camera = camera;
    const w = traceWorld(origin, dir, d.range);
    let near = 0, mult = 1, hits = 0;
    const exclude = new Set();
    for (let k = 0, guard = 0; k <= pen && guard < pen + 8; guard++) {
      raycaster.set(origin, dir);
      raycaster.near = near; raycaster.far = d.range;
      let zHit = null;
      try { zHit = zs?.raycast?.(raycaster) ?? null; } catch (e) { console.warn('[weapons] zombies.raycast failed', e); }
      if (zHit && !(zHit.distance <= d.range)) zHit = null;
      if (!zHit || (w && w.distance < zHit.distance)) break; // nothing (more) in front of the world hit
      if (exclude.has(zHit.zombie)) { near = zHit.distance + 0.1; continue; } // still inside the one we just passed
      k++;
      exclude.add(zHit.zombie);
      const F = d.falloff;
      const fall = F ? THREE.MathUtils.lerp(1, F.min, THREE.MathUtils.smoothstep(zHit.distance, F.start, F.end)) : 1;
      let dmg = d.damage * fall * mult;
      const part = zHit.part ?? 'body';
      const headMul = zs?.settings?.headshotMultiplier;
      if (headMul == null) dmg *= part === 'head' ? 3 : part === 'limb' ? 0.75 : 1;
      const z = zHit.zombie;
      if (d.headshotKills && part === 'head' && z && Number.isFinite(z.health)) dmg = Math.max(dmg, (z.health + 1) / (headMul ?? 1));
      acc.push({ z, part, limb: zHit.limb, dmg, point: zHit.point.clone(), distance: zHit.distance, dir: dir.clone() });
      hits++;
      near = zHit.distance + (d.penetrationStep ?? 0.25);
      mult *= d.penetrationFalloff ?? 0.7;
    }
    // stopped inside the last zombie it was allowed to hit
    if (hits > pen) return { world: null, end: acc[acc.length - 1].point.clone() };
    // otherwise it carries on to the world (or out of range)
    if (w) return { world: w, end: w.point.clone() };
    return { world: null, end: _p2.copy(origin).addScaledVector(dir, d.range).clone() };
  }

  function shoot() {
    const d = cur.def, p = player();
    cur.clip--;
    const interval = 60 / d.rpm;
    const lastRound = cur.clip === 0;
    const scoped = st.scope > 0.5;

    // fire rate: auto guns accumulate so the average rate is exact at any frame rate
    if ((d.fireMode ?? 'semi') === 'auto') st.cooldown = (st.cooldown < -0.05 ? 0 : Math.min(0, st.cooldown)) + interval;
    else st.cooldown = Math.max(interval, d.fireMode === 'bolt' ? (d.boltCycle ?? interval) : 0);

    // burst tracking (recoil climb)
    st.burst = st.time - st.lastShotT < interval * 1.7 ? st.burst + 1 : 0;
    if (st.burst === 0) st.burstSeed = Math.random() * 6.28;
    st.lastShotT = st.time;

    // view-model clip: fire_last (full-body one-shot) on the last round if the rig has it
    const fl = lastRound && d.rig?.fireLast && cur.vm.has?.('fire_last');
    cur.vm.fire(lastRound, { scoped, noClip: fl });
    if (fl) st.action = { kind: 'fire_last', clip: 'fire_last', t: 0, duration: cur.vm.clipDuration('fire_last'), blendIn: 0.001, blendOut: 0.25, events: d.rig.fireLastEvents ?? [], ev: 0 };
    proc.kick(d, st.ads);

    // sound
    const s = d.sounds;
    const shotName = s.shot[Math.floor(Math.random() * s.shot.length)];
    audio.play(shotName, { volume: S.audio.shot * (s.shotVolume ?? 1), rate: s.shotRate[0] + Math.random() * (s.shotRate[1] - s.shotRate[0]), group: d.id, groupMax: s.maxShotVoices });
    if (s.zap) audio.zap(0.4 * S.audio.shot);
    // fire-clip foley (bolt work etc.), relative to the shot
    st.timeline.length = 0;
    for (const [at, name] of (scoped && d.fireEventsScoped) || d.fireEvents || []) st.timeline.push({ at: st.time + at, name });

    // hitscan from the eye (not the muzzle), with spread; pellets each get their own cone.
    // The aim ray is taken BEFORE this shot's recoil is applied, so the round goes where the sights were.
    p.getAimRay(_ray);
    const R = d.recoil, rk = 1 - st.ads * (R.adsScale ?? 0.3);
    const climb = 1 + (R.climb ?? 0) * Math.min(st.burst, R.climbMax ?? 0);
    const drift = R.drift ? R.drift * Math.sin(st.burst * 0.55 + st.burstSeed) : 0;
    p.addRecoil?.((R.pitch + Math.random() * R.pitchRand) * rk * climb, ((Math.random() - 0.5) * 2 * R.yaw + drift) * rk);
    const origin = _ray.origin.clone();
    coneDir(_ray.direction, st.spread, _aimDir);
    const n = d.pellets ?? 1;
    const acc = [];
    const lines = [];
    let firstEnd = null;
    for (let i = 0; i < n; i++) {
      if (n > 1) coneDir(_aimDir, (d.pelletSpread ?? 0.05) * (1 - st.ads * (d.pelletAdsTighten ?? 0)), _dir); else _dir.copy(_aimDir);
      const res = traceShot(d, origin, _dir, acc);
      lines.push(res);
      if (!firstEnd) firstEnd = res.end;
    }

    // apply damage grouped per (zombie, part): one takeDamage per group, one blood burst per zombie
    const info = { weapon: d.id, origin: origin.clone(), direction: _aimDir.clone(), clip: cur.clip, reserve: cur.reserve, hit: null, hits: [], pellets: n };
    const groups = new Map();
    for (const h of acc) {
      const key = h.z;
      if (!groups.has(key)) groups.set(key, { z: h.z, parts: new Map(), first: h, n: 0 });
      const g = groups.get(key);
      g.n++;
      const pg = g.parts.get(h.part) ?? { dmg: 0, point: h.point, limb: h.limb, dir: h.dir, distance: h.distance };
      pg.dmg += h.dmg;
      g.parts.set(h.part, pg);
    }
    let marker = null;
    const rank = { hit: 0, head: 1, kill: 2 };
    for (const g of groups.values()) {
      const z = g.z;
      const wasDead = !!z?.isDead;
      let dealt = 0, head = false;
      // head first so a headshot kill is attributed as such
      const parts = [...g.parts.entries()].sort((a, b) => (a[0] === 'head' ? -1 : b[0] === 'head' ? 1 : 0));
      for (const [part, pg] of parts) {
        if (z?.isDead) break;
        if (part === 'head') head = true;
        try {
          dealt += z?.takeDamage?.(pg.dmg, { point: pg.point.clone(), direction: pg.dir.clone(), part, limb: pg.limb, weapon: d.id, source: 'player', pellets: g.n }) ?? pg.dmg;
        } catch (e) { console.warn('[weapons] takeDamage failed', e); }
      }
      const killed = !wasDead && !!(z?.isDead || (z && z.health <= 0));
      if (z?.hitFx) z.hitFx(d, acc.filter(h => h.z === z)); // steel range targets
      else effects.blood(g.first.point, g.first.dir, { headshot: head, kill: killed, scale: n > 1 ? Math.min(1.6, 0.8 + g.n * 0.12) : 1 });
      const kind = killed ? 'kill' : head ? 'head' : 'hit';
      if (!marker || rank[kind] > rank[marker]) marker = kind;
      const hit = { type: 'zombie', zombie: z, point: g.first.point.clone(), part: head ? 'head' : g.first.part, damage: dealt, killed, distance: g.first.distance, pellets: g.n };
      info.hits.push(hit);
      if (!info.hit) info.hit = hit;
    }
    if (marker) hitmarker.show(marker);
    // world impacts (pellets: each one leaves a small mark)
    for (const l of lines) {
      if (!l.world) continue;
      const lampId = l.world.object?.userData?.lampId;
      const lamp = lampId && ctx.world.lamps.get(lampId);
      if (lamp?.lit) {
        lamp.setLit(false);
        (info.lamps ??= []).push(lampId);
      }
      effects.impact(d, l.world.point, l.world.normal, _aimDir, l.world.surface, { small: n > 1 });
      if (!info.hit) info.hit = { type: 'world', point: l.world.point.clone(), surface: l.world.surface, object: l.world.object, distance: l.world.distance };
    }

    // gunshot noise
    const zs = ctx.zombies;
    const radius = (S.noiseRadius ?? zs?.settings?.gunshotRadius ?? 70) * (d.noiseScale ?? 1);
    try { zs?.alert?.(origin, radius); } catch (e) { console.warn('[weapons] zombies.alert failed', e); }

    st.bloom = Math.min(st.bloom + d.spread.perShot, d.spread.max);
    pendingFx.def = d; pendingFx.hit.copy(firstEnd); pendingFx.tracer = Math.random() < d.fx.tracerChance;
    st.pendingFx = pendingFx;
    setAmmoHud();

    info.end = firstEnd?.clone();
    emitter.emit('fire', info);
    for (const h of info.hits) {
      emitter.emit('hit', { ...h, weapon: d.id });
      if (h.killed) emitter.emit('kill', { ...h, weapon: d.id, headshot: h.part === 'head' });
    }
    if (!info.hits.length && info.hit) emitter.emit('hit', { ...info.hit, weapon: d.id });

    if (lastRound) {
      if (cur.reserve > 0) {
        message('Reload [R]');
        if (S.autoReloadDelay != null) st.autoReload = Math.max(S.autoReloadDelay, d.autoReloadDelay ?? 0);
      } else message('Out of ammo');
    }
  }

  function dryFire() {
    const d = cur.def;
    st.cooldown = 0.22;
    audio.play(d.sounds.dry, { volume: S.audio.dry, rate: (d.sounds.dryRate ?? 1) * (0.95 + Math.random() * 0.1) });
    hitmarker.flashTag(cur.reserve > 0 ? 'RELOAD' : 'EMPTY');
    emitter.emit('empty', { weapon: d.id, reserve: cur.reserve });
    if (cur.reserve > 0 && S.autoReloadOnEmpty) startReload();
    else if (cur.reserve <= 0) message('Out of ammo');
  }

  const _muzzleW = new THREE.Vector3();
  const _muzzleCam = new THREE.Vector3();
  const _fwdCam = new THREE.Vector3();
  const _app = new THREE.Vector3();
  const _aim = new THREE.Vector3();
  const _ej = new THREE.Vector3();
  const _vel = new THREE.Vector3();
  const _camQ = new THREE.Quaternion();
  const _q = new THREE.Quaternion();

  function spawnShotFx() {
    const fx = st.pendingFx;
    st.pendingFx = null;
    const d = fx.def, vm = cur.vm;
    camera.getWorldQuaternion(_camQ);
    vm.muzzle.getWorldPosition(_muzzleW);
    _muzzleCam.copy(_muzzleW).applyMatrix4(camera.matrixWorldInverse);
    vm.muzzleDir(_fwdCam).applyQuaternion(_q.copy(_camQ).invert());
    apparentWorldPosition(camera, _muzzleW, _app);
    _aim.set(0, 0, -1).applyQuaternion(_camQ);
    const scoped = st.scope > 0.5;
    if (scoped) {
      // the view-model is hidden behind the scope: light + smoke only, from just below the view axis
      _app.copy(camera.getWorldPosition(_muzzleW)).addScaledVector(_aim, 0.6);
      effects.muzzleFlash(d, _muzzleCam, _fwdCam, _app, _aim, { lightOnly: true });
    } else effects.muzzleFlash(d, _muzzleCam, _fwdCam, _app, _aim);
    if (fx.tracer) effects.tracer(d, _app, fx.hit);
    if (d.fx.smoke) effects.smoke(_app, _aim, d.fx.smoke);
    if (d.fx.casing && !d.fx.casingDelay) ejectCasing(d);
    else if (d.fx.casing) st.casingAt = st.time + d.fx.casingDelay;
  }
  function ejectCasing(d) {
    const vm = cur.vm;
    vm.ejection.getWorldPosition(_ej);
    apparentWorldPosition(camera, _ej, _ej);
    vm.ejectDir(_vel).multiplyScalar(1.6 + Math.random() * 0.8);
    const pv = player()?.velocity;
    if (pv) _vel.add(pv);
    _vel.y += 0.6;
    effects.casing(d, _ej, _vel);
  }

  // ------------------------------------------------------------------ frame
  const fovTan = (deg) => Math.tan((deg * DEG) / 2);
  const _procIn = { dt: 0, player: null, def: null, vm: null, ads: 0, sprint: 0, draw: 0 };
  const _vmIn = { speed: 0, walkSpeed: 4.2, sprinting: false, sprint: 0, ads: 0, time: 0, mag: 0, scoped: false, reload: null, action: null };
  const _vmReload = { t: 0, duration: 0, kind: null };
  const _drawAct = { clip: 'draw', t: 0, w: 0 };

  function update(dt, elapsed = 0) {
    const p = player();
    camera.updateMatrixWorld();
    const isActive = active();
    st.time += dt;

    st.cooldown -= dt;
    st.fireQueued -= dt;
    if (!isActive) { st.fireQueued = 0; if (!st.debugActive) st.triggerHeld = false; }

    // The gun is already at low ready during a sprint. Shorten the handoff
    // without interrupting movement or bypassing the fire/ADS lock.
    const drawDt = p?.isSprinting ? dt * 2 : dt;
    if (p?.isDead && st.phase !== 'down') st.phase = 'down';
    if (st.phase === 'down') requestedVariant = null;
    if (st.phase === 'lowering') {
      st.draw += drawDt / S.draw.lower;
      if (st.draw >= 1) { st.draw = 1; finishSwitch(); }
    } else if (st.phase === 'raising') {
      if (st.drawClip) {
        if (st.drawClip.t + dt >= st.drawClip.duration * (cur.def.rig?.drawReadyAt ?? 0.85)) st.phase = 'ready';
      } else {
        st.draw -= drawDt / S.draw.raise;
        if (st.draw <= 0) { st.draw = 0; st.phase = 'ready'; }
      }
    } else if (st.phase === 'down') {
      st.drawClip = null;
      st.draw = Math.min(1, st.draw + dt / 0.5);
    }
    if (st.drawClip) { st.drawClip.t += dt; if (st.drawClip.t >= st.drawClip.duration) st.drawClip = null; }

    const d = cur.def;
    updateReload(dt);

    // non-reload one-shot actions (fire_last, inspect)
    if (st.action) {
      const a = st.action;
      a.t += dt;
      while (a.ev < a.events.length && a.t >= a.events[a.ev][0]) { playFoley(a.events[a.ev][1]); a.ev++; }
      if (a.t >= a.duration) st.action = null;
    }
    // fire-clip foley timeline
    for (let i = st.timeline.length - 1; i >= 0; i--) {
      const e = st.timeline[i];
      if (st.time >= e.at) { playFoley(e.name); st.timeline.splice(i, 1); }
    }
    if (st.casingAt != null && st.time >= st.casingAt) { st.casingAt = null; ejectCasing(d); }

    // ---- movement state ----
    const v = p?.velocity;
    const hSpeed = v ? Math.hypot(v.x, v.z) : 0;
    const sprinting = !!p?.isSprinting && hSpeed > 1.5 && !!p?.isGrounded;
    const sprintTarget = sprinting && !st.reload ? 1 : 0;
    st.sprint += (sprintTarget - st.sprint) * (1 - Math.exp(-(sprintTarget ? S.sprint.inRate : S.sprint.outRate) * dt));
    if (sprinting && st.action?.cancelable) st.action = null;

    // ---- ADS / scope ----
    const blockedBySprint = S.sprintBlocksFire && sprinting;
    const adsTarget = isActive && st.adsHeld && st.phase === 'ready' && !st.reload && !blockedBySprint && !(st.action && !st.action.cancelable) ? 1 : 0;
    if (adsTarget && st.action?.cancelable) st.action = null;
    const SC = d.scope;
    const inR = SC?.inRate ?? S.ads.inRate, outR = SC?.outRate ?? S.ads.outRate;
    st.ads += (adsTarget - st.ads) * (1 - Math.exp(-(adsTarget ? inR : outR) * dt));
    if (Math.abs(st.ads - adsTarget) < 1e-3) st.ads = adsTarget;
    const scopeK = SC ? smooth01(SC.overlayAt - 0.18, SC.overlayAt, st.ads) : 0;
    st.scope = scopeK;
    const fovAds = SC ? d.view.adsFovOffset * smooth01(SC.zoomFrom ?? 0.4, 1, st.ads) : d.view.adsFovOffset * st.ads;
    p?.setFovOffset?.(fovAds);
    scopeUi.set(scopeK, SC);
    root.visible = !(SC && scopeK > 0.98);
    const look = SC ? 1 - (1 - (SC.sensitivity ?? 1)) * scopeK : 1;
    if (Math.abs(look - st.lookScale) > 1e-3) { st.lookScale = look; p?.setLookScale?.(look); }
    // scope sway (moves the aim; the recoil spring recovers it slowly, so feed it deltas)
    if (SC && p?.addRecoil) {
      const A = (SC.sway ?? 0) * scopeK * (1 + Math.min(hSpeed / 4.2, 1) * (SC.swayMove ?? 2)) * (p.isCrouching ? 0.6 : 1);
      const t = st.time;
      const sy = A * (Math.sin(t * 0.9) * 0.7 + Math.sin(t * 2.3 + 1.1) * 0.3);
      const sp = A * (Math.sin(t * 1.4 + 0.4) * 0.5 + Math.sin(t * 0.55) * 0.5) * 0.8;
      p.addRecoil(sp - st.swayPrev[0], sy - st.swayPrev[1]);
      st.swayPrev[0] = sp; st.swayPrev[1] = sy;
    }
    const hideCross = st.ads > 0.55;
    if (hideCross !== st.crosshairHidden && !p?.isDead) {
      st.crosshairHidden = hideCross;
      hud()?.setCrosshairVisible?.(!hideCross);
    }

    // ---- firing ----
    const mode = d.fireMode ?? (d.semiAuto === false ? 'auto' : 'semi');
    const sprintBlock = blockedBySprint || st.sprint > 0.5;
    // a shell-by-shell reload is interrupted by the trigger once there is a round to fire
    if (st.reload && (st.reload.mode === 'shell' || st.reload.mode === 'shellFull') && (st.fireQueued > 0 || st.triggerHeld) && cur.clip > 0) {
      st.reload.interrupt = true;
    }
    if ((st.fireQueued > 0 || st.triggerHeld) && st.action?.cancelable) st.action = null;
    const canFire = isActive && st.phase === 'ready' && !st.reload && !(st.action && st.action.kind !== 'fire_last') && st.cooldown <= 0 && !sprintBlock;
    if (canFire) {
      if (mode === 'auto') {
        if (st.triggerHeld || st.fireQueued > 0) {
          if (cur.clip > 0) {
            for (let k = 0; k < 3 && st.cooldown <= 0 && cur.clip > 0; k++) shoot();
          } else if (!st.dryLatch) { st.dryLatch = true; dryFire(); }
          st.fireQueued = 0;
        }
      } else if (st.fireQueued > 0) {
        st.fireQueued = 0;
        if (cur.clip > 0) shoot(); else dryFire();
      }
    }
    if (st.autoReload >= 0) {
      st.autoReload -= dt;
      if (st.autoReload < 0 && cur.clip === 0 && st.phase === 'ready' && isActive) {
        if (st.action?.kind === 'fire_last') st.autoReload = 0.05; else startReload();
      }
    }

    // ---- spread ----
    const SP = d.spread;
    let moveT = SP.base + SP.move * Math.min(hSpeed / 4.2, 1) + (sprinting ? SP.sprint : 0) + (p && !p.isGrounded ? SP.air : 0);
    if (p?.isCrouching) moveT *= SP.crouch;
    moveT *= 1 - st.ads * (1 - (SP.adsMove ?? S.ads.moveSpreadScale));
    st.moveSpread += (moveT - st.moveSpread) * (1 - Math.exp(-10 * dt));
    st.bloom *= Math.exp(-SP.recovery * dt);
    st.spread = Math.min((st.moveSpread + st.bloom) * (1 - st.ads * (1 - (SP.adsScale ?? S.ads.spreadScale))), SP.max + SP.sprint);
    const pel = (d.pellets ?? 1) > 1 ? (d.pelletSpread ?? 0) * (1 - st.ads * (d.pelletAdsTighten ?? 0)) : 0;
    const gap = Math.round(THREE.MathUtils.clamp(
      Math.tan(st.spread + pel) / fovTan(camera.fov) * (window.innerHeight / 2) + S.crosshair.minGap, S.crosshair.minGap, S.crosshair.maxGap));
    if (gap !== st.gapShown) { st.gapShown = gap; hud()?.setCrosshairSpread?.(gap); }

    // ---- view-model ----
    const vmFov = S.vm.fov + d.view.adsFovOffset * st.ads * (d.view.adsFovShare ?? S.vm.adsFovShare);
    vmUniforms.uVmFovScale.value = fovTan(camera.fov) / fovTan(vmFov);
    const flOn = p?.flashlight?.on ? 1 : 0;
    st.fill += (flOn - st.fill) * (1 - Math.exp(-12 * dt));
    vmUniforms.uVmFill.value.setRGB(
      S.vm.fill[0] + S.vm.fillFlashlight[0] * st.fill, S.vm.fill[1] + S.vm.fillFlashlight[1] * st.fill, S.vm.fill[2] + S.vm.fillFlashlight[2] * st.fill);
    const hasRun = !!cur.vm.debug?.run;
    // (per-frame inputs go through reused objects: no garbage per frame)
    const pi = _procIn;
    pi.dt = dt; pi.player = p; pi.def = d; pi.vm = cur.vm; pi.ads = st.ads; pi.sprint = hasRun ? st.sprint * (d.view.sprintWithRunClip ?? 0) : st.sprint; pi.draw = st.draw;
    proc.update(root, pi);
    let act = actionState();
    if (!act && st.drawClip) {
      act = _drawAct; act.t = st.drawClip.t; act.w = Math.min(1, Math.max(0, (st.drawClip.duration - st.drawClip.t) / 0.15));
    }
    const vs = _vmIn;
    vs.speed = hSpeed; vs.sprinting = sprinting; vs.sprint = st.sprint; vs.ads = st.ads; vs.time = elapsed; vs.mag = cur.clip; vs.scoped = st.scope > 0.5;
    if (st.reload) {
      const r = st.reload;
      _vmReload.t = r.t; _vmReload.duration = r.duration; _vmReload.kind = r.kind;
      _vmReload.loop = r.mode === 'shell' ? Math.min(1, r.clipT / r.spec.duration) : null;
      _vmReload.spec = r.R ?? r.spec;
      _vmReload.clipT = r.clipT;
      _vmReload.cycle = r.n ?? 0;
      _vmReload.last = r.last;
      _vmReload.interrupted = r.jumped;
      vs.reload = _vmReload;
    } else vs.reload = null;
    vs.action = act;
    cur.vm.update(dt, vs);
    root.updateMatrixWorld(true);

    if (st.holstered) root.visible = false;
    if (st.pendingFx && !st.holstered) spawnShotFx();
    effects.update(dt);
    hitmarker.update(dt);
    if (st.probe) sampleSights();
  }

  // ------------------------------------------------------------------ ADS alignment probe (debug)
  // Projects the rear / front sight points through the view-model's real projection (camera projection
  // with the clip-space xy scale of viewmodel/common.js) and reports their offset from the screen centre
  // in pixels at 1920x1080, plus where the hitscan aim ray lands on screen.
  const _sr = new THREE.Vector3(), _sf = new THREE.Vector3(), _sa = new THREE.Vector3();
  function sightPx(W = 1920, H = 1080) {
    const vm = cur.vm;
    if (!vm?.sightWorld) return null;
    camera.updateMatrixWorld();
    root.updateMatrixWorld(true);
    vm.sightWorld(_sr, _sf);
    const s = vmUniforms.uVmFovScale.value;
    const px = (p, k) => { p.applyMatrix4(camera.matrixWorldInverse).applyMatrix4(camera.projectionMatrix); return [p.x * k * W / 2, p.y * k * H / 2]; };
    const r = px(_sr, s), f = px(_sf, s);
    const ray = player()?.getAimRay?.(_ray);
    let a = [0, 0];
    if (ray) { _sa.copy(ray.origin).addScaledVector(ray.direction, 100); a = px(_sa, 1); }
    return { rear: r, front: f, aim: a };
  }
  function sampleSights() {
    const pr = st.probe, v = sightPx();
    if (!v) return;
    const len = (q) => Math.hypot(q[0], q[1]);
    pr.frames++;
    pr.maxRear = Math.max(pr.maxRear, len(v.rear)); pr.maxFront = Math.max(pr.maxFront, len(v.front)); pr.maxAim = Math.max(pr.maxAim, len(v.aim));
    pr.last = v;
    if (performance.now() >= pr.until) { const done = pr.done; st.probe = null; done({ weapon: cur.def.id, ads: +st.ads.toFixed(3), frames: pr.frames, maxRearPx: +pr.maxRear.toFixed(2), maxFrontPx: +pr.maxFront.toFixed(2), maxAimRayPx: +pr.maxAim.toFixed(2), last: { rear: v.rear.map((x) => +x.toFixed(2)), front: v.front.map((x) => +x.toFixed(2)) } }); }
  }

  // ------------------------------------------------------------------ init
  cur.vm.setEmpty(false);
  setAmmoHud();

  const pub = (w) => ({ id: w.def.id, name: w.def.name, clip: w.clip, reserve: w.reserve, def: w.def, owned: w.owned, loaded: !!w.vm });
  const api = {
    get current() {
      const r = st.reload;
      const progress = !r ? 0 : r.mode === 'shell' ? r.clipT / (r.last ? r.spec.lastDuration ?? r.spec.duration : r.spec.duration)
        : r.mode === 'shellFull' ? r.clipT / r.duration : r.t / r.duration;
      return {
        id: cur.def.id, name: cur.def.name, def: cur.def, clip: cur.clip, reserve: cur.reserve,
        reloading: !!r, reloadProgress: Math.min(1, progress), reload: r ? { kind: r.kind, mode: r.mode } : null,
        ads: st.ads, scoped: st.scope > 0.5,
      };
    },
    resetInventory,
    /** Owned weapons in slot order (what the player carries). */
    get list() { return weapons.filter((w) => w.owned).map(pub); },
    /** Every defined weapon, owned or not. */
    get all() { return weapons.map(pub); },
    switchTo,
    update,
    prewarm,
    /** Resolves when prewarm() has finished (null until it is started). */
    get ready() { return prewarmP; },
    on: emitter.on,
    settings: S,
    /** Give reserve ammo (pickups). id defaults to the current gun. Returns ammo actually added. */
    addAmmo(amount, id = cur.def.id) {
      const w = weapons.find((x) => x.def.id === id);
      if (!w) return 0;
      const add = Math.max(0, Math.min(amount, (w.def.reserveMax ?? Infinity) - w.reserve));
      w.reserve += add;
      if (w === cur) setAmmoHud();
      return add;
    },
    /** Weapon pickups: own a weapon (loads it if needed). Returns true if it was newly unlocked. */
    unlock(id, { equip = false } = {}) {
      const w = weapons.find((x) => x.def.id === id);
      if (!w) return false;
      const was = w.owned;
      w.owned = true;
      loadWeapon(w);
      if (!was) emitter.emit('unlock', { weapon: id });
      if (equip) switchTo(id);
      return !was;
    },
    /** Remove a weapon from the inventory (can't drop the one in hand). */
    lock(id) {
      const w = weapons.find((x) => x.def.id === id);
      if (!w || w === cur || !w.owned || w === weapons[st.pendingSwitch] ||
          (st.phase === 'lowering' && w === weapons[st.nextIndex])) return false;
      w.owned = false;
      emitter.emit('unlock', { weapon: id, owned: false });
      return true;
    },
    isOwned: (id) => !!weapons.find((x) => x.def.id === id)?.owned,
    reload: startReload,
    inspect: startInspect,
    get spread() { return st.spread; },
    get isAiming() { return st.ads > 0.5; },
    get isScoped() { return st.scope > 0.5; },
    get isReloading() { return !!st.reload; },
    root,
    /**
     * Holster (true): the view-model hides and the gun can't fire / aim / reload (e.g. while on the mounted gun);
     * false raises it again. Emits 'holster' { holstered }.
     */
    setHolstered(v) {
      v = !!v;
      if (v === st.holstered) return;
      st.holstered = v;
      if (v) {
        cancelReload(); st.action = null; st.adsHeld = false; st.triggerHeld = false; st.fireQueued = 0; st.timeline.length = 0;
        st.phase = 'down'; root.visible = false;
      } else if (!player()?.isDead) {
        st.phase = 'raising'; st.draw = 1; st.drawClip = null; root.visible = true;
        setAmmoHud();
      }
      emitter.emit('holster', { holstered: v });
    },
    get holstered() { return st.holstered; },
    /** Shared plumbing for other guns (src/weapons/mounted.js): effects pools, audio, hit marker, world trace. */
    services: {
      effects, audio, hitmarker,
      prop: (id) => weapons.find((w) => w.def.id === id)?.prop,
      traceWorld: (o, d, r) => traceWorld(o, d, r),
      coneDir: (d, a, t) => coneDir(d, a, t),
      loadSounds: (names) => Promise.all(names.map((n) => audio.load(n))),
    },
    debug: {
      st, weapons, effects, audio, proc, vmUniforms, scope: scopeUi,
      get cur() { return cur; },
      shoot: () => { if (cur.clip > 0) shoot(); else dryFire(); },
      /** Sample the sight picture for `ms` (call while aimed): max offsets of rear / front sight and aim ray from the screen centre, px at 1920x1080. */
      sightError(ms = 2000) { return new Promise((done) => { st.probe = { until: performance.now() + ms, frames: 0, maxRear: 0, maxFront: 0, maxAim: 0, done }; }); },
      sightPx,
      /** Treat input as active without pointer lock (headless tests). */
      enable(v = true) { st.debugActive = !!v; },
      setAds(v) { st.debugActive = true; st.adsHeld = !!v; },
      setTrigger(v) { st.debugActive = true; st.triggerHeld = !!v; if (v) { st.fireQueued = S.fireBuffer; st.dryLatch = false; } },
      holdFire(ms = 1000) { st.debugActive = true; st.triggerHeld = true; st.fireQueued = S.fireBuffer; st.dryLatch = false; setTimeout(() => { st.triggerHeld = false; }, ms); },
      click() { st.debugActive = true; st.fireQueued = S.fireBuffer; },
      reload: () => { st.debugActive = true; return startReload(); },
      ready() { st.phase = 'ready'; st.draw = 0; st.drawClip = null; },
      loadAll: () => Promise.all(weapons.map(loadWeapon)),
    },
    dispose() {
      requestedVariant = null;
      document.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('mouseup', onMouseUp);
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('wheel', onWheel);
      document.removeEventListener('pointerlockchange', onLockChange);
      canvas?.removeEventListener('contextmenu', onContext);
      for (const u of unsub) u?.();
      camera.remove(root);
      effects.dispose();
      hitmarker.dispose();
      scopeUi.dispose();
      player()?.setFovOffset?.(0);
      player()?.setLookScale?.(1);
    },
  };
  return api;
}

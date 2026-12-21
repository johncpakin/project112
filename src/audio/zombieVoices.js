// Zombie voices — plays Creature Lab exports as positional zombie vocalisations.
//
//   const voices = await createZombieVoices(ctx)     (after ctx.zombies and ctx.weapons exist)
//   voices.update(dt, elapsed)                        (every frame, after the camera is final)
//   voices.reload()                                   re-read manifest.json now (also automatic in dev)
//   voices.play(zombie, category, opts?)              any category, incl. ones this file never heard of
//   voices.settings / voices.stats() / voices.debug
//
// SOURCES: public/audio/zombies/manifest.json (written by the Creature Lab on every export):
//   { creatures: { [id]: { name, gameType, sounds: { [category]: ['idle_01.wav', …] } } } }
// Hot reload: under the Vite dev server the manifest is polled every settings.pollInterval s (and on
// window focus) with cache: 'no-store'. New/changed/removed files are (re)loaded in the background;
// zombies that had no voice (or lost theirs) are re-assigned, so an export from the Creature Lab is
// heard in the running game a couple of seconds later, without a page refresh.
//
// MAPPING creature -> zombie (first match wins, resolved once per zombie at spawn, stable for its life):
//   settings.mapping.byCharacter[zombie.character] -> settings.mapping.byType[zombie.type]
//   -> creatures whose gameType === zombie.type -> settings.mapping.fallback[zombie.type] (borrowed,
//   re-pitched by typeRate) -> placeholder layer -> silent. Several candidates: least-used first, so a
//   crowd spreads across all creatures of its type and individuals sound distinct.
//
// CATEGORY -> MOMENT (aliases in config.js; any category falls back through its alias list):
//   idle/chase      periodic, per zombie every 4-11 s (chase 3.5-8 s), staggered globally
//   alert           'scream' event (aggro roar)        aggro   'aggro' without a scream (40 %)
//   attack / bite   'attack' phase 'start' (clip neck_bite / bite_* -> bite)
//   hurt            'hit' not killed (cooldown 0.7 s/zombie, 85 %, global gap 0.1 s)
//   death           'death' (headshots 55 %)
//   knockdown/getup Lane A events 'knockdown' / 'getup' (phase 'start'); 'beat' stumble -> stumble,
//                   pause/hesitate -> pause (35 %, an idle-type groan), transition + 'revive' -> spawn
//   roar/charge/slam/enrage/crash/incoming/death   boss events (bossRoar, bossCharge, bossSlam, bossPhase, bossIncoming, bossDeath)
//   bossDive        slam as it erupts                  retired lines are filtered in bank.js (RETIRED_LINES)
//   steps           footfalls from the foot bones, only if a creature has step files; the boss gets a
//                   synthesised low thud per footfall unless it has its own (settings.steps.bossSynth)
import { VOICE_SETTINGS, mergeSettings } from './config.js';
import { createEngine } from './engine.js';
import { createBank } from './bank.js';
import { renderPlaceholders } from './placeholders.js';

// states with their own sound (or that must stay silent: 'down' may be playing dead) — no periodic groans
const ACTION_STATES = new Set([
  'rise', 'scream', 'attack', 'dying', 'dead', 'sinking', 'pooled', 'windup', 'charge', 'swipe', 'slam',
  'stagger', 'intro', 'dive', 'under', 'surface', 'howl', 'knockdown', 'down', 'getup', 'fallen', 'standup', 'knocked', 'transition', 'stumble',
]);
const STEP_STATES = new Set(['chase', 'wander', 'charge', 'walk', 'run', 'stalk', 'approach']);

export async function createZombieVoices(ctx, opts = {}) {
  const S = mergeSettings(VOICE_SETTINGS, opts.settings);
  const baseUrl = S.baseUrl ?? ((import.meta.env?.BASE_URL ?? '/') + 'audio/zombies/');

  // ---------------------------------------------------------------- AudioContext (shared with the guns if possible)
  let ac = opts.audioContext ?? ctx.weapons?.debug?.audio?.ctx ?? null;
  const shared = !!ac;
  if (!ac) {
    const AC = typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext);
    if (!AC) { console.warn('[voices] no Web Audio: zombie voices disabled'); return nullVoices(S); }
    ac = new AC({ latencyHint: 'interactive' });
  }
  const resume = () => { if (ac.state !== 'running') ac.resume().catch(() => {}); };
  const GESTURES = ['pointerdown', 'mousedown', 'keydown', 'touchstart'];
  for (const ev of GESTURES) window.addEventListener(ev, resume, { capture: true, passive: true });

  const engine = createEngine(ac, S);
  const bank = createBank(ac, S, baseUrl);
  let ph = {};
  const phPromise = S.placeholders !== false || S.steps.bossSynth
    ? renderPlaceholders(ac.sampleRate).then((r) => { ph = r; }).catch((e) => console.warn('[voices] placeholder render failed', e))
    : Promise.resolve();

  const getList = () => ctx.zombies?.list ?? [];
  const dir = createDirector({ S, engine, bank, getPh: () => ph, getList });

  // first manifest read: awaited (bounded) so the boss voice is ready when the game starts; never throws
  await Promise.race([bank.refresh(), new Promise((r) => setTimeout(r, 4000))]);
  bank.onChange(() => dir.onBankChange());

  // ---------------------------------------------------------------- events
  const unsubs = [];
  const Z = ctx.zombies;
  const on = (src, type, fn) => {
    if (!src?.on) return;
    try {
      const u = src.on(type, (e) => { fired[type] = (fired[type] ?? 0) + 1; try { fn(e ?? {}); } catch (err) { bank.warnOnce('ev:' + type + err?.message, `'${type}' handler failed`, err); } });
      if (typeof u === 'function') unsubs.push(u);
    } catch (e) { bank.warnOnce('on:' + type, `could not subscribe to '${type}'`, e); }
  };
  const hooked = new Set();
  const fired = {};
  const onZ = (type, fn) => { hooked.add(type); on(Z, type, fn); };

  onZ('spawn', ({ zombie }) => zombie && dir.respawn(zombie));
  onZ('despawn', ({ zombie }) => zombie && dir.forget(zombie));
  onZ('reset', () => { engine.stopAll(); dir.clear(); });
  onZ('scream', ({ zombie }) => dir.moment(zombie, 'alert'));
  onZ('aggro', ({ zombie }) => dir.aggro(zombie));
  onZ('attack', ({ zombie, phase, clip }) => {
    if (phase !== 'start' || !zombie) return;
    dir.moment(zombie, /bite/i.test(clip ?? '') ? 'bite' : 'attack');
  });
  onZ('hit', ({ zombie, killed }) => { if (zombie && !killed) dir.hurt(zombie); });
  onZ('death', ({ zombie, headshot }) => zombie && dir.death(zombie, !!headshot));
  // Lane A (behaviour rework) — subscribing to names that may not be emitted yet is harmless
  // Lane A (behaviour rework, see the enemies/index.js header): knockdown / getup / beat / revive.
  onZ('knockdown', ({ zombie }) => dir.moment(zombie, 'knockdown', 0.4));
  onZ('getup', ({ zombie, phase }) => { if (phase !== 'end') dir.moment(zombie, 'getup', 0.4); });
  onZ('beat', ({ zombie, kind }) => {
    if (kind === 'stumble') dir.moment(zombie, 'stumble', 0.8);
    else if (kind === 'pause' || kind === 'hesitate') dir.moment(zombie, 'pause', 2, 'pause');
    else if (kind === 'transition') dir.moment(zombie, 'spawn', 2);
  });
  onZ('revive', ({ zombie }) => dir.moment(zombie, 'spawn', 1));
  // boss
  onZ('bossRoar', ({ zombie, kind }) => {
    const cat = kind === 'charge' ? 'charge' : kind === 'slam' ? 'enrage' : 'roar';
    dir.moment(zombie, cat, 0.5, kind === 'gloat' ? 'roar' : cat);
  });
  onZ('bossCharge', ({ zombie, phase }) => {
    if (phase === 'windup') dir.moment(zombie, 'charge', 0.5);
    else if (phase === 'crash') dir.moment(zombie, 'crash', 0.5);
    else if (phase === 'hit') dir.moment(zombie, 'attack', 0.5);
  });
  onZ('bossSlam', ({ zombie }) => dir.moment(zombie, 'slam', 0.5));
  onZ('bossDive', ({ zombie, phase }) => { if (phase === 'erupt') dir.moment(zombie, 'slam', 0.5); });
  onZ('bossPhase', ({ zombie, phase }) => { if ((phase ?? 2) > 1) dir.moment(zombie, 'enrage', 1.0); });
  onZ('bossDeath', ({ zombie }) => dir.moment(zombie, 'death', 1.0));
  onZ('bossIncoming', () => dir.incoming());
  // player
  on(ctx.player, 'respawn', () => { engine.stopAll(0.2); });
  // gunshots duck the voices a little
  on(ctx.weapons, 'fire', () => engine.duck());

  // ---------------------------------------------------------------- hot reload
  const dev = !!import.meta.env?.DEV;
  const hot = S.hotReload === true || (S.hotReload === 'dev' && dev);
  let pollTimer = null;
  const onFocus = () => bank.refresh();
  if (hot) {
    const tick = () => { pollTimer = setTimeout(async () => { if (!document.hidden) await bank.refresh(); tick(); }, Math.max(0.5, S.pollInterval) * 1000); };
    tick();
    window.addEventListener('focus', onFocus);
  }

  // ---------------------------------------------------------------- debug key + readout
  function onKey(e) {
    if (!S.debugKeys || e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.code !== 'KeyV') return;
    const tag = e.target?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    resume();
    api.debug.testNearest(e.shiftKey ? 'alert' : 'idle');
  }
  window.addEventListener('keydown', onKey);

  let readout = null, readoutT = 0;
  function updateReadout(dt) {
    if (!S.debugReadout || !ctx.hud) return;
    readoutT -= dt;
    if (readoutT > 0) return;
    readoutT = 0.25;
    const dbg = ctx.hud.querySelector?.('.hud-debug');
    const show = !!dbg && !dbg.classList.contains('hidden');
    if (!show) { if (readout) readout.style.display = 'none'; return; }
    if (!readout) {
      readout = document.createElement('pre');
      readout.className = 'zf-voices-debug';
      Object.assign(readout.style, {
        position: 'absolute', left: '10px', margin: '0', padding: '4px 8px', background: 'rgba(0,0,0,.5)',
        font: '11px/1.35 ui-monospace, Menlo, monospace', color: '#d2b48c', whiteSpace: 'pre', pointerEvents: 'none',
      });
      ctx.hud.appendChild(readout);
    }
    const r = dbg.getBoundingClientRect(), hr = ctx.hud.getBoundingClientRect?.() ?? { top: 0 };
    readout.style.top = `${Math.round(r.bottom - hr.top + 6)}px`;
    readout.style.display = '';
    const st = engine.stats;
    const cr = bank.summary().map((c) => `${c.id}[${c.gameType || '-'}] ${Object.entries(c.categories).map(([k, v]) => `${k}:${v}`).join(' ')}`);
    readout.textContent = [
      `voices ${engine.activeCount()}/${S.caps.global}  max ${st.maxSimultaneous}  started ${st.started}  stolen ${st.stolen}  dropped ${st.dropped}  ctx ${ac.state}`,
      `placeholders ${S.placeholders ? 'on' : 'off'}${ph.idle ? '' : ' (rendering)'}  creatures ${bank.creatures.size}${hot ? '  hot-reload' : ''}  V = nearest idle`,
      ...cr.slice(0, 6),
    ].join('\n');
  }

  // ---------------------------------------------------------------- per frame
  const perf = { n: 0, sum: 0, max: 0 };
  let paused = false;
  function update(dt) {
    if (!S.enabled) return;
    const t0 = performance.now();
    try {
      const cam = ctx.camera;
      if (cam) {
        cam.updateMatrixWorld();
        const e = cam.matrixWorld.elements;
        let fx = -e[8], fy = -e[9], fz = -e[10];
        const fl = Math.hypot(fx, fy, fz) || 1; fx /= fl; fy /= fl; fz /= fl;
        let ux = e[4], uy = e[5], uz = e[6];
        const ul = Math.hypot(ux, uy, uz) || 1; ux /= ul; uy /= ul; uz /= ul;
        engine.setListener(e[12], e[13], e[14], fx, fy, fz, ux, uy, uz);
      }
      const pl = ctx.player;
      paused = !!(Z?.settings?.pauseWhenUnlocked && pl && !pl.enabled && !pl.isDead);
      if (!paused) dir.update(dt);
      engine.update();
      updateReadout(dt);
    } catch (e) {
      bank.warnOnce('update:' + e?.message, 'update failed (voices keep running):', e);
    }
    const ms = performance.now() - t0;
    perf.n++; perf.sum += ms; if (ms > perf.max) perf.max = ms;
  }

  // ---------------------------------------------------------------- API
  const api = {
    settings: S,
    update,
    reload: () => bank.refresh({ force: true }),
    play: (zombie, category, o) => dir.play(zombie, category, o),
    get ready() { return ac.state === 'running'; },
    get context() { return ac; },
    stats() {
      const st = engine.stats;
      return {
        ...st,
        byCategory: { ...st.byCategory }, droppedBy: { ...st.droppedBy },
        active: engine.activeCount(), slots: engine.slots.length, liveSources: st.sources - st.sourcesEnded,
        tracked: dir.tracked(), periodic: dir.periodicStats(), noSound: { ...dir.noSound },
        bank: { ...bank.counters, creatures: bank.creatures.size, files: bank.files.size },
        updateMs: { avg: perf.n ? +(perf.sum / perf.n).toFixed(4) : 0, max: +perf.max.toFixed(3), frames: perf.n },
        context: { state: ac.state, sampleRate: ac.sampleRate, sharedWithWeapons: shared },
        hotReload: hot, paused, hooked: [...hooked], eventsSeen: { ...fired },
      };
    },
    resetStats() {
      const st = engine.stats;
      Object.assign(st, { started: 0, placeholderStarts: 0, stolen: 0, dropped: 0, maxSimultaneous: engine.activeCount(), byCategory: {} });
      for (const k in st.droppedBy) st.droppedBy[k] = 0;
      perf.n = 0; perf.sum = 0; perf.max = 0;
      dir.resetPeriodicStats();
    },
    debug: {
      engine, bank, director: dir,
      get placeholders() { return ph; },
      placeholdersReady: phPromise,
      /** Loaded creatures and their categories ('ok/listed' per category). */
      creatures: () => bank.summary(),
      /** Which creature a zombie uses (and whether it is borrowed / placeholder). */
      resolve: (zombie) => dir.describe(zombie),
      /** Play any sound 2 m in front of the player. creatureId 'placeholder' = the procedural layer. */
      playAtPlayer(creatureId, category = 'idle', { distance = 2, volume = 1 } = {}) {
        resume();
        const L = engine.listener, e = ctx.camera?.matrixWorld?.elements;
        const fx = e ? -e[8] : 0, fz = e ? -e[10] : -1, fl = Math.hypot(fx, fz) || 1;
        const pick = dir.pickFor(creatureId, category);
        if (!pick) { console.warn(`[voices] no sound for ${creatureId}/${category}`); return null; }
        return engine.play({ buffer: pick.buffer, x: L.x + (fx / fl) * distance, y: L.y, z: L.z + (fz / fl) * distance,
          priority: 500, volume: volume * pick.gain * (pick.placeholder ? S.placeholderVolume : 1), rate: 1, category: 'debug:' + category });
      },
      /** V key: the nearest live zombie plays `category`. */
      testNearest(category = 'idle') {
        let best = null, bd = Infinity;
        const L = engine.listener;
        for (const z of getList()) {
          if (!z?.isAlive || !z.position) continue;
          const d = Math.hypot(z.position.x - L.x, z.position.z - L.z);
          if (d < bd) { bd = d; best = z; }
        }
        if (!best) { console.info('[voices] V: no zombie nearby'); return null; }
        const v = dir.play(best, category, { priority: 400 });
        console.info(`[voices] V: ${best.type}/${best.character} at ${bd.toFixed(1)} m -> ${dir.describe(best).voice} ${category}: ${v ? 'playing' : 'no sound'}`);
        return v;
      },
      /**
       * Offline preview mix through the real engine + director (OfflineAudioContext):
       * `zombies` fake zombies around a listener at the origin facing -Z, idling for `seconds`.
       * Returns { wav: ArrayBuffer, peakDb, rmsDb, loudestShortDb, stats }.
       */
      renderPreview: (o) => renderPreview(S, bank, () => ph, o),
    },
    dispose() {
      for (const u of unsubs) u?.();
      clearTimeout(pollTimer);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('keydown', onKey);
      for (const ev of GESTURES) window.removeEventListener(ev, resume, { capture: true });
      engine.dispose();
      readout?.remove();
      if (!shared) ac.close?.().catch(() => {});
    },
  };
  ctx.zombieVoices = api;
  return api;
}

// ==================================================================== director
/**
 * Decides what each zombie says and when. Used live and by the offline preview.
 * env: { S, engine, bank, getPh, getList, rand? }
 */
export function createDirector({ S, engine, bank, getPh, getList, rand = Math.random }) {
  const zs = new Map();            // zombie -> state
  const usage = new Map();         // creatureId -> live zombies assigned
  const recent = new Map();        // AudioBuffer -> last start (sim time), avoids the same file twice in a row across the crowd
  const noSound = {};
  const tmp = [];
  let simT = 0;
  let lastPeriodic = -1e9;
  const gapHist = new Array(12).fill(0);   // gaps between periodic starts: [0,0.25),[0.25,0.5),[0.5,1),[1,2),[2,3)…
  const gapEdges = [0.25, 0.5, 1, 2, 3, 4, 5, 6, 8, 10, 15, Infinity];
  let periodicStarts = 0, minGap = Infinity, gapNeed = 0;
  let incomingDir = 0;

  const R = (a, b) => a + rand() * (b - a);
  const isBoss = (z) => !!(z.isBoss || z.type === 'boss');
  const cat = (name) => S.categories[name] ?? {};

  // ---------------------------------------------------------------- creature resolution
  function matches(name) {
    const out = [];
    if (!name) return out;
    const n = String(name).toLowerCase();
    for (const cr of bank.creatures.values()) if ((cr.id === n || cr.gameType === n) && bank.playable(cr.id)) out.push(cr.id);
    return out;
  }
  const asList = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);
  function candidates(z) {
    const M = S.mapping;
    for (const list of [asList(M.byCharacter?.[z.character]), asList(M.byType?.[z.type])]) {
      const c = [...new Set(list.flatMap(matches))];
      if (c.length) return { ids: c, borrowed: false };
    }
    const own = [];
    for (const cr of bank.creatures.values()) if (cr.gameType === z.type && bank.playable(cr.id)) own.push(cr.id);
    if (own.length) return { ids: own, borrowed: false };
    for (const name of asList(M.fallback?.[z.type])) {
      const c = matches(name);
      if (c.length) return { ids: c, borrowed: true };
    }
    return null;
  }
  function assign(z, st) {
    if (st.creature) usage.set(st.creature, Math.max(0, (usage.get(st.creature) ?? 1) - 1));
    const c = candidates(z);
    st.creature = null; st.borrowed = false;
    if (c) {
      let best = null, bu = Infinity;
      for (const id of c.ids) { const u = (usage.get(id) ?? 0) + rand() * 0.5; if (u < bu) { bu = u; best = id; } }
      st.creature = best; st.borrowed = c.borrowed;
      usage.set(best, (usage.get(best) ?? 0) + 1);
    }
    st.version = bank.version;
  }

  function init(z) {
    const iv = (isBoss(z) ? S.categories.idle.bossInterval : null) ?? S.categories.idle.interval;
    const st = {
      creature: null, borrowed: false, version: -1,
      pitch: 1 + (rand() * 2 - 1) * S.individualPitch,
      next: R(0.6, iv[1]),            // first vocalisation staggered across the whole interval
      lastHurt: -9, moments: {}, rr: {}, pendingAggro: -1,
      feet: null, stepKey: { step: true }, lastStep: -9, stepAcc: 0,
    };
    assign(z, st);
    zs.set(z, st);
    return st;
  }
  const stateOf = (z) => zs.get(z) ?? init(z);

  function forget(z) {
    const st = zs.get(z);
    if (st) {
      if (st.creature) usage.set(st.creature, Math.max(0, (usage.get(st.creature) ?? 1) - 1));
      engine.stopKey(st.stepKey, 0.05);
      zs.delete(z);
    }
    engine.stopKey(z, 0.06);
  }

  // ---------------------------------------------------------------- sound choice
  function chain(name) { return [name, ...(S.aliases[name] ?? [])]; }
  function fromList(st, rrKey, list) {
    if (!list.length) return null;
    let i = Math.floor(rand() * list.length);
    if (list.length > 1) {
      const last = st?.rr[rrKey];
      for (let k = 0; k < 4; k++) {
        const b = list[i].buffer ?? list[i];
        if (i !== last && !(simT - (recent.get(b) ?? -9) < 1.5)) break;
        i = (i + 1 + Math.floor(rand() * (list.length - 1))) % list.length;
      }
      if (st) st.rr[rrKey] = i;
    }
    const e = list[i];
    return e.buffer ? { buffer: e.buffer, gain: e.gain ?? 1, placeholder: false } : { buffer: e, gain: 1, placeholder: true };
  }
  function placeholderFor(st, name) {
    const ph = getPh();
    for (const c of chain(name)) if (ph[c]?.length) return fromList(st, 'p:' + c, ph[c]);
    return null;
  }
  let nextSpeech = -Infinity;
  const speech = /come_closer|kill_you|youre_mine|been_waiting|idle_help/;
  function choose(z, st, name) {
    if (name === 'steps') {
      if (st.creature) for (const c of chain('steps')) { const l = bank.sounds(st.creature, c, tmp); if (l.length) return fromList(st, 'c:' + c, l); }
      if (isBoss(z) && S.steps.bossSynth) { const p = placeholderFor(st, 'steps'); if (p) { p.synthStep = true; return p; } }
      return null;
    }
    if (st.creature) {
      for (const c of chain(name)) {
        const list = bank.sounds(st.creature, c, tmp);
        const choices = list.filter(e => {
          if (speech.test(e.url))
            return simT >= nextSpeech && simT - (recent.get(e.buffer) ?? -Infinity) >= 65;
          return true;
        });
        if (choices.length) {
          const pick = fromList(st, 'c:' + c, choices);
          if (choices.some(e => e.buffer === pick.buffer && speech.test(e.url))) nextSpeech = simT + 28;
          return pick;
        }
      }
      if (name === 'chase' || isBoss(z) && name !== 'steps') return placeholderFor(st, name);
      if (!S.placeholderFillGaps) return null;
    }
    if (!S.placeholders) return null;
    return placeholderFor(st, name);
  }

  function headHeight(z) {
    const s = z.scale ?? 1;
    if (z.crawling) return 0.45 * s;
    return S.distance.headHeight * s * (isBoss(z) ? 1.05 : 1);
  }

  // ---------------------------------------------------------------- play
  function play(z, name, o = {}) {
    if (!S.enabled || !z?.position) return null;
    const st = stateOf(z);
    const c = cat(name);
    const pick = o.pick ?? choose(z, st, name);
    if (!pick) { const k = `${name}:${z.type}:${st.creature ?? 'ph'}`; noSound[k] = (noSound[k] ?? 0) + 1; return null; }
    const boss = isBoss(z);
    const reRate = pick.placeholder || st.borrowed ? (S.typeRate[z.type] ?? 1) : 1;
    const size = Math.pow(1 / Math.max(0.3, z.scale ?? 1), S.sizePitch);
    const rate = reRate * st.pitch * (boss && !pick.placeholder && !st.borrowed ? 1 : size) * (1 + (rand() * 2 - 1) * S.pitchJitter);
    let vol = (c.volume ?? 1) * pick.gain * (o.volume ?? 1) * (boss ? S.bossVolume ?? 1 : 1);
    if (pick.synthStep) vol *= S.steps.bossSynthVolume;
    else if (pick.placeholder) vol *= S.placeholderVolume;
    const step = name === 'steps';
    const v = engine.play({
      buffer: pick.buffer, key: step ? st.stepKey : z, follow: z, yOff: step ? 0.05 : headHeight(z),
      priority: (o.priority ?? c.priority ?? 30) + (boss ? 100 : 0), volume: vol, rate, category: name,
      periodic: !!o.periodic, max: o.max ?? (boss ? S.distance.bossMax : (c.maxDistance ?? S.distance.max)),
      perKey: step ? 2 : boss ? S.caps.perBoss : S.caps.perZombie, placeholder: pick.placeholder,
    });
    if (v) recent.set(pick.buffer, simT);
    return v;
  }

  /** A gameplay moment with de-duplication (`window` s per zombie per key) and the category's chance. */
  function moment(z, name, window = 0.25, key = name) {
    if (!z) return null;
    const st = stateOf(z);
    const c = cat(name);
    if (simT - (st.moments[key] ?? -9) < Math.max(window, c.cooldown ?? 0)) return null;   // per zombie
    if (c.globalGap && simT - (lastByCat[name] ?? -9) < c.globalGap) return null;          // across the crowd
    st.moments[key] = simT;
    if (c.chance != null && rand() > c.chance) return null;
    lastByCat[name] = simT;
    if (name === 'alert' || name === 'roar') st.pendingAggro = -1;
    const v = play(z, name);
    if (v) st.next = Math.max(st.next, v.dur + R(1.5, 3));   // don't groan straight over a scream
    return v;
  }

  let lastHurtAny = -9;
  const lastByCat = {};
  function hurt(z) {
    const st = stateOf(z), c = cat('hurt');
    if (simT - st.lastHurt < (c.cooldown ?? 0.7) || simT - lastHurtAny < (c.globalGap ?? 0.1)) return null;
    if (rand() > (c.chance ?? 1)) return null;
    st.lastHurt = simT;
    const v = play(z, 'hurt');
    if (v) lastHurtAny = simT;
    return v;
  }

  function death(z, headshot) {
    const st = stateOf(z);
    if (simT - (st.moments.death ?? -9) < 1) return null;
    st.moments.death = simT;
    engine.stopKey(z, 0.05);
    if (headshot && rand() > (cat('death').headshotChance ?? 1)) return null;
    return play(z, 'death');
  }

  function aggro(z) { if (z) stateOf(z).pendingAggro = simT; }

  /** Distant boss roar before it appears: no zombie yet, so a virtual one ~55 m away. */
  function incoming() {
    const c = cat('incoming');
    const st = { rr: {}, creature: null, borrowed: false, pitch: 1 };
    const fake = { type: 'boss', isBoss: true, scale: 1.5, position: { x: 0, y: 0, z: 0 } };
    const c2 = candidates(fake);
    if (c2) { st.creature = c2.ids[0]; st.borrowed = c2.borrowed; }
    const pick = choose(fake, st, 'incoming');
    if (!pick) { noSound.incoming = (noSound.incoming ?? 0) + 1; return null; }
    const L = engine.listener;
    incomingDir = rand() * Math.PI * 2;
    const d = c.distance ?? 55;
    const reRate = pick.placeholder || st.borrowed ? (S.typeRate.boss ?? 1) : 1;
    return engine.play({
      buffer: pick.buffer, x: L.x + Math.sin(incomingDir) * d, y: L.y + 2, z: L.z + Math.cos(incomingDir) * d,
      priority: (c.priority ?? 80) + 100, volume: (c.volume ?? 1) * pick.gain * (pick.placeholder ? S.placeholderVolume : 1),
      rate: reRate * (0.97 + rand() * 0.04), category: 'incoming', max: S.distance.bossMax, muffle: c.muffle ?? 0.4,
    });
  }

  // ---------------------------------------------------------------- periodic idle / chase + steps
  function periodicCategory(z) {
    const s = z.state;
    if (!z.isAlive || ACTION_STATES.has(s)) return null;
    if (isBoss(z)) return 'idle';
    if (s === 'idle' || s === 'wander' || s === 'feed') return 'idle';
    if (s === 'chase') return 'chase';
    return z.aggro ? 'chase' : 'idle';
  }

  function update(dt) {
    simT += dt;
    const list = getList();
    const C = S.caps, L = engine.listener;
    for (let i = 0; i < list.length; i++) {
      const z = list[i];
      if (!z || !z.position || z.state === 'pooled') continue;
      const st = stateOf(z);
      if (!z.isAlive) continue;
      if (st.version !== bank.version) {   // manifest changed: voiceless / borrowed / orphaned zombies re-resolve
        if (!st.creature || st.borrowed || !bank.playable(st.creature)) assign(z, st);
        else st.version = bank.version;
      }

      // aggro without a scream clip (the 'scream' event clears this)
      if (st.pendingAggro >= 0 && simT - st.pendingAggro > 0.05) {
        st.pendingAggro = -1;
        if (simT - (st.moments.alert ?? -9) > 1) moment(z, 'aggro', 1);
      }

      if (S.steps.enabled) steps(z, st, dt);

      const name = periodicCategory(z);
      if (!name) continue;
      st.next -= dt;
      if (st.next > 0) continue;
      const c = cat(name);
      const iv = (isBoss(z) ? c.bossInterval : null) ?? c.interval ?? [4, 11];
      const d = Math.hypot(z.position.x - L.x, z.position.z - L.z);
      if (d > (isBoss(z) ? S.distance.bossMax : S.distance.max)) { st.next = R(iv[0], iv[1]) * 0.5; continue; }
      if (engine.keyCount(z) > 0) { st.next = R(0.6, 1.6); continue; }
      if (simT - lastPeriodic < gapNeed || engine.periodicCount() >= C.idleVoices) { st.next = R(0.25, 1.1); continue; }
      const v = play(z, name, { periodic: true });
      if (v) {
        const gap = simT - lastPeriodic;
        if (periodicStarts > 0) {
          let b = 0; while (gap >= gapEdges[b]) b++;
          gapHist[b]++;
          if (gap < minGap) minGap = gap;
        }
        periodicStarts++;
        lastPeriodic = simT;
        gapNeed = C.idleMinGap * (1 + rand() * 0.8);   // irregular spacing: a crowd murmurs, it doesn't tick
        st.next = Math.max(R(iv[0], iv[1]), v.dur + 1.2);
      } else {
        st.next = R(iv[0], iv[1]);
      }
    }
  }

  // Footfalls from the foot bones (works for any walk/run speed and clip); boss (synth) + creatures with step files.
  function steps(z, st, dt) {
    if (!STEP_STATES.has(z.state)) return;
    const boss = isBoss(z);
    if (!boss && !(st.creature && hasSteps(st.creature))) return;
    const L = engine.listener;
    const maxD = boss ? 50 : S.steps.maxDistance;
    if (Math.abs(z.position.x - L.x) > maxD || Math.abs(z.position.z - L.z) > maxD) return;
    const sc = z.scale ?? 1;
    const lf = z.bones?.LeftFoot, rf = z.bones?.RightFoot;
    let fall = false;
    let useBones = !!(lf?.matrixWorld && rf?.matrixWorld);
    if (useBones) {
      // adaptive: each foot's recent lowest/highest point (slowly forgetting); a footfall is the foot coming
      // back down near its low after having lifted — works for shuffles (boss: ~7 cm lift) and strides alike
      if (!st.feet) st.feet = [{ low: Infinity, high: -Infinity, armed: false }, { low: Infinity, high: -Infinity, armed: false }];
      const y0 = z.position.y, feet = [lf, rf], forget = 0.06 * sc * dt;
      let range = Infinity;
      for (let k = 0; k < 2; k++) {
        const f = st.feet[k], y = feet[k].matrixWorld.elements[13] - y0;
        f.low = Math.min(y, f.low + forget);
        f.high = Math.max(y, f.high - forget);
        const r = f.high - f.low;
        range = Math.min(range, r);
        if (r < 0.025 * sc) continue;
        if (y > f.low + 0.55 * r) f.armed = true;
        else if (f.armed && y < f.low + 0.2 * r) { f.armed = false; fall = true; }
      }
      if (range < 0.025 * sc) useBones = false;       // feet not really moving (mixer throttled / odd clip)
    }
    if (!useBones) {
      // no bones: cadence from ground speed (~0.8 m per step at scale 1)
      const v = Math.max(0, z.curSpeed ?? 0);
      if (v < 0.15) return;
      st.stepAcc += (v * dt) / (0.8 * sc);
      if (st.stepAcc >= 1) { st.stepAcc -= 1; fall = true; }
    }
    if (!fall || simT - st.lastStep < 0.22) return;
    st.lastStep = simT;
    play(z, 'steps', { volume: z.state === 'charge' ? 1.35 : 1, max: maxD });
  }
  const stepCache = new Map();
  function hasSteps(id) {
    // keyed by id, checked against the bank version (no key string built per zombie per frame)
    let e = stepCache.get(id);
    if (!e || e.version !== bank.version) {
      e = { version: bank.version, v: chain('steps').some((c) => bank.sounds(id, c, tmp).length > 0) };
      stepCache.set(id, e);
    }
    return e.v;
  }

  function onBankChange() {
    stepCache.clear();
    // creatures that vanished / zombies without a voice get re-resolved on their next update
  }

  return {
    update, play, moment, hurt, death, aggro, incoming, forget, onBankChange, noSound,
    respawn(z) { forget(z); init(z); },
    clear() { for (const z of [...zs.keys()]) forget(z); },
    tracked: () => zs.size,
    get time() { return simT; },
    /** Pick a sound by creature id ('placeholder' for the procedural layer), for debug playback. */
    pickFor(creatureId, name) {
      if (creatureId === 'placeholder') return placeholderFor(null, name);
      for (const c of chain(name)) { const l = bank.sounds(creatureId, c, tmp); if (l.length) return fromList(null, '', l); }
      return null;
    },
    describe(z) {
      const st = zs.get(z);
      if (!st) return { tracked: false };
      return {
        tracked: true, type: z.type, character: z.character, creature: st.creature, borrowed: st.borrowed,
        voice: st.creature ? `${st.creature}${st.borrowed ? ' (borrowed)' : ''}` : S.placeholders ? 'placeholder' : 'silent',
        pitch: +st.pitch.toFixed(3), nextIdle: +st.next.toFixed(2),
      };
    },
    periodicStats() {
      const labels = ['<0.25', '0.25-0.5', '0.5-1', '1-2', '2-3', '3-4', '4-5', '5-6', '6-8', '8-10', '10-15', '15+'];
      const h = {}; labels.forEach((l, i) => { if (gapHist[i]) h[l] = gapHist[i]; });
      return { starts: periodicStarts, minGap: Number.isFinite(minGap) ? +minGap.toFixed(3) : null, gapHistogram: h };
    },
    resetPeriodicStats() { gapHist.fill(0); periodicStarts = 0; minGap = Infinity; },
  };
}

// ==================================================================== offline preview
async function renderPreview(S0, bank, getPh, { seconds = 10, zombies = 5, placeholdersOnly = true, seed = 3, sampleRate = 48000, setup = null } = {}) {
  await Promise.resolve();
  const S = mergeSettings(S0, { placeholders: true });
  const oac = new OfflineAudioContext(2, Math.ceil(seconds * sampleRate), sampleRate);
  let simT = 0;
  const engine = createEngine(oac, S, { clock: () => simT });
  const emptyBank = { creatures: new Map(), sounds: (id, c, out = []) => { out.length = 0; return out; }, playable: () => false, version: 0 };
  const rand = mulberry(seed);
  const dir = createDirector({ S, engine, bank: placeholdersOnly ? emptyBank : bank, getPh, getList: () => list, rand });
  const types = ['shambler', 'runner', 'shambler', 'crawler', 'shambler', 'runner', 'shambler', 'crawler'];
  const list = [];
  for (let i = 0; i < zombies; i++) {
    const ang = (i / zombies) * Math.PI * 2 + rand() * 0.5, d = 5 + rand() * 30;
    list.push({
      id: i, type: types[i % types.length], character: 'deadman', state: 'wander', isAlive: true, isDead: false,
      scale: 0.95 + rand() * 0.12, crawling: types[i % types.length] === 'crawler', aggro: false,
      position: { x: Math.sin(ang) * d, y: 0, z: Math.cos(ang) * d }, vx: (rand() - 0.5) * 0.6, vz: (rand() - 0.5) * 0.6,
    });
  }
  setup?.(list, dir, engine);
  engine.setListener(0, 1.6, 0, 0, 0, -1, 0, 1, 0);
  const dt = 1 / 60;
  for (; simT < seconds - 0.5; simT += dt) {
    for (const z of list) { z.position.x += z.vx * dt; z.position.z += z.vz * dt; }
    dir.update(dt);
    engine.update();
  }
  const out = await oac.startRendering();
  const L = out.getChannelData(0), Rr = out.getChannelData(1);
  let peak = 0, sum = 0, loud = 0;
  const win = Math.floor(sampleRate * 0.4);
  let wsum = 0;
  for (let i = 0; i < L.length; i++) {
    const a = Math.max(Math.abs(L[i]), Math.abs(Rr[i]));
    if (a > peak) peak = a;
    const p = (L[i] * L[i] + Rr[i] * Rr[i]) / 2;
    sum += p; wsum += p;
    if (i >= win) { const j = i - win; wsum -= (L[j] * L[j] + Rr[j] * Rr[j]) / 2; }
    if (i >= win && wsum / win > loud) loud = wsum / win;
  }
  const db = (x) => (x > 0 ? +(10 * Math.log10(x)).toFixed(1) : -Infinity);
  return {
    wav: encodeWav(L, Rr, sampleRate),
    peakDb: peak > 0 ? +(20 * Math.log10(peak)).toFixed(1) : -Infinity,
    rmsDb: db(sum / L.length), loudestShortDb: db(loud),
    stats: { ...engine.stats, byCategory: { ...engine.stats.byCategory }, periodic: dir.periodicStats() },
    zombies: list.map((z) => ({ type: z.type, x: +z.position.x.toFixed(1), z: +z.position.z.toFixed(1) })),
  };
}

function encodeWav(L, R, sr) {
  const n = L.length, buf = new ArrayBuffer(44 + n * 4), v = new DataView(buf);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + n * 4, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 2, true); v.setUint32(24, sr, true);
  v.setUint32(28, sr * 4, true); v.setUint16(32, 4, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 4, true);
  for (let i = 0, o = 44; i < n; i++, o += 4) {
    v.setInt16(o, Math.max(-1, Math.min(1, L[i])) * 32767, true);
    v.setInt16(o + 2, Math.max(-1, Math.min(1, R[i])) * 32767, true);
  }
  return buf;
}

function mulberry(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function nullVoices(S) {
  const noop = () => {};
  return { settings: S, update: noop, reload: async () => {}, play: () => null, stats: () => ({ disabled: true }), debug: {}, dispose: noop };
}

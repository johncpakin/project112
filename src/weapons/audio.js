// Web Audio for the weapons: buffer loading, one-shot voices and a small mastering chain.
//
// Heavy sound design is baked offline (tools/audio_build_weapons.mjs): every shot file already holds
// crack + body/sub thump + action + forest tail, so the runtime only has to play buffers.
//
//   voice: BufferSource(rate) -> Gain(vol, +-1 dB jitter) -> StereoPanner(+-0.06) -> shotBus | fxBus
//   shotBus + fxBus -> DynamicsCompressor (fast glue/limiter) -> trim -> WaveShaper soft-clip -> master -> out
//   (settings.bus / settings.runtime in config.js tune the chain and the voice behaviour)
//
// - Round-robin: names ending in _<n> form a group (p9_shot_1..5). Asking for the variant that was
//   played last in its group swaps to another one, so random picks never machine-gun.
// - Voice cap: at most `maxVoices` overlapping voices; the oldest is faded out (15 ms) when exceeded,
//   so tails ring under the next shot instead of being cut by it.
// - Shots briefly duck the foley bus (reload/dry clicks) so the shot owns the moment.
// The context is created suspended by most browsers and resumed on the first user gesture.
const BASE = (import.meta.env?.BASE_URL ?? '/') + 'audio/weapons/';
const EXT = '.mp3';

export function createAudio(settings) {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return nullAudio();
  const ac = new AC({ latencyHint: 'interactive' });
  const cfg = {
    maxVoices: 8,
    pitchJitter: 0,        // extra random playbackRate spread on top of the caller's (index.js already varies)
    gainJitterDb: 1,       // +- dB per voice
    panJitter: 0.06,       // +- stereo pan per voice
    duckDb: -5, duckTime: 0.16,
    ...(settings.runtime || {}),
  };

  const { master, shotBus, fxBus, comp } = createChain(ac, settings);
  const canPan = typeof ac.createStereoPanner === 'function';

  const buffers = new Map();
  const groups = new Map();     // prefix -> Set(name)
  const lastInGroup = new Map(); // prefix -> name
  const voices = [];             // { src, g, end }

  const resume = () => { if (ac.state !== 'running') ac.resume().catch(() => {}); };
  for (const ev of ['pointerdown', 'mousedown', 'keydown', 'touchstart']) {
    window.addEventListener(ev, resume, { capture: true, passive: true });
  }

  const groupOf = (name) => { const m = /^(.*)_(\d+)$/.exec(name); return m ? m[1] : null; };

  async function load(name) {
    if (!name || buffers.has(name)) return;
    buffers.set(name, null);
    try {
      const res = await fetch(BASE + name + EXT);
      if (!res.ok) throw new Error(res.status);
      const buf = await decode(await res.arrayBuffer());
      buffers.set(name, buf);
      const gp = groupOf(name);
      if (gp) { if (!groups.has(gp)) groups.set(gp, new Set()); groups.get(gp).add(name); }
    } catch (e) {
      console.warn('[weapons] sound failed to load:', name, e?.message || e);
    }
  }

  // Safari < 14.1 only has the callback form of decodeAudioData.
  function decode(ab) {
    return new Promise((res, rej) => {
      const p = ac.decodeAudioData(ab, res, rej);
      if (p && typeof p.then === 'function') p.then(res, rej);
    });
  }

  function pickVariant(name) {
    const gp = groupOf(name);
    if (!gp) return name;
    const set = groups.get(gp);
    if (set && set.size > 1 && lastInGroup.get(gp) === name) {
      const others = [...set].filter((n) => n !== name);
      name = others[Math.floor(Math.random() * others.length)];
    }
    lastInGroup.set(gp, name);
    return name;
  }

  function stealOldest(group = null) {
    voices.sort((a, b) => a.start - b.start);
    const i = group == null ? 0 : voices.findIndex((x) => x.group === group);
    if (i < 0) return;
    const v = voices.splice(i, 1)[0];
    if (!v) return;
    const t = ac.currentTime;
    try {
      v.g.gain.cancelScheduledValues(t);
      v.g.gain.setValueAtTime(v.g.gain.value, t);
      v.g.gain.linearRampToValueAtTime(0, t + 0.015);
      v.src.stop(t + 0.02);
    } catch { /* already stopped */ }
  }

  function duckFx(t) {
    const g = fxBus.gain, low = Math.pow(10, cfg.duckDb / 20);
    g.cancelScheduledValues(t);
    g.setValueAtTime(g.value, t);
    g.linearRampToValueAtTime(low, t + 0.01);
    g.setTargetAtTime(1, t + 0.03, cfg.duckTime / 3);
  }

  /** group/groupMax: per-weapon voice cap (full-auto shots / tails), oldest of the group fades out first. */
  function play(name, { volume = 1, rate = 1, delay = 0, pan = null, group = null, groupMax = 0 } = {}) {
    if (!name || ac.state !== 'running') return;
    name = pickVariant(name);
    const buf = buffers.get(name);
    if (!buf) return;
    const isShot = /shot/.test(name);
    const onShotBus = isShot || /_tail/.test(name);
    const t = ac.currentTime + delay;
    if (group != null && groupMax > 0) {
      let n = 0; for (const v of voices) if (v.group === group) n++;
      while (n-- >= groupMax) stealOldest(group);
    }
    while (voices.length >= cfg.maxVoices) stealOldest();

    const src = ac.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate * (1 + (Math.random() * 2 - 1) * cfg.pitchJitter);
    const g = ac.createGain();
    g.gain.value = volume * Math.pow(10, ((Math.random() * 2 - 1) * cfg.gainJitterDb) / 20);
    let out = src.connect(g);
    if (canPan) {
      const p = ac.createStereoPanner();
      p.pan.value = pan ?? (Math.random() * 2 - 1) * cfg.panJitter;
      out = out.connect(p);
    }
    out.connect(onShotBus ? shotBus : fxBus);
    src.start(t);
    const v = { src, g, start: t, group };
    voices.push(v);
    src.onended = () => { const i = voices.indexOf(v); if (i >= 0) voices.splice(i, 1); try { g.disconnect(); } catch { /* */ } };
    if (isShot) duckFx(t);
  }

  // shared white-noise buffer for the synth layers
  const noise = ac.createBuffer(1, Math.floor(ac.sampleRate * 0.4), ac.sampleRate);
  const nd = noise.getChannelData(0);
  for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;

  /** Energy discharge: falling saw sweep through a resonant low-pass + a noise crack.
   *  (Kept for compatibility; the Arc Pistol's zap is now baked into its shot files.) */
  function zap(volume = 0.5) {
    if (ac.state !== 'running') return;
    const t = ac.currentTime;
    const osc = ac.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(1500 + Math.random() * 200, t);
    osc.frequency.exponentialRampToValueAtTime(70, t + 0.22);
    const lp = ac.createBiquadFilter();
    lp.type = 'lowpass'; lp.Q.value = 9;
    lp.frequency.setValueAtTime(5200, t);
    lp.frequency.exponentialRampToValueAtTime(260, t + 0.25);
    const g = ac.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(volume, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
    osc.connect(lp).connect(g).connect(shotBus);
    osc.start(t); osc.stop(t + 0.32);

    const n = ac.createBufferSource();
    n.buffer = noise;
    const hp = ac.createBiquadFilter();
    hp.type = 'bandpass'; hp.frequency.value = 3200; hp.Q.value = 0.8;
    const ng = ac.createGain();
    ng.gain.setValueAtTime(volume * 0.9, t);
    ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
    n.connect(hp).connect(ng).connect(shotBus);
    n.start(t); n.stop(t + 0.1);
  }

  /** Brass casing hitting the ground: two inharmonic damped partials (disabled via S.fx.casingTink). */
  function tink(volume = 0.1, delay = 0) {
    if (ac.state !== 'running') return;
    const t = ac.currentTime + delay;
    const base = 3200 + Math.random() * 900;
    for (const [mul, v, dur] of [[1, 1, 0.12], [2.76, 0.5, 0.07]]) {
      const o = ac.createOscillator();
      o.type = 'sine';
      o.frequency.value = base * mul;
      const g = ac.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(volume * v, t + 0.002);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g).connect(fxBus);
      o.start(t); o.stop(t + dur + 0.02);
    }
  }

  return {
    ctx: ac, master, bus: shotBus, fxBus, compressor: comp, cfg,
    load, play, zap, tink, resume,
    get ready() { return ac.state === 'running'; },
    get voices() { return voices.length; },
    get loaded() { return [...buffers.entries()].filter(([, b]) => b).map(([n]) => n); },
  };
}

/**
 * Weapons mastering chain (also used by the offline render test with an OfflineAudioContext):
 * shotBus + fxBus -> compressor -> trim -> soft-clip -> master -> destination.
 */
export function createChain(ac, settings = {}) {
  const c = { threshold: -10, knee: 8, ratio: 4, attack: 0.002, release: 0.18, trimDb: -3, ...(settings.bus || {}) };
  const master = ac.createGain();
  master.gain.value = settings.master ?? 0.8;
  master.connect(ac.destination);

  // The shaper's curve spans input [-1, 1]; scale by 0.5 in front (x2 inside the curve) so peaks up
  // to +6 dBFS are rounded off instead of hard-clipped. Below -4.4 dBFS it is perfectly linear.
  const clip = ac.createWaveShaper();
  clip.curve = softClipCurve(4096);
  clip.oversample = '2x';
  const clipIn = ac.createGain(); clipIn.gain.value = 0.5;
  clipIn.connect(clip).connect(master);

  // Glue/limiter. Note: Web Audio's compressor adds its own automatic make-up gain
  // (≈ 0.6 × the full-scale reduction), so `trimDb` pulls the level back before the clipper.
  const comp = ac.createDynamicsCompressor();
  comp.threshold.value = c.threshold;
  comp.knee.value = c.knee;
  comp.ratio.value = c.ratio;
  comp.attack.value = c.attack;
  comp.release.value = c.release;
  const trim = ac.createGain(); trim.gain.value = Math.pow(10, c.trimDb / 20);
  comp.connect(trim).connect(clipIn);

  const shotBus = ac.createGain(); shotBus.connect(comp);
  const fxBus = ac.createGain(); fxBus.connect(comp);
  return { master, shotBus, fxBus, comp, trim, clip };
}

/** Linear up to 0.6, then a tanh knee that never exceeds 0.98. Input is pre-scaled by 0.5. */
function softClipCurve(n) {
  const c = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = ((i / (n - 1)) * 2 - 1) * 2;
    const a = Math.abs(x);
    c[i] = Math.sign(x) * (a < 0.6 ? a : 0.6 + 0.38 * Math.tanh((a - 0.6) / 0.38));
  }
  return c;
}

function nullAudio() {
  const noop = () => {};
  return { ctx: null, master: null, load: async () => {}, play: noop, zap: noop, tink: noop, resume: noop, ready: false, voices: 0, loaded: [] };
}

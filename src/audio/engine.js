// Positional voice engine for the zombie voices: a fixed pool of voice slots, a shared outdoor reverb
// send and a glue/limiter bus. Knows nothing about zombies — the director (zombieVoices.js) decides
// what plays; this decides whether it can (caps, priority, stealing) and where it sounds.
//
//   slot (persistent, built once):  src -> env Gain (mono, fades) -> lowpass -> dist Gain -> Panner -> dry
//                                                                  \-> send Gain -> reverb
//   dry + reverb -> duck Gain -> DynamicsCompressor -> trim -> soft-clip -> master -> destination
//
// Only the AudioBufferSourceNode is created per play (Web Audio sources are single-use); every other
// node is pooled. Distance gain / muffling / reverb amount are computed here (panner rolloff is 0),
// which gives a smooth edge fade and lets priorities know how loud a voice actually is.
// All timing goes through clock() so the same code renders offline (OfflineAudioContext preview).

const SOFT_CLIP = softClipCurve(2048);

export function createEngine(ac, S, { clock = () => ac.currentTime, destination = ac.destination } = {}) {
  const D = S.distance;
  const offline = typeof OfflineAudioContext !== 'undefined' && ac instanceof OfflineAudioContext;
  const master = ac.createGain();
  master.gain.value = S.master;
  master.connect(destination);

  const clipIn = ac.createGain(); clipIn.gain.value = 0.5;
  const shaper = ac.createWaveShaper(); shaper.curve = SOFT_CLIP; shaper.oversample = '2x';
  clipIn.connect(shaper).connect(master);
  const comp = ac.createDynamicsCompressor();
  comp.threshold.value = S.bus.threshold; comp.knee.value = S.bus.knee; comp.ratio.value = S.bus.ratio;
  comp.attack.value = S.bus.attack; comp.release.value = S.bus.release;
  const trim = ac.createGain(); trim.gain.value = dbToLin(S.bus.trimDb);
  comp.connect(trim).connect(clipIn);
  const duck = ac.createGain(); duck.connect(comp);
  const dry = ac.createGain(); dry.connect(duck);

  let reverbIn = null;
  if (S.reverb.enabled) {
    reverbIn = ac.createGain();
    const conv = ac.createConvolver();
    conv.buffer = forestImpulse(ac, S.reverb.decay);
    const out = ac.createGain(); out.gain.value = S.reverb.level;
    reverbIn.connect(conv).connect(out).connect(duck);
  }

  const cap = S.caps.global;
  const slots = [];
  for (let i = 0; i < cap + 4; i++) slots.push(makeSlot(i));   // +4: stolen voices fade out on spare slots

  function makeSlot(i) {
    const env = ac.createGain();
    env.channelCount = 1; env.channelCountMode = 'explicit'; env.channelInterpretation = 'speakers'; // mono into the panner
    env.gain.value = 0;
    const lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 0.5; lp.frequency.value = D.lowpassMaxHz;
    const dist = ac.createGain();
    const panner = ac.createPanner();
    panner.panningModel = S.panningModel === 'equalpower' ? 'equalpower' : 'HRTF';
    panner.distanceModel = 'linear'; panner.rolloffFactor = 0; panner.refDistance = 1; panner.maxDistance = 10000;
    env.connect(lp).connect(dist).connect(panner).connect(dry);
    let send = null;
    if (reverbIn) { send = ac.createGain(); send.gain.value = 0; lp.connect(send).connect(reverbIn); }
    return {
      i, env, lp, dist, panner, send, src: null,
      state: 'free', key: null, follow: null, yOff: 0, x: 0, y: 0, z: 0,
      priority: 0, category: null, periodic: false, start: 0, end: 0, dur: 0, max: D.max, muffle: 0,
      g: 0, cut: 0, snd: 0, px: NaN, py: NaN, pz: NaN, placeholder: false,
    };
  }

  const L = { x: 0, y: 0, z: 0 };
  const stats = {
    started: 0, placeholderStarts: 0, stolen: 0, dropped: 0, maxSimultaneous: 0, sources: 0, sourcesEnded: 0,
    byCategory: {}, droppedBy: { far: 0, cap: 0, perZombie: 0, suspended: 0 },
  };

  // ---------------------------------------------------------------- distance model
  function distGain(d, max) {
    const g = d <= D.ref ? 1 : D.ref / (D.ref + D.rolloff * (d - D.ref));
    const f0 = max * D.fadeFrac;
    if (d <= f0) return g;
    if (d >= max) return 0;
    const k = 1 - (d - f0) / (max - f0);
    return g * k * k * (3 - 2 * k);
  }
  function farness(d) { return clamp01((d - D.lowpassNear) / (D.lowpassFar - D.lowpassNear)); }
  function cutoff(d, muffle) {
    const t = Math.min(1, farness(d) + muffle);
    return D.lowpassMaxHz * Math.pow(D.lowpassMinHz / D.lowpassMaxHz, Math.pow(t, 0.8));
  }
  const distTo = (x, y, z) => Math.hypot(x - L.x, (y - L.y) * 0.5, z - L.z);   // height matters less (head vs feet)
  const scoreOf = (prio, d, max) => prio + 15 * distGain(d, max);

  // ---------------------------------------------------------------- spatial update of one slot
  function place(s, t, instant) {
    if (s.follow) { const p = s.follow.position; if (p) { s.x = p.x; s.y = p.y + s.yOff; s.z = p.z; } }
    const moved = !(Math.abs(s.x - s.px) < 0.03 && Math.abs(s.y - s.py) < 0.03 && Math.abs(s.z - s.pz) < 0.03);
    if (moved || instant) {
      setP(s.panner.positionX, s.x, t); setP(s.panner.positionY, s.y, t); setP(s.panner.positionZ, s.z, t);
      if (!s.panner.positionX) s.panner.setPosition(s.x, s.y, s.z);
      s.px = s.x; s.py = s.y; s.pz = s.z;
    }
    const d = distTo(s.x, s.y, s.z);
    const g = distGain(d, s.max), c = cutoff(d, s.muffle);
    const snd = reverbIn ? (S.reverb.near + (S.reverb.far - S.reverb.near) * farness(d)) * Math.sqrt(distGain(Math.min(d, s.max * 0.98), s.max)) : 0;
    if (instant) {
      s.dist.gain.cancelScheduledValues(t); s.dist.gain.setValueAtTime(g, t);
      s.lp.frequency.cancelScheduledValues(t); s.lp.frequency.setValueAtTime(c, t);
      if (s.send) { s.send.gain.cancelScheduledValues(t); s.send.gain.setValueAtTime(snd, t); }
    } else {
      if (Math.abs(g - s.g) > 0.02 * Math.max(s.g, 0.05)) s.dist.gain.setTargetAtTime(g, t, 0.05);
      if (Math.abs(c - s.cut) > 0.03 * s.cut) s.lp.frequency.setTargetAtTime(c, t, 0.05);
      if (s.send && Math.abs(snd - s.snd) > 0.02 * Math.max(s.snd, 0.05)) s.send.gain.setTargetAtTime(snd, t, 0.05);
    }
    s.g = g; s.cut = c; s.snd = snd; s.d = d;
  }

  function release(s, t, fade = 0.03) {
    if (s.state !== 'play') return;
    s.state = 'release';
    const gp = s.env.gain;
    if (gp.cancelAndHoldAtTime) gp.cancelAndHoldAtTime(t); else { gp.cancelScheduledValues(t); gp.setValueAtTime(gp.value, t); }
    gp.setTargetAtTime(0, t, fade / 3);
    const stopAt = t + fade * 1.6 + 0.02;
    try { s.src?.stop(stopAt); } catch { /* already stopped */ }
    s.end = Math.min(s.end, stopAt);
  }

  function hardFree(s) {
    if (s.src) { try { s.src.stop(); } catch { /* */ } try { s.src.disconnect(); } catch { /* */ } }
    s.src = null; s.state = 'free'; s.key = null; s.follow = null;
  }

  function count(pred) { let n = 0; for (const s of slots) if (s.state === 'play' && pred(s)) n++; return n; }

  // ---------------------------------------------------------------- play
  /**
   * req: { buffer, key (owner id, e.g. zombie), follow (object with .position) | x,y,z, yOff, priority,
   *        volume, rate, category, periodic, max (audible distance), muffle (0..1 extra), perKey (cap), placeholder }
   * Returns the slot or null (dropped).
   */
  function play(req) {
    const t = clock();
    if (!offline && ac.state !== 'running') { stats.dropped++; stats.droppedBy.suspended++; return null; }
    const buf = req.buffer;
    if (!buf) return null;
    const max = req.max ?? D.max;
    let x = req.x ?? 0, y = req.y ?? 0, z = req.z ?? 0;
    if (req.follow?.position) { x = req.follow.position.x; y = req.follow.position.y + (req.yOff ?? 0); z = req.follow.position.z; }
    const d = distTo(x, y, z);
    if (d >= max) { stats.dropped++; stats.droppedBy.far++; return null; }
    const prio = req.priority ?? 30;
    reap(t);

    // per-owner cap: replace its weakest voice if the new one matters at least as much
    if (req.key != null && req.perKey > 0) {
      let n = 0, weakest = null;
      for (const s of slots) if (s.state === 'play' && s.key === req.key) { n++; if (!weakest || s.priority < weakest.priority) weakest = s; }
      if (n >= req.perKey) {
        if (weakest && prio >= weakest.priority && !(req.periodic && weakest.periodic)) { release(weakest, t); stats.stolen++; }
        else { stats.dropped++; stats.droppedBy.perZombie++; return null; }
      }
    }
    // global cap: steal the voice that matters least now (low priority, far, nearly finished)
    let playing = 0;
    for (const s of slots) if (s.state === 'play') playing++;
    if (playing >= cap) {
      let victim = null, vs = Infinity;
      for (const s of slots) {
        if (s.state !== 'play') continue;
        const prog = s.dur > 0 ? clamp01((t - s.start) / s.dur) : 1;
        const sc = scoreOf(s.priority, s.d ?? distTo(s.x, s.y, s.z), s.max) - 6 * prog;
        if (sc < vs) { vs = sc; victim = s; }
      }
      if (!victim || scoreOf(prio, d, max) <= vs) { stats.dropped++; stats.droppedBy.cap++; return null; }
      release(victim, t); stats.stolen++;
    }
    let slot = null;
    for (const s of slots) if (s.state === 'free') { slot = s; break; }
    if (!slot) { // every spare is still fading: recycle the one closest to done
      for (const s of slots) if (s.state === 'release' && (!slot || s.end < slot.end)) slot = s;
      if (!slot) { stats.dropped++; stats.droppedBy.cap++; return null; }
      hardFree(slot);
    }

    const src = ac.createBufferSource();
    src.buffer = buf;
    const rate = req.rate ?? 1;
    src.playbackRate.value = rate;
    src.connect(slot.env);
    stats.sources++;
    src.onended = () => { stats.sourcesEnded++; try { src.disconnect(); } catch { /* */ } if (slot.src === src) slot.src = null; };

    Object.assign(slot, {
      src, state: 'play', key: req.key ?? null, follow: req.follow ?? null, yOff: req.yOff ?? 0, x, y, z,
      priority: prio, category: req.category ?? null, periodic: !!req.periodic, start: t,
      dur: buf.duration / rate, end: t + buf.duration / rate + 0.05, max, muffle: req.muffle ?? 0,
      placeholder: !!req.placeholder, px: NaN, py: NaN, pz: NaN,
    });
    place(slot, t, true);
    const vol = Math.max(0, req.volume ?? 1);
    const gp = slot.env.gain;
    gp.cancelScheduledValues(t);
    gp.setValueAtTime(0, t);
    gp.linearRampToValueAtTime(vol, t + 0.012);
    src.start(t);

    stats.started++;
    if (req.placeholder) stats.placeholderStarts++;
    const c = req.category ?? '?';
    stats.byCategory[c] = (stats.byCategory[c] || 0) + 1;
    let n = 0; for (const s of slots) if (s.state === 'play') n++;
    if (n > stats.maxSimultaneous) stats.maxSimultaneous = n;
    return slot;
  }

  function reap(t) {
    for (const s of slots) if (s.state !== 'free' && t >= s.end) { s.state = 'free'; s.key = null; s.follow = null; }
  }

  // ---------------------------------------------------------------- per frame
  const lst = ac.listener;
  function setListener(px, py, pz, fx, fy, fz, ux, uy, uz) {
    const t = clock();
    L.x = px; L.y = py; L.z = pz;
    if (lst.positionX) {
      setP(lst.positionX, px, t); setP(lst.positionY, py, t); setP(lst.positionZ, pz, t);
      setP(lst.forwardX, fx, t); setP(lst.forwardY, fy, t); setP(lst.forwardZ, fz, t);
      setP(lst.upX, ux, t); setP(lst.upY, uy, t); setP(lst.upZ, uz, t);
    } else {
      lst.setPosition?.(px, py, pz);
      lst.setOrientation?.(fx, fy, fz, ux, uy, uz);
    }
  }

  function update() {
    const t = clock();
    reap(t);
    for (const s of slots) if (s.state === 'play') place(s, t, false);
  }

  function stopKey(key, fade = 0.04) { const t = clock(); for (const s of slots) if (s.key === key && s.state === 'play') release(s, t, fade); }
  function stopAll(fade = 0.05) { const t = clock(); for (const s of slots) if (s.state === 'play') release(s, t, fade); }

  function duckNow() {
    if (!S.duck.enabled) return;
    const t = clock(), g = duck.gain;
    if (g.cancelAndHoldAtTime) g.cancelAndHoldAtTime(t); else { g.cancelScheduledValues(t); g.setValueAtTime(g.value, t); }
    g.setTargetAtTime(dbToLin(S.duck.db), t, 0.008);
    g.setTargetAtTime(1, t + 0.05, S.duck.release / 3);
  }

  return {
    ac, master, comp, slots, stats, listener: L,
    play, update, setListener, stopKey, stopAll, duck: duckNow, count, distGain, cutoff, distTo,
    setMaster(v) { master.gain.setTargetAtTime(v, clock(), 0.05); },
    activeCount() { let n = 0; for (const s of slots) if (s.state === 'play') n++; return n; },
    keyCount(key) { return count((s) => s.key === key); },
    periodicCount() { return count((s) => s.periodic); },
    dispose() { for (const s of slots) hardFree(s); try { master.disconnect(); } catch { /* */ } },
  };
}

function setP(param, v, t) { if (param) param.setValueAtTime(v, t); }
const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
export const dbToLin = (db) => Math.pow(10, db / 20);

/** Linear below ~-4.4 dBFS (input pre-scaled by 0.5), then a tanh knee that never exceeds 0.98. */
function softClipCurve(n) {
  const c = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = ((i / (n - 1)) * 2 - 1) * 2;
    const a = Math.abs(x);
    c[i] = Math.sign(x) * (a < 0.6 ? a : 0.6 + 0.38 * Math.tanh((a - 0.6) / 0.38));
  }
  return c;
}

/**
 * Outdoor "forest" impulse: a few sparse early reflections (tree trunks, 15-120 ms), then a soft,
 * darkening diffuse tail. Stereo-decorrelated. Built once; ~decay s long.
 */
function forestImpulse(ac, decay) {
  const sr = ac.sampleRate, n = Math.max(1, Math.floor(sr * decay));
  const buf = ac.createBuffer(2, n, sr);
  let seed = 0x5eed;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let y = 0;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const onset = Math.min(1, Math.max(0, (t - 0.025) / 0.06));
      const x = (rnd() * 2 - 1) * Math.exp((-6.9 * t) / decay) * onset;
      const a = 0.45 - 0.37 * Math.min(1, t / decay);       // one-pole low-pass, darker as it decays
      y += a * (x - y);
      d[i] = y * 0.6;
    }
    for (let k = 0; k < 9; k++) {
      const t = 0.015 + rnd() * 0.105, i = Math.floor(t * sr);
      const amp = (0.5 + rnd() * 0.5) * Math.exp(-t * 9) * (rnd() < 0.5 ? -1 : 1);
      for (let j = 0; j < 24 && i + j < n; j++) d[i + j] += amp * Math.exp(-j / 5);
    }
  }
  return buf;
}

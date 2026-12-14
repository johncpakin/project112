// Creature Lab — playback. One AudioContext at 48 kHz, created on the first user gesture.
// Plays rendered buffers; a live (transport) playback can have its buffer swapped mid-flight at
// the same position with a short equal-power crossfade, so tweaking a knob never restarts the loop.

const FS = 48000;

export function createPlayer({ onState = () => {} } = {}) {
  let ctx = null, bus = null, analL = null, analR = null;
  let cur = null;         // { src, gain, startedAt, offset, dur, loop, live }
  let cursor = 0;         // where playback starts next (seconds)
  let lastDur = 0;
  const scratchL = new Float32Array(1024), scratchR = new Float32Array(1024);

  function ensure() {
    if (!ctx) {
      ctx = new AudioContext({ sampleRate: FS, latencyHint: 'interactive' });
      bus = ctx.createGain();
      const split = ctx.createChannelSplitter(2);
      analL = ctx.createAnalyser(); analR = ctx.createAnalyser();
      analL.fftSize = analR.fftSize = 1024;
      analL.smoothingTimeConstant = analR.smoothingTimeConstant = 0;
      bus.connect(ctx.destination);
      bus.connect(split);
      split.connect(analL, 0);
      split.connect(analR, 1);
    }
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    return ctx;
  }

  function toAudioBuffer(buf) {
    const n = buf.L.length;
    const ab = ctx.createBuffer(2, Math.max(1, n), FS);
    if (n) {
      ab.copyToChannel(buf.L, 0);
      ab.copyToChannel(buf.R && buf.R.length === n ? buf.R : buf.L, 1);
    }
    return ab;
  }

  function position() {
    if (!cur) return cursor;
    const t = Math.max(0, ctx.currentTime - cur.startedAt) + cur.offset;
    return cur.loop ? t % cur.dur : Math.min(t, cur.dur);
  }

  function release(voice, fade) {
    const t = ctx.currentTime;
    try {
      voice.gain.gain.cancelScheduledValues(t);
      voice.gain.gain.setValueAtTime(voice.gain.gain.value, t);
      voice.gain.gain.linearRampToValueAtTime(0, t + fade);
      voice.src.stop(t + fade + 0.005);
    } catch {}
    voice.src.onended = null;
    setTimeout(() => { try { voice.src.disconnect(); voice.gain.disconnect(); } catch {} }, (fade + 0.05) * 1000);
  }

  /** Start playing a buffer. opts: { loop, offset (s), live (may be hot-swapped), fade (s) } */
  function start(buf, { loop = false, offset = 0, live = false, fade = 0.004 } = {}) {
    if (!buf || !buf.L || !buf.L.length) return false;
    ensure();
    const dur = buf.L.length / FS;
    if (offset >= dur - 0.002) offset = 0;
    const src = ctx.createBufferSource();
    src.buffer = toAudioBuffer(buf);
    src.loop = loop;
    const gain = ctx.createGain();
    const t = ctx.currentTime;
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(1, t + fade);
    src.connect(gain).connect(bus);
    if (cur) release(cur, fade);
    const voice = { src, gain, startedAt: t, offset, dur, loop, live };
    src.onended = () => {
      if (cur !== voice) return;
      cur = null;
      cursor = 0;
      onState({ playing: false, ended: true });
    };
    src.start(t, offset);
    cur = voice;
    lastDur = dur;
    onState({ playing: true, live });
    return true;
  }

  /** Replace the buffer of a live playback, keeping the position. No-op for auditions. */
  function swap(buf) {
    if (!cur || !cur.live || !buf || !buf.L.length) return false;
    const dur = buf.L.length / FS;
    const pos = position();
    if (!cur.loop && pos >= dur - 0.01) { stop(); return false; }
    return start(buf, { loop: cur.loop, offset: cur.loop ? pos % dur : pos, live: true, fade: 0.018 });
  }

  function stop({ keepCursor = false } = {}) {
    if (cur) {
      if (keepCursor) cursor = position();
      release(cur, 0.012);
      cur = null;
    }
    if (!keepCursor) cursor = 0;
    onState({ playing: false });
  }

  function setLoop(loop) {
    if (cur && cur.live) {
      // keep phase: re-anchor so position() stays continuous when the flag flips
      const pos = position();
      cur.offset = pos; cur.startedAt = ctx.currentTime;
      cur.loop = loop; cur.src.loop = loop;
    }
  }

  /** Peak level per channel right now (linear). */
  function levels() {
    if (!ctx || !cur) return [0, 0];
    analL.getFloatTimeDomainData(scratchL);
    analR.getFloatTimeDomainData(scratchR);
    let l = 0, r = 0;
    for (let i = 0; i < 1024; i++) {
      const a = scratchL[i] < 0 ? -scratchL[i] : scratchL[i];
      const b = scratchR[i] < 0 ? -scratchR[i] : scratchR[i];
      if (a > l) l = a;
      if (b > r) r = b;
    }
    return [l, r];
  }

  return {
    ensure, start, swap, stop, setLoop, position, levels,
    seek(sec) { cursor = Math.max(0, sec); },
    isPlaying: () => !!cur,
    isLive: () => !!cur && cur.live,
    duration: () => (cur ? cur.dur : lastDur),
    context: () => ctx,
  };
}

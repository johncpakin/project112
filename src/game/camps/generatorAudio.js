// Procedural diesel-generator sound (WebAudio, no files): a chugging low engine while it runs, rough stutters during
// the failure telegraph, a wind-down when it dies, a crank + catch when it starts. Level falls off with distance
// from the generator. Runs on the weapons audio context (master bus) so it shares the resume-on-gesture logic.
//
//   const snd = createGeneratorAudio(ctx, () => generatorPosition)
//   snd.set(state)   'off' | 'running' | 'sputter'      snd.start() (crank)   snd.die() (wind-down)
//   snd.update(dt, listenerPos)                         snd.dispose()
export function createGeneratorAudio(ctx, getPos, opts = {}) {
  const audio = ctx.weapons?.services?.audio;
  const ac = audio?.ctx;
  const nop = { awaken() {}, set() {}, start() {}, die() {}, update() {}, dispose() {}, get state() { return 'none'; } };
  if (!ac || !audio.master) return nop;
  const S = { volume: 0.32, range: 42, freq: 46, chug: 8.5, ...opts };

  const out = ac.createGain(); out.gain.value = 0;
  out.connect(audio.master);
  // engine: two detuned saws -> low-pass, amplitude-modulated by the chug LFO
  const lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 260; lp.Q.value = 2.2;
  const body = ac.createGain(); body.gain.value = 0.55;
  const o1 = ac.createOscillator(); o1.type = 'sawtooth'; o1.frequency.value = S.freq;
  const o2 = ac.createOscillator(); o2.type = 'sawtooth'; o2.frequency.value = S.freq * 1.503;
  const g2 = ac.createGain(); g2.gain.value = 0.35;
  o1.connect(lp); o2.connect(g2).connect(lp);
  const lfo = ac.createOscillator(); lfo.type = 'square'; lfo.frequency.value = S.chug;
  const lfoAmt = ac.createGain(); lfoAmt.gain.value = 0.35;
  lfo.connect(lfoAmt).connect(body.gain);
  lp.connect(body).connect(out);
  // mechanical rattle: band-passed noise
  const nbuf = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
  const nd = nbuf.getChannelData(0); for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
  const noise = ac.createBufferSource(); noise.buffer = nbuf; noise.loop = true;
  const bp = ac.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1400; bp.Q.value = 0.9;
  const ng = ac.createGain(); ng.gain.value = 0.05;
  noise.connect(bp).connect(ng).connect(out);
  for (const n of [o1, o2, lfo, noise]) n.start();

  const st = { state: 'off', level: 0, target: 0, rpm: 0, rpmTarget: 0, stutter: 0, t: 0 };
  function set(state) {
    if (state === 'off') { token++; voice?.stop(); voice = null; }
    st.state = state; st.rpmTarget = state === 'off' ? 0 : 1;
  }
  function start() { st.rpm = 0.25; set('running'); }
  function die() { set('off'); }
  // One layered line on initial ignition only. Cancel pending playback on exit.
  let voice, buffer, token = 0;
  function awaken() {
    const revision = ++token;
    buffer ??= fetch('/audio/awakened.mp3').then(r => r.arrayBuffer()).then(bytes => ac.decodeAudioData(bytes))
      .catch(() => null);
    buffer.then(clip => {
      if (!clip || revision !== token || st.state === 'off') return;
      voice = ac.createBufferSource();
      voice.buffer = clip;
      const gain = ac.createGain();
      gain.gain.value = 0.44;
      voice.connect(gain).connect(audio.master);
      voice.start(ac.currentTime + 0.36);
    });
  }
  function update(dt, listener) {
    st.t += dt;
    const p = getPos?.();
    let dist = 1e9;
    if (p && listener) dist = Math.hypot(p.x - listener.x, p.z - listener.z);
    const near = Math.max(0, 1 - dist / S.range);
    // rpm eases (spin up fast, run down slower), the sputter drops it in random bursts
    const rate = st.rpmTarget > st.rpm ? 1.6 : 0.7;
    st.rpm += (st.rpmTarget - st.rpm) * Math.min(1, dt * rate);
    let k = st.rpm;
    if (st.state === 'sputter') { const h = Math.sin(Math.floor(st.t * 11) * 78.233) * 43758.55; if (h - Math.floor(h) < 0.45) k *= 0.25; }
    const now = ac.currentTime;
    const vol = S.volume * near * near * Math.min(1, k * 1.3);
    out.gain.setTargetAtTime(Number.isFinite(vol) ? vol : 0, now, 0.04);
    const f = S.freq * (0.45 + 0.55 * k);
    o1.frequency.setTargetAtTime(f, now, 0.05);
    o2.frequency.setTargetAtTime(f * 1.503, now, 0.05);
    lfo.frequency.setTargetAtTime(S.chug * (0.4 + 0.6 * k), now, 0.05);
  }
  return {
    set, start, die, awaken, update,
    get state() { return st.state; },
    dispose() { set('off'); for (const n of [o1, o2, lfo, noise]) { try { n.stop(); } catch { /* */ } } out.disconnect(); },
  };
}

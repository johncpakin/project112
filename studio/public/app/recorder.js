// Creature Lab — the recorder: a compact modal that captures raw, unprocessed PCM from the chosen
// input (AudioWorklet tap, ScriptProcessor fallback), shows a live meter and waveform, then asks
// for a name / category / kind and hands the take to app.takes.add().
import { h, icon, modal, selectBox, seg, toggle, fitCanvas, drawPeaks, cssVar, clamp, isTyping } from './widgets.js';
import { resample } from '../dsp/wav.js';
import { CATEGORIES, MAX_TAKE_SECONDS, FS } from './takes.js';

const PREF_DEVICE = 'creaturelab.recDevice';
const PREF_MONITOR = 'creaturelab.recMonitor';
const COL = 480;   // samples per live waveform column (10 ms)
let isOpen = false;

const pref = (k, d) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } };
const setPref = (k, v) => { try { localStorage.setItem(k, v); } catch {} };
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/** Pick the channels worth keeping: a mic on one side of a stereo interface becomes dual mono. */
export function settleChannels(L, R, stereo) {
  if (!stereo) return { L, R: L.slice() };
  let a = 0, b = 0;
  for (let i = 0; i < L.length; i++) { a += L[i] * L[i]; b += R[i] * R[i]; }
  a = Math.sqrt(a / (L.length || 1)); b = Math.sqrt(b / (L.length || 1));
  if (b < a * 0.03) return { L, R: L.slice() };
  if (a < b * 0.03) return { L: R.slice(), R };
  return { L, R };
}

export function openRecorder(app) {
  if (isOpen) return;
  isOpen = true;

  let state = 'starting';        // starting | ready | recording | review | error
  let stream = null, ctx = null, node = null, source = null, sink = null;
  let chunksL = [], chunksR = [], frames = 0, sawStereo = false, rate = FS;
  let cols = [], colMin = 0, colMax = 0, colN = 0;
  let level = 0, hold = 0, holdAt = 0, clipped = false;
  let take = null;               // { L, R } at 48 kHz once a recording is stopped
  let raf = 0, closed = false, previewing = false;

  const colors = { rec: cssVar('--rec'), signal: cssVar('--signal'), text: cssVar('--text'), line: cssVar('--line'), warn: cssVar('--warn') };

  // ── elements ─────────────────────────────────────────────────────────────
  const device = selectBox({ label: 'Input device', onChange: (v) => { setPref(PREF_DEVICE, v); startInput(v); } });
  const meterFill = h('i', { class: 'rec-meter-fill' }), meterHold = h('i', { class: 'rec-meter-hold' });
  const meter = h('div', { class: 'rec-meter', role: 'meter', 'aria-label': 'Input level' }, meterFill, meterHold);
  const meterDb = h('span', { class: 'mono rec-db', text: '–' });
  const canvas = h('canvas', { class: 'rec-canvas' });
  const status = h('div', { class: 'rec-status' });
  const waveBox = h('div', { class: 'rec-wave' }, canvas, status);
  const recBtn = h('button', { class: 'rec-big', type: 'button', 'aria-label': 'Start recording', title: 'Record (Space)', html: '<i></i>' });
  const timer = h('span', { class: 'rec-timer mono', text: '0:00.0' });
  const hint = h('span', { class: 'rec-hint' });
  const armRow = h('div', { class: 'rec-arm' }, recBtn, h('div', { class: 'rec-arm-text' }, timer, hint));

  const nameIn = h('input', { type: 'text', maxlength: '48', spellcheck: 'false', 'aria-label': 'Take name' });
  const catSel = selectBox({ label: 'Category', options: CATEGORIES.map((c) => ({ value: c, label: cap(c) })), value: pref('creaturelab.recCategory', 'idle'), onChange: (v) => setPref('creaturelab.recCategory', v) });
  let kind = 'voice';
  const kindSeg = seg({ label: 'Kind', value: kind, options: [{ value: 'voice', label: 'Voice', title: 'A performance to run through the creature' }, { value: 'foley', label: 'Foley', title: 'A texture to pin under a layer: crunches, squelches, animal sounds' }], onChange: (v) => { kind = v; } });
  const previewBtn = h('button', { class: 'btn small', type: 'button', html: icon('play', 12) + '<span>Listen</span>', title: 'Hear the raw recording' });
  const review = h('div', { class: 'rec-review', hidden: true },
    h('label', { class: 'field grow' }, h('span', { class: 'label', text: 'Name' }), nameIn),
    h('label', { class: 'field' }, h('span', { class: 'label', text: 'Category' }), catSel.el),
    h('div', { class: 'field' }, h('span', { class: 'label', text: 'Kind' }), kindSeg.el));
  const monitor = toggle({ value: pref(PREF_MONITOR, '1') === '1', label: 'Play through the creature after keeping', onChange: (v) => setPref(PREF_MONITOR, v ? '1' : '0') });
  const monitorRow = h('label', { class: 'rec-monitor' }, monitor.el, h('span', { text: 'Play it through the creature when kept' }));

  const discardBtn = h('button', { class: 'btn ghost', type: 'button', text: 'Discard' });
  const retakeBtn = h('button', { class: 'btn', type: 'button', html: icon('reset', 12) + '<span>Retake</span>' });
  const keepBtn = h('button', { class: 'btn primary', type: 'button', html: icon('check', 12) + '<span>Keep take</span>' });
  const demoBtn = h('button', { class: 'btn', type: 'button', html: icon('wave', 12) + '<span>Add demo take instead</span>', hidden: true });
  const retryBtn = h('button', { class: 'btn', type: 'button', html: icon('reset', 12) + '<span>Try again</span>', hidden: true });

  const m = modal({
    title: 'Record a take', class: 'recorder', sticky: true,
    body: [
      h('div', { class: 'rec-top' },
        h('label', { class: 'field grow' }, h('span', { class: 'label', text: 'Input' }), device.el),
        h('div', { class: 'field rec-level' }, h('span', { class: 'label', text: 'Level' }), h('div', { class: 'rec-meter-row' }, meter, meterDb))),
      waveBox, armRow, review,
    ],
    foot: [monitorRow, h('span', { class: 'spacer' }), retryBtn, demoBtn, previewBtn, discardBtn, retakeBtn, keepBtn],
    onClose: cleanup,
  });

  // ── state ────────────────────────────────────────────────────────────────
  function setState(s, message) {
    state = s;
    m.el.dataset.state = s;
    const rec = s === 'recording', rev = s === 'review';
    recBtn.classList.toggle('on', rec);
    recBtn.disabled = s === 'starting' || s === 'error' || rev;
    recBtn.setAttribute('aria-label', rec ? 'Stop recording' : 'Start recording');
    review.hidden = !rev;
    armRow.hidden = rev;
    for (const b of [retakeBtn, keepBtn, previewBtn]) b.hidden = !rev;
    demoBtn.hidden = retryBtn.hidden = s !== 'error';
    device.el.disabled = rec;
    status.textContent = message || '';
    status.hidden = !message;
    hint.textContent = rec ? 'Recording. Press Space or click to stop.' : s === 'ready' ? 'Press Space or click to record. Up to 30 seconds.' : '';
    if (rev) requestAnimationFrame(() => { nameIn.focus(); nameIn.select(); });
  }

  // ── input ────────────────────────────────────────────────────────────────
  function stopInput() {
    try { node && (node.port ? (node.port.onmessage = null) : (node.onaudioprocess = null)); } catch {}
    for (const n of [source, node, sink]) { try { n?.disconnect(); } catch {} }
    try { stream?.getTracks().forEach((t) => t.stop()); } catch {}
    try { ctx?.close(); } catch {}
    stream = ctx = node = source = sink = null;
  }

  let attempt = 0, startTimer = 0;
  async function startInput(deviceId) {
    stopInput();
    const mine = ++attempt;
    const stale = () => closed || mine !== attempt;
    setState('starting', 'Opening the input…');
    clearTimeout(startTimer);
    // A slow start is usually the browser's permission prompt, so never abort: say what is going
    // on and offer a retry.
    startTimer = setTimeout(() => {
      if (stale() || state !== 'starting') return;
      status.textContent = 'Still waiting for the input. If the browser is asking for microphone access, choose Allow.';
      retryBtn.hidden = demoBtn.hidden = false;
    }, 8000);
    if (!navigator.mediaDevices?.getUserMedia) { clearTimeout(startTimer); setState('error', 'This browser cannot record audio here. Open the studio from http://localhost to use a microphone.'); return; }
    // everything is built in locals and only adopted if this attempt is still the current one
    let s = null, c = null, src = null, nd = null, snk = null;
    const discard = () => {
      try { s?.getTracks().forEach((t) => t.stop()); } catch {}
      try { c?.close(); } catch {}
    };
    try {
      const audio = { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: { ideal: 2 } };
      if (deviceId) audio.deviceId = { exact: deviceId };
      try {
        s = await navigator.mediaDevices.getUserMedia({ audio });
      } catch (err) {
        if (!deviceId || err.name === 'NotAllowedError') throw err;
        delete audio.deviceId;                                  // the remembered device is gone
        s = await navigator.mediaDevices.getUserMedia({ audio });
      }
      if (stale()) { discard(); return; }
      c = new AudioContext({ sampleRate: FS, latencyHint: 'interactive' });
      src = c.createMediaStreamSource(s);
      snk = c.createGain();
      snk.gain.value = 0;
      snk.connect(c.destination);
      try {
        await c.audioWorklet.addModule(new URL('./recorder-worklet.js', import.meta.url));
        nd = new AudioWorkletNode(c, 'creature-capture', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 2, channelCountMode: 'max', channelInterpretation: 'discrete' });
        nd.port.onmessage = (e) => { if (!stale()) onChunk(e.data.L, e.data.R, e.data.stereo); };
      } catch (err) {
        console.warn('[creature-lab] AudioWorklet unavailable, using ScriptProcessor:', err);
        nd = c.createScriptProcessor(2048, 2, 2);
        const two = src.channelCount > 1;
        nd.onaudioprocess = (e) => {
          if (stale()) return;
          const ib = e.inputBuffer;
          onChunk(ib.getChannelData(0).slice(), (ib.numberOfChannels > 1 ? ib.getChannelData(1) : ib.getChannelData(0)).slice(), two);
        };
      }
      if (stale()) { discard(); return; }
      src.connect(nd);
      nd.connect(snk);
      if (c.state === 'suspended') await c.resume();
      if (stale()) { discard(); return; }
      stream = s; ctx = c; source = src; node = nd; sink = snk;
      rate = c.sampleRate;
      clearTimeout(startTimer);
      setState('ready');
      listDevices(s.getAudioTracks()[0]?.getSettings?.().deviceId);
    } catch (err) {
      discard();
      if (stale()) return;
      clearTimeout(startTimer);
      const msg = err.name === 'NotAllowedError' ? 'Microphone access was blocked. Allow it in the browser address bar, then try again.'
        : err.name === 'NotFoundError' ? 'No microphone was found. Plug one in, or start from a demo take.'
        : `Could not open the input: ${err.message}`;
      setState('error', msg);
    }
  }

  async function listDevices(currentId) {
    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      const ins = all.filter((d) => d.kind === 'audioinput');
      device.setOptions(ins.map((d, i) => ({ value: d.deviceId, label: d.label || `Input ${i + 1}` })), currentId || ins[0]?.deviceId || '');
    } catch { /* keep whatever the list shows */ }
  }

  function onChunk(L, R, stereo) {
    let pk = 0;
    for (let i = 0; i < L.length; i++) {
      const a = Math.abs(L[i]), b = Math.abs(R[i]);
      const x = a > b ? a : b;
      if (x > pk) pk = x;
    }
    if (pk > level) level = pk;
    if (pk >= hold) { hold = pk; holdAt = performance.now(); }
    if (pk >= 0.985) clipped = true;
    if (state !== 'recording') return;
    if (stereo) sawStereo = true;
    chunksL.push(L); chunksR.push(R); frames += L.length;
    for (let i = 0; i < L.length; i++) {
      const lo = L[i] < R[i] ? L[i] : R[i], hi = L[i] > R[i] ? L[i] : R[i];
      if (!colN) { colMin = lo; colMax = hi; } else { if (lo < colMin) colMin = lo; if (hi > colMax) colMax = hi; }
      if (++colN === COL) { cols.push(colMin, colMax); colN = 0; }
    }
    if (frames >= MAX_TAKE_SECONDS * rate) stopRecording();
  }

  function startRecording() {
    if (state !== 'ready') return;
    chunksL = []; chunksR = []; frames = 0; cols = []; colN = 0; sawStereo = false; clipped = false; take = null;
    app.stop();
    setState('recording');
  }

  function stopRecording() {
    if (state !== 'recording') return;
    if (frames < rate * 0.08) { setState('ready', 'That was too short. Hold the take a little longer.'); return; }
    let L = new Float32Array(frames), R = new Float32Array(frames), o = 0;
    for (let i = 0; i < chunksL.length; i++) { L.set(chunksL[i], o); R.set(chunksR[i], o); o += chunksL[i].length; }
    chunksL = []; chunksR = [];
    if (rate !== FS) { L = resample(L, rate, FS); R = resample(R, rate, FS); }
    take = settleChannels(L, R, sawStereo);
    if (!nameIn.value.trim() || nameIn.dataset.auto === nameIn.value) {
      const n = (app.store.doc?.takes.length || 0) + 1;
      nameIn.value = nameIn.dataset.auto = `Take ${n}`;
    }
    setState('review', clipped ? 'The input clipped. Move back or turn the input down and retake for a cleaner source.' : '');
    status.classList.toggle('warn', clipped);
  }

  // ── drawing ──────────────────────────────────────────────────────────────
  function frame() {
    if (closed) return;
    raf = requestAnimationFrame(frame);
    const now = performance.now();
    level *= 0.9;
    if (now - holdAt > 1200) hold *= 0.94;
    const toPct = (v) => clamp((20 * Math.log10(Math.max(v, 1e-5)) + 60) / 60, 0, 1) * 100;
    meterFill.style.width = toPct(level).toFixed(1) + '%';
    meterHold.style.left = `calc(${toPct(hold).toFixed(1)}% - 1px)`;
    meter.classList.toggle('hot', hold >= 0.985);
    meterDb.textContent = hold > 1e-4 ? (20 * Math.log10(hold)).toFixed(1) : '–';
    if (state === 'recording') {
      const s = frames / rate;
      timer.textContent = `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;
    }
    const { w, h: hh, ctx: c, dpr } = fitCanvas(canvas);
    c.clearRect(0, 0, w, hh);
    c.fillStyle = colors.line;
    c.fillRect(0, Math.round(hh / 2), w, 1);
    if (cols.length >= 4) {
      const n = cols.length >> 1;
      const drawW = state === 'review' ? w : Math.min(w, n * 2 * dpr);
      drawPeaks(c, cols, { w: drawW, h: hh, color: state === 'recording' ? colors.rec : colors.signal, fill: 0.3, stroke: 1, lineWidth: dpr });
    }
  }

  // ── actions ──────────────────────────────────────────────────────────────
  function cleanup() {
    closed = true;
    isOpen = false;
    cancelAnimationFrame(raf);
    clearTimeout(startTimer);
    document.removeEventListener('keydown', onKey, true);
    if (previewing) app.stop();
    stopInput();
  }
  async function keep() {
    if (!take || keepBtn.disabled) return;
    keepBtn.disabled = true;
    try {
      await app.takes.add({ name: nameIn.value.trim() || 'Take', category: catSel.el.value, kind }, take);
      const play = monitor.el.classList.contains('on');
      m.close();
      app.toast('Take saved', 'ok');
      if (play) app.transport.playAfterRender();   // the new take is already rendering; play it when it lands
    } catch (err) {
      keepBtn.disabled = false;
      app.toast(`Could not save the take: ${err.message}`, 'error');
    }
  }
  function retake() {
    if (previewing) { app.stop(); previewing = false; }
    cols = []; take = null;
    timer.textContent = '0:00.0';
    status.classList.remove('warn');
    setState(stream ? 'ready' : 'error');
    if (!stream) startInput(pref(PREF_DEVICE, ''));
  }
  function onKey(e) {
    const backs = document.querySelectorAll('.modal-backdrop');
    if (closed || !backs.length || !backs[backs.length - 1].contains(m.el)) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if ((e.code === 'Space' || e.key === 'r' || e.key === 'R') && !isTyping(e) && (state === 'ready' || state === 'recording')) {
      e.preventDefault(); e.stopPropagation();
      if (state === 'ready') startRecording(); else stopRecording();
    } else if (e.key === 'Enter' && state === 'review' && e.target === nameIn) {
      e.preventDefault(); e.stopPropagation();
      keep();
    } else if (e.code === 'Space' && !isTyping(e)) {
      e.stopPropagation();                // never let the transport shortcut fire behind the modal
      if (e.target.tagName !== 'BUTTON') e.preventDefault();
    }
  }

  recBtn.addEventListener('click', () => { if (state === 'ready') startRecording(); else if (state === 'recording') stopRecording(); });
  keepBtn.addEventListener('click', keep);
  retakeBtn.addEventListener('click', retake);
  discardBtn.addEventListener('click', () => m.close());
  demoBtn.addEventListener('click', () => { m.close(); app.addDemo('growl'); });
  retryBtn.addEventListener('click', () => startInput(pref(PREF_DEVICE, '')));
  previewBtn.addEventListener('click', () => { if (take) { previewing = true; app.play(take); } });
  nameIn.addEventListener('keydown', (e) => { if (e.key !== 'Enter' && e.key !== 'Escape') e.stopPropagation(); });
  document.addEventListener('keydown', onKey, true);

  setState('starting', 'Opening the input…');
  raf = requestAnimationFrame(frame);
  startInput(pref(PREF_DEVICE, ''));
}

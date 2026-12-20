// Headless-Chrome check of the weapon audio, via the DevTools protocol (no puppeteer).
// Usage: node tools/audio_browser_test.mjs [--port 5187] [--cdp 9337] [--no-server] [--out directory]
//  1. starts `vite --port 5187` (unless --no-server), launches headless Chrome with autoplay allowed
//  2. boots the game, records console errors / exceptions / audio fetch statuses
//  3. fetch + decodeAudioData every weapon sound (duration, channels, peak, leading silence)
//  4. calls game.weapons.debug.shoot() (and dry-fire) for every gun, checks no exceptions + voices
//  5. renders through the REAL runtime chain (createChain) in an OfflineAudioContext, with the runtime's
//     per-weapon voice caps and 15 ms fades:
//       - one shot per gun: peak, short-window loudness -> loudness table vs the pistol
//       - "5 rapid shots" per semi gun, a 1 s full-auto burst per auto gun (+ clarity: dip between shots)
//     writes public/audio/weapons/_preview/<id>_5shots_chain.mp3 / <id>_burst1s_chain.mp3
import { spawn, spawnSync } from 'node:child_process';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const PORT = +arg('--port', 5187), CDP = +arg('--cdp', 9337);
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const procs = [];
const cleanup = () => { for (const p of procs) { try { process.kill(-p.pid, 'SIGTERM'); } catch { try { p.kill('SIGTERM'); } catch { /* */ } } } };
process.on('exit', cleanup);
process.on('SIGINT', () => { cleanup(); process.exit(1); });

async function until(fn, ms, what) {
  const t0 = Date.now();
  for (;;) { try { const v = await fn(); if (v) return v; } catch { /* retry */ } if (Date.now() - t0 > ms) throw new Error('timeout: ' + what); await wait(250); }
}

if (!process.argv.includes('--no-server')) {
  const vite = spawn('npx', ['vite', '--port', String(PORT), '--strictPort', '--bypass-lock'], { cwd: ROOT, detached: true, stdio: 'ignore' });
  procs.push(vite);
  await until(async () => (await fetch(`http://localhost:${PORT}/`)).ok, 30000, 'vite');
}
const profile = mkdtempSync(join(tmpdir(), 'zf-audio-chrome-'));
const chrome = spawn(CHROME, [
  '--headless=new', `--remote-debugging-port=${CDP}`, `--user-data-dir=${profile}`, '--no-first-run',
  '--autoplay-policy=no-user-gesture-required', '--mute-audio',
  ...(process.platform === 'darwin' ? ['--use-angle=metal'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']),
  '--window-size=1280,720', 'about:blank',
], { detached: true, stdio: 'ignore' });
procs.push(chrome);
const targets = await until(async () => { const j = await (await fetch(`http://127.0.0.1:${CDP}/json`)).json(); return j.find((t) => t.type === 'page') && j; }, 20000, 'chrome');
const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
let id = 0;
const pending = new Map();
const consoleErrors = [], exceptions = [], audioReqs = new Map();
ws.onmessage = (ev) => { try { onMsg(ev); } catch (e) { console.warn("cdp message error:", e.message); } };
function onMsg(ev) {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { const { res, rej } = pending.get(m.id); pending.delete(m.id); m.error ? rej(new Error(m.error.message)) : res(m.result); return; }
  if (m.method === 'Runtime.consoleAPICalled' && (m.params.type === 'error' || m.params.type === 'warning')) {
    consoleErrors.push(`[${m.params.type}] ` + m.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
  }
  if (m.method === 'Runtime.exceptionThrown') exceptions.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
  if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') consoleErrors.push('[log] ' + m.params.entry.text + ' ' + (m.params.entry.url || ''));
  if (m.method === 'Network.responseReceived' && m.params.response.url.includes('/audio/weapons/')) audioReqs.set(m.params.response.url.split('/').pop(), m.params.response.status);
};
const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
const evaluate = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
};
await send('Runtime.enable'); await send('Log.enable'); await send('Network.enable');
await send('Page.navigate', { url: `http://localhost:${PORT}/` });
await until(() => evaluate('!!(window.game && window.game.weapons)'), 90000, 'game boot');
console.log('game booted');

// ---- decode every weapon sound ----
const AUDIO_DEFS = `const { gameLoadout } = await import('/src/weapons/defs/index.js');
  const { MOUNTED_GUN } = await import('/src/weapons/mounted.js');
  const DEFS = [...gameLoadout(), ...gameLoadout(null, 'legacy').filter(d => d.id === 'fn502'),
    { ...MOUNTED_GUN, id: 'mg', fireMode: 'auto' }];`;
const SOUND_SCAN = `(d) => { const out = new Set(); for (const [k, v] of Object.entries(d.sounds)) { if (/Rate|Volume|Delay|Every|Voices|zap/.test(k)) continue; for (const n of Array.isArray(v) ? v : [v]) if (typeof n === 'string' && n) out.add(n); } return [...out]; }`;
const decodeReport = await evaluate(`(async () => {
  ${AUDIO_DEFS}
  const scan = ${SOUND_SCAN};
  const names = new Set();
  for (const d of DEFS) for (const n of scan(d)) names.add(n);
  const oc = new OfflineAudioContext(2, 48000, 48000);
  const out = [];
  for (const n of names) {
    const res = await fetch('/audio/weapons/' + n + '.mp3');
    const row = { name: n, status: res.status, bytes: 0 };
    try {
      const ab = await res.arrayBuffer(); row.bytes = ab.byteLength;
      const b = await oc.decodeAudioData(ab);
      if (n.includes('_shot_') && b.duration > 0.55) throw new Error('Long shot variant ' + n);
      let pk = 0, lead = -1;
      for (let c = 0; c < b.numberOfChannels; c++) { const d = b.getChannelData(c); for (let i = 0; i < d.length; i++) { const a = Math.abs(d[i]); if (a > pk) pk = a; if (lead < 0 && a > 0.01) lead = i; else if (a > 0.01 && i < lead) lead = i; } }
      Object.assign(row, { ok: true, dur: +b.duration.toFixed(3), ch: b.numberOfChannels, sr: b.sampleRate, peakDb: +(20 * Math.log10(pk)).toFixed(2), leadMs: +(lead / b.sampleRate * 1000).toFixed(2) });
    } catch (e) { row.ok = false; row.err = String(e); }
    out.push(row);
  }
  return out;
})()`);
console.log('\ndecode check (Chrome decodeAudioData):');
for (const r of decodeReport) console.log(`  ${r.ok ? 'OK ' : 'ERR'} ${r.name.padEnd(16)} http ${r.status}  ${String(r.bytes).padStart(6)} B  ${r.dur}s  ch ${r.ch}  peak ${r.peakDb} dBFS  lead ${r.leadMs} ms ${r.err ?? ''}`);

// ---- live shooting through the game ----
const live = await evaluate(`(async () => {
  const w = window.game.weapons, a = w.debug.audio;
  await a.ctx.resume();
  await window.game.ready;
  await w.debug.loadAll();
  w.setHolstered(false);
  w.debug.enable(true);
  const res = { state: a.ctx.state, loaded: a.loaded.length, guns: [] };
  const played = [];
  const play = a.play;
  a.play = (name, options) => { played.push(name); play(name, options); };
  for (const g of w.all) {
    w.unlock(g.id);
    w.switchTo(g.id);
    const until = performance.now() + 5000;
    while (w.current.id !== g.id || w.debug.st.phase !== 'ready') {
      if (performance.now() > until) throw new Error('Failed to equip ' + g.id);
      await new Promise(requestAnimationFrame);
    }
    played.length = 0;
    const before = w.current.clip;
    let maxVoices = 0;
    const count = Math.min(6, before);
    for (let k = 0; k < count; k++) { w.debug.st.cooldown = 0; w.debug.shoot(); maxVoices = Math.max(maxVoices, a.voices); await new Promise((r) => setTimeout(r, 120)); }
    if (before - w.current.clip !== count || !maxVoices) throw new Error('No live shots for ' + g.id);
    if (played.filter(n => g.def.sounds.shot.includes(n)).length !== count || played.some(n => n.includes('_tail')))
      throw new Error('Unexpected sound layers for ' + g.id);
    res.guns.push({ id: w.current.id, fired: before - w.current.clip, maxVoices });
  }
  // Use the same remote firing method as a squad packet. Capture only its
  // sound routing so a tracer or a muzzle light can't affect this check.
  const { createRemoteGear } = await import('/src/player/remoteGear.js');
  const root = window.game.camera.clone(false);
  const remote = createRemoteGear({ camera: window.game.camera, weapons: { services: { audio: a } } }, root, root);
  const { MOUNTED_GUN } = await import('/src/weapons/mounted.js');
  for (const gun of [...w.all, { id: 'mg', def: MOUNTED_GUN }]) {
    played.length = 0;
    remote.fire({ weapon: gun.id, mounted: gun.id === 'mg' });
    if (played.length !== 1 || !gun.def.sounds.shot.includes(played[0]))
      throw new Error('Unexpected teammate audio for ' + gun.id);
  }
  remote.dispose();
  res.teammateShots = w.all.length + 1;
  a.play = play;
  const c = w.debug.cur; c.clip = 0; c.reserve = 0;
  w.debug.st.cooldown = 0; w.debug.shoot();
  res.dryVoices = a.voices;
  return res;
})()`);
console.log('\nlive shoot():', JSON.stringify(live));

// ---- offline renders through the real chain ----
const renders = await evaluate(`(async () => {
  const { createChain } = await import('/src/weapons/audio.js');
  const { SETTINGS } = await import('/src/weapons/config.js');
  ${AUDIO_DEFS}
  const sr = 48000, A = SETTINGS.audio;
  let seed = 717;
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const cache = new Map();
  async function buf(oc, n) { if (!cache.has(n)) cache.set(n, await (await fetch('/audio/weapons/' + n + '.mp3')).arrayBuffer()); return oc.decodeAudioData(cache.get(n).slice(0)); }
  // schedule shots like index.js / audio.js do: per-group voice caps (oldest fades out in 15 ms)
  async function render(d, times, seconds) {
    // Let the compressor settle as it does before a player draws a gun.
    const lead = 0.5;
    const s = d.sounds, oc = new OfflineAudioContext(2, Math.ceil((seconds + lead) * sr), sr);
    const chain = createChain(oc, A);
    const shots = []; for (const n of s.shot) shots.push(await buf(oc, n));
    const voices = [];
    const order = shots.length === 2 ? [0, 1] : [0, 2, 1, 3, 4].slice(0, shots.length);
    let k = 0;
    const start = (b, t, vol, rate, group, cap) => {
      const live = voices.filter((v) => v.group === group && v.end > t).sort((x, y) => x.t - y.t);
      while (cap && live.length >= cap) { const v = live.shift(); v.g.gain.setValueAtTime(v.vol, t); v.g.gain.linearRampToValueAtTime(0, t + 0.015); v.src.stop(t + 0.02); v.end = t; }
      const src = oc.createBufferSource(); src.buffer = b; src.playbackRate.value = rate;
      const g = oc.createGain(); g.gain.value = vol;
      const p = oc.createStereoPanner(); p.pan.value = (random() * 2 - 1) * A.runtime.panJitter;
      src.connect(g).connect(p).connect(chain.shotBus); src.start(t);
      voices.push({ src, g, vol, t, end: t + b.duration / rate, group });
    };
    for (const t of times) {
      start(shots[order[k++ % order.length]], t + lead, (d.id === 'mg' ? 1 : A.shot) * (s.shotVolume ?? 1), s.shotRate[0] + random() * (s.shotRate[1] - s.shotRate[0]), 'shot', s.maxShotVoices);
    }
    const b = await oc.startRendering();
    return [0, 1].map(channel => b.getChannelData(channel).subarray(lead * sr));
  }
  const b64 = (L, R) => {
    const n = L.length, buf = new ArrayBuffer(44 + n * 4), v = new DataView(buf);
    const w = (o, str) => { for (let i = 0; i < str.length; i++) v.setUint8(o + i, str.charCodeAt(i)); };
    w(0, 'RIFF'); v.setUint32(4, 36 + n * 4, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 2, true);
    v.setUint32(24, sr, true); v.setUint32(28, sr * 4, true); v.setUint16(32, 4, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 4, true);
    for (let i = 0; i < n; i++) { v.setInt16(44 + i * 4, Math.max(-1, Math.min(1, L[i])) * 32767, true); v.setInt16(46 + i * 4, Math.max(-1, Math.min(1, R[i])) * 32767, true); }
    let bin = ''; const u8 = new Uint8Array(buf); for (let i = 0; i < u8.length; i += 0x8000) bin += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
    return btoa(bin);
  };
  const stats = (L, R) => { let pk = 0, overs = 0; for (const d2 of [L, R]) for (let i = 0; i < d2.length; i++) { const a = Math.abs(d2[i]); pk = Math.max(pk, a); if (a > 1) overs++; } return { peakDb: +(20 * Math.log10(pk)).toFixed(2), overs }; };
  const out = [];
  for (const d of DEFS) {
    const auto = d.fireMode === 'auto';
    const one = await render(d, [0], 1);
    // The longest energy discharge should be silent by 600 ms. Check
    // decoded output, including resampling and the compressor's release.
    if (one.some(c => c.subarray(sr * 0.6).some(v => Math.abs(v) > 0.0001)))
      throw new Error('Late gunshot energy for ' + d.id);
    const row = { id: d.id, rpm: d.rpm, single: { ...stats(...one), wav: b64(...one) } };
    if (auto) {
      const iv = 60 / d.rpm, n = Math.round(1 / iv), times = Array.from({ length: n }, (_, i) => i * iv);
      const [L, R] = await render(d, times, 1.75);
      // clarity: peak of the first 12 ms after each shot vs RMS of the 25 ms before the next one
      const dips = [];
      for (let i = 1; i < n; i++) {
        const a = Math.floor(times[i] * sr), p0 = Math.floor(a - 0.025 * sr);
        let q = 0; for (let j = p0; j < a; j++) q += L[j] * L[j] + R[j] * R[j];
        let pk = 0; for (let j = a; j < a + 0.012 * sr; j++) pk = Math.max(pk, Math.abs(L[j]), Math.abs(R[j]));
        dips.push(+(10 * Math.log10(q / (2 * (a - p0))) - 20 * Math.log10(pk)).toFixed(1));
      }
      row.burst = { shots: n, ...stats(L, R), dipDb: dips, wav: b64(L, R) };
    } else {
      const iv = Math.max(60 / d.rpm, d.fireMode === 'bolt' ? (d.boltCycle ?? 1) : 0.15);
      const [L, R] = await render(d, [0, 1, 2, 3, 4].map((i) => i * iv), iv * 4 + 0.75);
      row.five = { interval: +iv.toFixed(3), ...stats(L, R), wav: b64(L, R) };
    }
    out.push(row);
  }
  return out;
})()`);
// loudness of the single-shot renders (K-weighted RMS, max over 150 ms / 400 ms windows) in node
const { decode, filtChain } = await import('./audio_lib.mjs');
function mWin(ch, win) {
  const sr = 48000, k = ch.map((c) => filtChain(c, sr, [['highshelf', 1681, 0.7071, 4], ['highpass', 38, 0.5]]));
  const w = Math.round(win * sr), hop = Math.round(0.01 * sr); let best = -Infinity;
  for (let i = 0; i + w <= k[0].length; i += hop) { let q = 0; for (const c of k) for (let j = i; j < i + w; j++) q += c[j] * c[j]; best = Math.max(best, -0.691 + 10 * Math.log10(q / w + 1e-20)); }
  return best;
}
const PREV = resolve(arg('--out', join(ROOT, 'public/audio/weapons/_preview')));
mkdirSync(PREV, { recursive: true });
const toMp3 = (b64, name) => {
  const wavP = join(profile, `zf_${name}.wav`), p = join(PREV, `${name}.mp3`);
  writeFileSync(wavP, Buffer.from(b64, 'base64'));
  const mp3 = spawnSync('ffmpeg', ['-v', 'error', '-y', '-i', wavP, '-c:a', 'libmp3lame', '-b:a', '192k', p]);
  if (mp3.status !== 0) throw new Error(String(mp3.stderr));
  const ch = decode(wavP, { sr: 48000, ch: 2 });
  rmSync(wavP, { force: true });
  return { p: p.replace(ROOT + '/', ''), ch };
};
console.log('\nsingle shot through createChain() (runtime gains):');
for (const r of renders) {
  const { ch } = toMp3(r.single.wav, `${r.id}_single_chain`);
  console.log(`  ${r.id.padEnd(8)} peak ${String(r.single.peakDb).padStart(6)} dBFS  overs ${r.single.overs}  M150 ${mWin(ch, 0.15).toFixed(1)}  M400 ${mWin(ch, 0.4).toFixed(1)}`);
}
console.log('\nmulti-shot renders through createChain():');
for (const r of renders) {
  if (r.burst) {
    const o = toMp3(r.burst.wav, `${r.id}_burst1s_chain`);
    console.log(`  ${r.id.padEnd(8)} 1 s burst, ${r.burst.shots} shots @ ${r.rpm} rpm  peak ${r.burst.peakDb} dBFS  samples>1.0: ${r.burst.overs}  dip before next shot (re its peak): ${r.burst.dipDb.join(', ')} dB  -> ${o.p}`);
  } else {
    const o = toMp3(r.five.wav, `${r.id}_5shots_chain`);
    console.log(`  ${r.id.padEnd(8)} 5 shots @ ${r.five.interval}s  peak ${r.five.peakDb} dBFS  samples>1.0: ${r.five.overs}  -> ${o.p}`);
  }
}
await wait(500);
console.log('\naudio fetches seen by the page:', Object.keys(Object.fromEntries(audioReqs)).length, 'files,', [...audioReqs.values()].filter((s) => s !== 200 && s !== 304).length, 'non-200');
console.log('console errors/warnings:', consoleErrors.length ? '\n  ' + consoleErrors.join('\n  ') : 'none');
console.log('exceptions:', exceptions.length ? '\n  ' + exceptions.join('\n  ') : 'none');
ws.close();
cleanup();
try { rmSync(profile, { recursive: true, force: true }); } catch { /* */ }
const clipped = renders.some(r => r.single.overs || r.burst?.overs || r.five?.overs);
process.exit(exceptions.length || clipped || decodeReport.some(r => !r.ok || r.status !== 200) ? 1 : 0);

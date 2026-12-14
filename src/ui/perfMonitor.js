// Performance monitor (top-left). F2 cycles: full -> compact (fps only) -> off. Choice is remembered.
// Fed by the main loop: begin() / mark(name, ms) / end(). Reads renderer.info, which the main
// loop resets once per frame so the numbers cover every pass (shadows + scene + post).
//
//   createPerfMonitor(ctx) -> { begin(now), mark(name, ms), end(), snapshot(), setMode(m) }
import { Vector2 } from 'three';

const MODES = ['full', 'compact', 'off'];
const N = 180; // frame history for the graph / percentiles

export function createPerfMonitor(ctx) {
  const { renderer } = ctx;
  const css = document.createElement('style');
  css.textContent = `
  .perf{position:fixed;left:10px;top:10px;z-index:25;min-width:232px;padding:8px 10px 9px;font:10.5px/1.45 ui-monospace,Menlo,Consolas,monospace;color:#cfd6dc;background:rgba(6,8,10,.72);border:1px solid rgba(214,218,220,.14);border-radius:4px;pointer-events:none;font-variant-numeric:tabular-nums;white-space:nowrap}
  @media(max-height:780px){.perf[data-mode=full]{line-height:1.24}}
  .perf[data-mode=full]{max-height:calc(100vh - 130px);overflow:hidden}
  .perf[data-mode=off]{display:none}
  .perf[data-mode=compact] .perf__more{display:none}
  .perf__fps{font-size:22px;font-weight:600;line-height:1;color:#9fe870}
  .perf__fps.warn{color:#e0a23a}.perf__fps.bad{color:#d2463a}
  .perf__head{display:flex;align-items:baseline;gap:8px}
  .perf__head span{opacity:.7}
  .perf canvas{display:block;width:100%;height:34px;margin:6px 0 5px;background:rgba(214,218,220,.05)}
  .perf h4{margin:6px 0 2px;font:600 9px/1 ui-monospace,Menlo,monospace;letter-spacing:.2em;text-transform:uppercase;color:#7f8a91}
  .perf__row{display:flex;justify-content:space-between;gap:14px}
  .perf__row b{font-weight:500;color:#eef1f3}
  .perf__bar{height:3px;margin:1px 0 3px;background:rgba(214,218,220,.08)}
  .perf__bar i{display:block;height:100%;background:#5fd6e8}
  .perf__note{margin-top:5px;color:#e0a23a;white-space:normal;max-width:232px}
  .perf__hint{margin-top:4px;opacity:.4}
  body:has(.perf[data-mode=full]) .hud-debug{top:auto;bottom:105px}`;
  document.head.appendChild(css);

  const el = document.createElement('div'); el.className = 'perf';
  el.innerHTML = `<div class="perf__head"><div class="perf__fps">--</div><span>FPS</span><span class="perf__ms"></span></div>
  <div class="perf__more"><canvas width="232" height="34"></canvas><div class="perf__body"></div><div class="perf__hint">F2 cycles this panel · F4 records a session</div></div>`;
  document.body.appendChild(el);
  const fpsEl = el.querySelector('.perf__fps'), msEl = el.querySelector('.perf__ms'), body = el.querySelector('.perf__body');
  const cv = el.querySelector('canvas'), g = cv.getContext('2d');

  let mode = 'full';
  try { const m = localStorage.getItem('zf.perf'); if (MODES.includes(m)) mode = m; } catch {}
  const setMode = (m) => { mode = m; el.dataset.mode = m; try { localStorage.setItem('zf.perf', m); } catch {} };
  setMode(mode);
  document.addEventListener('keydown', (e) => { if (e.code === 'F2') { e.preventDefault(); setMode(MODES[(MODES.indexOf(mode) + 1) % MODES.length]); } });

  const frames = new Float32Array(N); let fi = 0, filled = 0;
  const late = new Uint8Array(N); // extra refresh slots beyond the target for that interval
  let idle = false, targetMs = 0, slotMs = 0;
  ctx.pacer?.onSwitch?.((e) => { recEvent('pacer:switch', `${e.from}>${e.to} ${e.reason}`); });
  let last = 0, t0 = 0, cpuFrame = 0, lastPaint = 0, hitches = 0;
  const marks = new Map();      // name -> ms this frame
  const avg = new Map();        // name -> smoothed ms
  let cpuAvg = 0, snap = {};

  // GPU time via timer queries (Chrome only exposes this on some systems). One query per frame, read back later.
  const gl = renderer.getContext();
  const tq = gl.getExtension?.('EXT_disjoint_timer_query_webgl2');
  const gpu = { supported: !!tq, avg: 0, active: null, pending: [] };
  function gpuBegin() {
    if (!tq || mode !== 'full' || gpu.active || gpu.pending.length > 4) return;
    gpu.active = gl.createQuery(); gl.beginQuery(tq.TIME_ELAPSED_EXT, gpu.active);
  }
  function gpuEnd() {
    if (!tq) return;
    if (gpu.active) { gl.endQuery(tq.TIME_ELAPSED_EXT); gpu.pending.push(gpu.active); gpu.active = null; }
    const q = gpu.pending[0];
    if (q && gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) {
      if (!gl.getParameter(tq.GPU_DISJOINT_EXT)) { const ms = gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6; gpu.avg += (ms - gpu.avg) * (gpu.avg ? 0.1 : 1); }
      gl.deleteQuery(q); gpu.pending.shift();
    }
  }

  function begin(now) {
    const pi = ctx.pacer.info();
    if (idle !== pi.idle) {
      // Never let throttled menu frames drag down in-game FPS or 1% lows.
      idle = pi.idle;
      fi = filled = last = lastPaint = 0;
    }
    if (last) {
      const d = now - last;
      frames[fi] = d;
      // A switch applies from here forward. Grade the completed interval
      // against its original deadline, to the nearest display refresh.
      late[fi] = Math.min(2, Math.max(0, Math.round((d - targetMs) / slotMs)));
      fi = (fi + 1) % N; filled = Math.min(N, filled + 1); if (!idle && d > 50 && d < 5000) hitches++;
    }
    slotMs = 1000 / pi.hz;
    targetMs = 1000 / pi.target;
    last = now; t0 = performance.now(); marks.clear();
    renderer.info.reset(); // autoReset is off (see main.js) so counts include every pass of the frame
    gpuBegin();
  }
  function mark(name, ms) { marks.set(name, (marks.get(name) || 0) + ms); }

  function end() {
    gpuEnd();
    cpuFrame = performance.now() - t0;
    if (filled) recFrame(frames[(fi - 1 + N) % N]);
    cpuAvg += (cpuFrame - cpuAvg) * 0.08;
    for (const [k, v] of marks) avg.set(k, (avg.get(k) ?? v) + (v - (avg.get(k) ?? v)) * 0.08);
    const now = performance.now();
    if (mode === 'off' || now - lastPaint < 500 || filled < 5) return;
    lastPaint = now;
    paint();
  }

  function stats() {
    const a = Array.from(frames.subarray(0, filled)).sort((x, y) => x - y);
    const mean = a.reduce((s, v) => s + v, 0) / a.length;
    const worst = a[a.length - 1];
    const p99 = a[Math.min(a.length - 1, Math.floor(a.length * 0.99))];
    const { hz, divisor: div, mode: pacing, target } = ctx.pacer.info();
    let on = 0, two = 0, more = 0;
    for (let i = 0; i < filled; i++) {
      if (late[i] === 0) on++;
      else if (late[i] === 1) two++;
      else more++;
    }
    const n = a.length;
    return { mean, worst, p99, fps: 1000 / mean, low: 1000 / p99, hz, iv: 1000 / target, div, pacing, target, idle, on: on / n, two: two / n, more: more / n };
  }

  function row(k, v) { return `<div class="perf__row"><span>${k}</span><b>${v}</b></div>`; }
  const fmt = (n) => (n >= 1e6 ? (n / 1e6).toFixed(2) + ' M' : n >= 1e4 ? Math.round(n / 1e3) + ' k' : String(Math.round(n)));

  function paint() {
    const s = stats(), info = renderer.info, r = info.render, m = info.memory;
    fpsEl.textContent = Math.round(s.fps);
    fpsEl.className = 'perf__fps' + (idle ? '' : s.fps < 30 ? ' bad' : s.fps < 50 ? ' warn' : '');
    msEl.textContent = idle ? 'Menu · capped' : `${s.mean.toFixed(1)} ms`;
    const size = renderer.getDrawingBufferSize(snapVec);
    const z = ctx.zombies, zs = z?.stats?.() ?? {};
    const heap = performance.memory ? (performance.memory.usedJSHeapSize / 1048576).toFixed(0) + ' MB' : 'n/a';
    // Where the time goes: our JS work vs the rest of the frame (GPU, browser, waiting for vsync)
    const other = Math.max(0, s.mean - cpuAvg);
    let verdict = '';
    if (!idle && s.fps < 55) verdict = cpuAvg > s.mean * 0.6 ? 'Limited by game code (CPU)' : 'Limited by graphics (GPU) or the browser';
    snap = { idle, target: s.target, pacing: s.pacing, divisor: s.div, hitches, hz: s.hz, onTime: s.on, twoRefresh: s.two, threePlus: s.more, gpuMs: gpu.supported ? gpu.avg : null, fps: s.fps, frameMs: s.mean, low1: s.low, worstMs: s.worst, cpuMs: cpuAvg, calls: r.calls, triangles: r.triangles,
      geometries: m.geometries, textures: m.textures, programs: info.programs?.length ?? 0, width: size.x, height: size.y,
      zombies: zs.alive ?? z?.list?.length ?? 0, systems: Object.fromEntries(avg) };
    if (mode !== 'full') return;
    let h = row('1% low / worst', `${Math.round(s.low)} fps / ${s.worst.toFixed(0)} ms`);
    h += '<h4>Pacing</h4>' + row('display (estimated)', `${s.hz} Hz`) + row('pacing / target', `${idle ? 'menu' : s.pacing} / ${Math.round(s.target)} fps`)
      + row('frames on time', `${Math.round(s.on * 100)} %`) + row('late by 1 slot', `${Math.round(s.two * 100)} %`) + row('late by 2 or more', `${Math.round(s.more * 100)} %`)
      + row('hitches (over 50 ms)', hitches);
    h += '<h4>Frame time</h4>' + row('GPU (rough estimate)', gpu.supported ? (gpu.avg ? `${gpu.avg.toFixed(1)} ms` : 'measuring') : 'not exposed by browser') + row('game code (CPU)', `${cpuAvg.toFixed(2)} ms`) + row(s.fps > 57 ? 'graphics + waiting for display' : 'graphics + browser', `${other.toFixed(2)} ms`);
    const sorted = [...avg].sort((a, b) => b[1] - a[1]);
    const top = Math.max(0.01, sorted[0]?.[1] ?? 1);
    for (const [k, v] of sorted.slice(0, 6)) h += row('&nbsp;&nbsp;' + k, v.toFixed(2)) + `<div class="perf__bar"><i style="width:${Math.min(100, (v / top) * 100)}%"></i></div>`;
    h += '<h4>Drawn this frame</h4>' + row('draw calls', fmt(r.calls)) + row('triangles', fmt(r.triangles)) + row('resolution', `${size.x}×${size.y} @${renderer.getPixelRatio().toFixed(2)}x`) + row('pixels per frame', `${(size.x * size.y / 1e6).toFixed(2)} MP`);
    h += '<h4>In memory</h4>' + row('textures', m.textures) + row('geometries', m.geometries) + row('shaders', snap.programs) + row('JS heap', heap);
    h += '<h4>Scene</h4>' + row('zombies alive / shown', `${snap.zombies} / ${zs.visible ?? '-'}`) + row('quality preset', ctx.world?.settings?.name ?? ctx.world?.settings?.quality ?? '-');
    if (verdict) h += `<div class="perf__note">${verdict}</div>`;
    body.innerHTML = h;
    // frame-time graph with guides at one and two target intervals
    const W = cv.width, H = cv.height, scale = H / Math.max(34, s.iv * 3.2);
    g.clearRect(0, 0, W, H);
    g.fillStyle = 'rgba(214,218,220,.18)'; g.fillRect(0, H - s.iv * scale, W, 1); g.fillRect(0, H - s.iv * 2 * scale, W, 1);
    const bw = W / N;
    for (let i = 0; i < filled; i++) {
      const v = frames[(fi - filled + i + N) % N];
      const k = late[(fi - filled + i + N) % N]; // green = on time, orange = one slot late, red = two or more
      g.fillStyle = k >= 2 ? '#d2463a' : k >= 1 ? '#e0a23a' : '#9fe870';
      const bh = Math.min(H, v * scale);
      g.fillRect((N - filled + i) * bw, H - bh, Math.max(1, bw - 0.3), bh);
    }
  }
  const snapVec = new Vector2();

  // ---- recorder: F4 starts / stops. Logs every rendered frame + gameplay events, then (dev server)
  // writes perf-logs/<time>.json in the project so a real play session can be analysed afterwards.
  const CAP = 26000; // ~3 min at 144 fps
  const rec = { on: false, n: 0, t0: 0, cols: null, events: [], names: [] };
  const recEl = document.createElement('div');
  recEl.style.cssText = 'position:fixed;left:10px;bottom:120px;z-index:26;padding:5px 9px;font:600 10.5px/1.3 ui-monospace,Menlo,monospace;letter-spacing:.12em;color:#fff;background:rgba(190,40,30,.85);border-radius:3px;display:none;pointer-events:none';
  document.body.appendChild(recEl);
  function recEvent(type, detail) { if (rec.on && rec.events.length < 20000) rec.events.push([+(performance.now() - rec.t0).toFixed(1), type, detail ?? '']); }
  function hookEvents() {
    if (rec.hooked) return; rec.hooked = true;
    try { // Chrome: where a long frame's time went (script vs style/layout vs waiting)
      new PerformanceObserver((list) => { for (const e of list.getEntries()) recEvent('longFrame', `${e.duration.toFixed(0)}ms block ${e.blockingDuration?.toFixed?.(0) ?? '?'} layout ${e.styleAndLayoutStart ? (e.startTime + e.duration - e.styleAndLayoutStart).toFixed(0) : '?'}`); })
        .observe({ type: 'long-animation-frame', buffered: false });
    } catch {}
    const W = ctx.weapons, Z = ctx.zombies, G = ctx.game;
    W?.on?.('fire', (e) => recEvent('fire', e?.weapon ?? W.current?.id));
    W?.on?.('hit', (e) => recEvent('hit', e?.type === 'zombie' ? (e.killed ? 'kill' : e.part) : 'world'));
    W?.on?.('reload', (e) => recEvent('reload', e?.phase));
    W?.on?.('switch', (e) => recEvent('switch', e?.to));
    for (const t of ['spawn', 'death', 'knockdown', 'getup', 'scream', 'bossSpawn', 'bossCharge', 'bossSlam']) Z?.on?.(t, () => recEvent('z:' + t));
    for (const t of ['wave', 'phase', 'blackout', 'mount', 'dismount']) G?.on?.(t, (e) => recEvent('g:' + t, e?.number ?? e?.phase ?? ''));
  }
  function recStart() {
    hookEvents();
    rec.names = ['t', 'frame', 'cpu', ...avg.keys(), 'calls', 'tris', 'programs', 'textures', 'zombieCount', 'zombiesVisible', 'divisor', 'pacerHz', 'rawRaf', 'heapMB'];
    rec.cols = rec.names.map(() => new Float32Array(CAP)); rec.n = 0; rec.events = []; rec.t0 = performance.now(); rec.on = true;
    recEl.style.display = 'block'; recEl.textContent = '● REC  (F4 to stop)';
  }
  function recFrame(dtMs) {
    if (!rec.on) return;
    const i = rec.n; if (i >= CAP) return recStop();
    const c = rec.cols, r = renderer.info.render; let k = 0;
    c[k++][i] = performance.now() - rec.t0; c[k++][i] = dtMs; c[k++][i] = cpuFrame;
    for (; k < rec.names.length - 10; k++) c[k][i] = marks.get(rec.names[k]) ?? 0;
    c[k++][i] = r.calls; c[k++][i] = r.triangles; c[k++][i] = renderer.info.programs?.length ?? 0; c[k++][i] = renderer.info.memory.textures;
    c[k++][i] = ctx.zombies?.list?.length ?? 0; c[k++][i] = ctx.zombies?.stats?.().visible ?? 0; c[k++][i] = ctx.pacer?.divisor ?? 1;
    c[k++][i] = ctx.pacer?.hz ?? 0; c[k++][i] = ctx.pacer?.rawDelta ?? 0; c[k++][i] = performance.memory ? performance.memory.usedJSHeapSize / 1048576 : 0;
    rec.n++;
    if ((i & 63) === 0) recEl.textContent = `● REC ${((performance.now() - rec.t0) / 1000).toFixed(0)} s  (F4 to stop)`;
  }
  async function recStop() {
    if (!rec.on) return; rec.on = false;
    const n = rec.n, pi = ctx.pacer?.info?.() ?? {};
    const size = renderer.getDrawingBufferSize(snapVec);
    const payload = {
      when: new Date().toISOString(), seconds: +((performance.now() - rec.t0) / 1000).toFixed(1), frames: n,
      display: { hz: pi.hz, pacing: pi.mode, width: size.x, height: size.y, pixelRatio: renderer.getPixelRatio() },
      screen: { w: screen.width, h: screen.height }, visibility: document.visibilityState, gpu: (() => { try { const gl = renderer.getContext(), x = gl.getExtension('WEBGL_debug_renderer_info'); return x ? gl.getParameter(x.UNMASKED_RENDERER_WEBGL) : null; } catch { return null; } })(),
      quality: ctx.world?.settings?.name ?? null, tuning: ctx.tuning?.values ?? null, userAgent: navigator.userAgent,
      columns: rec.names, data: rec.cols.map((c) => Array.from(c.subarray(0, n), (v) => +v.toFixed(2))), events: rec.events,
    };
    recEl.textContent = 'Saving…';
    let msg = 'Recording kept in memory only (window.game.perf.lastRecording)';
    try {
      const r = await fetch('/__perflog', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
      if (r.ok) msg = 'Saved ' + (await r.text());
    } catch {}
    api.lastRecording = payload;
    recEl.textContent = msg; setTimeout(() => { if (!rec.on) recEl.style.display = 'none'; }, 5000);
  }
  document.addEventListener('keydown', (e) => { if (e.code === 'F4') { e.preventDefault(); rec.on ? recStop() : recStart(); } });

  const api = { begin, mark, end, setMode, snapshot: () => snap, stats, recStart, recStop, get recording() { return rec.on; }, lastRecording: null };
  return api;
}

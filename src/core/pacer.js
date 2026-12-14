// Frame pacer. A browser page cannot turn VSync off: requestAnimationFrame always fires on the
// display's refresh. On a fast display (100 Hz+), when a frame needs more than one refresh, Chrome's
// two-frame queue makes frames alternate short/long (7 ms / 21 ms at 144 Hz), which looks worse than
// a steady lower rate. The pacer can render on every Nth refresh instead so frame times are even.
//
//   mode 'auto'  every refresh; drops to every 2nd only when misses persist; climbs back when clean
//        'fast'  every refresh, lower scene resolution and staggered world shadows
//        'full'  every refresh (the browser's default)      'half' / 'third'  every 2nd / 3rd refresh
//
//   createPacer() -> { shouldRender(now) -> bool, mode, setMode(m), divisor, hz, rawDelta, probing, info(), onSwitch }
const KEY = 'zf.pacing';
export const PACER_MODES = ['auto', 'fast', 'full', 'half', 'third'];
const RATES = [240, 165, 144, 120, 100, 90, 75, 60, 50, 30];

export function createPacer() {
  let mode = 'auto';
  try { const m = localStorage.getItem(KEY); if (PACER_MODES.includes(m)) mode = m; } catch {}

  // ---- display refresh estimate: rolling MEDIAN of callback gaps (a single jittered short gap must
  // not be mistaken for a faster display), snapped to a common rate with hysteresis.
  const R = 60, ring = new Float32Array(R), sorted = new Float32Array(R);
  let ri = 0, rn = 0, last = 0, rawDelta = 0, median = 1000 / 60, hz = 60, iv = 1000 / 60, cand = 60, candN = 0;
  function refresh(d) {
    rawDelta = d;
    if (!(d >= 3 && d <= 25)) return;
    if (rn >= 20 && d > median * 1.4) return;          // a dropped refresh: not evidence about the display
    ring[ri] = d; ri = (ri + 1) % R; rn = Math.min(R, rn + 1);
    if (ri % 6) return;                                 // re-estimate a few times a second
    sorted.set(ring.subarray(0, rn)); const s = sorted.subarray(0, rn); s.sort();
    median = s[rn >> 1];
    let best = RATES[0]; for (const r of RATES) if (Math.abs(1000 / r - median) < Math.abs(1000 / best - median)) best = r;
    if (best === hz) { candN = 0; return; }
    if (best === cand) candN++; else { cand = best; candN = 1; }
    if (candN >= 5 || rn < R) { hz = best; iv = 1000 / hz; candN = 0; }  // ~30 callbacks of agreement (instant while warming up)
  }

  // ---- divisor + auto policy
  const retryMs = 5000;
  let divisor = mode === 'half' ? 2 : mode === 'third' ? 3 : 1;
  let lastRender = null, idle = false;
  let win = 0, missed = 0, badWindows = 0, probing = false, probeAt = 0, cooldown = retryMs;
  const listeners = [];
  function resetPolicy() {
    win = missed = badWindows = 0;
    probing = false;
    cooldown = retryMs;
    lastRender = null;
  }
  function setDivisor(d, reason, now) {
    if (d === divisor) return;
    const from = divisor; divisor = d; win = missed = 0;
    for (const fn of listeners) fn({ from, to: d, reason, t: now });
  }
  function autoStep(now) {
    if (lastRender === null) return;
    const d = now - lastRender;
    if (!(d > 0 && d < 250)) return;
    if (hz < 100) { if (divisor !== 1) setDivisor(1, 'slow display', now); return; }
    win++; if (d >= iv * (divisor + 0.5)) missed++;
    if (divisor === 1) {
      const frac = missed / win;
      // A short burst shouldn't halve the frame rate. Require two consecutive
      // bad windows, with a quicker verdict when probing after a slowdown.
      if (win < (probing ? 60 : 90)) return;
      win = missed = 0;
      if (probing) {                                    // verdict on a probe back to full rate
        probing = false;
        if (frac > 0.1) { cooldown = Math.min(60000, cooldown * 2); probeAt = now + cooldown; return setDivisor(2, 'probe failed', now); }
        cooldown = retryMs; badWindows = 0; return;
      }
      badWindows = frac > 0.2 ? badWindows + 1 : 0;
      if (badWindows >= 2) { badWindows = 0; probeAt = now + cooldown; setDivisor(2, 'sustained misses', now); }
    } else {
      if (win < 60) return;
      const frac = missed / win; win = missed = 0;
      if (now > probeAt && frac < 0.02) { probing = true; setDivisor(1, 'probe', now); }
    }
  }

  return {
    get mode() { return mode; },
    get renderScale() { return mode === 'fast' ? 0.8 : 1; },
    get divisor() { return divisor; },
    get hz() { return hz; },
    get rawDelta() { return rawDelta; },
    get probing() { return probing; },
    onSwitch(fn) { listeners.push(fn); },
    setMode(m) {
      if (!PACER_MODES.includes(m)) return;
      mode = m; resetPolicy();
      setDivisor(m === 'half' ? 2 : m === 'third' ? 3 : 1, 'setting', performance.now());
      try { localStorage.setItem(KEY, m); } catch {}
    },
    /** Keep sampling the display behind the pause overlay without loading the GPU at full rate. */
    shouldRender(now, paused = false) {
      if (idle !== paused || (last && now - last >= 250)) {
        idle = paused;
        resetPolicy();
        if (mode === 'auto') setDivisor(1, 'resume', now);
      }
      if (last) refresh(now - last);
      last = now;
      // Count elapsed refresh intervals, not callbacks. After Chrome misses a
      // callback at half rate, the next callback is already due for a draw.
      const interval = ((idle ? Math.ceil(hz / 24) : divisor) - 0.5) * iv;
      if ((idle || divisor > 1) && lastRender !== null && now - lastRender < interval) return false;
      if (!idle && mode === 'auto') autoStep(now);
      lastRender = now;
      return true;
    },
    info() { return { mode, divisor, hz, target: hz / (idle ? Math.ceil(hz / 24) : divisor), probing, idle }; },
  };
}

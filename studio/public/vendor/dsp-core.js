// dsp-core.js — pure DSP shared by the realtime worklets, the offline export, and the Node tests.
// Chain order: multiband compressor → punch (transient shaper) → saturation/exciter → stereo → limiter.

export const dbToLin = (d) => Math.pow(10, d / 20);
export const linToDb = (x) => 20 * Math.log10(x > 1e-10 ? x : 1e-10);

const BUTTER_Q = Math.SQRT1_2;
const LIM_LOOKAHEAD_S = 0.005;
const OS_LATENCY = 31; // samples, from the 2x oversampling half-band filters
const TP_DELAY = 5;

/** Constant latency of MasterChain in samples (independent of which modules are on). */
export function chainLatency(fs) {
  return OS_LATENCY + Math.round(LIM_LOOKAHEAD_S * fs) + TP_DELAY;
}

function besselI0(x) {
  let s = 1, t = 1;
  const q = (x * x) / 4;
  for (let k = 1; k < 50; k++) {
    t *= q / (k * k);
    s += t;
    if (t < 1e-13 * s) break;
  }
  return s;
}
function kaiser(i, N, beta) {
  const r = (2 * i) / (N - 1) - 1;
  return besselI0(beta * Math.sqrt(Math.max(0, 1 - r * r))) / besselI0(beta);
}
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

// ───────────────────────────────────────────── Biquad (transposed direct form II)
export class Biquad {
  constructor() {
    this.b0 = 1; this.b1 = 0; this.b2 = 0; this.a1 = 0; this.a2 = 0;
    this.z1 = 0; this.z2 = 0;
  }
  run(x) {
    const y = this.b0 * x + this.z1;
    this.z1 = this.b1 * x - this.a1 * y + this.z2;
    this.z2 = this.b2 * x - this.a2 * y;
    return y;
  }
  _set(b0, b1, b2, a0, a1, a2) {
    this.b0 = b0 / a0; this.b1 = b1 / a0; this.b2 = b2 / a0;
    this.a1 = a1 / a0; this.a2 = a2 / a0;
  }
  _pre(fs, f, q) {
    const w = (2 * Math.PI * clamp(f, 5, fs * 0.49)) / fs;
    return [Math.cos(w), Math.sin(w) / (2 * q)];
  }
  lp(fs, f, q = BUTTER_Q) {
    const [c, a] = this._pre(fs, f, q);
    this._set((1 - c) / 2, 1 - c, (1 - c) / 2, 1 + a, -2 * c, 1 - a);
    return this;
  }
  hp(fs, f, q = BUTTER_Q) {
    const [c, a] = this._pre(fs, f, q);
    this._set((1 + c) / 2, -(1 + c), (1 + c) / 2, 1 + a, -2 * c, 1 - a);
    return this;
  }
  ap(fs, f, q = BUTTER_Q) {
    const [c, a] = this._pre(fs, f, q);
    this._set(1 - a, -2 * c, 1 + a, 1 + a, -2 * c, 1 - a);
    return this;
  }
  flush() {
    if (Math.abs(this.z1) < 1e-25) this.z1 = 0;
    if (Math.abs(this.z2) < 1e-25) this.z2 = 0;
  }
  reset() { this.z1 = 0; this.z2 = 0; }
}

// ───────────────────────────────────────────── 4-band Linkwitz-Riley crossover (one channel)
// Tree split with allpass compensation so the four bands sum back to an allpass (flat magnitude).
class Crossover4 {
  constructor() {
    this.q = [];
    const b = () => { const x = new Biquad(); this.q.push(x); return x; };
    this.lp2a = b(); this.lp2b = b(); this.hp2a = b(); this.hp2b = b();
    this.ap3 = b(); this.ap1 = b();
    this.lp1a = b(); this.lp1b = b(); this.hp1a = b(); this.hp1b = b();
    this.lp3a = b(); this.lp3b = b(); this.hp3a = b(); this.hp3b = b();
    this.o0 = 0; this.o1 = 0; this.o2 = 0; this.o3 = 0;
  }
  set(fs, f1, f2, f3) {
    this.lp2a.lp(fs, f2); this.lp2b.lp(fs, f2); this.hp2a.hp(fs, f2); this.hp2b.hp(fs, f2);
    this.ap3.ap(fs, f3); this.ap1.ap(fs, f1);
    this.lp1a.lp(fs, f1); this.lp1b.lp(fs, f1); this.hp1a.hp(fs, f1); this.hp1b.hp(fs, f1);
    this.lp3a.lp(fs, f3); this.lp3b.lp(fs, f3); this.hp3a.hp(fs, f3); this.hp3b.hp(fs, f3);
  }
  split(x) {
    const lo = this.ap3.run(this.lp2b.run(this.lp2a.run(x)));
    const hi = this.ap1.run(this.hp2b.run(this.hp2a.run(x)));
    this.o0 = this.lp1b.run(this.lp1a.run(lo));
    this.o1 = this.hp1b.run(this.hp1a.run(lo));
    this.o2 = this.lp3b.run(this.lp3a.run(hi));
    this.o3 = this.hp3b.run(this.hp3a.run(hi));
  }
  flush() { for (const b of this.q) b.flush(); }
}

class CompBand {
  constructor() {
    this.gr = 0; this.maxGr = 0;
    this.thr = 0; this.thrLin = 1; this.slope = 0; this.aA = 0; this.aR = 0; this.mk = 1;
    this.on = true; this.solo = false;
  }
  set(fs, p) {
    this.thr = p.thr;
    this.thrLin = dbToLin(p.thr - 3);
    this.slope = 1 - 1 / Math.max(1, p.ratio);
    this.aA = Math.exp(-1 / (fs * Math.max(0.0001, p.att / 1000)));
    this.aR = Math.exp(-1 / (fs * Math.max(0.001, p.rel / 1000)));
    this.mk = dbToLin(p.makeup || 0);
    this.on = p.on !== false;
    this.solo = !!p.solo;
  }
  gain(peak) {
    if (!this.on) return 1;
    let red = 0;
    if (peak > this.thrLin) {
      const over = 20 * Math.log10(peak) - this.thr;
      if (over > 3) red = this.slope * over;
      else { const t = over + 3; red = (this.slope * t * t) / 12; } // 6 dB soft knee
    }
    const c = red > this.gr ? this.aA : this.aR;
    this.gr = c * this.gr + (1 - c) * red;
    if (this.gr > this.maxGr) this.maxGr = this.gr;
    return this.gr < 1e-4 ? this.mk : Math.pow(10, -this.gr / 20) * this.mk;
  }
}

export class MultibandComp {
  constructor(fs) {
    this.fs = fs; this.on = false;
    this.xl = new Crossover4(); this.xr = new Crossover4();
    this.bands = [new CompBand(), new CompBand(), new CompBand(), new CompBand()];
    this.anySolo = false;
  }
  set(p) {
    this.on = !!p.on;
    let [f1, f2, f3] = p.xovers;
    f1 = clamp(f1, 30, 8000); f2 = clamp(f2, f1 * 1.5, 12000); f3 = clamp(f3, f2 * 1.5, 18000);
    this.xl.set(this.fs, f1, f2, f3); this.xr.set(this.fs, f1, f2, f3);
    this.anySolo = false;
    for (let i = 0; i < 4; i++) {
      this.bands[i].set(this.fs, p.bands[i]);
      if (this.bands[i].solo) this.anySolo = true;
    }
  }
  process(L, R, n) {
    if (!this.on) return;
    const xl = this.xl, xr = this.xr, [b0, b1, b2, b3] = this.bands;
    const s = this.anySolo;
    const m0 = s && !b0.solo ? 0 : 1, m1 = s && !b1.solo ? 0 : 1, m2 = s && !b2.solo ? 0 : 1, m3 = s && !b3.solo ? 0 : 1;
    for (let i = 0; i < n; i++) {
      xl.split(L[i]); xr.split(R[i]);
      const g0 = m0 * b0.gain(Math.max(Math.abs(xl.o0), Math.abs(xr.o0)));
      const g1 = m1 * b1.gain(Math.max(Math.abs(xl.o1), Math.abs(xr.o1)));
      const g2 = m2 * b2.gain(Math.max(Math.abs(xl.o2), Math.abs(xr.o2)));
      const g3 = m3 * b3.gain(Math.max(Math.abs(xl.o3), Math.abs(xr.o3)));
      L[i] = xl.o0 * g0 + xl.o1 * g1 + xl.o2 * g2 + xl.o3 * g3;
      R[i] = xr.o0 * g0 + xr.o1 * g1 + xr.o2 * g2 + xr.o3 * g3;
    }
    xl.flush(); xr.flush();
  }
}

// ───────────────────────────────────────────── Punch: transient shaper (level independent)
export class Punch {
  constructor(fs) {
    const c = (ms) => Math.exp(-1 / (fs * ms / 1000));
    this.cA1 = c(1); this.cA2 = c(25); this.cR = c(120);
    this.cA3 = c(5); this.cR3 = c(600); this.cR4 = c(80);
    this.cS = c(1); this.cAvg = c(700);
    this.dA = 0; this.dS = 0;
    this.e1 = this.e2 = this.e3 = this.e4 = 1e-9;
    this.gs = 0; this.on = false; this.aAmt = 0; this.sAmt = 0;
  }
  set(p) {
    this.aAmt = (p.attack || 0) / 100;
    this.sAmt = ((p.sustain || 0) / 100) * 0.5;
    this.on = !!p.on && (this.aAmt !== 0 || this.sAmt !== 0);
  }
  process(L, R, n) {
    if (!this.on) return;
    let { e1, e2, e3, e4, gs, dA, dS } = this;
    const { cA1, cA2, cR, cA3, cR3, cR4, cS, cAvg, aAmt, sAmt } = this;
    for (let i = 0; i < n; i++) {
      const x = Math.max(Math.abs(L[i]), Math.abs(R[i])) + 1e-9;
      e1 = x + (e1 - x) * (x > e1 ? cA1 : cR);
      e2 = x + (e2 - x) * (x > e2 ? cA2 : cR);
      e3 = x + (e3 - x) * (x > e3 ? cA3 : cR3);
      e4 = x + (e4 - x) * (x > e4 ? cA3 : cR4);
      let g = 0;
      // Each detector is referenced to its own slow average, so the gain is ~zero-mean:
      // transients go up (or down) relative to the body without changing overall loudness.
      if (aAmt !== 0) { const d = 20 * Math.log10(e1 / e2); dA = d + (dA - d) * cAvg; g += clamp((d - dA) * aAmt, -9, 9); }
      if (sAmt !== 0) { const d = 20 * Math.log10(e3 / e4); dS = d + (dS - d) * cAvg; g += clamp((d - dS) * sAmt, -6, 6); }
      gs = g + (gs - g) * cS;
      const k = Math.pow(10, gs / 20);
      L[i] *= k; R[i] *= k;
    }
    this.e1 = e1; this.e2 = e2; this.e3 = e3; this.e4 = e4; this.gs = gs; this.dA = dA; this.dS = dS;
  }
}

// ───────────────────────────────────────────── Saturation + exciter, 2x oversampled
const HB_TAPS = 32; // non-zero even taps of a 63-tap half-band FIR
const HB = (() => {
  const h = new Float64Array(HB_TAPS);
  let sum = 0;
  for (let i = 0; i < HB_TAPS; i++) {
    const n = 2 * i, t = (n - 31) / 2;
    h[i] = 0.5 * (Math.sin(Math.PI * t) / (Math.PI * t)) * kaiser(n, 63, 8);
    sum += h[i];
  }
  for (let i = 0; i < HB_TAPS; i++) h[i] *= 0.5 / sum;
  return h;
})();

class SatChannel {
  constructor() {
    this.x = new Float64Array(32); this.ve = new Float64Array(32); this.vo = new Float64Array(32);
    this.pos = 0;
    this.pre1 = new Biquad(); this.pre2 = new Biquad(); this.post1 = new Biquad(); this.post2 = new Biquad();
    this.dcx = 0; this.dcy = 0;
  }
}

export class Saturator {
  constructor(fs) {
    this.fs = fs; this.on = false;
    this.ch = [new SatChannel(), new SatChannel()];
    this.g = 1; this.mix = 0; this.tube = false; this.ex = 0; this.exOn = false;
    this.dcR = 1 - (2 * Math.PI * 5) / fs;
  }
  set(p) {
    this.on = !!p.on;
    this.g = dbToLin(clamp(p.drive || 0, 0, 30));
    this.mix = clamp((p.mix ?? 100) / 100, 0, 1);
    this.tube = p.type === 'tube';
    this.ex = clamp((p.exciter || 0) / 100, 0, 1) * 0.25;
    this.exOn = this.ex > 0;
    const f = clamp(p.exFreq || 4000, 500, 16000), fs2 = this.fs * 2;
    for (const c of this.ch) { c.pre1.hp(fs2, f); c.pre2.hp(fs2, f); c.post1.hp(fs2, f); c.post2.hp(fs2, f); }
  }
  _shape(c, v) {
    let out = v;
    if (this.mix > 0 && this.g > 1.0001) {
      const u = v * this.g;
      const s = this.tube && u < 0 ? Math.tanh(0.7 * u) / 0.7 : Math.tanh(u);
      out = v + this.mix * (s / this.g - v);
    }
    if (this.exOn) {
      // Bounded waveshaper on the high band only: t² adds 2nd harmonic, t³ adds 3rd.
      const t = Math.tanh(c.pre2.run(c.pre1.run(v)) * 16);
      out += c.post2.run(c.post1.run(0.6 * t * t - 0.2 * t * t * t)) * this.ex;
    }
    return out;
  }
  _run(c, buf, n) {
    const { x, ve, vo } = c;
    let pos = c.pos;
    if (!this.on) { // pure delay so latency stays constant
      for (let i = 0; i < n; i++) {
        x[pos] = buf[i];
        pos = (pos + 1) & 31;
        buf[i] = x[pos]; // x[j-31]
      }
      c.pos = pos;
      return;
    }
    const dcR = this.dcR, tube = this.tube;
    for (let i = 0; i < n; i++) {
      x[pos] = buf[i];
      let acc = 0;
      for (let k = 0; k < HB_TAPS; k++) acc += HB[k] * x[(pos - k) & 31];
      ve[pos] = this._shape(c, 2 * acc);
      vo[pos] = this._shape(c, x[(pos - 15) & 31]);
      let z = 0.5 * vo[(pos - 16) & 31];
      for (let k = 0; k < HB_TAPS; k++) z += HB[k] * ve[(pos - k) & 31];
      if (tube) { // DC blocker: the tube curve is asymmetric
        const y = z - c.dcx + dcR * c.dcy;
        c.dcx = z; c.dcy = y;
        buf[i] = y;
      } else buf[i] = z;
      pos = (pos + 1) & 31;
    }
    c.pos = pos;
    c.pre1.flush(); c.pre2.flush(); c.post1.flush(); c.post2.flush();
    if (Math.abs(c.dcy) < 1e-25) c.dcy = 0;
  }
  process(L, R, n) { this._run(this.ch[0], L, n); this._run(this.ch[1], R, n); }
}

// ───────────────────────────────────────────── Stereo: width + mono bass
export class StereoTool {
  constructor(fs) {
    this.fs = fs; this.on = false; this.w = 1; this.wT = 1; this.mono = false;
    this.hpA = new Biquad(); this.hpB = new Biquad();
  }
  set(p) {
    this.on = !!p.on;
    this.wT = clamp((p.width ?? 100) / 100, 0, 3);
    this.mono = (p.monoBelow || 0) >= 20;
    if (this.mono) { this.hpA.hp(this.fs, p.monoBelow); this.hpB.hp(this.fs, p.monoBelow); }
    if (!this.on) this.w = 1;
  }
  process(L, R, n) {
    if (!this.on) return;
    let w = this.w;
    const wT = this.wT, mono = this.mono;
    for (let i = 0; i < n; i++) {
      const m = (L[i] + R[i]) * 0.5;
      let s = (L[i] - R[i]) * 0.5;
      if (mono) s = this.hpB.run(this.hpA.run(s));
      w += (wT - w) * 0.002;
      s *= w;
      L[i] = m + s; R[i] = m - s;
    }
    this.w = w;
    this.hpA.flush(); this.hpB.flush();
  }
}

// ───────────────────────────────────────────── True-peak estimator (4x polyphase, 48 taps as in BS.1770)
const TP_FIR = (() => {
  const h = new Float64Array(48);
  for (let i = 0; i < 48; i++) {
    const t = (i - 23.5) / 4;
    h[i] = (Math.sin(Math.PI * t) / (Math.PI * t)) * kaiser(i, 48, 8);
  }
  for (let ph = 0; ph < 4; ph++) {
    let s = 0;
    for (let k = 0; k < 12; k++) s += h[4 * k + ph];
    for (let k = 0; k < 12; k++) h[4 * k + ph] /= s;
  }
  return h;
})();

export class TruePeakDetector {
  constructor() { this.h = new Float64Array(16); this.pos = 0; }
  /** Push one sample; returns the peak magnitude of the inter-sample interval [n-6, n-5]. */
  push(x) {
    const h = this.h, pos = this.pos;
    h[pos] = x;
    let p = Math.max(Math.abs(h[(pos - 5) & 15]), Math.abs(h[(pos - 6) & 15]));
    for (let ph = 0; ph < 4; ph++) {
      let acc = 0;
      for (let k = 0; k < 12; k++) acc += TP_FIR[4 * k + ph] * h[(pos - k) & 15];
      if (acc < 0) acc = -acc;
      if (acc > p) p = acc;
    }
    this.pos = (pos + 1) & 15;
    return p;
  }
}

class SlidingMin {
  constructor(win) {
    let cap = 1; while (cap < win + 2) cap <<= 1;
    this.mask = cap - 1; this.win = win;
    this.val = new Float64Array(cap); this.idx = new Float64Array(cap);
    this.head = 0; this.tail = 0; this.n = 0;
  }
  push(v) {
    const m = this.mask;
    while (this.tail !== this.head && this.val[(this.tail - 1) & m] >= v) this.tail = (this.tail - 1) & m;
    this.val[this.tail] = v; this.idx[this.tail] = this.n; this.tail = (this.tail + 1) & m;
    if (this.idx[this.head] <= this.n - this.win) this.head = (this.head + 1) & m;
    this.n++;
    return this.val[this.head];
  }
}

// ───────────────────────────────────────────── Look-ahead true-peak limiter
export class Limiter {
  constructor(fs) {
    this.fs = fs;
    this.L = Math.round(LIM_LOOKAHEAD_S * fs);
    this.delay = this.L + TP_DELAY;
    let cap = 1; while (cap < this.delay + 1) cap <<= 1;
    this.mask = cap - 1;
    this.dl = new Float64Array(cap); this.dr = new Float64Array(cap); this.wp = 0;
    this.on = false; this.g = 1; this.gT = 1; this.ceil = 1; this.rel = 0;
    this.maxGr = 0;
    this._resetDetector();
  }
  _resetDetector() {
    this.tpl = new TruePeakDetector(); this.tpr = new TruePeakDetector();
    this.smin = new SlidingMin(this.L + 1);
    this.box = new Float64Array(this.L).fill(1); this.bp = 0; this.sum = this.L;
    this.env = 1;
  }
  set(p) {
    const on = !!p.on;
    if (on && !this.on) this._resetDetector();
    this.on = on;
    this.gT = on ? dbToLin(p.gain || 0) : 1;
    this.ceil = dbToLin(Math.min(0, p.ceiling ?? -1));
    this.rel = Math.exp(-1 / (this.fs * Math.max(0.005, (p.release || 100) / 1000)));
  }
  process(L, R, n) {
    const { dl, dr, mask, delay, ceil, rel, box } = this;
    const Ln = this.L, on = this.on, gT = this.gT;
    let { wp, g, env, bp, sum } = this, minG = 1;
    for (let i = 0; i < n; i++) {
      g += (gT - g) * 0.002;
      const l = L[i] * g, r = R[i] * g;
      dl[wp] = l; dr[wp] = r;
      const rp = (wp - delay) & mask;
      wp = (wp + 1) & mask;
      if (on) {
        const p = Math.max(this.tpl.push(l), this.tpr.push(r));
        const req = p > ceil ? ceil / p : 1;
        env = req < env ? req : req + (env - req) * rel;
        const m = this.smin.push(env);
        sum += m - box[bp]; box[bp] = m; bp = bp + 1 === Ln ? 0 : bp + 1;
        let go = sum / Ln;
        if (go > 1) go = 1;
        if (go < minG) minG = go;
        L[i] = dl[rp] * go; R[i] = dr[rp] * go;
      } else {
        L[i] = dl[rp]; R[i] = dr[rp];
      }
    }
    this.wp = wp; this.g = g; this.env = env; this.bp = bp; this.sum = sum;
    const gr = -20 * Math.log10(minG);
    if (gr > this.maxGr) this.maxGr = gr;
  }
}

// ───────────────────────────────────────────── The whole post-EQ mastering chain
export class MasterChain {
  constructor(fs) {
    this.fs = fs;
    this.comp = new MultibandComp(fs);
    this.punch = new Punch(fs);
    this.sat = new Saturator(fs);
    this.stereo = new StereoTool(fs);
    this.lim = new Limiter(fs);
    this.latency = chainLatency(fs);
  }
  setParams(p) {
    this.comp.set(p.comp); this.punch.set(p.punch); this.sat.set(p.sat);
    this.stereo.set(p.stereo); this.lim.set(p.limiter);
  }
  process(L, R, n) {
    this.comp.process(L, R, n);
    this.punch.process(L, R, n);
    this.sat.process(L, R, n);
    this.stereo.process(L, R, n);
    this.lim.process(L, R, n);
  }
  readMeters() {
    const comp = this.comp.bands.map((b) => { const v = b.maxGr; b.maxGr = b.gr; return v; });
    const lim = this.lim.maxGr; this.lim.maxGr = 0;
    return { comp, lim };
  }
}

// ───────────────────────────────────────────── Loudness meter (ITU-R BS.1770 / EBU R128)
function kWeight(fs) {
  const sh = new Biquad(), hp = new Biquad();
  { // high shelf
    const f0 = 1681.974450955533, G = 3.999843853973347, Q = 0.7071752369554196;
    const K = Math.tan((Math.PI * f0) / fs), Vh = Math.pow(10, G / 20), Vb = Math.pow(Vh, 0.4996667741545416);
    const a0 = 1 + K / Q + K * K;
    sh._set(Vh + (Vb * K) / Q + K * K, 2 * (K * K - Vh), Vh - (Vb * K) / Q + K * K, a0, 2 * (K * K - 1), 1 - K / Q + K * K);
  }
  { // high pass
    const f0 = 38.13547087602444, Q = 0.5003270373238773;
    const K = Math.tan((Math.PI * f0) / fs);
    const a0 = 1 + K / Q + K * K;
    hp._set(a0, -2 * a0, a0, a0, 2 * (K * K - 1), 1 - K / Q + K * K);
  }
  return [sh, hp];
}
const lufs = (e) => (e > 1e-12 ? -0.691 + 10 * Math.log10(e) : -Infinity);

export class LoudnessMeter {
  constructor(fs, { truePeak = true } = {}) {
    this.fs = fs; this.blockLen = Math.round(fs * 0.1); this.useTP = truePeak;
    this.reset();
  }
  reset() {
    this.kl = kWeight(this.fs); this.kr = kWeight(this.fs);
    this.acc = 0; this.cnt = 0;
    this.cum = [0]; // cumulative sum of 100 ms block energies
    this.tpl = new TruePeakDetector(); this.tpr = new TruePeakDetector();
    this.tp = 0; this.peak = 0;
    this.slr = 0; this.sll = 0; this.srr = 0; this.corr = 1;
  }
  process(L, R, n) {
    const [s1, h1] = this.kl, [s2, h2] = this.kr;
    let { acc, cnt, tp, peak, slr, sll, srr } = this;
    for (let i = 0; i < n; i++) {
      const l = L[i], r = R[i];
      const yl = h1.run(s1.run(l)), yr = h2.run(s2.run(r));
      acc += yl * yl + yr * yr;
      slr += l * r; sll += l * l; srr += r * r;
      const al = l < 0 ? -l : l, ar = r < 0 ? -r : r;
      if (al > peak) peak = al;
      if (ar > peak) peak = ar;
      if (this.useTP) {
        const p = Math.max(this.tpl.push(l), this.tpr.push(r));
        if (p > tp) tp = p;
      }
      if (++cnt === this.blockLen) {
        this.cum.push(this.cum[this.cum.length - 1] + acc / cnt);
        const d = Math.sqrt(sll * srr);
        if (d > 1e-9) this.corr += (slr / d - this.corr) * 0.3;
        acc = 0; cnt = 0; slr = 0; sll = 0; srr = 0;
      }
    }
    Object.assign(this, { acc, cnt, tp, peak, slr, sll, srr });
    s1.flush(); h1.flush(); s2.flush(); h2.flush();
  }
  _window(k) {
    const c = this.cum, n = c.length - 1;
    if (n < 1) return -Infinity;
    const m = Math.min(k, n);
    return lufs((c[n] - c[n - m]) / m);
  }
  get momentary() { return this._window(4); }
  get shortTerm() { return this._window(30); }
  get truePeakDb() { return linToDb(this.useTP ? this.tp : this.peak); }
  get integrated() {
    const c = this.cum, n = c.length - 1;
    if (n < 4) return -Infinity;
    const absT = Math.pow(10, (-70 + 0.691) / 10);
    let s = 0, k = 0;
    for (let j = 4; j <= n; j++) { const e = (c[j] - c[j - 4]) / 4; if (e > absT) { s += e; k++; } }
    if (!k) return -Infinity;
    const relT = (s / k) * 0.1;
    s = 0; k = 0;
    for (let j = 4; j <= n; j++) { const e = (c[j] - c[j - 4]) / 4; if (e > absT && e > relT) { s += e; k++; } }
    return k ? lufs(s / k) : -Infinity;
  }
  /** Loudness range (EBU Tech 3342). */
  get lra() {
    const c = this.cum, n = c.length - 1;
    if (n < 30) return 0;
    const absT = Math.pow(10, (-70 + 0.691) / 10);
    const es = [];
    let s = 0;
    for (let j = 30; j <= n; j++) { const e = (c[j] - c[j - 30]) / 30; if (e > absT) { es.push(e); s += e; } }
    if (es.length < 2) return 0;
    const relT = (s / es.length) * 0.01;
    const v = es.filter((e) => e > relT).map(lufs).sort((a, b) => a - b);
    if (v.length < 2) return 0;
    const q = (p) => v[Math.min(v.length - 1, Math.round(p * (v.length - 1)))];
    return q(0.95) - q(0.1);
  }
}

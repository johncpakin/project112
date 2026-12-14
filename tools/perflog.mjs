// Summarise a perf monitor recording: node tools/perflog.mjs perf-logs/<file>.json
import fs from 'fs';
const r = JSON.parse(fs.readFileSync(process.argv[2]));
const C = Object.fromEntries(r.columns.map((n, i) => [n, r.data[i]]));
const n = r.frames, f = C.frame;
const q = (a, p) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(s.length * p))]; };
const mean = (a) => a.reduce((s, v) => s + v, 0) / (a.length || 1);
console.log(`${process.argv[2]}  ${r.seconds}s  ${n} frames  display`, JSON.stringify(r.display), 'quality', r.quality, 'gpu', r.gpu ?? '-', 'vis', r.visibility ?? '-');
console.log('frame ms: mean', mean(f).toFixed(2), 'p50', q(f, .5), 'p90', q(f, .9), 'p99', q(f, .99), 'max', Math.max(...f), ' => fps', (1000 / mean(f)).toFixed(1));
const hist = {};
let onTime = 0;
for (let i = 0; i < n; i++) {
  // A pacing decision recorded on frame i applies to the next interval.
  const prev = Math.max(0, i - 1);
  const hz = C.pacerHz?.[prev] || r.display.hz;
  if (!hz) continue;
  const slots = Math.round(f[i] * hz / 1000);
  hist[slots] = (hist[slots] || 0) + 1;
  if (slots <= C.divisor?.[prev]) onTime++;
}
console.log('frames by refresh slots (slots:count):', JSON.stringify(hist));
if (n && C.divisor) console.log('on time at the active pacing target:', (100 * onTime / n).toFixed(1) + '%');
if (C.rawRaf) console.log('raw rAF gap: p50', q(C.rawRaf, .5), 'p10', q(C.rawRaf, .1), 'p90', q(C.rawRaf, .9));
for (const k of ['divisor', 'pacerHz']) if (C[k]) { const h = {}; for (const v of C[k]) h[v] = (h[v] || 0) + 1; console.log(k, JSON.stringify(h)); }
console.log('cpu ms: mean', mean(C.cpu).toFixed(2), 'p99', q(C.cpu, .99), '| per system mean:', r.columns.slice(3).filter(k => !['calls','tris','programs','textures','zombieCount','zombiesVisible','divisor','pacerHz','rawRaf','heapMB','zombies'].includes(k) || k === 'zombies').map(k => `${k} ${mean(C[k]).toFixed(2)}`).join(', '));
console.log('calls mean', Math.round(mean(C.calls)), 'tris', Math.round(mean(C.tris) / 1000) + 'k', 'zombies mean', mean(C.zombieCount).toFixed(1), 'max', Math.max(...C.zombieCount));
const ev = {}; for (const e of r.events) ev[e[1]] = (ev[e[1]] || 0) + 1; console.log('events:', JSON.stringify(ev));
const sw = r.events.filter(e => e[1] === 'pacer:switch'); if (sw.length) console.log('pacer switches:', sw.map(e => `${(e[0] / 1000).toFixed(1)}s ${e[2]}`).join(' | '));
// time buckets of 5 s: fps, divisor, shots, zombies
const T = C.t, B = 5000; let b = 0, rows = [];
for (let s = 0; s < T[n - 1]; s += B) { const idx = []; for (let i = 0; i < n; i++) if (T[i] >= s && T[i] < s + B) idx.push(i); if (!idx.length) continue;
  const fr = idx.map(i => f[i]); const shots = r.events.filter(e => e[1] === 'fire' && e[0] >= s && e[0] < s + B).length;
  rows.push(`${(s / 1000).toFixed(0).padStart(3)}s fps ${(1000 / mean(fr)).toFixed(0).padStart(3)} p99 ${q(fr, .99).toFixed(0).padStart(3)}ms div ${C.divisor ? q(idx.map(i => C.divisor[i]), .5) : '-'} cpu ${mean(idx.map(i => C.cpu[i])).toFixed(1)} shots ${String(shots).padStart(3)} zomb ${mean(idx.map(i => C.zombieCount[i])).toFixed(0)} calls ${Math.round(mean(idx.map(i => C.calls[i])))}`); }
console.log(rows.join('\n'));

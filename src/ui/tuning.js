// Live look-tuning panel (testing aid). Gear button top-right, or press Tab in game.
// Sliders apply instantly; values persist in localStorage ('zf.tuning') and, on the dev
// server, are also written to tuning.json in the project root so they can be locked in as defaults.
//
//   createTuning(ctx) -> { values, defaults, set(id, v), reset(), open(), close(), update() }
import * as THREE from 'three';
import { PLAYER } from '../player/config.js';

const KEY = 'zf.tuning';
const deg = (r) => `${Math.round(THREE.MathUtils.radToDeg(r) * 2)}°`; // full cone angle

export function createTuning(ctx) {
  const { renderer, world, postfx, player } = ctx;
  const fl = player?.flashlight, light = fl?.light, F = PLAYER.flashlight;
  const gu = (n) => postfx?.grade?.uniforms?.get(n);
  const edgeRatio = world?.fogControl ? world.fogControl.edgeDensity / world.fogControl.baseDensity : 2.3;

  // id, label, min, max, step, get, set, [format]
  const groups = [
    ['World', [
      ['exposure', 'Overall brightness', 0.2, 4, 0.01, () => renderer.toneMappingExposure, (v) => { renderer.toneMappingExposure = v; }],
      ['moon', 'Moonlight', 0, 5, 0.01, () => world.moon.intensity, (v) => { world.moon.intensity = v; }],
      ['ambient', 'Ambient fill (shadow darkness)', 0, 3, 0.01, () => world.hemi.intensity, (v) => { world.hemi.intensity = v; }],
      ['fog', 'Fog thickness', 0, 0.12, 0.0005, () => world.fogControl.baseDensity,
        (v) => { world.fogControl.baseDensity = v; world.fogControl.edgeDensity = Math.max(v * edgeRatio, v); }, (v) => v.toFixed(4)],
    ]],
    ['Flashlight', [
      ['flBright', 'Brightness', 0, 200, 0.5, () => F.intensity, (v) => { F.intensity = v; if (fl.on) light.intensity = v; }, (v) => v.toFixed(1)],
      ['flWidth', 'Width', 0.08, 1.2, 0.005, () => light.angle, (v) => { light.angle = v; }, deg],
      ['flFeather', 'Feather (soft edge)', 0, 1, 0.01, () => light.penumbra, (v) => { light.penumbra = v; }],
      ['flRange', 'Range (m)', 5, 150, 1, () => light.distance, (v) => { light.distance = v; light.shadow.camera.far = v; light.shadow.camera.updateProjectionMatrix(); }, (v) => v.toFixed(0)],
      ['flFalloff', 'Falloff with distance', 0, 3, 0.01, () => light.decay, (v) => { light.decay = v; }],
    ]],
    ['Screen', [
      ['bloom', 'Glow (bloom)', 0, 3, 0.01, () => postfx.bloom.intensity, (v) => { postfx.bloom.intensity = v; }],
      ['vignette', 'Vignette darkness', 0, 1, 0.01, () => postfx.vignette.darkness, (v) => { postfx.vignette.darkness = v; }],
      ['saturation', 'Colour saturation', 0, 1.5, 0.01, () => gu('uSaturation').value, (v) => { gu('uSaturation').value = v; }],
      ['contrast', 'Contrast', 0.6, 1.6, 0.01, () => gu('uContrast').value, (v) => { gu('uContrast').value = v; }],
      ['grain', 'Film grain', 0, 0.08, 0.001, () => postfx.grain.uniforms.get('uAmount').value, (v) => { postfx.grain.uniforms.get('uAmount').value = v; }, (v) => v.toFixed(3)],
    ]],
  ];

  const params = new Map(); const defaults = {}; const values = {};
  for (const [, list] of groups) for (const [id, label, min, max, step, get, set, fmt] of list) {
    let d; try { d = get(); } catch { continue; }          // skip anything this build doesn't have
    if (typeof d !== 'number' || Number.isNaN(d)) continue;
    params.set(id, { id, label, min, max, step, get, set, fmt: fmt ?? ((v) => v.toFixed(2)) });
    defaults[id] = d; values[id] = d;
  }

  // ---- persistence ----
  let saveT = 0;
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(values)); } catch {}
    clearTimeout(saveT);
    saveT = setTimeout(() => {
      if (!import.meta.env.DEV) return;
      fetch('/__tuning', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ values, defaults }, null, 2) }).catch(() => {});
    }, 400);
  }
  function set(id, v, { silent } = {}) {
    const p = params.get(id); if (!p) return;
    v = Math.min(p.max, Math.max(p.min, +v));
    values[id] = v; p.set(v);
    if (p.input) { p.input.value = v; p.out.textContent = p.fmt(v); p.row.classList.toggle('is-changed', Math.abs(v - defaults[id]) > p.step / 2); }
    if (!silent) save();
  }
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (saved) for (const id of Object.keys(saved)) if (params.has(id)) set(id, saved[id], { silent: true });
  } catch {}

  // ---- DOM ----
  const css = document.createElement('style');
  css.textContent = `
  .tune-btn{position:fixed;top:14px;right:14px;z-index:30;width:34px;height:34px;border-radius:4px;border:1px solid rgba(214,218,220,.22);background:rgba(8,10,12,.55);color:#d6dadc;font-size:17px;line-height:1;cursor:pointer;opacity:.55}
  .tune-btn:hover,.tune-open .tune-btn{opacity:1}
  .tune{position:fixed;top:56px;right:14px;z-index:30;width:320px;max-height:calc(100vh - 76px);overflow:auto;padding:12px 14px 14px;font:11px/1.3 ui-monospace,Menlo,Consolas,monospace;color:#cfd6dc;background:rgba(8,10,12,.82);border:1px solid rgba(214,218,220,.16);border-radius:4px;backdrop-filter:blur(4px);display:none}
  .tune-open .tune{display:block}
  .tune-open.tune-locked .tune{opacity:.55;pointer-events:none}
  .tune h3{margin:12px 0 6px;font-size:10px;letter-spacing:.24em;text-transform:uppercase;color:#8d979e;font-weight:600}
  .tune h3:first-of-type{margin-top:2px}
  .tune__row{display:grid;grid-template-columns:1fr auto;gap:2px 8px;margin-bottom:7px}
  .tune__row label{letter-spacing:.04em}
  .tune__row output{font-variant-numeric:tabular-nums;color:#eef1f3}
  .tune__row.is-changed output{color:#9fe870}
  .tune__row input{grid-column:1/3;width:100%;margin:0;accent-color:#9fe870;height:14px}
  .tune__select{grid-column:1/3;width:100%;margin-top:2px;padding:4px 6px;font:inherit;color:#eef1f3;background:rgba(214,218,220,.08);border:1px solid rgba(214,218,220,.2);border-radius:3px}
  .tune__bar{display:flex;gap:6px;margin-top:10px}
  .tune__bar button{flex:1;padding:6px 4px;font:inherit;letter-spacing:.1em;text-transform:uppercase;color:#d6dadc;background:rgba(214,218,220,.08);border:1px solid rgba(214,218,220,.2);border-radius:3px;cursor:pointer}
  .tune__bar button:hover{background:rgba(214,218,220,.18)}
  .tune__hint{margin-top:9px;opacity:.55;line-height:1.5}
  body.tune-open:not(.tune-locked) #overlay{background:transparent}
  body.tune-open:not(.tune-locked) #overlay .panel{position:fixed;left:50%;bottom:28px;transform:translateX(-50%);opacity:.8}
  body.tune-open:not(.tune-locked) #overlay .panel h1{display:none}`;
  document.head.appendChild(css);

  const btn = document.createElement('button'); btn.className = 'tune-btn'; btn.title = 'Look settings (Tab)'; btn.textContent = '⚙';
  const panel = document.createElement('div'); panel.className = 'tune';
  document.body.append(btn, panel);
  for (const [title, list] of groups) {
    const rows = list.map(([id]) => params.get(id)).filter(Boolean); if (!rows.length) continue;
    const h = document.createElement('h3'); h.textContent = title; panel.appendChild(h);
    for (const p of rows) {
      const row = document.createElement('div'); row.className = 'tune__row';
      const lab = document.createElement('label'); lab.textContent = p.label;
      const out = document.createElement('output');
      const input = document.createElement('input'); input.type = 'range'; input.min = p.min; input.max = p.max; input.step = p.step;
      input.addEventListener('input', () => set(p.id, input.value));
      input.addEventListener('dblclick', () => set(p.id, defaults[p.id])); // double-click a slider = back to default
      row.append(lab, out, input); panel.appendChild(row);
      Object.assign(p, { row, out, input });
      set(p.id, values[p.id], { silent: true });
    }
  }
  // frame pacing (src/core/pacer.js) — a select, not a slider
  if (ctx.pacer) {
    const h = document.createElement('h3'); h.textContent = 'Frame rate'; panel.appendChild(h);
    const row = document.createElement('div'); row.className = 'tune__row';
    const lab = document.createElement('label'); lab.textContent = 'Frame pacing';
    const out = document.createElement('output');
    const sel = document.createElement('select'); sel.className = 'tune__select';
    const names = { auto: 'Auto (steady when the GPU is behind)', fast: 'High FPS (80% render scale)', full: 'Every refresh (browser default)', half: 'Half refresh rate (steady)', third: 'Third of refresh rate' };
    for (const m of Object.keys(names)) { const o = document.createElement('option'); o.value = m; o.textContent = names[m]; sel.appendChild(o); }
    sel.value = ctx.pacer.mode;
    const note = document.createElement('div'); note.className = 'tune__hint';
    note.textContent = 'High FPS draws every refresh at 80% resolution and updates some shadows less often. The HUD stays sharp.';
    const show = () => {
      const i = ctx.pacer.info();
      out.textContent = `${Math.round(i.hz / i.divisor)} fps on ${i.hz} Hz`;
      note.hidden = i.mode !== 'fast';
    };
    sel.addEventListener('change', () => { ctx.pacer.setMode(sel.value); show(); });
    setInterval(show, 1000); show();
    row.append(lab, out, sel); panel.append(row, note);
  }
  const bar = document.createElement('div'); bar.className = 'tune__bar';
  const mk = (t, fn) => { const b = document.createElement('button'); b.textContent = t; b.addEventListener('click', fn); bar.appendChild(b); return b; };
  mk('Reset all', () => { for (const id of params.keys()) set(id, defaults[id], { silent: true }); save(); });
  const copyBtn = mk('Copy values', async () => {
    try { await navigator.clipboard.writeText(JSON.stringify(values, null, 2)); copyBtn.textContent = 'Copied'; } catch { copyBtn.textContent = 'Copy failed'; }
    setTimeout(() => { copyBtn.textContent = 'Copy values'; }, 1200);
  });
  panel.appendChild(bar);
  const hint = document.createElement('div'); hint.className = 'tune__hint';
  hint.innerHTML = 'Tab opens / closes · click the scene to play with the panel visible · double-click a slider to reset it · green = changed · saved automatically';
  panel.appendChild(hint);
  for (const el of [btn, panel]) for (const ev of ['click', 'mousedown', 'mouseup', 'wheel']) el.addEventListener(ev, (e) => e.stopPropagation());

  let isOpen = false;
  const syncLock = () => document.body.classList.toggle('tune-locked', !!document.pointerLockElement);
  function open() { isOpen = true; document.body.classList.add('tune-open'); if (document.pointerLockElement) document.exitPointerLock(); syncLock(); }
  function close(resume) { isOpen = false; document.body.classList.remove('tune-open'); if (resume && !document.pointerLockElement) ctx.overlay?.click(); }
  btn.addEventListener('click', () => (isOpen ? close(false) : open()));
  document.addEventListener('pointerlockchange', syncLock);
  document.addEventListener('keydown', (e) => {
    if (e.code !== 'Tab') return;
    e.preventDefault();
    if (!isOpen) open();
    else if (document.pointerLockElement) { document.exitPointerLock(); }   // playing with the panel shown -> unlock to edit
    else close(true);
  });

  return { values, defaults, set, reset() { for (const id of params.keys()) set(id, defaults[id]); }, open, close, update() {} };
}

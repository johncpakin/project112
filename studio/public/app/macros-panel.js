// Creature Lab — right column: the eight character macros, output settings (doc.master) and the
// variation audition strip. All controls update in place from the doc.
import { h, icon, slider, numBox, seg, toggle } from './widgets.js';
import { MACROS } from '../dsp/macros.js';
import { randomMacros } from './ops.js';

export function mountMacros(el, app) {
  const { store, ui } = app;

  // ── macros ───────────────────────────────────────────────────────────────
  const rows = [];
  const macroList = h('div', { class: 'macro-list' });
  for (const m of MACROS) {
    const bipolar = m.min < 0;
    const text = (v) => (bipolar ? (v > 0 ? '+' : '') + Math.round(v * 100) : Math.round(v * 100) + '%');
    const val = h('span', { class: 'macro-val mono' });
    const s = slider({
      class: 'macro-slider', min: m.min, max: m.max, def: m.def, step: 0.01, origin: m.def, label: `${m.name}: ${m.lo} to ${m.hi}`,
      onInput: (v) => { val.textContent = text(v); row.classList.toggle('active', Math.abs(v - m.def) > 0.004); store.update((d) => { d.macros[m.id] = v; }, { coalesce: 'macro:' + m.id }); },
    });
    const row = h('div', { class: 'macro', title: m.blurb || '' },
      h('div', { class: 'macro-top' }, h('span', { class: 'macro-name', text: m.name }), val),
      s.el,
      h('div', { class: 'macro-ends' }, h('span', { text: m.lo }), h('span', { text: m.hi })));
    macroList.append(row);
    rows.push({ m, s, val, row, text });
  }
  const resetBtn = h('button', { class: 'btn small ghost', type: 'button', html: icon('reset', 12) + '<span>Reset</span>', title: 'Return every macro to neutral', onclick: () => store.update((d) => { for (const m of MACROS) d.macros[m.id] = m.def; }) });
  const randBtn = h('button', { class: 'btn small ghost', type: 'button', html: icon('dice', 12) + '<span>Randomize</span>', title: 'Gentle random character: most macros stay near neutral', onclick: () => store.update((d) => { Object.assign(d.macros, randomMacros(MACROS)); }) });

  // ── output settings ──────────────────────────────────────────────────────
  const setM = (fn, key) => store.update((d) => { fn(d.master); }, { coalesce: key ? 'master:' + key : null });
  const clean = toggle({ label: 'Clean input: gate hiss and room noise between sounds', onChange: (v) => setM((m) => { m.clean = v; }) });
  const cleanDb = numBox({ min: -80, max: -10, def: -42, step: 1, unit: 'dB', label: 'Clean input threshold in dB. Raise it (toward -30) if hiss remains; lower it if quiet breaths get cut', onInput: (v) => setM((m) => { m.cleanDb = v; }, 'cleanDb') });
  const trim = toggle({ label: 'Trim silence', onChange: (v) => setM((m) => { m.trim = v; }) });
  const trimDb = numBox({ min: -80, max: -20, def: -55, step: 1, unit: 'dB', label: 'Trim threshold in dB', onInput: (v) => setM((m) => { m.trimDb = v; }, 'trimDb') });
  const fadeIn = numBox({ min: 0, max: 500, def: 2, step: 1, unit: 'ms', label: 'Fade in, milliseconds', onInput: (v) => setM((m) => { m.fadeInMs = v; }, 'fi') });
  const fadeOut = numBox({ min: 0, max: 2000, def: 40, step: 1, unit: 'ms', label: 'Fade out, milliseconds', onInput: (v) => setM((m) => { m.fadeOutMs = v; }, 'fo') });
  const norm = seg({ label: 'Normalize', options: [{ value: 'peak', label: 'Peak' }, { value: 'off', label: 'Off' }], onChange: (v) => setM((m) => { m.normalize = v; }) });
  const target = numBox({ min: -12, max: 0, def: -1, step: 0.1, unit: 'dB', label: 'Normalize target in dB', onInput: (v) => setM((m) => { m.targetDb = v; }, 'target') });
  const chan = seg({ label: 'Channels', options: [{ value: 'mono', label: 'Mono', title: 'Best for 3D-positioned game sounds' }, { value: 'stereo', label: 'Stereo' }], onChange: (v) => setM((m) => { m.mono = v === 'mono'; }) });
  const gainVal = h('span', { class: 'mono row-val' });
  const gainText = (v) => (v > 0 ? '+' : '') + v.toFixed(1) + ' dB';
  const gain = slider({ min: -24, max: 24, def: 0, step: 0.1, label: 'Master gain in dB', onInput: (v) => { gainVal.textContent = gainText(v); setM((m) => { m.gainDb = v; }, 'gain'); } });
  const field = (label, ...kids) => h('div', { class: 'set-row' }, h('span', { class: 'label', text: label }), h('div', { class: 'set-ctl' }, kids));
  const targetWrap = h('span', { class: 'set-sub' }, h('span', { class: 'set-to', text: 'to' }), target.el);

  // ── variation ────────────────────────────────────────────────────────────
  const varVal = h('span', { class: 'mono row-val' });
  const varSlider = slider({ min: 0, max: 100, def: 35, step: 1, value: Math.round(ui.state.variation * 100), label: 'Variation amount', onInput: (v) => { varVal.textContent = v + '%'; ui.set({ variation: v / 100 }); } });
  varVal.textContent = Math.round(ui.state.variation * 100) + '%';
  const seedText = h('span', { class: 'var-seed mono' });
  const audBtn = h('button', { class: 'btn wide', type: 'button', html: icon('spark', 13) + '<span>Audition variation</span>', title: 'Render with a new random seed and play it: this is what the batch export produces' });
  audBtn.addEventListener('click', async () => {
    if (!store.doc?.activeTakeId) { app.toast('Record or add a take first', 'info'); return; }
    const seed = 2 + Math.floor(Math.random() * 99998);
    audBtn.classList.add('busy');
    try {
      const r = await app.render({ seed, variation: ui.state.variation, dry: ui.state.dry });
      app.play(r);
      seedText.textContent = `seed ${seed} · ${r.stats.dur.toFixed(2)} s`;
    } catch (err) {
      app.toast(err.message, 'error');
    } finally {
      audBtn.classList.remove('busy');
    }
  });

  el.append(
    h('section', { class: 'panel side-sec' },
      h('div', { class: 'panel-head' }, h('span', { class: 'label', text: 'Macros' }), h('span', { class: 'spacer' }), resetBtn, randBtn),
      macroList),
    h('section', { class: 'panel side-sec' },
      h('div', { class: 'panel-head' }, h('span', { class: 'label', text: 'Output' })),
      h('div', { class: 'set-list' },
        field('Clean input', clean.el, h('span', { class: 'set-sub' }, h('span', { class: 'set-to', text: 'below' }), cleanDb.el)),
        field('Trim silence', trim.el, h('span', { class: 'set-sub' }, h('span', { class: 'set-to', text: 'below' }), trimDb.el)),
        field('Fades', h('span', { class: 'set-sub' }, h('span', { class: 'set-to', text: 'in' }), fadeIn.el), h('span', { class: 'set-sub' }, h('span', { class: 'set-to', text: 'out' }), fadeOut.el)),
        field('Normalize', norm.el, targetWrap),
        field('Channels', chan.el),
        h('div', { class: 'set-row is-slider' }, h('span', { class: 'label', text: 'Master gain' }), gain.el, gainVal))),
    h('section', { class: 'panel side-sec' },
      h('div', { class: 'panel-head' }, h('span', { class: 'label', text: 'Variation' }), h('span', { class: 'spacer' }), seedText),
      h('div', { class: 'set-list' },
        h('div', { class: 'set-row is-slider' }, h('span', { class: 'label', text: 'Amount' }), varSlider.el, varVal),
        audBtn,
        h('p', { class: 'side-hint', text: 'Each exported file gets its own seed.' }))));

  function sync() {
    const doc = store.doc;
    if (!doc) return;
    for (const r of rows) {
      const v = typeof doc.macros[r.m.id] === 'number' ? doc.macros[r.m.id] : r.m.def;
      r.s.set(v);
      r.val.textContent = r.text(v);
      r.row.classList.toggle('active', Math.abs(v - r.m.def) > 0.004);
    }
    const m = doc.master;
    clean.set(m.clean !== false);
    cleanDb.set(m.cleanDb ?? -42); cleanDb.el.classList.toggle('disabled', m.clean === false);
    trim.set(m.trim !== false);
    trimDb.set(m.trimDb ?? -55); trimDb.el.classList.toggle('disabled', m.trim === false);
    fadeIn.set(m.fadeInMs ?? 2); fadeOut.set(m.fadeOutMs ?? 40);
    norm.set(m.normalize === 'off' ? 'off' : 'peak');
    target.set(m.targetDb ?? -1);
    targetWrap.classList.toggle('disabled', m.normalize === 'off');
    chan.set(m.mono === false ? 'stereo' : 'mono');
    gain.set(m.gainDb ?? 0);
    gainVal.textContent = gainText(m.gainDb ?? 0);
  }
  store.on('change', sync);
  store.on('load', sync);
  sync();
}

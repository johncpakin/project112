// Creature Lab — the stage: output waveform (with playhead + seek) and the layer lanes.
// Lanes are keyed by layer id and updated in place; nothing is rebuilt while a control is dragged.
import {
  h, icon, iconBtn, knob, numBox, slider, toggle, inlineName, selectBox, popover, menu,
  fitCanvas, drawPeaks, computePeaks, peakOf, cssVar, fmtDb, fmtDur, reorderable, clamp,
} from './widgets.js';
import { moveItem } from './ops.js';
import { FX } from '../dsp/registry.js';
import { DEMO_KINDS } from '../dsp/demo.js';

const panText = (v) => (Math.abs(v) < 0.005 ? 'C' : (v < 0 ? 'L' : 'R') + Math.round(Math.abs(v) * 100));

export function mountTracks(el, app) {
  const { store, ui } = app;
  const colors = { signal: cssVar('--signal'), text: cssVar('--text'), dim: cssVar('--dim'), line: cssVar('--line'), faint: cssVar('--faint'), bg: cssVar('--bg') };

  // ── output row ───────────────────────────────────────────────────────────
  const takeSel = selectBox({ label: 'Active take', title: 'The recording being run through the creature', onChange: (v) => app.takes.setActive(v) });
  const takeMenuBtn = iconBtn('plus', 'Add a recording', () => menu(takeMenuBtn, [
    { label: 'Record…', icon: 'mic', kbd: 'R', onSelect: () => app.openRecorder() },
    { label: 'Import audio files…', icon: 'import', onSelect: () => app.pickFiles() },
    'sep',
    { heading: 'Demo takes' },
    ...DEMO_KINDS.map((k) => ({ label: `Add demo ${k}`, icon: 'wave', onSelect: () => app.addDemo(k) })),
  ], { align: 'end' }));
  const stat = (label) => {
    const v = h('b', { class: 'mono', text: '–' });
    return { el: h('div', { class: 'stat' }, h('span', { class: 'label', text: label }), v), v };
  };
  const sDur = stat('Length'), sPeak = stat('Peak'), sLufs = stat('LUFS');
  const rawBadge = h('span', { class: 'badge', text: 'Raw take', hidden: true });
  const outCanvas = h('canvas', { class: 'out-canvas' });
  const playhead = h('i', { class: 'playhead', hidden: true });
  const empty = h('div', { class: 'out-empty', hidden: true },
    h('div', { class: 'out-empty-text' }, h('b', { text: 'No recording yet' }), h('span', { text: 'Record a growl, drop an audio file anywhere, or start from a demo take.' })),
    h('div', { class: 'out-empty-actions' },
      h('button', { class: 'btn', type: 'button', html: icon('mic') + '<span>Record</span>', onclick: () => app.openRecorder() }),
      h('button', { class: 'btn', type: 'button', html: icon('import') + '<span>Import</span>', onclick: () => app.pickFiles() }),
      h('button', { class: 'btn', type: 'button', html: icon('wave') + '<span>Add demo take</span>', onclick: () => app.addDemo('growl') })));
  const outWave = h('div', { class: 'out-wave', title: 'Click to move the playhead' }, outCanvas, playhead, empty);
  const outRow = h('div', { class: 'out-row' },
    h('div', { class: 'out-head' },
      h('div', { class: 'out-head-top' }, h('span', { class: 'label', text: 'Output' }), rawBadge),
      h('div', { class: 'out-take' }, takeSel.el, takeMenuBtn),
      h('div', { class: 'out-stats' }, sDur.el, sPeak.el, sLufs.el)),
    outWave);

  // ── lanes ────────────────────────────────────────────────────────────────
  const count = h('span', { class: 'count mono', text: '0' });
  const addBtn = h('button', { class: 'btn small', type: 'button', html: icon('plus', 12) + '<span>Add layer</span>' + icon('chev', 11), title: 'Add an empty layer, or one that starts from a chain preset' });
  addBtn.addEventListener('click', () => menu(addBtn, [
    { label: 'Empty layer', icon: 'plus', onSelect: () => app.layers.add() },
    'sep',
    { heading: 'From a chain preset' },
    ...(app.presets.CHAIN_PRESETS || []).map((p) => ({ label: p.name, hint: p.blurb, onSelect: () => app.layers.add({ name: p.name, chain: p.chain }) })),
  ], { align: 'end', class: 'menu-wide' }));
  const dupBtn = h('button', { class: 'btn small', type: 'button', html: icon('dup', 12) + '<span>Duplicate</span>', title: 'Duplicate the selected layer (Cmd+D)', onclick: () => app.layers.duplicate(ui.state.selLayerId) });
  const bar = h('div', { class: 'lanes-bar' }, h('span', { class: 'label', text: 'Layers' }), count, h('span', { class: 'bar-hint', text: 'Parallel chains, summed' }), h('span', { class: 'spacer' }), dupBtn, addBtn);
  const lanesEl = h('div', { class: 'lanes' });
  const noLayers = h('div', { class: 'lanes-empty', hidden: true }, h('span', { text: 'This creature has no layers. Add one to start shaping the voice.' }));
  el.append(outRow, bar, lanesEl, noLayers);

  const lanes = new Map();
  let result = null, outPeaks = null, outPeaksW = 0, stemGain = 1;

  const upd = (id, fn, key) => store.update((d) => { const l = d.layers.find((x) => x.id === id); if (l) fn(l); }, { coalesce: key ? id + ':' + key : null });

  function createLane(id) {
    const name = inlineName({ class: 'lane-name', label: 'Layer name', onCommit: (v) => upd(id, (l) => { l.name = v; }) });
    const mute = h('button', { class: 'tog mini mute', type: 'button', text: 'M', title: 'Mute', 'aria-label': 'Mute layer', onclick: () => upd(id, (l) => { l.mute = !l.mute; }) });
    const solo = h('button', { class: 'tog mini solo', type: 'button', text: 'S', title: 'Solo', 'aria-label': 'Solo layer', onclick: () => upd(id, (l) => { l.solo = !l.solo; }) });
    const gain = knob({ compact: true, min: -48, max: 12, def: 0, step: 0.1, title: 'Gain, dB', label: 'Layer gain in dB', onInput: (v) => upd(id, (l) => { l.gainDb = v; }, 'gain') });
    const pan = knob({ compact: true, min: -1, max: 1, def: 0, step: 0.01, title: 'Pan', label: 'Layer pan', format: panText, onInput: (v) => upd(id, (l) => { l.pan = v; }, 'pan') });
    const delay = numBox({ min: 0, max: 500, def: 0, step: 1, unit: 'ms', label: 'Layer delay in milliseconds', title: 'Delay this layer (ms). Drag, or click to type.', onInput: (v) => upd(id, (l) => { l.delayMs = v; }, 'delay') });
    const srcLabel = h('span', { class: 'src-text' });
    const srcIcon = h('span', { class: 'src-ic' });
    const src = h('button', { class: 'lane-src', type: 'button', title: 'Where this layer gets its sound' }, srcIcon, srcLabel, h('span', { class: 'src-chev', html: icon('chev', 10) }));
    src.addEventListener('click', (e) => { e.stopPropagation(); openSource(id, src); });
    const warn = h('span', { class: 'lane-warn', html: icon('warn', 12), hidden: true });
    const canvas = h('canvas', { class: 'lane-canvas' });
    const peak = h('span', { class: 'lane-peak mono' });
    const chips = h('div', { class: 'lane-chips' });
    const root = h('div', { class: 'lane', dataset: { id }, role: 'listitem' },
      h('div', { class: 'lane-strip lane-grip', title: 'Drag to reorder' }),
      h('div', { class: 'lane-head' },
        h('div', { class: 'lane-row' }, name.el, warn, mute, solo,
          iconBtn('dup', 'Duplicate layer', (e) => { e.stopPropagation(); app.layers.duplicate(id); }, 'mini'),
          iconBtn('trash', 'Delete layer', (e) => { e.stopPropagation(); app.layers.remove(id); }, 'mini')),
        h('div', { class: 'lane-row' }, src, gain.el, pan.el, delay.el)),
      h('div', { class: 'lane-body' }, h('div', { class: 'lane-wave' }, canvas, peak), chips));
    root.addEventListener('pointerdown', () => { if (ui.state.selLayerId !== id) app.layers.select(id); }, true);

    let layer = null, chipSig = '';
    function update(l, doc) {
      layer = l;
      root.style.setProperty('--lc', l.color || cssVar('--layer-1'));
      name.set(l.name || 'Layer');
      mute.classList.toggle('on', !!l.mute); mute.setAttribute('aria-pressed', !!l.mute);
      solo.classList.toggle('on', !!l.solo); solo.setAttribute('aria-pressed', !!l.solo);
      gain.set(l.gainDb ?? 0); pan.set(l.pan ?? 0); delay.set(l.delayMs ?? 0);
      const pinned = l.source && l.source !== 'take' ? doc.takes.find((t) => t.id === l.source) : null;
      srcLabel.textContent = pinned ? pinned.name : 'Active take';
      srcIcon.innerHTML = pinned ? icon('pin', 11) : '';
      srcIcon.hidden = !pinned;
      src.classList.toggle('pinned', !!pinned);
      src.title = pinned ? `Pinned to "${pinned.name}"${l.follow ? `, follows the take ${Math.round(l.follow * 100)}%` : ''}${l.loop ? ', looped' : ''}` : 'Uses whichever take is being rendered';
      const anySolo = doc.layers.some((x) => x.solo);
      root.classList.toggle('silent', anySolo ? !l.solo : !!l.mute);
      const sig = JSON.stringify(l.chain.map((s) => [s.id, s.type, s.on !== false])) + '|' + (ui.state.selSlotId || '');
      if (sig !== chipSig) {
        chipSig = sig;
        chips.textContent = '';
        if (!l.chain.length) chips.append(h('span', { class: 'chips-empty', text: 'No effects' }));
        for (const s of l.chain) {
          const c = h('button', { class: 'chip' + (s.on === false ? ' off' : '') + (s.id === ui.state.selSlotId ? ' sel' : ''), type: 'button', text: FX[s.type]?.name || s.type, title: FX[s.type]?.blurb || '' });
          c.addEventListener('click', () => { app.layers.select(id); ui.set({ rackTab: 'layer', selSlotId: s.id, revealSlot: s.id }); });
          chips.append(c);
        }
      }
    }
    function draw() {
      if (!layer) return;
      const { w, h: hh, ctx, dpr } = fitCanvas(canvas);
      ctx.clearRect(0, 0, w, hh);
      ctx.fillStyle = colors.line; ctx.globalAlpha = 0.7;
      ctx.fillRect(0, Math.round(hh / 2), w, 1);
      ctx.globalAlpha = 1;
      const stats = result?.stats;
      const stem = result?.stems?.[layer.id];
      if (result?.dryPeaks && stats) {
        const frac = stats.stemDur > 0 && app.takeDur() ? clamp(app.takeDur() / stats.stemDur, 0.02, 1) : 1;
        const pk = peakOf(result.dryPeaks);
        drawPeaks(ctx, result.dryPeaks, { w: w * frac, h: hh, color: colors.text, fill: 0.09, stroke: 0.16, gain: pk > 1e-4 ? 0.82 / pk : 1, lineWidth: dpr });
      }
      if (stem) drawPeaks(ctx, stem.peaks, { w, h: hh, color: layer.color || colors.signal, fill: 0.3, stroke: 0.95, gain: stemGain, lineWidth: dpr });
      // shade what the output stage trims away
      if (stats && stats.stemDur > 0 && !ui.state.raw) {
        const a = clamp(stats.trimStart / stats.stemDur, 0, 1), b = clamp((stats.trimStart + stats.dur) / stats.stemDur, 0, 1);
        ctx.fillStyle = colors.bg; ctx.globalAlpha = 0.55;
        if (a > 0.004) ctx.fillRect(0, 0, Math.round(a * w), hh);
        if (b < 0.996) ctx.fillRect(Math.round(b * w), 0, w - Math.round(b * w), hh);
        ctx.globalAlpha = 1;
      }
      peak.textContent = stem ? fmtDb(stem.peakDb) + ' dB' : '';
    }
    function setError(msg) { warn.hidden = !msg; warn.title = msg || ''; }
    return { el: root, update, draw, setError, id };
  }

  // ── source popover (active take or a pinned recording, with Follow + Loop) ──
  function openSource(id, anchor) {
    const box = h('div', { class: 'src-pop' });
    function fill() {
      const doc = store.doc, l = doc.layers.find((x) => x.id === id);
      if (!l) return;
      box.textContent = '';
      box.append(h('div', { class: 'label pop-title', text: 'Layer source' }));
      const item = (value, label, hint, ic) => {
        const on = (l.source || 'take') === value;
        const b = h('button', { class: 'menu-item' + (on ? ' checked' : ''), type: 'button', role: 'menuitemradio', 'aria-checked': on },
          h('span', { class: 'menu-ic', html: on ? icon('check', 12) : icon(ic, 12) }),
          h('span', { class: 'menu-text' }, h('span', { class: 'menu-label', text: label }), hint ? h('span', { class: 'menu-hint', text: hint }) : null));
        b.addEventListener('click', () => { upd(id, (x) => { x.source = value; }); fill(); });
        return b;
      };
      box.append(item('take', 'Active take', 'Follows whichever recording you are working on', 'wave'));
      if (doc.takes.length) box.append(h('div', { class: 'menu-head label', text: 'Pin a recording' }));
      for (const t of doc.takes) box.append(item(t.id, t.name, `${t.kind === 'foley' ? 'Foley' : 'Voice'} · ${t.category} · ${fmtDur(t.dur)}`, 'pin'));
      if (l.source && l.source !== 'take') {
        const pct = h('span', { class: 'mono row-val', text: Math.round((l.follow || 0) * 100) + '%' });
        const fol = slider({ min: 0, max: 1, def: 0, step: 0.01, value: l.follow || 0, label: 'Follow amount', onInput: (v) => { upd(id, (x) => { x.follow = v; }, 'follow'); pct.textContent = Math.round(v * 100) + '%'; } });
        const lp = toggle({ value: !!l.loop, label: 'Loop pinned recording', onChange: (v) => upd(id, (x) => { x.loop = v; }) });
        box.append(h('div', { class: 'menu-sep' }),
          h('div', { class: 'pop-row' }, h('span', { class: 'label', text: 'Follow' }), fol.el, pct),
          h('p', { class: 'pop-hint', text: 'Shapes the pinned sound with the loudness of your performance.' }),
          h('div', { class: 'pop-row' }, h('span', { class: 'label', text: 'Loop' }), h('span', { class: 'pop-grow', text: 'Repeat to fill the take' }), lp.el));
      }
      pop?.reposition();
    }
    let pop = null;
    fill();
    pop = popover(anchor, box, { class: 'popover-menu' });
  }

  // ── sync ─────────────────────────────────────────────────────────────────
  let orderSig = '';
  function sync() {
    const doc = store.doc;
    if (!doc) return;
    takeSel.setOptions(doc.takes.length ? doc.takes.map((t) => ({ value: t.id, label: t.name })) : [{ value: '', label: 'No recordings' }], doc.activeTakeId || '');
    takeSel.el.disabled = !doc.takes.length;
    empty.hidden = doc.takes.length > 0;
    const ids = doc.layers.map((l) => l.id);
    for (const [id, lane] of lanes) if (!ids.includes(id)) { lane.el.remove(); lanes.delete(id); }
    let fresh = false;
    for (const l of doc.layers) {
      if (!lanes.has(l.id)) { lanes.set(l.id, createLane(l.id)); fresh = true; }
      lanes.get(l.id).update(l, doc);
    }
    const sig = ids.join(',');
    if (sig !== orderSig || fresh) {
      orderSig = sig;
      ids.forEach((id, i) => { const n = lanes.get(id).el; if (lanesEl.children[i] !== n) lanesEl.insertBefore(n, lanesEl.children[i] || null); });
      requestAnimationFrame(drawLanes);
    }
    count.textContent = String(ids.length);
    fitLanes();
    noLayers.hidden = ids.length > 0;
    lanesEl.hidden = !ids.length;
    dupBtn.disabled = !ids.includes(ui.state.selLayerId);
    for (const [id, lane] of lanes) {
      const on = id === ui.state.selLayerId;
      lane.el.classList.toggle('selected', on);
      lane.el.setAttribute('aria-current', on);
    }
  }

  function drawOut() {
    const { w, h: hh, ctx, dpr } = fitCanvas(outCanvas);
    ctx.clearRect(0, 0, w, hh);
    const r = result;
    const dur = r ? r.stats.dur : 0;
    // time ruler
    if (dur > 0) {
      const steps = [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10];
      const step = steps.find((s) => dur / s <= 9) || 10;
      ctx.font = `${9.5 * dpr}px ${cssVar('--mono')}`;
      ctx.textBaseline = 'top';
      for (let t = step; t < dur - step * 0.2; t += step) {
        const x = Math.round((t / dur) * w);
        ctx.fillStyle = colors.line; ctx.globalAlpha = 0.9;
        ctx.fillRect(x, 0, 1, hh);
        ctx.fillStyle = colors.faint; ctx.globalAlpha = 1;
        ctx.fillText((step < 1 ? t.toFixed(2) : t.toFixed(0)) + 's', x + 4 * dpr, 4 * dpr);
      }
    }
    ctx.fillStyle = colors.line; ctx.globalAlpha = 1;
    ctx.fillRect(0, Math.round(hh / 2), w, 1);
    if (!r || !r.L.length) return;
    if (!outPeaks || outPeaksW !== w) { outPeaks = computePeaks(r.L, r.R, w); outPeaksW = w; }
    const pad = 3 * dpr;
    drawPeaks(ctx, outPeaks, { y: pad, w, h: hh - pad * 2, color: ui.state.raw ? colors.dim : colors.signal, fill: 0.26, stroke: 1, lineWidth: dpr });
  }
  function drawLanes() {
    let m = 0;
    if (result?.stems) for (const id in result.stems) m = Math.max(m, peakOf(result.stems[id].peaks));
    stemGain = m > 1e-4 ? Math.min(0.92 / m, 40) : 1;
    for (const lane of lanes.values()) lane.draw();
  }
  function onRender(r) {
    result = r || null;
    outPeaks = null;
    const s = r?.stats;
    sDur.v.textContent = s ? fmtDur(s.dur) : '–';
    sPeak.v.textContent = s ? fmtDb(s.peakDb) : '–';
    sLufs.v.textContent = s ? fmtDb(s.lufs).replace('+', '') : '–';
    rawBadge.hidden = !ui.state.raw;
    const errs = new Map();
    for (const e of r?.errors || []) if (e.layerId) errs.set(e.layerId, e.message);
    for (const [id, lane] of lanes) lane.setError(errs.get(id) || '');
    drawOut();
    drawLanes();
  }

  // ── playhead + seek ──────────────────────────────────────────────────────
  function setPlayhead(sec) {
    const dur = result?.stats.dur || 0;
    if (sec == null || !dur) {
      playhead.hidden = true;
      lanesEl.classList.remove('has-ph');
      return;
    }
    const f = clamp(sec / dur, 0, 1);
    playhead.hidden = false;
    playhead.style.transform = `translateX(${(f * outWave.clientWidth).toFixed(1)}px)`;
    const st = result.stats;
    if (st.stemDur > 0 && !ui.state.raw) {
      lanesEl.classList.add('has-ph');
      lanesEl.style.setProperty('--ph', clamp((st.trimStart + sec) / st.stemDur, 0, 1).toFixed(4));
    } else lanesEl.classList.remove('has-ph');
  }
  let seeking = false;
  const seekAt = (e) => {
    const r = outWave.getBoundingClientRect();
    const dur = result?.stats.dur || 0;
    if (dur) app.transport.seek(clamp((e.clientX - r.left) / r.width, 0, 1) * dur);
  };
  outWave.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.target.closest('button')) return;
    seeking = true;
    outWave.setPointerCapture(e.pointerId);
    seekAt(e);
  });
  outWave.addEventListener('pointermove', (e) => { if (seeking) seekAt(e); });
  outWave.addEventListener('pointerup', () => { seeking = false; });
  outWave.addEventListener('pointercancel', () => { seeking = false; });

  reorderable(lanesEl, {
    item: '.lane', handle: '.lane-grip', axis: 'y',
    onMove: (from, to) => store.update((d) => { moveItem(d.layers, from, to); }),
  });

  // few layers: let the lanes share the free height (taller waveforms); many: compact and scroll
  let laneH = 0;
  function fitLanes() {
    const n = lanes.size, avail = lanesEl.clientHeight;
    if (!n || !avail) return;
    const hpx = clamp(Math.floor(avail / n), 68, 116);
    if (hpx === laneH) return;
    laneH = hpx;
    lanesEl.style.setProperty('--lane-h', hpx + 'px');
    requestAnimationFrame(drawLanes);
  }
  const ro = new ResizeObserver(() => {
    fitLanes();
    outRow.style.paddingRight = (lanesEl.offsetWidth - lanesEl.clientWidth) + 'px';   // line up with the lanes' scrollbar gutter
    drawOut(); drawLanes();
  });
  ro.observe(outWave);
  ro.observe(lanesEl);

  store.on('change', sync);
  store.on('load', () => { result = null; outPeaks = null; sync(); onRender(null); });
  store.on('render', onRender);
  ui.on((changed) => {
    if ('selLayerId' in changed || 'selSlotId' in changed) sync();
    if ('raw' in changed) rawBadge.hidden = !ui.state.raw;
  });
  sync();

  return { setPlayhead, redraw: () => { drawOut(); drawLanes(); } };
}

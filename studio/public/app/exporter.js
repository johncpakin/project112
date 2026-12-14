// Creature Lab — "Send to game": the bridge between the sounds you made and the game's characters.
// Left: the characters the game has (its enemy types, plus any you add) and what each already has.
// Right: the sounds of the current creature voice → name them, say what they are for, save them to a character.

import { encodeWav } from '../dsp/wav.js';
import { h, icon, openModal, segmented, fmtDur, prefs, TAKE_CATEGORIES, exportPresetJson, importPresetFile } from './library.js';

const DEFAULTS = { per: 1, amount: 35, format: 'mp3', mono: true, dry: true, replace: false };
const FORMATS = [
  { value: 'mp3', label: 'MP3 (small)', ext: 'mp3', bits: 16 },
  { value: 'wav16', label: 'WAV 16-bit', ext: 'wav', bits: 16 },
  { value: 'wav24', label: 'WAV 24-bit', ext: 'wav', bits: 24 },
  { value: 'ogg', label: 'OGG', ext: 'ogg', bits: 16 },
];
const ROLE = { shambler: 'Zombie · slow walker', runner: 'Zombie · runner', crawler: 'Zombie · crawler', boss: 'Boss' };

const pad = (n) => String(n).padStart(2, '0');
const title = (id) => String(id).split(/[-_]/).map((w) => (w ? w[0].toUpperCase() + w.slice(1) : '')).join(' ');
const kb = (n) => (n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');
const nextFrame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const slugId = (s) => String(s || '').toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
/** File-name part from a sound's name: "Ha ha, you're mine" → ha_ha_youre_mine. Default names ("Take 3") give none. */
function slugOf(name) {
  const n = String(name || '').trim();
  if (!n || /^(take|untitled|recording)[ _-]*\d*$/i.test(n)) return '';
  return n.toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 36).replace(/_+$/, '');
}
const stemOfFile = (file) => { const mm = String(file).match(/^(.+)_(\d+)\.[a-z0-9]+$/i); return mm ? [mm[1].toLowerCase(), +mm[2]] : null; };

export async function openExporter(app) {
  const api = app.api;
  const doc = app.store.doc;
  if (!doc) return;
  const S = { ...DEFAULTS, ...prefs.get('creaturelab.send.v1', {}) };
  S.per = Math.max(1, Math.min(12, Math.round(S.per) || 1));
  const savePrefs = () => prefs.set('creaturelab.send.v1', { per: S.per, amount: S.amount, format: S.format, mono: S.mono, dry: S.dry, replace: S.replace });

  const takes = (doc.takes || []).filter((t) => t.kind !== 'foley');
  const selected = new Set(takes.some((t) => t.id === doc.activeTakeId) ? [doc.activeTakeId] : takes.map((t) => t.id));
  const cache = new Map();          // `${takeId}:${dry}` → render result of the exact mix
  let info = { ffmpeg: false };
  let characters = [];              // [{ id, inGame, files:[{file,category,size,mtime}] }]
  let target = null;                // character id
  let busy = false, cancel = false;
  let playing = null, playTimer = 0, audioEl = null;
  let justSaved = new Set();

  const m = openModal({
    title: 'Send to game',
    sub: `Sounds made with “${doc.name || doc.id}” → a character in the game`,
    cls: 'sg-modal',
    dismissOnBackdrop: false,
    beforeClose: async () => {
      if (!busy) return true;
      if (!(await app.confirm('Stop saving? Files already written stay in the game.'))) return false;
      cancel = true; return true;
    },
    onClose: () => { cancel = true; stopAll(); },
  });

  const colChars = h('div', { class: 'sg-col sg-chars' });
  const colMain = h('div', { class: 'sg-col sg-main' });
  m.body.append(colChars, colMain);

  const status = h('span', { class: 'sg-status' });
  const btnSave = h('button', { class: 'lib-btn lib-btn-primary', type: 'button', onclick: () => saveAll() }, icon('export'), h('span', null, 'Save'));
  const btnClose = h('button', { class: 'lib-btn lib-btn-ghost', type: 'button', onclick: () => m.requestClose() }, 'Close');
  m.foot.append(
    h('button', { class: 'lib-link', type: 'button', title: 'Download this creature voice (layers, effects, macros) as a preset file', onclick: () => exportPresetJson(app) }, icon('export'), 'Export voice preset'),
    h('button', { class: 'lib-link', type: 'button', title: 'Load a creature voice from a preset file', onclick: async () => { const d = await importPresetFile(app); if (d) m.close(); } }, icon('import'), 'Import'),
    h('div', { class: 'lib-spacer' }), status, btnClose, btnSave);
  btnSave.disabled = true;

  colChars.append(h('div', { class: 'lib-empty' }, h('span', { class: 'lib-spin' }), ' Reading the game folder…'));
  try {
    info = await api.info().catch(() => ({ ffmpeg: false }));
    await loadGame();
  } catch (e) {
    colChars.textContent = '';
    colChars.append(h('div', { class: 'lib-empty' }, `Could not read the game folder (${e.message || e}). Stop the studio and start it again with “npm run studio”, then reopen this.`));
    return;
  }
  if (m.closed) return;
  if (!info.ffmpeg && (S.format === 'mp3' || S.format === 'ogg')) S.format = 'wav16';
  const remembered = prefs.get('creaturelab.send.target', {})[doc.id];
  target = [remembered, doc.gameType, characters[0]?.id].find((id) => id && characters.some((c) => c.id === id)) || null;
  renderAll();

  // ═════════ data ═════════
  async function loadGame() {
    const g = await api.game();
    if (!g || !Array.isArray(g.characters)) throw new Error('the running studio server is an older version');
    characters = g.characters;
    info.exportDir = g.exportDir || info.exportDir;
  }
  function char() { return characters.find((c) => c.id === target) || null; }
  function catOf(t) { return TAKE_CATEGORIES.includes(t.category) ? t.category : 'idle'; }
  function stemFor(t) { return slugOf(t.name) ? `${catOf(t)}_${slugOf(t.name)}` : catOf(t); }
  function ext() { return (FORMATS.find((f) => f.value === S.format) || FORMATS[0]).ext; }

  /** The files that will be written, in order: [{ take, v, stem, name }]. */
  function plan() {
    const c = char();
    const next = {};
    if (!S.replace) for (const x of c?.files || []) { const sf = stemOfFile(x.file); if (sf) next[sf[0]] = Math.max(next[sf[0]] || 1, sf[1] + 1); }
    const out = [];
    for (const t of takes) {
      if (!selected.has(t.id)) continue;
      const stem = stemFor(t);
      for (let v = 0; v < S.per; v++) { const n = next[stem] || 1; next[stem] = n + 1; out.push({ take: t, v, stem, name: `${stem}_${pad(n)}` }); }
    }
    return out;
  }

  // ═════════ render ═════════
  function renderAll() { renderChars(); renderMain(); renderFoot(); }

  function renderChars() {
    colChars.textContent = '';
    colChars.append(h('div', { class: 'sg-head' }, h('span', { class: 'lib-label' }, 'Game characters'), h('span', { class: 'sg-head-note' }, 'who gets the sounds')));
    const list = h('div', { class: 'sg-char-list' });
    for (const c of characters) {
      const counts = {};
      for (const f of c.files) counts[f.category] = (counts[f.category] || 0) + 1;
      const total = c.files.length;
      const cells = TAKE_CATEGORIES.map((cat) => h('span', { class: 'sg-cell' + (counts[cat] ? ' has' : ''), title: `${counts[cat] || 0} ${cat} sound${counts[cat] === 1 ? '' : 's'}` }, h('i', null, cat), h('b', null, String(counts[cat] || 0))));
      list.append(h('button', { class: 'sg-char' + (c.id === target ? ' is-on' : ''), type: 'button', onclick: () => { target = c.id; const p = prefs.get('creaturelab.send.target', {}); p[doc.id] = c.id; prefs.set('creaturelab.send.target', p); renderAll(); } },
        h('div', { class: 'sg-char-top' },
          h('span', { class: 'sg-char-name' }, title(c.id)),
          h('span', { class: 'sg-char-count' }, total ? `${total} sound${total === 1 ? '' : 's'}` : 'no sounds yet')),
        h('div', { class: 'sg-char-role' }, ROLE[c.id] || (c.inGame ? 'Enemy type' : 'Added here · not an enemy type in the game code yet')),
        h('div', { class: 'sg-cells' }, cells)));
    }
    colChars.append(list);

    const nameIn = h('input', { class: 'sg-input', type: 'text', placeholder: 'New character, e.g. Spitter', spellcheck: false });
    const add = async () => {
      const id = slugId(nameIn.value);
      if (!id) { nameIn.focus(); return; }
      try { await api.addCharacter(id); await loadGame(); target = id; renderAll(); app.toast?.(`Added ${title(id)}.`, 'ok'); }
      catch (e) { app.toast?.(e.message || String(e), 'error'); }
    };
    nameIn.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') add(); });
    colChars.append(h('div', { class: 'sg-add' }, nameIn, h('button', { class: 'lib-btn lib-btn-sm', type: 'button', onclick: add }, icon('plus', 'sm'), 'Add')));
  }

  function renderMain() {
    colMain.textContent = '';
    const c = char();

    // ── 1. the sounds
    const head = h('div', { class: 'sg-head' }, h('span', { class: 'lib-label' }, `Sounds to send${c ? ` to ${title(c.id)}` : ''}`),
      h('span', { class: 'sg-head-note' }, 'each is saved as one finished file, all layers mixed in'));
    const rows = h('div', { class: 'sg-rows' });
    if (!takes.length) rows.append(h('div', { class: 'lib-empty' }, 'This creature has no recordings yet. Record or import one, then come back.'));
    else rows.append(h('div', { class: 'sg-row sg-row-head' }, h('span'), h('span', null, 'Name'), h('span', null, 'Used for'), h('span'), h('span'), h('span', null, 'File in the game')));
    for (const t of takes) {
      const on = selected.has(t.id);
      const cb = h('input', { type: 'checkbox', checked: on });
      cb.addEventListener('change', () => { if (cb.checked) selected.add(t.id); else selected.delete(t.id); renderMain(); renderFoot(); });
      const nameIn = h('input', { class: 'sg-input', type: 'text', value: t.name || '', placeholder: 'Name this sound', spellcheck: false, title: 'The name becomes part of the file name' });
      const fileEl = h('span', { class: 'sg-file' });
      const showFile = () => {
        const p = plan().filter((i) => i.take === t);
        fileEl.textContent = !selected.has(t.id) ? 'not sent' : p.length > 1 ? `${p[0].name}.${ext()} … ${p[p.length - 1].name.slice(-2)} (${p.length} versions)` : p.length ? `${p[0].name}.${ext()}` : '';
        fileEl.title = fileEl.textContent;
      };
      nameIn.addEventListener('input', () => { t.name = nameIn.value; showFile(); });
      nameIn.addEventListener('change', () => { const v = nameIn.value.trim() || 'Untitled'; t.name = v; app.store.update((d) => { const x = (d.takes || []).find((y) => y.id === t.id); if (x) x.name = v; }, { render: false }); renderMain(); });
      nameIn.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') nameIn.blur(); });
      const catSel = h('select', { class: 'sg-select', title: 'When the game plays this sound' }, TAKE_CATEGORIES.map((k) => h('option', { value: k, selected: k === catOf(t) }, k)));
      catSel.addEventListener('change', () => { const v = catSel.value; t.category = v; app.store.update((d) => { const x = (d.takes || []).find((y) => y.id === t.id); if (x) x.category = v; }, { render: false }); renderMain(); });
      const isPlaying = playing === 'take:' + t.id;
      const play = h('button', { class: 'lib-icon-btn' + (isPlaying ? ' is-on' : ''), type: 'button', title: isPlaying ? 'Stop' : 'Hear it as it will be saved', onclick: () => playTake(t) }, icon(isPlaying ? 'stop' : 'play'));
      rows.append(h('div', { class: 'sg-row' + (on ? '' : ' is-off') },
        h('label', { class: 'lib-check' }, cb), nameIn, catSel, play, h('span', { class: 'sg-dur' }, fmtDur(t.dur)), fileEl));
      showFile();
    }

    // ── 2. options, one compact strip
    const perVal = h('span', { class: 'lib-num' }, String(S.per));
    const setPer = (v) => { S.per = Math.max(1, Math.min(12, v)); savePrefs(); renderMain(); renderFoot(); };
    const amt = h('input', { class: 'lib-range sg-amt', type: 'range', min: 0, max: 100, step: 5, value: S.amount, disabled: S.per < 2, title: 'How different the extra versions are from each other' });
    const amtVal = h('span', { class: 'lib-num sg-amt-val' }, S.amount + '%');
    amt.style.setProperty('--fill', S.amount + '%');
    amt.addEventListener('input', () => { S.amount = +amt.value; amtVal.textContent = S.amount + '%'; amt.style.setProperty('--fill', S.amount + '%'); savePrefs(); });
    const fmtSel = h('select', { class: 'sg-select', title: 'File format' }, FORMATS.map((f) => h('option', { value: f.value, selected: f.value === S.format, disabled: !info.ffmpeg && (f.ext === 'mp3' || f.ext === 'ogg') }, f.label)));
    fmtSel.addEventListener('change', () => { S.format = fmtSel.value; savePrefs(); renderMain(); });
    const chSeg = segmented([{ value: 'mono', label: 'Mono', title: 'Right for creatures: the game places the sound in 3D itself' }, { value: 'stereo', label: 'Stereo' }], S.mono ? 'mono' : 'stereo', (v) => { S.mono = v === 'mono'; savePrefs(); });
    const dry = h('input', { type: 'checkbox', checked: S.dry });
    dry.addEventListener('change', () => { S.dry = dry.checked; savePrefs(); });
    const rep = h('input', { type: 'checkbox', checked: S.replace });
    rep.addEventListener('change', () => { S.replace = rep.checked; savePrefs(); renderMain(); renderFoot(); });
    const opts = h('div', { class: 'sg-opts' },
      h('div', { class: 'sg-opt', title: '1 = just the sound you made. More = extra, slightly different versions of it, so the game does not repeat the same file.' }, h('span', { class: 'lib-label' }, 'Versions'),
        h('span', { class: 'exp-stepper' }, h('button', { type: 'button', onclick: () => setPer(S.per - 1) }, '−'), perVal, h('button', { type: 'button', onclick: () => setPer(S.per + 1) }, '+'))),
      S.per > 1 ? h('div', { class: 'sg-opt' }, h('span', { class: 'lib-label' }, 'How different'), amt, amtVal) : null,
      h('div', { class: 'sg-opt' }, h('span', { class: 'lib-label' }, 'Format'), fmtSel),
      h('div', { class: 'sg-opt' }, chSeg),
      h('label', { class: 'lib-check sg-opt', title: 'Leave out reverb and delay so the game can add its own space' }, dry, 'No reverb'),
      h('label', { class: 'lib-check sg-opt', title: 'Move files with the same name to the trash first, instead of adding after them' }, rep, 'Replace same-named'));

    // ── 3. what the character already has
    const lib = h('div', { class: 'sg-lib' });
    if (!c) lib.append(h('div', { class: 'lib-empty' }, 'Pick a character on the left.'));
    else {
      const size = c.files.reduce((a, f) => a + (f.size || 0), 0);
      lib.append(h('div', { class: 'sg-head sg-head-sub' }, h('span', { class: 'lib-label' }, `Already in the game for ${title(c.id)}`),
        h('span', { class: 'sg-head-note' }, c.files.length ? `${c.files.length} file${c.files.length === 1 ? '' : 's'} · ${kb(size)}` : 'nothing yet')));
      const body = h('div', { class: 'sg-lib-body' });
      if (!c.files.length) body.append(h('div', { class: 'lib-empty' }, `${title(c.id)} has no sounds yet. A complete character wants a few of each: idle, alert, chase, attack, hurt and death.`));
      for (const cat of [...TAKE_CATEGORIES, ...new Set(c.files.map((f) => f.category).filter((k) => !TAKE_CATEGORIES.includes(k)))]) {
        const fs = c.files.filter((f) => f.category === cat);
        if (!fs.length) continue;
        const group = h('div', { class: 'sg-group' }, h('div', { class: 'sg-cat' }, cat, h('span', { class: 'lib-num' }, String(fs.length))));
        for (const f of fs) {
          const on = playing === 'file:' + f.file;
          group.append(h('div', { class: 'sg-frow' + (justSaved.has(f.file) ? ' is-new' : '') },
            h('button', { class: 'lib-icon-btn' + (on ? ' is-on' : ''), type: 'button', title: on ? 'Stop' : 'Play', onclick: () => playFile(c.id, f) }, icon(on ? 'stop' : 'play')),
            h('span', { class: 'sg-fname', title: f.file }, f.file), justSaved.has(f.file) ? h('span', { class: 'lib-chip signal' }, 'new') : null,
            h('span', { class: 'sg-fsize' }, kb(f.size || 0)),
            h('button', { class: 'lib-icon-btn danger', type: 'button', title: 'Remove from the game (moves to the studio trash)', onclick: () => removeFile(c.id, f.file) }, icon('trash'))));
        }
        body.append(group);
      }
      lib.append(body);
    }
    colMain.append(head, rows, opts, lib);
  }

  function renderFoot() {
    const c = char();
    const n = plan().length;
    btnSave.disabled = busy || !c || !n;
    btnSave.lastChild.textContent = !c ? 'Pick a character' : !n ? 'Tick a sound to send' : `Save ${n} file${n === 1 ? '' : 's'} to ${title(c.id)}`;
    if (!busy && !status.dataset.keep) status.textContent = c ? `${info.exportDir || 'public/audio/zombies'}/${c.id}/` : '';
  }

  // ═════════ audition ═════════
  function stopAll() {
    clearTimeout(playTimer);
    if (audioEl) { try { audioEl.pause(); } catch { /* noop */ } audioEl = null; }
    if (playing) app.stop?.();
    playing = null;
  }
  async function exactMix(t) {
    const key = `${t.id}:${S.dry}`;
    if (!cache.has(key)) { const r = await app.render({ takeId: t.id, variation: 0, dry: S.dry }); if (!r || !r.L) throw new Error('empty render'); cache.set(key, r); }
    return cache.get(key);
  }
  async function playTake(t) {
    const key = 'take:' + t.id;
    const was = playing;
    stopAll();
    if (was === key) { renderMain(); return; }
    playing = key; renderMain();
    try {
      const r = await exactMix(t);
      if (playing !== key || m.closed) return;
      app.play(r);
      playTimer = setTimeout(() => { if (playing === key) { playing = null; renderMain(); } }, (r.L.length / (r.fs || 48000)) * 1000 + 150);
    } catch (e) { playing = null; renderMain(); app.toast?.(`Could not render: ${e.message || e}`, 'error'); }
  }
  function playFile(charId, f) {
    const key = 'file:' + f.file;
    const was = playing;
    stopAll();
    if (was === key) { renderMain(); return; }
    const a = new Audio(`${api.exportUrl(charId, f.file)}?v=${Math.round(f.mtime || 0)}`);
    audioEl = a; playing = key;
    a.addEventListener('ended', () => { if (audioEl === a) { audioEl = null; playing = null; renderMain(); } });
    a.play().catch((e) => { app.toast?.(`Could not play ${f.file}: ${e.message}`, 'error'); playing = null; renderMain(); });
    renderMain();
  }
  async function removeFile(charId, file) {
    if (!(await app.confirm(`Remove ${file} from ${title(charId)}? It moves to the studio trash folder.`, { danger: true, ok: 'Remove', title: 'Remove from game' }))) return;
    try {
      stopAll();
      await api.deleteExport(charId, file);
      await loadGame();
      window.dispatchEvent(new CustomEvent('creaturelab:exported', { detail: { creatureId: charId, files: [] } }));
      renderAll();
    } catch (e) { app.toast?.(e.message || String(e), 'error'); }
  }

  // ═════════ save ═════════
  async function saveAll() {
    const c = char();
    const items = plan();
    if (busy || !c || !items.length) return;
    const fmt = FORMATS.find((f) => f.value === S.format) || FORMATS[0];
    stopAll();
    if (S.replace) {
      const stems = new Set(items.map((i) => i.stem));
      const victims = c.files.filter((x) => { const sf = stemOfFile(x.file); return sf && stems.has(sf[0]); });
      if (victims.length) {
        if (!(await app.confirm(`Replace ${victims.length} existing file${victims.length > 1 ? 's' : ''} for ${title(c.id)}? The old ones move to the studio trash folder.`, { danger: true, ok: 'Replace', title: 'Replace files' }))) return;
        for (const v of victims) { try { await api.deleteExport(c.id, v.file); } catch (e) { console.warn('[send] delete', v.file, e); } }
      }
    }
    busy = true; cancel = false; status.dataset.keep = '1'; renderFoot();
    const ok = [], err = [];
    const base = 1000 + Math.floor(Math.random() * 90000);
    let i = 0;
    for (const it of items) {
      if (cancel || m.closed) break;
      i++;
      status.textContent = '';
      status.append(h('span', { class: 'lib-spin' }), ` Saving ${i} of ${items.length} · ${it.name}.${fmt.ext}`);
      try {
        const r = it.v === 0 ? await exactMix(it.take) : await app.render({ takeId: it.take.id, variation: S.amount / 100, seed: base + i * 7, dry: S.dry });
        if (!r || !r.L) throw new Error('empty render');
        const wav = encodeWav(r.L, r.R || r.L, r.fs || 48000, { bits: fmt.ext === 'wav' ? fmt.bits : 16, mono: !!S.mono });
        const res = await api.exportSound(c.id, it.name, fmt.ext, wav);
        ok.push(res?.file || `${it.name}.${fmt.ext}`);
      } catch (e) { err.push(`${it.name}: ${e?.message || e}`); }
      await nextFrame();
    }
    busy = false;
    justSaved = new Set(ok);
    try { await loadGame(); } catch { /* keep the old list */ }
    if (ok.length) window.dispatchEvent(new CustomEvent('creaturelab:exported', { detail: { creatureId: c.id, files: ok, format: fmt.ext } }));
    if (m.closed) return;
    renderAll();
    status.textContent = `${ok.length} saved to ${title(c.id)}${err.length ? ` · ${err.length} failed: ${err[0]}` : ''}`;
    if (ok.length) app.toast?.(`Saved ${ok.length} sound${ok.length === 1 ? '' : 's'} to ${title(c.id)}.`, 'ok');
    else if (err.length) app.toast?.(`Saving failed: ${err[0]}`, 'error');
  }
}

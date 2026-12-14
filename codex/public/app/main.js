// Codex front-end: state, router, sidebar, quick capture, search.
import { KINDS, GROUPS, STATUSES } from '/shared/kinds.js';
import { h, icon, kindIcon, kindColor, api, toast } from './ui.js';
import { dashboard } from './views/dashboard.js';
import { gallery, searchView } from './views/gallery.js';
import { entryView, editView } from './views/entry.js';
import { boardView, roadmapView } from './views/board.js';
import { mapView } from './views/map.js';
import { bestiaryView, armouryView } from './views/bestiary.js';
import { voicesView } from './views/voices.js';
import { assetsView, changesView } from './views/assets.js';

export const state = { entries: [], bySlug: new Map(), counts: {} };

export async function refresh() {
  const list = await api.get('/api/entries');
  state.entries = list;
  state.bySlug = new Map(list.map((e) => [e.slug, e]));
  state.counts = {};
  for (const e of list) state.counts[e.kind] = (state.counts[e.kind] || 0) + 1;
  renderNav();
}

// ───────── sidebar ─────────
const VIEWS = [
  ['', 'Overview', 'home'], ['board', 'Board', 'board'], ['roadmap', 'Roadmap', 'flag'], ['map', 'Map', 'map'],
  ['bestiary', 'Bestiary', 'skull'], ['armoury', 'Armoury', 'gun'], ['voices', 'Creature voices', 'wave'], ['assets', 'Assets & credits', 'box'],
  ['k/question', 'Open questions', 'question'], ['changes', 'Change log', 'clock'],
];
function renderNav() {
  const nav = document.getElementById('nav');
  const cur = location.hash.replace(/^#\/?/, '').split('?')[0];
  const on = (r) => (r === '' ? cur === '' : cur === r || cur.startsWith(r + '/'));
  const openQ = state.entries.filter((e) => e.kind === 'question' && !['done', 'parked'].includes(e.status)).length;
  const kids = [h('div', { class: 'nav-h' }, 'Codex')];
  for (const [r, label, ic] of VIEWS) {
    kids.push(h('a', { class: 'nav-a' + (on(r) ? ' on' : ''), href: `#/${r}` }, icon(ic), label,
      r === 'k/question' ? h('span', { class: 'n' }, openQ) : null));
  }
  for (const g of GROUPS) {
    const kinds = Object.entries(KINDS).filter(([, k]) => k.group === g);
    kids.push(h('div', { class: 'nav-h' }, g));
    for (const [id, k] of kinds) {
      if (id === 'question') continue;
      kids.push(h('a', { class: 'nav-a' + (on(`k/${id}`) ? ' on' : ''), href: `#/k/${id}`, style: { color: on(`k/${id}`) ? null : undefined } },
        h('span', { style: { color: k.color, display: 'contents' } }, kindIcon(id)), k.plural, h('span', { class: 'n' }, state.counts[id] || 0)));
    }
  }
  nav.replaceChildren(...kids);
}

// ───────── topbar: crumbs + quick capture ─────────
function renderTopbar(crumbs) {
  const bar = document.getElementById('topbar');
  const input = h('input', { placeholder: 'Capture an idea — type a title, press Enter', 'aria-label': 'New idea title', id: 'capture-input' });
  const kindSel = h('select', { 'aria-label': 'Kind', id: 'capture-kind' },
    Object.entries(KINDS).map(([id, k]) => h('option', { value: id, selected: id === (sessionStorage.getItem('codex.captureKind') || 'idea') }, k.label)));
  kindSel.onchange = () => sessionStorage.setItem('codex.captureKind', kindSel.value);
  input.addEventListener('keydown', async (e) => {
    if (e.key !== 'Enter' || !input.value.trim()) return;
    e.preventDefault();
    if (e.shiftKey) return openCapture(input.value.trim(), kindSel.value);
    await capture({ title: input.value.trim(), kind: kindSel.value });
    input.value = '';
  });
  bar.replaceChildren(
    h('div', { class: 'crumbs' }, ...crumbs.flatMap((c, i) => [i ? h('span', { class: 'muted' }, '/') : null, c.href ? h('a', { href: c.href }, c.label) : h('span', c.label)])),
    h('div', { class: 'capture', title: 'Enter saves. Shift+Enter opens a box for notes.' }, icon('plus'), input, kindSel,
      h('button', { class: 'btn sm ghost', type: 'button', title: 'Add notes before saving', onclick: () => openCapture(input.value.trim(), kindSel.value) }, 'Notes…')),
  );
}
export async function capture(data, { open = false } = {}) {
  try {
    const e = await api.post('/api/entries', { status: 'idea', source: 'owner, via the Codex', ...data });
    await refresh();
    toast(`Saved “${e.title}” as ${KINDS[e.kind].label.toLowerCase()}`);
    if (open) location.hash = `#/e/${e.slug}`; else route();
    return e;
  } catch (err) { toast(err.message, true); return null; }
}
async function openCapture(title, kind) {
  const { openModal } = await import('./ui.js');
  const t = h('input', { class: 'in', value: title || '', placeholder: 'Title' });
  const k = h('select', { class: 'in' }, Object.entries(KINDS).map(([id, x]) => h('option', { value: id, selected: id === kind }, x.label)));
  const s = h('select', { class: 'in' }, STATUSES.map((x) => h('option', { value: x.id }, x.label)));
  const notes = h('textarea', { class: 'in', rows: 6, placeholder: 'Notes (markdown). Paste the idea in your own words — it is kept as your reaction too.' });
  const tags = h('input', { class: 'in', placeholder: 'tags, comma separated' });
  const close = openModal([
    h('h2', 'Capture an idea'),
    h('label', { class: 'f' }, 'Title', t),
    h('div', { class: 'row' }, h('label', { class: 'f grow' }, 'Kind', k), h('label', { class: 'f grow' }, 'Status', s)),
    h('label', { class: 'f' }, 'Notes', notes),
    h('label', { class: 'f' }, 'Tags', tags),
    h('div', { class: 'row', style: { 'justify-content': 'flex-end' } },
      h('button', { class: 'btn ghost', onclick: () => close() }, 'Cancel'),
      h('button', { class: 'btn', onclick: async () => { if (!t.value.trim()) return t.focus(); close(); await capture({ title: t.value.trim(), kind: k.value, status: s.value, body: notes.value, reaction: notes.value.trim().length < 600 ? notes.value.trim() : '', tags: tags.value }, { open: true }); } }, 'Save and open'),
      h('button', { class: 'btn primary', onclick: async () => { if (!t.value.trim()) return t.focus(); close(); await capture({ title: t.value.trim(), kind: k.value, status: s.value, body: notes.value, reaction: notes.value.trim().length < 600 ? notes.value.trim() : '', tags: tags.value }); document.getElementById('capture-input').value = ''; } }, 'Save')),
  ]);
}

// ───────── ⌘K search ─────────
function setupSearch() {
  const box = document.getElementById('cmdk'); const input = document.getElementById('cmdk-input'); const res = document.getElementById('cmdk-res');
  let items = []; let sel = 0;
  const open = () => { box.hidden = false; input.value = ''; draw(); input.focus(); };
  const close = () => { box.hidden = true; };
  const draw = () => {
    const q = input.value.trim().toLowerCase();
    const words = q.split(/\s+/).filter(Boolean);
    const score = (e) => {
      const t = e.title.toLowerCase(); const hay = `${t} ${e.summary} ${e.tags.join(' ')} ${e.reaction} ${e.kind}`.toLowerCase();
      if (!words.every((w) => hay.includes(w))) return -1;
      return (t.startsWith(q) ? 10 : 0) + (t.includes(q) ? 5 : 0) + e.priority;
    };
    items = q ? state.entries.map((e) => [score(e), e]).filter(([s]) => s >= 0).sort((a, b) => b[0] - a[0]).slice(0, 14).map(([, e]) => e)
      : state.entries.slice().sort((a, b) => (b.updated_at > a.updated_at ? 1 : -1)).slice(0, 8);
    sel = 0;
    res.replaceChildren(...items.map((e, i) => h('a', { href: `#/e/${e.slug}`, class: i === sel ? 'on' : '', style: { '--k': kindColor(e.kind) }, onclick: close },
      h('span', { class: 'k' }, kindIcon(e.kind)), h('span', { class: 'grow' }, h('span', e.title), h('span', { class: 's' }, `${KINDS[e.kind]?.label} · ${e.summary || ''}`)))),
      q ? h('a', { href: `#/search/${encodeURIComponent(q)}`, onclick: close }, h('span', { class: 'k', style: { '--k': '#aec3ea' } }, icon('search')), h('span', { class: 'grow' }, `Search everything for “${q}”`)) : '');
  };
  input.addEventListener('input', draw);
  input.addEventListener('keydown', (e) => {
    const links = [...res.querySelectorAll('a')];
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + links.length) % links.length; links.forEach((l, i) => l.classList.toggle('on', i === sel)); }
    if (e.key === 'Enter') { e.preventDefault(); links[sel]?.click(); location.hash = links[sel]?.getAttribute('href') || location.hash; close(); }
    if (e.key === 'Escape') close();
  });
  box.addEventListener('mousedown', (e) => { if (e.target === box) close(); });
  document.getElementById('open-search').onclick = open;
  document.addEventListener('keydown', (e) => {
    const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || '');
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); open(); }
    else if (e.key === '/' && !typing) { e.preventDefault(); open(); }
    else if (e.key.toLowerCase() === 'n' && !typing && !e.metaKey && !e.ctrlKey) { e.preventDefault(); document.getElementById('capture-input')?.focus(); }
  });
}

// ───────── router ─────────
let disposers = [];
const ROUTES = [
  [/^$/, dashboard], [/^k\/([a-z-]+)$/, gallery], [/^e\/([a-z0-9-]+)$/, entryView], [/^e\/([a-z0-9-]+)\/edit$/, editView],
  [/^new$/, editView], [/^board$/, boardView], [/^roadmap$/, roadmapView], [/^map(?:\/([a-z0-9-]+))?$/, mapView],
  [/^bestiary(?:\/([a-z0-9-]+))?$/, bestiaryView], [/^armoury(?:\/([a-z0-9-]+))?$/, armouryView], [/^voices$/, voicesView],
  [/^assets$/, assetsView], [/^changes$/, changesView], [/^search\/(.+)$/, searchView],
];
let routing = 0;
export async function route() {
  const my = ++routing;
  for (const d of disposers) { try { d(); } catch { /* view cleanup */ } }
  disposers = [];
  const raw = location.hash.replace(/^#\/?/, '');
  const [path, qs] = raw.split('?');
  const query = Object.fromEntries(new URLSearchParams(qs || ''));
  const app = document.getElementById('app');
  renderNav();
  for (const [re, view] of ROUTES) {
    const m = re.exec(path);
    if (!m) continue;
    const ctx = {
      params: m.slice(1).map((x) => (x === undefined ? undefined : decodeURIComponent(x))), query, state, refresh, route,
      crumbs: (c) => renderTopbar([{ label: 'Codex', href: '#/' }, ...c]),
      onDispose: (fn) => disposers.push(fn),
    };
    ctx.crumbs([]);
    try {
      const el = await view(ctx);
      if (my !== routing) return;
      if (el) { app.replaceChildren(el); }
      document.querySelector('.main').scrollTop = query.keepScroll ? document.querySelector('.main').scrollTop : 0;
    } catch (err) {
      console.error(err);
      app.replaceChildren(h('div', { class: 'panel' }, h('h2', 'Something went wrong'), h('p', { class: 'muted' }, err.message), h('a', { href: '#/' }, 'Back to the overview')));
    }
    return;
  }
  app.replaceChildren(h('div', { class: 'panel' }, h('h2', 'Not found'), h('a', { href: '#/' }, 'Back to the overview')));
}

window.addEventListener('hashchange', route);
setupSearch();
refresh().then(route).catch((e) => { document.getElementById('app').replaceChildren(h('div', { class: 'panel' }, h('h2', 'The Codex server is not answering'), h('p', { class: 'muted' }, e.message))); });
window.codex = { state, refresh, route, api };

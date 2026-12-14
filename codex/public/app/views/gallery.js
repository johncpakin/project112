import { KINDS, STATUSES } from '/shared/kinds.js';
import { h, icon, kindIcon, kindColor, kindChip, statusChip, statusDot, prio, tagChip, api } from '../ui.js';

export function entryCard(e) {
  return h('a', { class: 'card', href: `#/e/${e.slug}`, style: { '--k': kindColor(e.kind) } },
    h('div', { class: 'art' }, e.image ? h('img', { src: e.image, alt: '', loading: 'lazy' }) : kindIcon(e.kind, 'glyph'), kindChip(e.kind, false)),
    h('div', { class: 'body' },
      h('h3', e.title),
      e.summary ? h('p', e.summary) : null,
      e.reaction ? h('div', { class: 'quote-mini' }, `“${e.reaction}”`) : null,
      h('div', { class: 'foot' }, statusChip(e.status), e.priority ? prio(e.priority) : null, e.fields?.proposal ? h('span', { class: 'chip badge-proposal' }, 'proposal') : null,
        e.fields?.commercial_ok === false ? h('span', { class: 'chip badge-nc' }, 'non-commercial') : null,
        e.tags.slice(0, 3).map((t) => h('span', { class: 'chip tag' }, t)))));
}
export function entryRow(e) {
  return h('a', { class: 'mini', href: `#/e/${e.slug}`, style: { '--k': kindColor(e.kind) } },
    h('span', { class: 'k' }, kindIcon(e.kind)), h('span', { class: 't' }, e.title, e.summary ? h('span', { class: 'muted small' }, ` — ${e.summary}`) : null),
    e.priority ? prio(e.priority) : null, statusDot(e.status));
}

function filtered(list, f) {
  const q = (f.q || '').toLowerCase().trim();
  let out = list.filter((e) => (!f.status.size || f.status.has(e.status)) && (!f.tag || e.tags.includes(f.tag)));
  if (q) out = out.filter((e) => `${e.title} ${e.summary} ${e.reaction} ${e.body} ${e.tags.join(' ')} ${JSON.stringify(e.fields)}`.toLowerCase().includes(q));
  const sorts = {
    priority: (a, b) => b.priority - a.priority || a.title.localeCompare(b.title),
    status: (a, b) => STATUSES.findIndex((s) => s.id === a.status) - STATUSES.findIndex((s) => s.id === b.status) || b.priority - a.priority,
    title: (a, b) => a.title.localeCompare(b.title),
    updated: (a, b) => (b.updated_at > a.updated_at ? 1 : -1),
  };
  return out.sort(sorts[f.sort] || sorts.priority);
}

export function filterBar(f, all, onChange, { kinds = null } = {}) {
  const search = h('input', { class: 'in', placeholder: 'Filter…', value: f.q || '', oninput: (e) => { f.q = e.target.value; onChange(); } });
  const chips = STATUSES.map((s) => {
    const n = all.filter((e) => e.status === s.id).length;
    const c = h('span', { class: 'chip fchip' + (f.status.has(s.id) ? ' on' : ''), style: { '--s': s.color }, onclick: () => { f.status.has(s.id) ? f.status.delete(s.id) : f.status.add(s.id); c.classList.toggle('on'); onChange(); } },
      h('span', { class: 'status', style: { '--s': s.color } }, s.label), h('span', { class: 'muted' }, n));
    return c;
  });
  const tags = [...new Set(all.flatMap((e) => e.tags))].sort();
  const tagSel = h('select', { class: 'in', onchange: (e) => { f.tag = e.target.value; onChange(); } }, h('option', { value: '' }, 'All tags'), tags.map((t) => h('option', { value: t, selected: f.tag === t }, `#${t}`)));
  const sortSel = h('select', { class: 'in', onchange: (e) => { f.sort = e.target.value; onChange(); } },
    [['priority', 'Priority'], ['status', 'Status'], ['title', 'A–Z'], ['updated', 'Recently changed']].map(([v, l]) => h('option', { value: v, selected: f.sort === v }, `Sort: ${l}`)));
  const kindSel = kinds ? h('select', { class: 'in', onchange: (e) => { f.kind = e.target.value; onChange(); } }, h('option', { value: '' }, 'All kinds'), kinds.map((k) => h('option', { value: k, selected: f.kind === k }, KINDS[k].plural))) : null;
  return h('div', { class: 'filters' }, icon('search'), search, kindSel, chips, tagSel, sortSel);
}

export async function gallery(ctx) {
  const kind = ctx.params[0];
  const k = KINDS[kind];
  if (!k) return h('div', { class: 'panel' }, h('h2', `No kind “${kind}”`));
  ctx.crumbs([{ label: k.plural }]);
  const all = ctx.state.entries.filter((e) => e.kind === kind);
  const key = `codex.filter.${kind}`;
  const saved = JSON.parse(sessionStorage.getItem(key) || '{}');
  const f = { q: '', tag: ctx.query.tag || '', sort: saved.sort || (kind === 'roadmap' ? 'status' : 'priority'), status: new Set(ctx.query.status ? ctx.query.status.split(',') : saved.status || []), view: saved.view || 'grid' };
  const out = h('div');
  const count = h('span', { class: 'n' });
  const draw = () => {
    sessionStorage.setItem(key, JSON.stringify({ sort: f.sort, status: [...f.status], view: f.view }));
    const list = filtered(all, f);
    count.textContent = `${list.length} of ${all.length}`;
    out.replaceChildren(list.length ? (f.view === 'grid' ? h('div', { class: 'cards' }, list.map(entryCard)) : h('div', { class: 'list-rows' }, list.map(entryRow)))
      : h('div', { class: 'panel' }, h('p', { class: 'empty' }, all.length ? 'Nothing matches the filter.' : `No ${k.plural.toLowerCase()} yet. Add the first one with the button above.`)));
  };
  const viewTabs = h('div', { class: 'tabs' }, ['grid', 'list'].map((v) => h('button', { class: f.view === v ? 'on' : '', onclick: (e) => { f.view = v; [...e.target.parentNode.children].forEach((b) => b.classList.toggle('on', b === e.target)); draw(); } }, v === 'grid' ? 'Cards' : 'List')));
  const special = { zombie: ['#/bestiary', 'Open the Bestiary'], boss: ['#/bestiary', 'Open the Bestiary'], character: ['#/bestiary', 'Open the Bestiary'], weapon: ['#/armoury', 'Open the Armoury'], voice: ['#/voices', 'Voices & Creature Lab'], roadmap: ['#/roadmap', 'Roadmap board'], place: ['#/map', 'Open the Map'], trail: ['#/map', 'Open the Map'], camp: ['#/map', 'Open the Map'] }[kind];
  draw();
  return h('div',
    h('div', { class: 'page-h' },
      h('div', { class: 'grow' }, h('div', { class: 'eyebrow', style: { color: k.color } }, kindIcon(kind), k.group), h('h1', k.plural), h('p', { class: 'lede' }, k.blurb)),
      h('div', { class: 'row' }, special ? h('a', { class: 'btn', href: special[0] }, special[1]) : null, viewTabs,
        h('a', { class: 'btn primary', href: `#/new?kind=${kind}` }, icon('plus'), `New ${k.label.toLowerCase()}`))),
    h('div', { class: 'section-h', style: { margin: '0 0 6px' } }, count),
    filterBar(f, all, draw),
    out);
}

export async function searchView(ctx) {
  const q = ctx.params[0];
  const isTag = ctx.query.tag === '1';
  ctx.crumbs([{ label: isTag ? `#${q}` : `Search: ${q}` }]);
  const list = isTag ? ctx.state.entries.filter((e) => e.tags.includes(q)) : await api.get(`/api/entries?q=${encodeURIComponent(q)}`);
  return h('div',
    h('div', { class: 'page-h' }, h('div', h('div', { class: 'eyebrow' }, icon('search'), isTag ? 'Tag' : 'Search'), h('h1', isTag ? `#${q}` : `“${q}”`), h('p', { class: 'lede' }, `${list.length} entries`))),
    list.length ? h('div', { class: 'cards' }, list.map(entryCard)) : h('div', { class: 'panel' }, h('p', { class: 'empty' }, 'Nothing found.')));
}
export { tagChip };

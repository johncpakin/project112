import { KINDS, STATUSES } from '/shared/kinds.js';
import { h, icon, kindIcon, kindColor, statusOf, prio, api, toast } from '../ui.js';

function bcard(e, opts = {}) {
  const el = h('div', { class: 'bcard', draggable: 'true', 'data-slug': e.slug, style: { '--k': kindColor(e.kind) } },
    h('a', { href: `#/e/${e.slug}`, draggable: 'false' }, e.title),
    h('div', { class: 'meta' },
      h('span', { class: 'chip kind', style: { '--k': kindColor(e.kind) } }, kindIcon(e.kind), KINDS[e.kind]?.label),
      opts.showStatus ? h('span', { class: 'status', style: { '--s': statusOf(e.status).color } }, statusOf(e.status).label) : null,
      e.priority ? prio(e.priority) : null,
      e.fields?.proposal ? h('span', { class: 'chip badge-proposal' }, 'proposal') : null,
      e.fields?.lane ? h('span', { class: 'chip' }, e.fields.lane) : null),
    opts.reason && e.fields?.reasoning ? h('div', { class: 'reason' }, e.fields.reasoning.replace(/\*\*[^*]+\*\*\s*/, '')) : null);
  el.addEventListener('dragstart', (ev) => { ev.dataTransfer.setData('text/plain', e.slug); ev.dataTransfer.effectAllowed = 'move'; el.classList.add('dragging'); });
  el.addEventListener('dragend', () => el.classList.remove('dragging'));
  return el;
}

/** Generic column board. columns: [{ id, label, color, hint }], colOf(entry) -> id, onDrop(entry, colId, beforeSlug) */
function columns({ cols, items, colOf, onDrop, cardOpts }) {
  const board = h('div', { class: 'board' });
  const sortKey = (e) => e.sort;
  for (const c of cols) {
    const list = items.filter((e) => colOf(e) === c.id).sort((a, b) => (cardOpts.order ? (a.fields.order ?? 99) - (b.fields.order ?? 99) : 0) || sortKey(a) - sortKey(b));
    const col = h('div', { class: 'col', 'data-col': c.id },
      h('div', { class: 'col-h' }, h('div', h('span', { class: 'status', style: { '--s': c.color } }, c.label), c.hint ? h('span', { class: 'hint' }, c.hint) : null), h('span', { class: 'n' }, list.length)),
      list.map((e) => bcard(e, cardOpts)));
    col.addEventListener('dragover', (ev) => {
      ev.preventDefault(); col.classList.add('over');
      const after = [...col.querySelectorAll('.bcard:not(.dragging)')].find((x) => ev.clientY < x.getBoundingClientRect().top + x.offsetHeight / 2);
      const dragging = board.querySelector('.bcard.dragging');
      if (dragging) { if (after) col.insertBefore(dragging, after); else col.append(dragging); }
    });
    col.addEventListener('dragleave', (ev) => { if (!col.contains(ev.relatedTarget)) col.classList.remove('over'); });
    col.addEventListener('drop', async (ev) => {
      ev.preventDefault(); col.classList.remove('over');
      const slug = ev.dataTransfer.getData('text/plain');
      const e = items.find((x) => x.slug === slug);
      if (!e) return;
      const cards = [...col.querySelectorAll('.bcard')].map((x) => x.dataset.slug);
      const i = cards.indexOf(slug);
      const before = cards[i + 1] ? items.find((x) => x.slug === cards[i + 1]) : null;
      const prev = cards[i - 1] ? items.find((x) => x.slug === cards[i - 1]) : null;
      const sort = before && prev ? (before.sort + prev.sort) / 2 : before ? before.sort - 1 : prev ? prev.sort + 1 : e.sort;
      await onDrop(e, c.id, sort);
    });
    board.append(col);
  }
  return board;
}

export async function boardView(ctx) {
  ctx.crumbs([{ label: 'Board' }]);
  const key = 'codex.board';
  const saved = JSON.parse(sessionStorage.getItem(key) || '{}');
  const f = { kinds: new Set(saved.kinds || []), q: '', hideDone: saved.hideDone ?? false };
  const wrap = h('div');
  const draw = () => {
    sessionStorage.setItem(key, JSON.stringify({ kinds: [...f.kinds], hideDone: f.hideDone }));
    const q = f.q.toLowerCase();
    const items = ctx.state.entries.filter((e) => (!f.kinds.size || f.kinds.has(e.kind)) && (!q || `${e.title} ${e.summary} ${e.tags.join(' ')}`.toLowerCase().includes(q)));
    const cols = STATUSES.filter((s) => !(f.hideDone && s.id === 'done')).map((s) => ({ id: s.id, label: s.label, color: s.color, hint: s.hint }));
    wrap.replaceChildren(columns({
      cols, items, colOf: (e) => e.status, cardOpts: {},
      onDrop: async (e, status, sort) => {
        try {
          await api.patch(`/api/entries/${e.slug}`, { status, sort });
          if (status !== e.status) toast(`${e.title} → ${statusOf(status).label}`);
          await ctx.refresh(); draw();
        } catch (err) { toast(err.message, true); draw(); }
      },
    }));
  };
  const kindChips = Object.entries(KINDS).map(([id, k]) => {
    const n = ctx.state.entries.filter((e) => e.kind === id).length;
    if (!n) return null;
    const c = h('span', { class: 'chip fchip' + (f.kinds.has(id) ? ' on' : ''), style: { '--s': k.color }, onclick: () => { f.kinds.has(id) ? f.kinds.delete(id) : f.kinds.add(id); c.classList.toggle('on'); draw(); } },
      h('span', { style: { color: k.color, display: 'inline-flex' } }, kindIcon(id)), k.plural, h('span', { class: 'muted' }, n));
    return c;
  });
  const hide = h('label', { class: 'chip fchip', style: { cursor: 'pointer' } }, h('input', { type: 'checkbox', checked: f.hideDone, onchange: (e) => { f.hideDone = e.target.checked; draw(); }, style: { margin: 0 } }), 'Hide done');
  draw();
  return h('div',
    h('div', { class: 'page-h' }, h('div', { class: 'grow' }, h('div', { class: 'eyebrow' }, icon('board'), 'Planning'), h('h1', 'Board'),
      h('p', { class: 'lede' }, 'Everything by status. Drag a card to another column to change its status, or up and down to reorder. Filter by kind to plan one area at a time.'))),
    h('div', { class: 'filters' }, icon('search'), h('input', { class: 'in', placeholder: 'Filter cards…', oninput: (e) => { f.q = e.target.value; draw(); } }), hide, h('span', { class: 'spacer' }), ...kindChips.filter(Boolean)),
    wrap);
}

const HORIZONS = [
  { id: 'done', label: 'Done', color: '#5fa8a0', hint: 'Stages and lanes already built (card status says playable or done)' },
  { id: 'tonight', label: 'Now', color: '#d9773f', hint: 'Lanes being worked on right now' },   // id kept as 'tonight' for old exports
  { id: 'near', label: 'Near', color: '#e0b04a', hint: 'Proposed next: builds on what exists' },
  { id: 'next', label: 'Next', color: '#c9a36a', hint: 'Proposed after that' },
  { id: 'later', label: 'Later', color: '#8f8a7a', hint: 'Needs assets or bigger systems' },
];
export async function roadmapView(ctx) {
  ctx.crumbs([{ label: 'Roadmap' }]);
  const wrap = h('div');
  const draw = () => {
    const items = ctx.state.entries.filter((e) => e.kind === 'roadmap');
    wrap.replaceChildren(columns({
      cols: HORIZONS, items, colOf: (e) => e.fields.horizon || 'later', cardOpts: { reason: true, showStatus: true, order: true },
      onDrop: async (e, horizon, sort) => {
        try {
          const full = await api.get(`/api/entries/${e.slug}`);
          await api.patch(`/api/entries/${e.slug}`, { sort, fields: { ...full.fields, horizon } });
          if (horizon !== e.fields.horizon) toast(`${e.title} → ${horizon}`);
          await ctx.refresh(); draw();
        } catch (err) { toast(err.message, true); }
      },
    }));
  };
  draw();
  return h('div',
    h('div', { class: 'page-h' }, h('div', { class: 'grow' }, h('div', { class: 'eyebrow' }, icon('flag'), 'Plan'), h('h1', 'Roadmap'),
      h('p', { class: 'lede' }, 'Stages and lanes done, what is being worked on now, and a proposed order for the backlog. Cards marked “proposal” are the Codex\'s suggestion with its reasoning — not decisions. Drag them between horizons to make them yours.')),
      h('a', { class: 'btn primary', href: '#/new?kind=roadmap' }, icon('plus'), 'New roadmap item')),
    wrap);
}

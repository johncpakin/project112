// Interactive top-down map: nodes are entries (camps, places, encounters…), lines are trail entries (solid)
// and "leads-to" links (dashed). Drag nodes to move them (saved), drag the background to pan, scroll to zoom.
import { mapEdges } from '/shared/mapEdges.js';
import { KINDS, STATUSES } from '/shared/kinds.js';
import { h, icon, kindIcon, kindColor, statusOf, statusChip, kindChip, api, toast, openModal, confirmBox } from '../ui.js';

const NS = 'http://www.w3.org/2000/svg';
const s = (tag, attrs = {}, ...kids) => { const el = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) if (v != null) el.setAttribute(k, v); el.append(...kids.filter(Boolean)); return el; };
const R = { camp: 24, place: 13, encounter: 15, objective: 14, boss: 18 };
const radius = (n) => (n.kind === 'place' && n.fields?.node_type === 'placeholder' ? 10 : n.kind === 'place' && n.fields?.node_type === 'spawn' ? 20 : R[n.kind] || 15);
const hash = (str) => { let x = 0; for (const c of str) x = (x * 31 + c.charCodeAt(0)) | 0; return x; };

function windingPath(a, b, seed) {
  // a gentle S-bend so trails read as winding paths rather than straight lines
  const dx = b.x - a.x; const dy = b.y - a.y; const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len; const ny = dx / len;
  const k = ((seed % 7) - 3) / 3 || 0.6;
  const w = Math.min(46, len * 0.16) * k;
  const c1 = { x: a.x + dx * 0.33 + nx * w, y: a.y + dy * 0.33 + ny * w };
  const c2 = { x: a.x + dx * 0.66 - nx * w, y: a.y + dy * 0.66 - ny * w };
  return `M${a.x},${a.y} C${c1.x},${c1.y} ${c2.x},${c2.y} ${b.x},${b.y}`;
}

export async function mapView(ctx) {
  const name = ctx.params[0] || sessionStorage.getItem('codex.map') || 'world';
  sessionStorage.setItem('codex.map', name);
  ctx.crumbs([{ label: 'Map', href: '#/map' }, { label: name }]);
  const maps = await api.get('/api/maps');
  async function fetchMap() {
    const map = await api.get(`/api/maps/${name}`);
    return { ...map, edges: mapEdges(map, ctx.state.bySlug) };
  }
  let data = await fetchMap();

  const svg = s('svg', { class: 'map' });
  const defs = s('defs');
  defs.innerHTML = `<radialGradient id="mglow"><stop offset="0" stop-color="#ffd2a8" stop-opacity=".55"/><stop offset="1" stop-color="#ffd2a8" stop-opacity="0"/></radialGradient>
    <pattern id="mgrid" width="40" height="40" patternUnits="userSpaceOnUse"><path d="M40 0H0V40" fill="none" stroke="#1d2925" stroke-width="1"/></pattern>
    <marker id="marrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="#7f8f86"/></marker>`;
  const root = s('g'); const gGrid = s('rect', { x: -4000, y: -4000, width: 9000, height: 9000, fill: 'url(#mgrid)' });
  const gEdges = s('g'); const gNodes = s('g');
  root.append(gGrid, gEdges, gNodes); svg.append(defs, root);
  const view = { tx: 0, ty: 0, k: 1 };
  const applyView = () => {
    root.setAttribute('transform', `translate(${view.tx},${view.ty}) scale(${view.k})`);
    // Keep route labels readable on the full map. Scale caps keep neighbouring
    // stops distinct on narrower displays.
    const cap = name === 'world' ? 1.55 : 1.15;
    const boost = Math.max(1, Math.min(cap, 0.84 / view.k));
    gNodes.style.setProperty('--map-boost', boost);
  };
  let selected = null; let linkFrom = null; let linking = false;

  const side = h('div', { class: 'map-side' });
  const help = h('div', { class: 'map-help' });
  const linkBtn = h('button', { class: 'btn sm', onclick: () => setLinking(!linking) }, icon('link'), 'Connect');
  const wrap = h('div', { class: 'map-wrap' }, svg,
    h('div', { class: 'map-tools' },
      h('div', { class: 'tabs' }, [...new Set(['world', 'spider', ...maps.map((m) => m.map), name])].map((m) => h('button', { class: m === name ? 'on' : '', onclick: () => { location.hash = `#/map/${m}`; } }, m))),
      h('button', { class: 'btn sm', title: 'Start a new, empty map', onclick: newMap }, icon('plus'), 'Map'),
      linkBtn,
      h('button', { class: 'btn sm', onclick: newPlace }, icon('pin'), 'New place'),
      h('button', { class: 'btn sm', onclick: () => fit() }, 'Fit')),
    side, help);

  function setLinking(v) {
    linking = v; linkFrom = null; linkBtn.classList.toggle('on', v); wrap.classList.toggle('linking', v); draw(); drawHelp();
  }
  function drawHelp() {
    help.textContent = linking ? (linkFrom ? `Now click the place this trail leads to (from “${byslug(linkFrom).title}”). Esc cancels.` : 'Click the place the new trail starts from.')
      : 'Drag places to move them · drag the background to pan · scroll to zoom · click a place or a trail for details';
  }
  const byslug = (sl) => data.nodes.find((n) => n.slug === sl);

  function toMap(ev) {
    const r = svg.getBoundingClientRect();
    return { x: (ev.clientX - r.left - view.tx) / view.k, y: (ev.clientY - r.top - view.ty) / view.k };
  }
  function fit(focus) {
    const r = svg.getBoundingClientRect();
    const TOP = 58; const BOT = 70;
    const W = r.width - 340; const H = r.height - TOP - BOT;
    if (!data.nodes.length) { view.k = 1; view.tx = W / 2 - 500; view.ty = H / 2 - 360; return applyView(); }
    if (focus) { view.k = 1.2; view.tx = W / 2 - focus.x * view.k; view.ty = TOP + H / 2 - focus.y * view.k; return applyView(); }
    const xs = data.nodes.map((n) => n.x); const ys = data.nodes.map((n) => n.y);
    const minX = Math.min(...xs) - 80; const maxX = Math.max(...xs) + 80; const minY = Math.min(...ys) - 70; const maxY = Math.max(...ys) + 80;
    view.k = Math.min(W / (maxX - minX), H / (maxY - minY), 1.6);
    view.tx = (W - (maxX - minX) * view.k) / 2 - minX * view.k + 10; view.ty = TOP + (H - (maxY - minY) * view.k) / 2 - minY * view.k;
    applyView();
  }

  function draw() {
    gEdges.replaceChildren(); gNodes.replaceChildren();
    for (const ed of data.edges) {
      const a = byslug(ed.from); const b = byslug(ed.to);
      if (!a || !b) continue;
      const d = ed.type === 'trail' ? windingPath(a, b, hash(ed.slug)) : `M${a.x},${a.y} L${b.x},${b.y}`;
      const st = ed.type === 'trail' ? statusOf(ed.status) : null;
      const isSel = selected && selected.type === 'edge' && (selected.key === (ed.slug || `l${ed.id}`));
      const g = s('g', { class: 'edge-g' });
      if (ed.type === 'trail') {
        g.append(s('path', { d, class: 'edge', stroke: '#0a0e0d', 'stroke-width': 11 }));
        g.append(s('path', { d, class: 'edge', stroke: st.color, 'stroke-width': isSel ? 6 : 4.5, 'stroke-dasharray': ['idea', 'planned'].includes(ed.status) ? '10 7' : null, opacity: 0.95 }));
        g.append(s('path', { d, class: 'edge', stroke: '#f3e2c2', 'stroke-width': 1, opacity: 0.35, 'stroke-dasharray': '2 9' }));
      } else {
        g.append(s('path', { d, class: 'edge', stroke: isSel ? '#e48a4c' : '#6f8078', 'stroke-width': isSel ? 3 : 2, 'stroke-dasharray': '5 6', 'marker-end': 'url(#marrow)', opacity: 0.9 }));
      }
      const hit = s('path', { d, class: 'edge-hit' });
      hit.addEventListener('click', (ev) => { ev.stopPropagation(); select({ type: 'edge', key: ed.slug || `l${ed.id}`, edge: ed }); });
      g.append(hit);
      if (ed.type === 'link' && ed.note && ed.note.length > 8) {
        const mx = (a.x + b.x) / 2; const my = (a.y + b.y) / 2;
        g.append(s('text', { x: mx, y: my - 6, 'text-anchor': 'middle', class: 'edge-label' }, ed.note.length > 46 ? ed.note.slice(0, 44) + '…' : ed.note));
      }
      gEdges.append(g);
    }
    for (const n of data.nodes) {
      const r = radius(n); const col = kindColor(n.kind); const st = statusOf(n.status);
      const isSel = selected?.type === 'node' && selected.slug === n.slug;
      const g = s('g', { class: 'node' + (isSel || linkFrom === n.slug ? ' sel' : ''), transform: `translate(${n.x},${n.y})`, 'data-slug': n.slug });
      g.append(s('circle', { class: 'halo', r: r + 18, fill: 'url(#mglow)' }));
      if (n.kind === 'camp') g.append(s('circle', { r: r + 9, fill: 'none', stroke: col, 'stroke-opacity': 0.25, 'stroke-width': 1, 'stroke-dasharray': '3 4' }));
      g.append(s('circle', { r, fill: '#0e1513', stroke: st.color, 'stroke-width': n.status === 'idea' ? 2 : 3, 'stroke-dasharray': n.status === 'idea' ? '4 3' : null }));
      g.append(s('circle', { r: r - 3, fill: col, 'fill-opacity': n.kind === 'place' && n.fields?.node_type === 'placeholder' ? 0.18 : 0.32 }));
      if (r >= 13) {
        const ic = kindIcon(n.kind); const sz = r * 1.05;
        ic.setAttribute('x', -sz / 2); ic.setAttribute('y', -sz / 2); ic.setAttribute('width', sz); ic.setAttribute('height', sz);
        ic.setAttribute('color', '#f3ead6'); ic.style.pointerEvents = 'none'; g.append(ic);
      }
      const leg = n.kind === 'camp' && data.edges.find(e => e.to === n.slug && /^[A-G] · /.test(e.title));
      const title = n.title.replace(/^Leg [A-G] · /, '').replace(/^Camp 1 — /, '').replace(/^Blackwood Generator Camp$/, 'Generator Camp');
      const label = leg ? leg.title.slice(0, 4) + title : title;
      // Keep the stop name clear of the nearby destination at the side of each map.
      const above = n.fields?.node_type === 'small-camp' && data.nodes.some(c =>
        c.kind === 'camp' && Math.abs(c.x - n.x) < 220 && Math.abs(c.y - n.y) < 60);
      const labels = s('g', { style: 'transform: scale(var(--map-boost, 1))' });
      labels.append(s('text', { y: above ? -r - 8 : r + 16, 'text-anchor': 'middle' }, label.length > 34 ? label.slice(0, 32) + '…' : label));
      if (n.kind === 'camp' || (n.kind === 'place' && n.fields?.node_type === 'spawn')) labels.append(s('text', { y: r + 30, 'text-anchor': 'middle', class: 'sub' }, st.label));
      g.append(labels);
      attachNodeDrag(g, n);
      gNodes.append(g);
    }
  }

  function attachNodeDrag(g, n) {
    g.addEventListener('pointerdown', (ev) => {
      ev.stopPropagation();
      if (linking) return;
      const start = toMap(ev); const ox = n.x; const oy = n.y; let moved = false;
      g.setPointerCapture(ev.pointerId);
      const move = (e2) => {
        const p = toMap(e2); const dx = p.x - start.x; const dy = p.y - start.y;
        if (!moved && Math.hypot(dx, dy) * view.k < 4) return;
        moved = true; n.x = Math.round(ox + dx); n.y = Math.round(oy + dy); draw();
      };
      const up = async () => {
        g.removeEventListener('pointermove', move); g.removeEventListener('pointerup', up);
        if (!moved) { select({ type: 'node', slug: n.slug }); return; }
        try { await api.put(`/api/maps/${name}/nodes/${n.slug}`, { x: n.x, y: n.y }); } catch (err) { toast(err.message, true); }
      };
      g.addEventListener('pointermove', move); g.addEventListener('pointerup', up);
    });
    g.addEventListener('click', (ev) => {
      ev.stopPropagation();
      if (!linking) return;
      if (!linkFrom) { linkFrom = n.slug; draw(); drawHelp(); return; }
      if (linkFrom === n.slug) return;
      const from = byslug(linkFrom); linkFrom = null; setLinking(false);
      connect(from, n);
    });
  }

  async function connect(a, b) {
    const title = h('input', { class: 'in', value: `${a.title.replace(/^Leg [A-G] · /, '')} → ${b.title.replace(/^Leg [A-G] · /, '')}` });
    const risk = h('select', { class: 'in' }, ['unknown', 'safer', 'balanced', 'dangerous'].map((r) => h('option', { value: r }, r)));
    const close = openModal([h('h2', 'Connect two places'), h('p', { class: 'muted', style: { margin: 0 } }, `From “${a.title}” to “${b.title}”.`),
      h('label', { class: 'f' }, 'Trail name', title), h('label', { class: 'f' }, 'Risk', risk),
      h('div', { class: 'row', style: { 'justify-content': 'flex-end' } },
        h('button', { class: 'btn ghost', onclick: () => close() }, 'Cancel'),
        h('button', { class: 'btn', title: 'A dashed concept line with no entry of its own', onclick: async () => { close(); await api.post('/api/links', { from: a.slug, to: b.slug, relation: 'leads-to' }); toast('Linked'); await reload(); } }, 'Just a dashed link'),
        h('button', { class: 'btn primary', onclick: async () => { close(); const t = await api.post('/api/entries', { kind: 'trail', title: title.value || 'Trail', status: 'idea', source: 'owner, via the Codex map', fields: { from: a.slug, to: b.slug, risk: risk.value, maps: [name] } }); toast(`Trail “${t.title}” created`); await ctx.refresh(); await reload(); select({ type: 'edge', key: t.slug, edge: data.edges.find((x) => x.slug === t.slug) }); } }, 'Create trail entry'))]);
  }

  async function reload() { data = await fetchMap(); draw(); drawSide(); }

  function select(sel) { selected = sel; draw(); drawSide(); }

  function palette() {
    const q = h('input', { class: 'in', placeholder: 'Find an entry to place…' });
    const list = h('div', { class: 'mini-list palette' });
    const onMap = new Set(data.nodes.map((n) => n.slug));
    const drawList = () => {
      const t = q.value.toLowerCase();
      const cands = ctx.state.entries.filter((e) => !onMap.has(e.slug) && e.kind !== 'trail' && (!t || e.title.toLowerCase().includes(t)))
        .sort((a, b) => (a.kind === 'camp' ? -1 : 0) - (b.kind === 'camp' ? -1 : 0) || (b.kind === 'place') - (a.kind === 'place') || a.title.localeCompare(b.title)).slice(0, t ? 30 : 14);
      list.replaceChildren(...cands.map((e) => h('a', { class: 'mini', href: 'javascript:void 0', style: { '--k': kindColor(e.kind) }, onclick: async () => {
        const r = svg.getBoundingClientRect(); const c = toMap({ clientX: r.left + (r.width - 340) / 2, clientY: r.top + r.height / 2 });
        await api.put(`/api/maps/${name}/nodes/${e.slug}`, { x: Math.round(c.x + (Math.random() * 60 - 30)), y: Math.round(c.y + (Math.random() * 60 - 30)) });
        toast(`Placed “${e.title}”`); await reload(); select({ type: 'node', slug: e.slug });
      } }, h('span', { class: 'k' }, kindIcon(e.kind)), h('span', { class: 't' }, e.title), h('span', { class: 'when' }, KINDS[e.kind].label))));
    };
    q.oninput = drawList; drawList();
    return h('div', { class: 'panel' }, h('h3', icon('plus'), 'Add to this map'), q, list);
  }

  function drawSide() {
    const kids = [];
    if (selected?.type === 'node') {
      const n = byslug(selected.slug);
      if (n) {
        const edges = data.edges.filter((e) => e.from === n.slug || e.to === n.slug);
        kids.push(h('div', { class: 'panel' },
          h('div', { class: 'row' }, kindChip(n.kind), statusChip(n.status), h('span', { class: 'spacer' }), h('button', { class: 'icon-btn', title: 'Close', onclick: () => select(null) }, icon('x'))),
          h('h3', { style: { 'margin-top': '10px', 'font-size': '20px' } }, n.title),
          n.summary ? h('p', { class: 'small', style: { color: 'var(--ink2)', margin: '0 0 10px' } }, n.summary) : null,
          edges.length ? h('div', { class: 'small muted', style: { 'margin-bottom': '8px' } }, edges.map((e) => {
            const other = byslug(e.from === n.slug ? e.to : e.from);
            return h('div', e.type === 'trail' ? '— ' : '⇢ ', e.type === 'trail' ? h('a', { href: `#/e/${e.slug}` }, e.title) : `${e.from === n.slug ? 'leads to' : 'from'} ${other?.title || ''}`);
          })) : null,
          h('div', { class: 'row' }, h('a', { class: 'btn sm primary', href: `#/e/${n.slug}` }, 'Open entry'),
            h('button', { class: 'btn sm', onclick: () => { setLinking(true); linkFrom = n.slug; draw(); drawHelp(); } }, icon('link'), 'Connect from here'),
            h('button', { class: 'btn sm ghost', title: 'Remove from this map (the entry stays)', onclick: async () => { await api.del(`/api/maps/${name}/nodes/${n.slug}`); selected = null; toast('Removed from the map'); reload(); } }, 'Remove'))));
      }
    } else if (selected?.type === 'edge') {
      const ed = selected.edge;
      const a = byslug(ed.from); const b = byslug(ed.to);
      if (ed.type === 'trail') {
        kids.push(h('div', { class: 'panel' }, h('div', { class: 'row' }, kindChip('trail'), statusChip(ed.status), h('span', { class: 'spacer' }), h('button', { class: 'icon-btn', onclick: () => select(null) }, icon('x'))),
          h('h3', { style: { 'margin-top': '10px', 'font-size': '19px' } }, ed.title), h('p', { class: 'small muted', style: { margin: '0 0 10px' } }, `${a?.title} → ${b?.title}${ed.risk ? ` · risk: ${ed.risk}` : ''}`),
          ed.note ? h('p', { class: 'small muted' }, ed.note) : null,
          h('a', { class: 'btn sm primary', href: `#/e/${ed.slug}` }, 'Open trail')));
      } else {
        kids.push(h('div', { class: 'panel' }, h('div', { class: 'row' }, h('span', { class: 'chip' }, icon('link'), 'leads to'), h('span', { class: 'spacer' }), h('button', { class: 'icon-btn', onclick: () => select(null) }, icon('x'))),
          h('h3', { style: { 'margin-top': '10px' } }, `${a?.title} → ${b?.title}`), ed.note ? h('p', { class: 'small', style: { color: 'var(--ink2)' } }, ed.note) : null,
          h('div', { class: 'row' },
            h('button', { class: 'btn sm primary', onclick: async () => { const t = await api.post('/api/entries', { kind: 'trail', title: `${a.title.replace(/^Leg [A-G] · /, '')} → ${b.title.replace(/^Leg [A-G] · /, '')}`, status: 'idea', summary: ed.note || '', source: 'owner, via the Codex map', fields: { from: a.slug, to: b.slug, risk: 'unknown', maps: [name] } }); await api.del(`/api/links/${ed.id}`); toast('Now a trail entry'); await ctx.refresh(); selected = null; reload(); } }, 'Make it a trail'),
            h('button', { class: 'btn sm danger', onclick: async () => { if (!(await confirmBox('Delete this link?', `${a?.title} → ${b?.title}`))) return; await api.del(`/api/links/${ed.id}`); selected = null; toast('Link deleted'); reload(); } }, 'Delete'))));
      }
    }
    kids.push(palette());
    const legend = h('div', { class: 'panel small' }, h('h3', 'Legend'),
      h('div', { class: 'legend', style: { 'flex-direction': 'column', gap: '4px' } },
        h('span', '━ trail (an entry: click it)  ·  ╌ idea / planned'),
        h('span', '⇢ dashed arrow: a concept link'),
        h('span', 'ring colour = status: ', STATUSES.map((st) => h('span', { class: 'status', style: { '--s': st.color, 'margin-right': '8px' } }, st.label)))));
    kids.push(legend);
    side.replaceChildren(...kids);
  }

  async function newPlace() {
    const t = h('input', { class: 'in', placeholder: 'e.g. The old quarry, Fork at A3' });
    const type = h('select', { class: 'in' }, KINDS.place.fields[0].options.map((o) => h('option', { value: o, selected: o === 'landmark' }, o)));
    const close = openModal([h('h2', 'New place on this map'), h('label', { class: 'f' }, 'Name', t), h('label', { class: 'f' }, 'Type', type),
      h('div', { class: 'row', style: { 'justify-content': 'flex-end' } }, h('button', { class: 'btn ghost', onclick: () => close() }, 'Cancel'),
        h('button', { class: 'btn primary', onclick: async () => {
          if (!t.value.trim()) return t.focus();
          close();
          const e = await api.post('/api/entries', { kind: 'place', title: t.value.trim(), status: 'idea', source: 'owner, via the Codex map', fields: { node_type: type.value } });
          const r = svg.getBoundingClientRect(); const c = toMap({ clientX: r.left + (r.width - 340) / 2, clientY: r.top + r.height / 2 });
          await api.put(`/api/maps/${name}/nodes/${e.slug}`, { x: Math.round(c.x), y: Math.round(c.y) });
          await ctx.refresh(); await reload(); select({ type: 'node', slug: e.slug });
        } }, 'Create'))]);
  }
  function newMap() {
    const t = h('input', { class: 'in', placeholder: 'e.g. eight-legs' });
    const close = openModal([h('h2', 'New map'), h('p', { class: 'muted', style: { margin: 0 } }, 'A map is a layout of entries. Any entry can be on several maps. Name it with lower-case letters, numbers and dashes.'),
      h('label', { class: 'f' }, 'Name', t), h('div', { class: 'row', style: { 'justify-content': 'flex-end' } }, h('button', { class: 'btn primary', onclick: () => { const v = t.value.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, ''); if (!v) return t.focus(); close(); location.hash = `#/map/${v}`; } }, 'Open'))]);
  }

  // pan + zoom
  svg.addEventListener('pointerdown', (ev) => {
    if (ev.button !== 0) return;
    const sx = ev.clientX; const sy = ev.clientY; const ox = view.tx; const oy = view.ty; let moved = false;
    svg.setPointerCapture(ev.pointerId); svg.classList.add('panning');
    const move = (e2) => { if (Math.hypot(e2.clientX - sx, e2.clientY - sy) > 3) moved = true; view.tx = ox + e2.clientX - sx; view.ty = oy + e2.clientY - sy; applyView(); };
    const up = () => { svg.removeEventListener('pointermove', move); svg.removeEventListener('pointerup', up); svg.classList.remove('panning'); if (!moved && selected) select(null); };
    svg.addEventListener('pointermove', move); svg.addEventListener('pointerup', up);
  });
  svg.addEventListener('wheel', (ev) => {
    ev.preventDefault();
    const r = svg.getBoundingClientRect(); const mx = ev.clientX - r.left; const my = ev.clientY - r.top;
    const k2 = Math.min(4, Math.max(0.25, view.k * Math.exp(-ev.deltaY * 0.0015)));
    view.tx = mx - ((mx - view.tx) * k2) / view.k; view.ty = my - ((my - view.ty) * k2) / view.k; view.k = k2; applyView();
  }, { passive: false });
  const onKey = (ev) => { if (ev.key === 'Escape' && linking) setLinking(false); };
  document.addEventListener('keydown', onKey);
  ctx.onDispose(() => document.removeEventListener('keydown', onKey));

  const page = h('div',
    h('div', { class: 'page-h', style: { 'margin-bottom': '12px' } }, h('div', { class: 'grow' }, h('div', { class: 'eyebrow' }, icon('map'), 'World'), h('h1', name === 'world' ? 'The map — as built' : name === 'spider' ? 'The map — seven routes' : `Map: ${name}`),
      h('p', { class: 'lede' }, name === 'world' ? 'Seven trails radiate from the central clearing. Each passes two small camps. The default layout uses game coordinates, with east to the right and south down.'
        : name === 'spider' ? 'Follow routes A–G to seven camps, or cross between A1 and B2 or C2 and D2. Drag places to edit this diagram independently of the world map.' : 'Place entries from the panel on the right; connect them with the Connect button.'))),
    wrap);
  draw(); drawSide(); drawHelp();
  requestAnimationFrame(() => {
    const focus = ctx.query.focus && byslug(ctx.query.focus);
    fit(focus); if (focus) select({ type: 'node', slug: focus.slug });
  });
  window.__map = { get data() { return data; }, select, reload, name, view };
  return page;
}

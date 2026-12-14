// Small DOM toolkit: h(), icons, markdown, chips, modal, toast, API client.
import { KINDS, STATUSES, PRIORITIES } from '/shared/kinds.js';

export function h(tag, attrs, ...kids) {
  const el = tag === 'svg' || attrs?.__svg ? document.createElementNS('http://www.w3.org/2000/svg', tag) : document.createElement(tag);
  if (attrs && typeof attrs === 'object' && !(attrs instanceof Node) && !Array.isArray(attrs)) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === null || v === undefined || v === false || k === '__svg') continue;
      if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k === 'style' && typeof v === 'object') for (const [p, x] of Object.entries(v)) el.style.setProperty(p, x);
      else if (k === 'html') el.innerHTML = v;
      else if (k === 'value' || k === 'checked' || k === 'selected' || k === 'disabled' || k === 'hidden') el[k] = v;
      else el.setAttribute(k, v === true ? '' : String(v));
    }
  } else if (attrs !== undefined) kids.unshift(attrs);
  for (const kid of kids.flat(Infinity)) {
    if (kid === null || kid === undefined || kid === false) continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ───────── icons (24×24, stroke) ─────────
const P = {
  tent: '<path d="M3 20 12 4l9 16Z"/><path d="M12 4v16M9 20l3-6 3 6"/>',
  trail: '<path d="M6 21c0-4 5-4 5-8s-6-3-6-7 3-3 3-3"/><path d="M14 21c0-3 4-4 4-7"/><circle cx="18" cy="6" r="2"/>',
  pin: '<path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21Z"/><circle cx="12" cy="9.5" r="2.5"/>',
  skull: '<path d="M12 3c-4.4 0-8 3.1-8 7.6 0 2.5 1.2 4.2 3 5.3V19a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1v-3.1c1.8-1.1 3-2.8 3-5.3C20 6.1 16.4 3 12 3Z"/><circle cx="9" cy="11" r="1.6"/><circle cx="15" cy="11" r="1.6"/><path d="M10 20v-2M14 20v-2M12 14.5v1.5"/>',
  crown: '<path d="m3 8 4 4 5-7 5 7 4-4-2 11H5Z"/><path d="M5 19h14"/>',
  figure: '<circle cx="12" cy="5" r="2.5"/><path d="M12 8v7M8 11l4-2 4 2M9 21l3-6 3 6"/>',
  film: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7 5v14M17 5v14M3 9h4M3 15h4M17 9h4M17 15h4"/>',
  wave: '<path d="M3 12h2M7 8v8M11 5v14M15 9v6M19 7v10M21 12h0"/>',
  gun: '<path d="M3 9h15l2 2v2h-8l-1 2H8l-1 4H4l1-4-2-1Z"/><path d="M18 9V7"/>',
  dice: '<rect x="4" y="4" width="16" height="16" rx="3"/><circle cx="9" cy="9" r="1.2"/><circle cx="15" cy="15" r="1.2"/><circle cx="15" cy="9" r="1.2"/><circle cx="9" cy="15" r="1.2"/>',
  bolt: '<path d="M13 2 4 14h7l-1 8 9-12h-7Z"/>',
  flame: '<path d="M12 22c4 0 7-2.7 7-7 0-4-3-6-4-10-2 2-2.5 4-2.5 5.5C11 9 10 7 10 5c-3 2.5-5 6-5 10 0 4.3 3 7 7 7Z"/>',
  cloud: '<path d="M7 18a5 5 0 1 1 1-9.9A6 6 0 0 1 19.5 10 4 4 0 0 1 18 18Z"/><path d="m11 18-1.5 3M15 18l-1.5 3"/>',
  eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.2"/>',
  cog: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/>',
  speaker: '<path d="M4 9h4l5-4v14l-5-4H4Z"/><path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11"/>',
  box: '<path d="M3 7.5 12 3l9 4.5v9L12 21l-9-4.5Z"/><path d="m3 7.5 9 4.5 9-4.5M12 12v9"/>',
  flag: '<path d="M5 21V4M5 4h11l-2 4 2 4H5"/>',
  gavel: '<path d="m14 4 6 6M11 7l6 6M12.5 5.5l-4 4 6 6 4-4Z"/><path d="M9 12 3 18l2 2 6-6M3 21h9"/>',
  question: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6V14"/><circle cx="12" cy="17" r=".6"/>',
  spark: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16Z"/><path d="m13.5 6.5 4 4"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 9"/>',
  map: '<path d="m3 6 6-3 6 3 6-3v15l-6 3-6-3-6 3Z"/><path d="M9 3v15M15 6v15"/>',
  board: '<rect x="3" y="4" width="5" height="16" rx="1.5"/><rect x="10" y="4" width="5" height="11" rx="1.5"/><rect x="17" y="4" width="4" height="7" rx="1.5"/>',
  home: '<path d="m3 11 9-7 9 7v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1Z"/>',
  play: '<path d="M7 4.5v15l12-7.5Z" fill="currentColor" stroke="none"/>',
  pause: '<path d="M8 5v14M16 5v14"/>',
  ext: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  book: '<path d="M4 4h6a3 3 0 0 1 3 3v13a2 2 0 0 0-2-2H4Z"/><path d="M20 4h-6a3 3 0 0 0-3 3v13a2 2 0 0 1 2-2h7Z"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/>',
  check: '<path d="m5 12 5 5 9-10"/>',
};
export function icon(name, cls = '') {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('width', '18'); s.setAttribute('height', '18'); s.setAttribute('fill', 'none'); s.setAttribute('stroke', 'currentColor');
  s.setAttribute('stroke-width', '1.8'); s.setAttribute('stroke-linecap', 'round'); s.setAttribute('stroke-linejoin', 'round');
  if (cls) s.setAttribute('class', cls);
  s.innerHTML = P[name] || P.spark;
  return s;
}
export const kindIcon = (kind, cls) => icon(KINDS[kind]?.icon || 'spark', cls);
export const kindColor = (kind) => KINDS[kind]?.color || '#8f8a7a';
export const statusOf = (id) => STATUSES.find((s) => s.id === id) || STATUSES[0];

export function kindChip(kind, asLink = true) {
  const k = KINDS[kind];
  const el = h(asLink ? 'a' : 'span', { class: 'chip kind', style: { '--k': kindColor(kind) }, href: asLink ? `#/k/${kind}` : null }, kindIcon(kind), k?.label || kind);
  return el;
}
export function statusChip(id) { const s = statusOf(id); return h('span', { class: 'chip status-chip', style: { '--s': s.color } }, s.label); }
export function statusDot(id) { const s = statusOf(id); return h('span', { class: 'status', style: { '--s': s.color } }, s.label); }
export function prio(n) { return h('span', { class: 'prio', title: `Priority: ${PRIORITIES[n]?.label || '—'}` }, [1, 2, 3].map((i) => h('i', { class: i <= n ? 'on' : '' }))); }
export function tagChip(t) { return h('a', { class: 'chip tag', href: `#/search/${encodeURIComponent(t)}?tag=1` }, t); }

export function timeAgo(iso) {
  if (!iso) return '';
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 86400 * 7) return `${Math.floor(s / 86400)} d ago`;
  return new Date(iso).toLocaleDateString();
}

// ───────── markdown (small, safe: escapes everything first) ─────────
function inline(s) {
  let t = esc(s);
  const codes = [];
  t = t.replace(/`([^`]+)`/g, (_, c) => { codes.push(c); return `\u0000${codes.length - 1}\u0000`; });
  t = t.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*\w])\*([^*\n]+)\*(?!\w)/g, '$1<em>$2</em>')
    .replace(/(^|\W)_([^_\n]+)_(?!\w)/g, '$1<em>$2</em>')
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, txt, url) => {
      const u = url.replace(/&amp;/g, '&');
      if (!/^(https?:\/\/|#|\/)/.test(u)) return txt;
      const ext = /^https?:/.test(u);
      return `<a href="${esc(u)}"${ext ? ' target="_blank" rel="noopener"' : ''}>${txt}</a>`;
    });
  return t.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${codes[+i]}</code>`);
}
export function md(src) {
  const lines = String(src || '').replace(/\r/g, '').split('\n');
  const out = []; let i = 0;
  const isTable = (l) => /^\s*\|.*\|\s*$/.test(l);
  while (i < lines.length) {
    const l = lines[i];
    if (/^```/.test(l)) {
      const buf = []; i++;
      while (i < lines.length && !/^```/.test(lines[i])) buf.push(lines[i++]);
      i++; out.push(`<pre><code>${esc(buf.join('\n'))}</code></pre>`); continue;
    }
    const hm = /^(#{1,4})\s+(.*)$/.exec(l);
    if (hm) { const n = Math.min(hm[1].length + 1, 4); out.push(`<h${n}>${inline(hm[2])}</h${n}>`); i++; continue; }
    if (/^\s*>/.test(l)) {
      const buf = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) buf.push(lines[i++].replace(/^\s*>\s?/, ''));
      out.push(`<blockquote>${buf.join('\n').split(/\n{2,}/).map((p) => `<p>${inline(p).replace(/\n/g, '<br>')}</p>`).join('')}</blockquote>`); continue;
    }
    if (isTable(l) && i + 1 < lines.length && /^\s*\|[\s:|-]+\|\s*$/.test(lines[i + 1])) {
      const row = (x) => x.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      const head = row(l); i += 2; const body = [];
      while (i < lines.length && isTable(lines[i])) body.push(row(lines[i++]));
      out.push(`<table><thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${body.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`);
      continue;
    }
    if (/^\s*([-*]|\d+\.)\s+/.test(l)) {
      const ordered = /^\s*\d+\./.test(l); const items = [];
      while (i < lines.length && /^\s*([-*]|\d+\.)\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*([-*]|\d+\.)\s+/, ''));
      out.push(`<${ordered ? 'ol' : 'ul'}>${items.map((x) => `<li>${inline(x)}</li>`).join('')}</${ordered ? 'ol' : 'ul'}>`); continue;
    }
    if (!l.trim()) { i++; continue; }
    const buf = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,4}\s|```|\s*>|\s*([-*]|\d+\.)\s+)/.test(lines[i]) && !(isTable(lines[i]) && /^\s*\|[\s:|-]+\|\s*$/.test(lines[i + 1] || ''))) buf.push(lines[i++]);
    out.push(`<p>${inline(buf.join('\n')).replace(/\n/g, '<br>')}</p>`);
  }
  return out.join('\n');
}
export const mdEl = (src, cls = 'md') => h('div', { class: cls, html: md(src) });

// ───────── API ─────────
async function req(method, url, body, raw = false) {
  const opt = { method, headers: {} };
  if (body !== undefined) {
    if (raw) { opt.body = body; opt.headers['Content-Type'] = body.type || 'application/octet-stream'; }
    else { opt.body = JSON.stringify(body); opt.headers['Content-Type'] = 'application/json'; }
  }
  const r = await fetch(url, opt);
  const t = await r.text();
  let d = null; try { d = t ? JSON.parse(t) : null; } catch { d = t; }
  if (!r.ok) throw new Error(d?.error || `${r.status} ${r.statusText}`);
  return d;
}
export const api = {
  get: (u) => req('GET', u), post: (u, b) => req('POST', u, b), patch: (u, b) => req('PATCH', u, b),
  put: (u, b) => req('PUT', u, b), del: (u) => req('DELETE', u), upload: (u, file) => req('POST', u, file, true),
};

// ───────── toast / modal ─────────
let toastT = 0;
export function toast(msg, err = false) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.className = 'toast on' + (err ? ' err' : '');
  clearTimeout(toastT); toastT = setTimeout(() => { t.className = 'toast' + (err ? ' err' : ''); }, err ? 4200 : 2400);
}
export function openModal(content) {
  const m = document.getElementById('modal'); const p = document.getElementById('modal-panel');
  p.replaceChildren(...[content].flat());
  m.hidden = false;
  const close = () => { m.hidden = true; p.replaceChildren(); document.removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  m.querySelector('[data-close]').onclick = close;
  setTimeout(() => p.querySelector('input, textarea, select')?.focus(), 20);
  return close;
}
export function confirmBox(title, text, ok = 'Delete', danger = true) {
  return new Promise((resolve) => {
    let close;
    const done = (v) => { close(); resolve(v); };
    close = openModal([h('h2', title), h('p', { class: 'muted', style: { margin: 0 } }, text),
      h('div', { class: 'row', style: { 'justify-content': 'flex-end' } },
        h('button', { class: 'btn ghost', onclick: () => done(false) }, 'Cancel'),
        h('button', { class: `btn ${danger ? 'danger' : 'primary'}`, onclick: () => done(true) }, ok))]);
  });
}

/** Text input with entry autocomplete. onPick(entry). `entries()` returns the list to search. */
export function entryPicker({ entries, onPick, placeholder = 'Find an entry…', filter = () => true }) {
  const input = h('input', { class: 'in', placeholder, autocomplete: 'off', spellcheck: 'false' });
  const list = h('div', { class: 'ac-list', hidden: true });
  let items = []; let sel = 0;
  const render = () => {
    const q = input.value.trim().toLowerCase();
    if (!q) { list.hidden = true; return; }
    items = entries().filter(filter).filter((e) => e.title.toLowerCase().includes(q) || e.slug.includes(q)).slice(0, 12);
    sel = 0;
    list.replaceChildren(...items.map((e, i) => h('button', { type: 'button', class: i === sel ? 'on' : '', style: { '--k': kindColor(e.kind) }, onmousedown: (ev) => { ev.preventDefault(); pick(e); } },
      h('span', { style: { color: kindColor(e.kind) } }, kindIcon(e.kind)), h('span', { class: 'grow' }, e.title), h('span', { class: 'muted small' }, KINDS[e.kind]?.label || e.kind))));
    list.hidden = !items.length;
  };
  const pick = (e) => { input.value = ''; list.hidden = true; onPick(e); };
  input.addEventListener('input', render);
  input.addEventListener('blur', () => setTimeout(() => { list.hidden = true; }, 120));
  input.addEventListener('keydown', (e) => {
    if (list.hidden) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length; [...list.children].forEach((c, i) => c.classList.toggle('on', i === sel)); }
    if (e.key === 'Enter') { e.preventDefault(); if (items[sel]) pick(items[sel]); }
  });
  return h('div', { class: 'ac' }, input, list);
}

import { h, icon, api, toast, openModal, confirmBox, timeAgo, kindColor, kindIcon } from '../ui.js';

const badge = (v) => v === true ? h('span', { class: 'chip badge-ok' }, 'commercial OK') : v === false ? h('span', { class: 'chip badge-nc' }, 'non-commercial / hold') : h('span', { class: 'chip badge-q' }, 'unclear — check');

function assetForm(a = {}, onSave) {
  const f = {};
  const inp = (k, ph = '') => (f[k] = h('input', { class: 'in', value: a[k] || '', placeholder: ph }));
  const ok = h('select', { class: 'in' }, [['', 'Unknown / check'], ['true', 'Yes'], ['false', 'No']].map(([v, l]) => h('option', { value: v, selected: String(a.commercial_ok ?? '') === v }, l)));
  const notes = h('textarea', { class: 'in', rows: 3 }, a.notes || '');
  const close = openModal([h('h2', a.id ? 'Edit asset' : 'Add an asset'),
    h('label', { class: 'f' }, 'Path (in the repo) or folder', inp('path', 'public/models/… or assets/raw/…')),
    h('div', { class: 'row' }, h('label', { class: 'f grow' }, 'Title', inp('title')), h('label', { class: 'f grow' }, 'Type', inp('type', 'model, audio, texture…'))),
    h('div', { class: 'row' }, h('label', { class: 'f grow' }, 'Licence', inp('licence', 'CC0, CC-BY-4.0…')), h('label', { class: 'f grow' }, 'Author', inp('author'))),
    h('label', { class: 'f' }, 'Source URL', inp('source_url', 'https://…')),
    h('label', { class: 'f' }, 'Commercial use OK?', ok),
    h('label', { class: 'f' }, 'Notes', notes),
    h('div', { class: 'row', style: { 'justify-content': 'flex-end' } }, h('button', { class: 'btn ghost', onclick: () => close() }, 'Cancel'),
      h('button', { class: 'btn primary', onclick: async () => {
        const data = Object.fromEntries(Object.entries(f).map(([k, el]) => [k, el.value.trim()]));
        if (!data.path) return f.path.focus();
        data.commercial_ok = ok.value === '' ? null : ok.value === 'true'; data.notes = notes.value;
        try { a.id ? await api.patch(`/api/assets/${a.id}`, data) : await api.post('/api/assets', data); close(); toast('Saved'); onSave(); } catch (e) { toast(e.message, true); }
      } }, 'Save'))]);
}

export async function assetsView(ctx) {
  ctx.crumbs([{ label: 'Assets & credits' }]);
  const all = await api.get('/api/assets');
  const f = { lic: ctx.query.lic || 'all', q: '' };
  const counts = { nc: all.filter((a) => a.commercial_ok === false).length, unk: all.filter((a) => a.commercial_ok === null).length, ok: all.filter((a) => a.commercial_ok === true).length };
  const body = h('tbody');
  const draw = () => {
    const q = f.q.toLowerCase();
    const list = all.filter((a) => (f.lic === 'all' || (f.lic === 'ok' && a.commercial_ok === true) || (f.lic === 'nc' && a.commercial_ok === false) || (f.lic === 'unk' && a.commercial_ok === null))
      && (!q || `${a.path} ${a.title} ${a.licence} ${a.author} ${a.notes}`.toLowerCase().includes(q)))
      .sort((a, b) => (a.commercial_ok === false ? 0 : a.commercial_ok === null ? 1 : 2) - (b.commercial_ok === false ? 0 : b.commercial_ok === null ? 1 : 2) || a.path.localeCompare(b.path));
    body.replaceChildren(...list.map((a) => h('tr', { class: a.commercial_ok === false ? 'nc' : a.commercial_ok === null ? 'unk' : '' },
      h('td', h('div', { class: 't' }, a.title || '—'), h('div', { class: 'nt' }, a.type)),
      h('td', { class: 'path' }, a.path.replace(/\//g, '/\u200b')),
      h('td', a.licence || h('span', { class: 'muted' }, 'not recorded'), a.author ? h('div', { class: 'nt' }, a.author) : null),
      h('td', badge(a.commercial_ok)),
      h('td', a.notes ? h('div', { class: 'nt', style: { color: 'var(--ink2)' } }, a.notes) : null, a.source_url ? h('a', { class: 'small', href: a.source_url, target: '_blank', rel: 'noopener' }, 'source ', icon('ext')) : null),
      h('td', a.entries.map((e) => h('a', { class: 'chip', href: `#/e/${e.slug}`, style: { 'margin': '0 4px 4px 0' } }, h('span', { style: { color: kindColor(e.kind), display: 'inline-flex' } }, kindIcon(e.kind)), e.title))),
      h('td', { style: { 'white-space': 'nowrap' } }, h('button', { class: 'icon-btn', title: 'Edit', onclick: () => assetForm(a, () => ctx.route()) }, icon('edit')),
        h('button', { class: 'icon-btn', title: 'Delete', onclick: async () => { if (await confirmBox('Delete this asset record?', `${a.path} — the file itself is not touched.`)) { await api.del(`/api/assets/${a.id}`); ctx.route(); } } }, icon('trash'))))));
  };
  const tabs = h('div', { class: 'tabs' }, [['all', `All ${all.length}`], ['nc', `Non-commercial ${counts.nc}`], ['unk', `Unclear ${counts.unk}`], ['ok', `Commercial OK ${counts.ok}`]].map(([v, l]) =>
    h('button', { class: f.lic === v ? 'on' : '', onclick: (e) => { f.lic = v; [...e.target.parentNode.children].forEach((b) => b.classList.toggle('on', b === e.target)); draw(); } }, l)));
  draw();
  return h('div',
    h('div', { class: 'page-h' }, h('div', { class: 'grow' }, h('div', { class: 'eyebrow' }, icon('box'), 'Assets'), h('h1', 'Assets & credits'),
      h('p', { class: 'lede' }, 'Every downloaded model, sound and texture we know about, with its licence. Non-commercial and doubtful ones are listed first and tinted so they cannot be missed.')),
      h('button', { class: 'btn primary', onclick: () => assetForm({}, () => ctx.route()) }, icon('plus'), 'Add asset')),
    counts.nc || counts.unk ? h('div', { class: 'banner down' }, h('span', { class: 'dot' }), h('div', { class: 'grow' },
      h('b', `${counts.nc} non-commercial or on hold · ${counts.unk} with an unclear licence`),
      h('div', { class: 'small muted' }, 'Fine while the game is free. Before any sale: replace the bumstrum FP arms (five gun rigs), the soldier mutation and FN509, and check the deadman zombie\'s "Sketchfab Standard" licence.'))) : null,
    h('div', { class: 'filters' }, icon('search'), h('input', { class: 'in', placeholder: 'Filter…', oninput: (e) => { f.q = e.target.value; draw(); } }), tabs),
    h('div', { style: { 'overflow-x': 'auto' } }, h('table', { class: 'atable' }, h('thead', h('tr', ['Asset', 'Path', 'Licence', 'Commercial', 'Notes', 'Used by', ''].map((t) => h('th', t)))), body)));
}

export async function changesView(ctx) {
  ctx.crumbs([{ label: 'Change log' }]);
  const list = await api.get('/api/changes?limit=500');
  return h('div',
    h('div', { class: 'page-h' }, h('div', h('div', { class: 'eyebrow' }, icon('clock'), 'History'), h('h1', 'Change log'), h('p', { class: 'lede' }, 'Every create, edit, link and delete, newest first. The full log is also in codex/data/export.json.'))),
    h('div', { class: 'list-rows feed' }, list.map((c) => h('a', { class: 'mini', href: c.slug ? `#/e/${c.slug}` : '#/changes' },
      h('span', { class: 'chip', style: { 'min-width': '64px', 'justify-content': 'center' } }, c.action), h('span', { class: 't' }, c.summary), h('span', { class: 'when', title: c.at }, timeAgo(c.at))))));
}

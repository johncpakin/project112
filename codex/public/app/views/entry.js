import { KINDS, STATUSES, PRIORITIES, RELATIONS, VOICE_CATEGORIES, BOSS_ONLY_CATEGORIES } from '/shared/kinds.js';
import { h, icon, kindIcon, kindColor, kindChip, statusOf, tagChip, md, mdEl, api, toast, confirmBox, entryPicker, openModal, timeAgo } from '../ui.js';

const relLabel = (id, dir) => { const r = RELATIONS.find((x) => x.id === id); return r ? (dir === 'out' ? r.label : r.inverse) : id; };
const CHAR_FILES = { ch10: 'models/zombie.glb', deadman: 'models/zombie_deadman.glb', boss: 'models/zombie_boss.glb' };

// ───────── typed field display ─────────
function fieldValue(def, v, state) {
  if (v === undefined || v === null || v === '') return null;
  switch (def.type) {
    case 'longtext': return mdEl(String(v));
    case 'number': return h('span', String(v));
    case 'bool': {
      const warn = def.id === 'commercial_ok' ? [v === true, v === false] : def.id === 'hold' ? [false, v === true] : [false, false];
      return h('span', { class: 'chip' + (warn[0] ? ' badge-ok' : warn[1] ? ' badge-nc' : '') }, v === true ? 'Yes' : v === false ? 'No' : 'Unknown');
    }
    case 'select': return h('span', { class: 'chip' }, String(v));
    case 'url': return h('a', { href: v, target: '_blank', rel: 'noopener' }, String(v).replace(/^https?:\/\//, '').slice(0, 60), ' ', icon('ext'));
    case 'path': return h('code', String(v));
    case 'list': return Array.isArray(v) ? h('ul', v.map((x) => h('li', String(x)))) : h('span', String(v));
    case 'ref': { const e = state.bySlug.get(v); return e ? h('a', { href: `#/e/${v}` }, e.title) : h('span', { class: 'muted' }, v); }
    case 'kv': return typeof v === 'object' ? h('table', { class: 'kv' }, Object.entries(v).map(([k, x]) => h('tr', h('th', k), h('td', typeof x === 'object' ? JSON.stringify(x) : String(x))))) : h('span', String(v));
    default: return h('span', String(v));
  }
}

function fieldsPanel(e, state) {
  const defs = KINDS[e.kind]?.fields || [];
  const known = new Set(defs.map((d) => d.id));
  const rows = [];
  for (const d of defs) {
    if (d.type === 'longtext' && ['setting', 'twist', 'behaviour', 'effect', 'notes', 'rationale', 'reasoning', 'context', 'answer', 'phases', 'use', 'need', 'model_needed', 'intended_use', 'levels', 'alternatives'].includes(d.id)) continue; // shown in the main column
    const val = fieldValue(d, e.fields[d.id], state);
    if (val) rows.push(h('div', { class: 'field' }, h('div', { class: 'fl' }, d.label), h('div', { class: 'fv' }, val)));
  }
  for (const [k, v] of Object.entries(e.fields)) if (!known.has(k)) rows.push(h('div', { class: 'field' }, h('div', { class: 'fl' }, k), h('div', { class: 'fv' }, fieldValue({ type: typeof v === 'object' && !Array.isArray(v) ? 'kv' : Array.isArray(v) ? 'list' : 'text' }, v, state))));
  return h('div', { class: 'panel' }, h('h3', `${KINDS[e.kind]?.label || e.kind} details`),
    rows.length ? h('div', { class: 'fields-list' }, rows) : h('p', { class: 'empty' }, 'No details yet. ', h('a', { href: `#/e/${e.slug}/edit` }, 'Add some')));
}
function longFields(e) {
  const defs = KINDS[e.kind]?.fields || [];
  return defs.filter((d) => d.type === 'longtext' && e.fields[d.id]).map((d) => h('div', { class: 'panel' }, h('h3', d.label), mdEl(e.fields[d.id])));
}

// ───────── links ─────────
function linksPanel(e, ctx, reload) {
  const groups = {};
  for (const l of e.links) (groups[`${l.dir}:${l.relation}`] ||= []).push(l);
  const rel = h('select', { class: 'in' }, RELATIONS.map((r) => h('option', { value: r.id, selected: r.id === 'related' }, r.label)));
  const picker = entryPicker({
    entries: () => ctx.state.entries, filter: (x) => x.slug !== e.slug, placeholder: 'Link to…',
    onPick: async (t) => { try { await api.post('/api/links', { from: e.slug, to: t.slug, relation: rel.value }); toast(`Linked to ${t.title}`); reload(); } catch (err) { toast(err.message, true); } },
  });
  return h('div', { class: 'panel' }, h('h3', icon('link'), 'Links', h('span', { class: 'n' }, e.links.length)),
    Object.keys(groups).length ? Object.entries(groups).map(([k, ls]) => h('div', { class: 'links-group' },
      h('div', { class: 'rel' }, relLabel(ls[0].relation, ls[0].dir)),
      ls.map((l) => h('div', { class: 'link-row' },
        h('span', { style: { color: kindColor(l.kind), display: 'inline-flex' } }, kindIcon(l.kind)),
        h('a', { href: `#/e/${l.slug}`, title: l.note || '' }, l.title),
        h('span', { class: 'status', style: { '--s': statusOf(l.status).color }, title: statusOf(l.status).label }, ''),
        h('button', { class: 'icon-btn x', title: 'Remove link', onclick: async () => { await api.del(`/api/links/${l.id}`); toast('Link removed'); reload(); } }, icon('x')))))) : h('p', { class: 'empty' }, 'Not linked to anything yet.'),
    h('div', { class: 'add-link' }, rel, picker, h('span')));
}

// ───────── assets ─────────
function assetsPanel(e, reload) {
  const badge = (a) => a.commercial_ok === true ? h('span', { class: 'chip badge-ok' }, 'commercial OK') : a.commercial_ok === false ? h('span', { class: 'chip badge-nc' }, 'non-commercial') : h('span', { class: 'chip badge-q' }, 'licence unclear');
  const attach = async () => {
    const all = await api.get('/api/assets');
    const sel = h('select', { class: 'in' }, all.map((a) => h('option', { value: a.id }, `${a.title || a.path} — ${a.path}`)));
    const role = h('input', { class: 'in', placeholder: 'role (e.g. model, reference)' });
    const close = openModal([h('h2', 'Attach an asset'), h('p', { class: 'muted', style: { margin: 0 } }, 'Pick a file from the Assets list. Add new files with licences on the Assets page.'),
      h('label', { class: 'f' }, 'Asset', sel), h('label', { class: 'f' }, 'Role', role),
      h('div', { class: 'row', style: { 'justify-content': 'flex-end' } }, h('a', { class: 'btn ghost', href: '#/assets', onclick: () => close() }, 'Assets page'),
        h('button', { class: 'btn primary', onclick: async () => { await api.post(`/api/entries/${e.slug}/assets`, { asset_id: Number(sel.value), role: role.value }); close(); toast('Asset attached'); reload(); } }, 'Attach'))]);
  };
  return h('div', { class: 'panel' }, h('h3', icon('box'), 'Assets', h('span', { class: 'n' }, e.assets.length), h('span', { class: 'spacer' }), h('button', { class: 'btn sm', onclick: attach }, icon('plus'), 'Attach')),
    e.assets.length ? e.assets.map((a) => h('div', { class: 'link-row', style: { 'align-items': 'flex-start' } },
      h('div', { class: 'grow' }, h('div', { style: { 'font-weight': 600, 'font-size': '14px' } }, a.title || a.path), h('div', { class: 'small muted' }, a.licence || 'licence not recorded', a.author ? ` · ${a.author}` : ''),
        h('div', { class: 'row', style: { 'margin-top': '4px' } }, badge(a), a.source_url ? h('a', { class: 'small', href: a.source_url, target: '_blank', rel: 'noopener' }, 'source ', icon('ext')) : null)),
      h('button', { class: 'icon-btn x', title: 'Detach', onclick: async () => { await api.del(`/api/entries/${e.slug}/assets/${a.id}`); reload(); } }, icon('x')))) : h('p', { class: 'empty' }, 'No files attached.'));
}

// ───────── maps ─────────
function mapsPanel(e, reload) {
  const sel = h('select', { class: 'in', style: { width: 'auto' } }, ['world', 'spider'].filter((m) => !e.maps.some((x) => x.map === m)).map((m) => h('option', { value: m }, m)));
  return h('div', { class: 'panel' }, h('h3', icon('map'), 'On the map'),
    e.maps.length ? h('div', { class: 'row' }, e.maps.map((m) => h('a', { class: 'chip', href: `#/map/${m.map}?focus=${e.slug}` }, icon('pin'), m.map))) : h('p', { class: 'empty' }, 'Not placed on a map.'),
    sel.children.length ? h('div', { class: 'row', style: { 'margin-top': '8px' } }, sel, h('button', { class: 'btn sm', onclick: async () => { await api.put(`/api/maps/${sel.value}/nodes/${e.slug}`, { x: 500 + Math.random() * 80 - 40, y: 360 + Math.random() * 80 - 40 }); toast(`Placed on the ${sel.value} map`); reload(); } }, 'Place on map')) : null);
}

// ───────── live numbers from the game files ─────────
async function livePanel(e) {
  const f = e.fields;
  const want = (e.kind === 'zombie' || e.kind === 'boss') && f.game_type ? 'enemy' : e.kind === 'weapon' && f.weapon_id ? 'weapon' : e.kind === 'camp' && f.world_id === 'survivor' ? 'camp' : null;
  if (!want) return null;
  const panel = h('div', { class: 'panel live' }, h('h3', 'From the game files', h('span', { class: 'pill' }, 'live')), h('p', { class: 'empty' }, 'Reading the game configs…'));
  api.get('/api/game/live').then((L) => {
    const rows = [];
    let src = '';
    if (want === 'enemy') {
      const t = L.enemies?.types?.[f.game_type];
      src = `src/enemies/config.js → TYPES.${f.game_type}`;
      if (t) for (const k of ['hp', 'damage', 'speed', 'moveClip', 'burstClip', 'attackRange', 'attackCooldown', 'turnRate', 'screamChance', 'radius']) if (t[k] !== undefined) rows.push([k, t[k]]);
      if (t?.attacks) rows.push(['attacks', t.attacks.map((a) => `${a.clip} ×${a.damageScale} (${Math.round(a.weight * 100)}%)`).join(', ')]);
      if (f.game_type === 'boss' && L.game?.game?.camp?.boss) { const b = L.game.game.camp.boss; rows.push(['boss name', b.name], ['arrives on wave', b.wave]); }
      if (!t) rows.push(['', L.enemies?.error || `No TYPES.${f.game_type} in the config (not in the game yet).`]);
    } else if (want === 'weapon') {
      const w = (L.weapons?.weapons || []).find((x) => x.id === f.weapon_id);
      src = `src/weapons/defs/${w?.file || '?'}`;
      if (w) for (const k of ['name', 'fireMode', 'damage', 'pellets', 'rpm', 'magSize', 'reserveStart', 'reserveMax', 'range', 'penetration', 'noiseScale']) if (w[k] !== undefined) rows.push([k, w[k]]);
      else rows.push(['', 'Not found in the weapon defs.']);
    } else if (want === 'camp') {
      const c = L.game?.game?.camp;
      src = 'src/game/config.js → GAME.camp';
      if (c) { rows.push(['maxWaves', c.maxWaves], ['breather (s)', c.breather], ['maxAlive', c.maxAlive]); (c.waves || []).forEach((w, i) => rows.push([`wave ${i + 1}`, Object.entries(w.count || {}).map(([k, n]) => `${n} ${k}`).join(', ') + (w.hpScale ? ` · hp ×${w.hpScale}` : '')])); }
    }
    const fmt = (v) => (Array.isArray(v) ? v.join(' – ') : typeof v === 'object' ? JSON.stringify(v) : String(v));
    panel.replaceChildren(h('h3', 'From the game files', h('span', { class: 'pill' }, 'live')), h('p', { class: 'small muted', style: { margin: '0 0 8px' } }, src, ' — read just now, so it reflects the latest changes to the game.'),
      h('table', { class: 'kv' }, rows.map(([k, v]) => h('tr', h('th', k), h('td', fmt(v))))));
  }).catch((err) => panel.replaceChildren(h('h3', 'From the game files'), h('p', { class: 'empty' }, err.message)));
  return panel;
}

// ───────── voice coverage for an enemy ─────────
export function wantedCategories(gameType, lab) {
  const vc = lab?.voiceConfig;
  if (vc?.categories?.length) {
    const boss = new Set(BOSS_ONLY_CATEGORIES);
    return gameType === 'boss' ? ['idle', 'attack', 'hurt', 'death', ...vc.categories.filter((c) => boss.has(c))] : vc.categories.filter((c) => !boss.has(c));
  }
  return gameType === 'boss' ? VOICE_CATEGORIES.boss : VOICE_CATEGORIES.regular;
}
/** What a game type has: sounds per exported category, and which wanted moments are covered — directly, through the
 *  game's alias list (src/audio/config.js aliases) or by first word ('roar_big' answers 'roar'). */
export function voiceCoverage(gameType, lab) {
  const creatures = Object.entries(lab.manifest?.creatures || {}).filter(([, c]) => String(c.gameType || '').toLowerCase() === gameType);
  const have = {};
  for (const [id, c] of creatures) for (const [cat, files] of Object.entries(c.sounds || {})) for (const f of files) (have[cat] ||= []).push({ id, file: f, url: `/game/audio/zombies/${id}/${f}` });
  const wanted = wantedCategories(gameType, lab);
  const aliases = lab.voiceConfig?.aliases || {};
  const answers = (cat) => Object.keys(have).find((k) => k === cat || k.split('_')[0] === cat) || (aliases[cat] || []).map((a) => Object.keys(have).find((k) => k === a || k.split('_')[0] === a)).find(Boolean);
  const via = Object.fromEntries(wanted.map((c) => [c, answers(c) || null]));
  const total = Object.values(have).reduce((a, x) => a + x.length, 0);
  return { creatures, have, wanted, total, via, covered: wanted.filter((c) => via[c]), missing: wanted.filter((c) => !via[c]) };
}
export function playBtn(url, label) {
  const b = h('button', { class: 'snd', type: 'button', title: url }, icon('play'), h('span', label));
  b.onclick = () => {
    const a = window.__codexAudio || (window.__codexAudio = new Audio());
    document.querySelectorAll('.snd.playing').forEach((x) => x.classList.remove('playing'));
    a.src = url; a.currentTime = 0; a.play().catch(() => toast('Could not play that file', true));
    b.classList.add('playing'); a.onended = () => b.classList.remove('playing');
  };
  return b;
}
async function voicePanel(e) {
  const gt = e.fields.game_type;
  if (!(e.kind === 'zombie' || e.kind === 'boss')) return null;
  const panel = h('div', { class: 'panel' }, h('h3', icon('wave'), 'Voice'), h('p', { class: 'empty' }, 'Checking the Creature Lab exports…'));
  api.get('/api/lab').then((lab) => {
    if (!gt) { panel.replaceChildren(h('h3', icon('wave'), 'Voice'), h('p', { class: 'empty' }, 'Not in the game yet, so no game type to voice. When it gets one (fields → game type), Creature Lab sounds exported for that type will show here.'), h('a', { class: 'btn sm', href: '#/voices' }, 'Voices page')); return; }
    const cov = voiceCoverage(gt, lab);
    panel.replaceChildren(
      h('h3', icon('wave'), 'Voice', h('span', { class: 'spacer' }), cov.total ? h('span', { class: 'chip badge-ok' }, `has ${cov.total} sound${cov.total > 1 ? 's' : ''}`) : h('span', { class: 'chip badge-nc' }, 'needs voice')),
      h('p', { class: 'small muted', style: { margin: '0 0 10px' } }, `Sounds come from Creature Lab creatures whose game type is “${gt}”: `, cov.creatures.length ? cov.creatures.map(([id, c]) => c.name).join(', ') : 'none yet', '.'),
      h('table', { class: 'kv' }, cov.wanted.map((cat) => h('tr', h('th', cat), h('td', cov.via[cat] ? h('div', cov.via[cat] !== cat ? h('div', { class: 'small muted' }, `answered by “${cov.via[cat]}”`) : null, h('div', { class: 'sounds' }, cov.have[cov.via[cat]].map((s) => playBtn(s.url, s.file)))) : h('span', { class: 'muted' }, 'missing'))))),
      h('div', { class: 'row', style: { 'margin-top': '10px' } }, h('a', { class: 'btn sm', href: '#/voices' }, 'Voices page'), h('a', { class: 'btn sm', href: lab.studio.url, target: '_blank', rel: 'noopener' }, icon('ext'), 'Open Creature Lab'),
        lab.studio.running ? null : h('span', { class: 'small muted' }, 'Creature Lab is not running — start it with ', h('code', 'npm run studio'))));
  }).catch((err) => panel.replaceChildren(h('h3', 'Voice'), h('p', { class: 'empty' }, err.message)));
  return panel;
}

// ───────── 3D model ─────────
export function modelFor(e) {
  if (e.fields.model) return { path: e.fields.model, clip: null };
  if (e.kind === 'animation') { const c = (e.fields.characters || []).find((x) => CHAR_FILES[x]); if (c) return { path: CHAR_FILES[c], clip: e.fields.clip }; }
  return null;
}
async function modelPanel(e, ctx) {
  const m = modelFor(e);
  if (!m && !['zombie', 'boss', 'character', 'weapon'].includes(e.kind)) return null;
  const wrap = h('div', { class: 'viewer' });
  const { createViewer } = await import('../viewer.js');
  const v = createViewer(wrap, { path: m?.path || null, clip: m?.clip || null, glyph: kindIcon(e.kind, 'glyph'), missing: e.fields.model_needed || (e.fields.raw ? `Raw download not converted yet: ${e.fields.raw}` : 'No game model for this one yet.') });
  ctx.onDispose(() => v.dispose());
  const link = e.kind === 'weapon' ? `#/armoury/${e.slug}` : ['zombie', 'boss', 'character'].includes(e.kind) ? `#/bestiary/${e.slug}` : null;
  return h('div', { class: 'panel', style: { padding: '14px' } }, h('h3', icon('figure'), '3D model', h('span', { class: 'spacer' }), link ? h('a', { class: 'small', href: link }, e.kind === 'weapon' ? 'Armoury' : 'Bestiary') : null), wrap);
}

// ───────── entry page ─────────
export async function entryView(ctx) {
  const slug = ctx.params[0];
  let e;
  try { e = await api.get(`/api/entries/${slug}`); } catch (err) { return h('div', { class: 'panel' }, h('h2', 'Entry not found'), h('p', { class: 'muted' }, err.message), h('a', { href: '#/' }, 'Overview')); }
  const k = KINDS[e.kind] || { label: e.kind, plural: e.kind, fields: [] };
  ctx.crumbs([{ label: k.plural, href: `#/k/${e.kind}` }, { label: e.title }]);
  const reload = async () => { await ctx.refresh(); ctx.route(); };
  const patch = async (p, msg) => { try { await api.patch(`/api/entries/${e.slug}`, p); toast(msg || 'Saved'); await ctx.refresh(); } catch (err) { toast(err.message, true); } };

  const st = statusOf(e.status);
  const statusSel = h('select', { class: 'status-select', style: { '--s': st.color }, title: 'Status', onchange: async (ev) => { ev.target.style.setProperty('--s', statusOf(ev.target.value).color); await patch({ status: ev.target.value }, `Status: ${statusOf(ev.target.value).label}`); } },
    STATUSES.map((s) => h('option', { value: s.id, selected: s.id === e.status }, s.label)));
  const prioSel = h('select', { class: 'in', style: { width: 'auto', padding: '5px 10px', 'font-size': '13.5px' }, title: 'Priority', onchange: (ev) => patch({ priority: Number(ev.target.value) }, 'Priority saved') },
    PRIORITIES.map((p) => h('option', { value: p.id, selected: p.id === e.priority }, `Priority: ${p.label}`)));
  const file = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/gif', hidden: true, onchange: async (ev) => {
    const f = ev.target.files[0]; if (!f) return;
    try { await api.upload(`/api/media?entry=${e.slug}`, f); toast('Image attached'); reload(); } catch (err) { toast(err.message, true); }
  } });
  const del = async () => {
    if (!(await confirmBox(`Delete “${e.title}”?`, `This removes the entry and its ${e.links.length} link(s). The change log keeps a note.${e.seeded ? ' It came from the seed; re-seeding will not bring it back.' : ''}`))) return;
    await api.del(`/api/entries/${e.slug}`); toast('Deleted'); await ctx.refresh(); location.hash = `#/k/${e.kind}`;
  };

  const hero = h('section', { class: 'entry-hero with-art', style: { '--k': k.color || kindColor(e.kind) } },
    h('div', { class: 'art' }, e.image ? h('img', { src: e.image, alt: '' }) : kindIcon(e.kind, 'glyph'),
      h('div', { style: { position: 'absolute', left: '12px', bottom: '12px', display: 'flex', gap: '6px' } },
        h('button', { class: 'btn sm', onclick: () => file.click() }, icon('image'), e.image ? 'Change image' : 'Attach image'),
        e.image ? h('button', { class: 'btn sm ghost', onclick: () => patch({ image: '' }, 'Image removed').then(reload) }, 'Remove') : null), file),
    h('div', { class: 'info' },
      h('div', { class: 'row' }, kindChip(e.kind), statusSel, prioSel, h('span', { class: 'spacer' }),
        h('a', { class: 'btn sm', href: `#/e/${e.slug}/edit` }, icon('edit'), 'Edit'),
        h('button', { class: 'btn sm danger', onclick: del }, icon('trash'))),
      h('h1', e.title),
      e.summary ? h('p', { class: 'summary' }, e.summary) : null,
      e.reaction ? h('div', { class: 'reaction' }, h('p', `“${e.reaction}”`), h('div', { class: 'who' }, 'In his words')) : null,
      h('div', { class: 'row' }, e.tags.map(tagChip), e.fields.proposal ? h('span', { class: 'chip badge-proposal' }, 'Codex proposal — not a decision') : null),
      h('div', { class: 'source' }, e.source ? `Source: ${e.source}` : 'Source not recorded', ' · ', `updated ${timeAgo(e.updated_at)}`, ' · ', h('code', e.slug))));

  const [model, live, voice] = await Promise.all([modelPanel(e, ctx), livePanel(e), voicePanel(e)]);
  const body = e.body ? h('div', { class: 'panel' }, mdEl(e.body)) : h('div', { class: 'panel' }, h('p', { class: 'empty' }, 'No notes yet. ', h('a', { href: `#/e/${e.slug}/edit` }, 'Write some')));
  return h('div', hero,
    h('div', { class: 'entry-cols' },
      h('div', { class: 'entry-main' }, body, ...longFields(e), model, voice, live),
      h('div', { class: 'entry-side' }, fieldsPanel(e, ctx.state), linksPanel(e, ctx, reload), assetsPanel(e, reload), mapsPanel(e, reload))));
}

// ───────── editor (new + edit) ─────────
function fieldInput(def, value, state) {
  const v = value ?? '';
  switch (def.type) {
    case 'longtext': return h('textarea', { class: 'in', rows: 4, 'data-f': def.id }, v);
    case 'number': return h('input', { class: 'in', type: 'number', step: 'any', value: v, 'data-f': def.id });
    case 'bool': return h('select', { class: 'in', 'data-f': def.id }, [['', 'Unknown'], ['true', 'Yes'], ['false', 'No']].map(([x, l]) => h('option', { value: x, selected: String(value ?? '') === x }, l)));
    case 'select': return h('select', { class: 'in', 'data-f': def.id }, h('option', { value: '' }, '—'), def.options.map((o) => h('option', { value: o, selected: o === v }, o)));
    case 'list': return h('textarea', { class: 'in', rows: 3, 'data-f': def.id, placeholder: 'one per line' }, Array.isArray(v) ? v.join('\n') : v);
    case 'kv': return h('textarea', { class: 'in code', rows: 4, 'data-f': def.id, placeholder: 'key: value (one per line)' }, typeof v === 'object' && v ? Object.entries(v).map(([a, b]) => `${a}: ${typeof b === 'object' ? JSON.stringify(b) : b}`).join('\n') : v);
    case 'ref': {
      const hidden = h('input', { type: 'hidden', value: v, 'data-f': def.id });
      const shown = h('span', { class: 'chip' }, v ? (state.bySlug.get(v)?.title || v) : 'none');
      const picker = entryPicker({ entries: () => state.entries, onPick: (e) => { hidden.value = e.slug; shown.textContent = e.title; } });
      return h('div', { style: { display: 'flex', 'flex-direction': 'column', gap: '6px' } }, h('div', { class: 'row' }, shown, h('button', { type: 'button', class: 'btn sm ghost', onclick: () => { hidden.value = ''; shown.textContent = 'none'; } }, 'Clear')), picker, hidden);
    }
    default: return h('input', { class: 'in', value: v, 'data-f': def.id });
  }
}
function readFields(form, kind) {
  const out = {};
  for (const def of KINDS[kind]?.fields || []) {
    const el = form.querySelector(`[data-f="${def.id}"]`);
    if (!el) continue;
    const raw = el.value;
    if (raw === '' || raw == null) continue;
    if (def.type === 'number') { const n = Number(raw); if (Number.isFinite(n)) out[def.id] = n; }
    else if (def.type === 'bool') out[def.id] = raw === 'true';
    else if (def.type === 'list') out[def.id] = raw.split('\n').map((x) => x.trim()).filter(Boolean);
    else if (def.type === 'kv') out[def.id] = Object.fromEntries(raw.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => { const i = l.indexOf(':'); return i < 0 ? [l, ''] : [l.slice(0, i).trim(), l.slice(i + 1).trim()]; }));
    else out[def.id] = raw;
  }
  return out;
}

export async function editView(ctx) {
  const isNew = !ctx.params[0];
  const e = isNew ? { kind: KINDS[ctx.query.kind] ? ctx.query.kind : 'idea', title: ctx.query.title || '', summary: '', body: '', status: 'idea', priority: 0, tags: [], fields: {}, source: 'owner, via the Codex', reaction: '' } : await api.get(`/api/entries/${ctx.params[0]}`);
  ctx.crumbs(isNew ? [{ label: 'New entry' }] : [{ label: KINDS[e.kind]?.plural, href: `#/k/${e.kind}` }, { label: e.title, href: `#/e/${e.slug}` }, { label: 'Edit' }]);
  const extraFields = isNew ? {} : Object.fromEntries(Object.entries(e.fields).filter(([k]) => !(KINDS[e.kind]?.fields || []).some((d) => d.id === k)));
  const form = h('form', { class: 'editor', onsubmit: (ev) => ev.preventDefault() });
  const title = h('input', { class: 'in', value: e.title, required: true, style: { 'font-size': '18px', 'font-family': 'var(--serif)' } });
  const kind = h('select', { class: 'in' }, Object.entries(KINDS).map(([id, k]) => h('option', { value: id, selected: id === e.kind }, `${k.group} · ${k.label}`)));
  const status = h('select', { class: 'in' }, STATUSES.map((s) => h('option', { value: s.id, selected: s.id === e.status }, s.label)));
  const priority = h('select', { class: 'in' }, PRIORITIES.map((p) => h('option', { value: p.id, selected: p.id === e.priority }, p.label)));
  const summary = h('textarea', { class: 'in', rows: 2 }, e.summary);
  const reaction = h('textarea', { class: 'in', rows: 2, placeholder: 'The owner\'s own words about it' }, e.reaction);
  const source = h('input', { class: 'in', value: e.source });
  const tags = h('input', { class: 'in', value: e.tags.join(', '), placeholder: 'comma separated' });
  const body = h('textarea', { class: 'in code', rows: 14 }, e.body);
  const preview = h('div', { class: 'md panel', hidden: true });
  const bodyTabs = h('div', { class: 'tabs' }, ['Write', 'Preview'].map((t, i) => h('button', { type: 'button', class: i ? '' : 'on', onclick: (ev) => {
    [...ev.target.parentNode.children].forEach((b) => b.classList.toggle('on', b === ev.target));
    const p = t === 'Preview'; body.hidden = p; preview.hidden = !p; if (p) preview.innerHTML = md(body.value);
  } }, t)));
  const typed = h('div', { class: 'full editor', style: { padding: 0 } });
  const drawTyped = () => {
    const defs = KINDS[kind.value]?.fields || [];
    typed.replaceChildren(...(defs.length ? [h('div', { class: 'full section-h', style: { margin: '6px 0 0' } }, h('h3', `${KINDS[kind.value].label} details`))] : []),
      ...defs.map((d) => h('label', { class: 'f' + (d.type === 'longtext' || d.type === 'kv' ? ' full' : '') }, d.label, d.type === 'path' ? h('span', { class: 'field-hint' }, 'relative to the game\'s public/ folder, e.g. models/zombie.glb') : null, fieldInput(d, e.fields[d.id], ctx.state))));
  };
  kind.onchange = drawTyped; drawTyped();
  form.append(
    h('label', { class: 'f full' }, 'Title', title),
    h('label', { class: 'f' }, 'Kind', kind),
    h('div', { class: 'row' }, h('label', { class: 'f grow' }, 'Status', status), h('label', { class: 'f grow' }, 'Priority', priority)),
    h('label', { class: 'f full' }, 'Summary — one or two lines', summary),
    h('label', { class: 'f full' }, 'In his words', reaction),
    h('label', { class: 'f' }, 'Source', source),
    h('label', { class: 'f' }, 'Tags', tags),
    h('div', { class: 'full' }, h('div', { class: 'row', style: { 'margin-bottom': '6px' } }, h('span', { class: 'small muted', style: { 'font-weight': 500 } }, 'Notes (markdown)'), h('span', { class: 'spacer' }), bodyTabs), body, preview),
    typed,
  );
  const save = async () => {
    if (!title.value.trim()) { title.focus(); return toast('A title is required', true); }
    const data = { title: title.value.trim(), kind: kind.value, status: status.value, priority: Number(priority.value), summary: summary.value.trim(), reaction: reaction.value.trim(), source: source.value.trim(), tags: tags.value, body: body.value, fields: { ...extraFields, ...readFields(form, kind.value) } };
    try {
      const out = isNew ? await api.post('/api/entries', data) : await api.patch(`/api/entries/${e.slug}`, data);
      toast(isNew ? 'Created' : 'Saved'); await ctx.refresh(); location.hash = `#/e/${out.slug}`;
    } catch (err) { toast(err.message, true); }
  };
  form.addEventListener('keydown', (ev) => { if ((ev.metaKey || ev.ctrlKey) && ev.key === 'Enter') save(); });
  return h('div',
    h('div', { class: 'page-h' }, h('div', h('div', { class: 'eyebrow' }, icon(isNew ? 'plus' : 'edit'), isNew ? 'New entry' : 'Editing'), h('h1', isNew ? 'Add to the codex' : e.title))),
    h('div', { class: 'panel' }, form),
    h('div', { class: 'editor-actions' }, h('button', { class: 'btn primary', onclick: save }, icon('check'), isNew ? 'Create' : 'Save changes'),
      h('a', { class: 'btn ghost', href: isNew ? 'javascript:history.back()' : `#/e/${e.slug}` }, 'Cancel'), h('span', { class: 'small muted' }, '⌘ Enter saves')));
}

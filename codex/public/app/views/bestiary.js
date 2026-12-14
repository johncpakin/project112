import { KINDS } from '/shared/kinds.js';
import { h, icon, kindIcon, kindColor, statusChip, kindChip, mdEl, api, prio } from '../ui.js';
import { voiceCoverage, playBtn, modelFor } from './entry.js';

const inGame = (e) => e.status === 'playable' || e.status === 'done';
const prepared = (e) => e.kind === 'character' && !inGame(e) && (e.tags || []).includes('prepared');
const subOf = (e) => (inGame(e) ? (e.fields?.role === 'skin' ? 'live skin' : 'in the game') : prepared(e) ? 'model ready · not in the game' : e.status.replace('-', ' '));
function picker(groups, current, base) {
  return h('div', { class: 'picker' }, groups.map(([label, list]) => list.length ? [
    h('div', { class: 'ph' }, label),
    list.map((e) => h('a', { class: 'pick' + (e.slug === current ? ' on' : ''), href: `#/${base}/${e.slug}`, style: { '--k': kindColor(e.kind) } },
      h('span', { class: 'thumb' }, e.image ? h('img', { src: e.image, alt: '' }) : kindIcon(e.kind)),
      h('span', { class: 'grow' }, h('div', { class: 'nm' }, e.title), h('div', { class: 'sub' }, subOf(e), e.fields?.commercial_ok === false ? ' · NC' : ''))))] : null));
}
function statBoxes(stats) {
  if (!stats || typeof stats !== 'object') return null;
  return h('div', { class: 'stat-grid' }, Object.entries(stats).map(([k, v]) => h('div', { class: 'stat-box' }, h('b', String(v)), h('span', k))));
}

export async function bestiaryView(ctx) {
  const all = ctx.state.entries;
  const zombies = all.filter((e) => e.kind === 'zombie');
  const order = (a, b) => (inGame(a) ? -1 : 0) - (inGame(b) ? -1 : 0) || b.priority - a.priority || a.title.localeCompare(b.title);
  const chars = all.filter((e) => e.kind === 'character');
  const groups = [
    ['In the game', [...zombies, ...all.filter((e) => e.kind === 'boss')].filter(inGame).sort(order)],
    ['Bosses (ideas)', all.filter((e) => e.kind === 'boss' && !inGame(e)).sort(order)],
    ['Zombie behaviours (ideas)', zombies.filter((e) => !inGame(e)).sort(order)],
    ['Character models in the game', chars.filter(inGame).sort(order)],
    ['Prepared special models', chars.filter(prepared).sort(order)],
    ['Other downloads', chars.filter((e) => !inGame(e) && !prepared(e)).sort(order)],
  ];
  const slug = ctx.params[0] || groups[0][1][0]?.slug;
  ctx.crumbs([{ label: 'Bestiary', href: '#/bestiary' }, ...(slug ? [{ label: ctx.state.bySlug.get(slug)?.title || slug }] : [])]);
  if (!slug) return h('div', { class: 'panel' }, h('p', { class: 'empty' }, 'No creatures yet.'));
  const e = await api.get(`/api/entries/${slug}`);
  const models = (await api.get('/api/game/files')).models.filter((m) => !m.path.startsWith('models/weapons/') && !m.path.startsWith('models/camp/') && !m.path.includes('/env/'));
  const m = modelFor(e);
  const choices = models.map((x) => ({ path: x.path, label: x.path.replace(/^models\//, '') }));
  if (m && !choices.some((c) => c.path === m.path)) choices.unshift({ path: m.path, label: `${m.path} (missing?)` });
  const wrap = h('div', { class: 'viewer', style: { height: '520px' } });
  const { createViewer } = await import('../viewer.js');
  const v = createViewer(wrap, { path: m?.path || null, clip: m?.clip, glyph: kindIcon(e.kind, 'glyph'), choices: m ? choices : null,
    missing: e.fields.model_needed || (e.fields.raw ? `Downloaded but not converted for the game (${e.fields.raw}).` : 'There is no model for this one yet — it is still an idea.') });
  ctx.onDispose(() => v.dispose());

  const voice = h('div', { class: 'panel' }, h('h3', icon('wave'), 'Voice'), h('p', { class: 'empty' }, '…'));
  if (e.kind === 'zombie' || e.kind === 'boss') {
    api.get('/api/lab').then((lab) => {
      const gt = e.fields.game_type;
      if (!gt) { voice.replaceChildren(h('h3', icon('wave'), 'Voice'), h('p', { class: 'empty' }, 'Not in the game yet — no game type to voice.')); return; }
      const cov = voiceCoverage(gt, lab);
      voice.replaceChildren(h('h3', icon('wave'), 'Voice', h('span', { class: 'spacer' }), cov.total ? h('span', { class: 'chip badge-ok' }, `has ${cov.total} sounds`) : h('span', { class: 'chip badge-nc' }, 'needs voice')),
        h('div', { class: 'small muted', style: { 'margin-bottom': '8px' } }, `Wanted: ${cov.wanted.join(', ')}. Missing: ${cov.missing.join(', ') || 'nothing'}.`),
        Object.keys(cov.have).length ? h('div', { class: 'sounds' }, Object.values(cov.have).flat().map((s) => playBtn(s.url, `${s.id} · ${s.file}`))) : null);
    });
  } else voice.hidden = true;

  const desc = e.fields.behaviour || e.fields.intended_use || e.summary;
  return h('div',
    h('div', { class: 'page-h' }, h('div', { class: 'grow' }, h('div', { class: 'eyebrow' }, icon('skull'), 'Bestiary'), h('h1', 'The Bestiary'),
      h('p', { class: 'lede' }, 'Zombies, bosses and the character models behind them. Pick a creature; orbit the model and play its animations.'))),
    h('div', { class: 'split' }, picker(groups, slug, 'bestiary'),
      h('div', { class: 'entry-main' },
        h('div', { class: 'panel', style: { padding: '14px' } },
          h('div', { class: 'row', style: { 'margin-bottom': '10px' } }, kindChip(e.kind), statusChip(e.status), e.priority ? prio(e.priority) : null,
            e.fields.commercial_ok === false ? h('span', { class: 'chip badge-nc' }, 'non-commercial licence') : e.fields.commercial_ok === null && e.kind === 'character' ? h('span', { class: 'chip badge-q' }, 'licence to check') : null,
            e.fields.hold ? h('span', { class: 'chip badge-nc' }, 'HOLD — not for the game') : null,
            e.kind === 'character' && e.fields.role === 'skin' && inGame(e) ? h('span', { class: 'chip badge-ok' }, `live random skin${e.fields.spawn_share ? ` · ${String(e.fields.spawn_share).split(' (')[0]} of spawns` : ''}`) : null,
            prepared(e) ? h('span', { class: 'chip badge-q' }, `prepared ${e.fields.role || 'special'} model — not in the game yet`) : null,
            h('span', { class: 'spacer' }), h('a', { class: 'btn sm', href: `#/e/${e.slug}` }, 'Open entry')),
          h('h2', { style: { 'font-size': '28px', 'margin-bottom': '10px' } }, e.title), wrap),
        h('div', { class: 'dash-grid', style: { 'margin-top': 0 } },
          h('div', { class: 'panel' }, h('h3', 'What it does'), desc ? mdEl(desc) : h('p', { class: 'empty' }, '—'),
            e.reaction ? h('div', { class: 'reaction', style: { 'margin-top': '12px' } }, h('p', `“${e.reaction}”`), h('div', { class: 'who' }, 'In his words')) : null,
            e.fields.abilities ? h('ul', { class: 'md' }, e.fields.abilities.map((a) => h('li', a))) : null,
            e.fields.counter ? h('p', { class: 'small', style: { 'margin-top': '10px' } }, h('b', 'Counter: '), e.fields.counter) : null),
          h('div', { class: 'panel' }, h('h3', 'Numbers'), statBoxes(e.fields.stats) || h('p', { class: 'empty' }, 'No numbers yet — it is not in the game.'),
            e.fields.licence ? h('p', { class: 'small', style: { 'margin-top': '10px' } }, h('b', 'Licence: '), e.fields.licence, e.fields.author ? ` · ${e.fields.author}` : '') : null,
            e.fields.phases ? mdEl(e.fields.phases) : null)),
        voice)));
}

export async function armouryView(ctx) {
  const weapons = ctx.state.entries.filter((e) => e.kind === 'weapon').sort((a, b) => (a.fields.slot || '9').localeCompare(b.fields.slot || '9') || a.title.localeCompare(b.title));
  const slug = ctx.params[0] || weapons[0]?.slug;
  ctx.crumbs([{ label: 'Armoury', href: '#/armoury' }, ...(slug ? [{ label: ctx.state.bySlug.get(slug)?.title || slug }] : [])]);
  if (!slug) return h('div', { class: 'panel' }, h('p', { class: 'empty' }, 'No weapons yet.'));
  const e = await api.get(`/api/entries/${slug}`);
  const wrap = h('div', { class: 'viewer', style: { height: '440px' } });
  const { createViewer } = await import('../viewer.js');
  const v = createViewer(wrap, { path: e.fields.model || null, framing: 'box', glyph: kindIcon('weapon', 'glyph'), missing: e.fields.fire_mode === 'mounted' ? 'Built into the Military Camp scene (src/world/militaryCamp.js) — there is no separate model file to show.' : 'No game model for this weapon.' });
  ctx.onDispose(() => v.dispose());
  const live = await api.get('/api/game/live').catch(() => ({}));
  const def = (live.weapons?.weapons || []).find((w) => w.id === e.fields.weapon_id);
  const sounds = def ? [...new Set(Object.values(def.sounds || {}).flatMap((x) => (Array.isArray(x) ? x : typeof x === 'string' ? [x] : [])))] : (e.fields.sounds || []);
  const soundGroups = def ? Object.entries(def.sounds || {}).filter(([, x]) => Array.isArray(x) || typeof x === 'string') : [];
  const groups = [['In the game', weapons.filter((w) => w.status === 'playable')], ['Being built', weapons.filter((w) => w.status === 'in-progress')], ['Other', weapons.filter((w) => !['playable', 'in-progress'].includes(w.status))]];
  return h('div',
    h('div', { class: 'page-h' }, h('div', { class: 'grow' }, h('div', { class: 'eyebrow' }, icon('gun'), 'Armoury'), h('h1', 'The Armoury'),
      h('p', { class: 'lede' }, 'Every gun with the numbers the game actually uses (read live from src/weapons/defs/), its rig and its sounds.'))),
    h('div', { class: 'split' }, picker(groups, slug, 'armoury'),
      h('div', { class: 'entry-main' },
        h('div', { class: 'panel', style: { padding: '14px' } },
          h('div', { class: 'row', style: { 'margin-bottom': '10px' } }, kindChip('weapon'), statusChip(e.status), e.fields.slot ? h('span', { class: 'chip' }, `key ${e.fields.slot}`) : null, def?.hud?.sub ? h('span', { class: 'chip' }, def.hud.sub) : null,
            h('span', { class: 'spacer' }), h('a', { class: 'btn sm', href: `#/e/${e.slug}` }, 'Open entry')),
          h('h2', { style: { 'font-size': '28px', 'margin-bottom': '10px' } }, e.title), wrap),
        h('div', { class: 'dash-grid', style: { 'margin-top': 0 } },
          h('div', { class: 'panel live' }, h('h3', 'Stats', def ? h('span', { class: 'pill' }, 'live') : null),
            def ? statBoxes({
              damage: def.pellets ? `${def.damage}×${def.pellets}` : def.damage, rpm: def.rpm, magazine: def.magSize, reserve: `${def.reserveStart}/${def.reserveMax}`, 'range (m)': def.range,
              mode: def.fireMode || (def.semiAuto ? 'semi' : '—'), ...(def.penetration ? { penetration: def.penetration } : {}), ...(def.noiseScale ? { 'noise ×': def.noiseScale } : {}),
              reload: def.reload?.type === 'shell' ? 'shell by shell' : `${(def.reload?.tactical?.duration ?? def.reload?.tactical?.[0]?.duration ?? 0).toFixed?.(2) ?? '—'} s`,
            }) : statBoxes(e.fields.stats) || h('p', { class: 'empty' }, 'No numbers yet.')),
          h('div', { class: 'panel' }, h('h3', 'Notes'), e.summary ? h('p', { style: { margin: '0 0 8px' } }, e.summary) : null, e.body ? mdEl(e.body) : null, e.fields.unlock ? h('p', { class: 'small' }, h('b', 'Unlock: '), e.fields.unlock) : null, e.fields.credit ? h('p', { class: 'small muted' }, e.fields.credit) : null)),
        h('div', { class: 'panel' }, h('h3', icon('speaker'), 'Sounds', h('span', { class: 'n' }, sounds.length)),
          soundGroups.length ? soundGroups.map(([k, files]) => h('div', { style: { 'margin-bottom': '10px' } }, h('div', { class: 'field' }, h('div', { class: 'fl' }, k)),
            h('div', { class: 'sounds' }, [files].flat().map((f) => playBtn(`/game/audio/weapons/${f}.mp3`, f)))))
            : sounds.length ? h('div', { class: 'sounds' }, sounds.map((f) => playBtn(`/game/audio/weapons/${f.replace(/\.mp3$/, '')}.mp3`, f))) : h('p', { class: 'empty' }, 'No sounds yet.')))));
}

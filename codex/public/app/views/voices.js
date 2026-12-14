// Creature Lab integration: live read of studio/creatures/*.json, the preset art, and the exported sounds +
// public/audio/zombies/manifest.json. Never writes to the studio.
import { VOICE_CATEGORIES } from '/shared/kinds.js';
import { h, icon, kindColor, api, toast, statusDot } from '../ui.js';
import { voiceCoverage, playBtn, wantedCategories } from './entry.js';

export async function voicesView(ctx) {
  ctx.crumbs([{ label: 'Creature voices' }]);
  const lab = await api.get('/api/lab');
  const st = lab.studio;
  const openLab = (label = 'Open Creature Lab') => h('a', { class: 'btn', href: st.url, target: '_blank', rel: 'noopener', title: st.running ? 'Opens the studio' : 'Start it first: npm run studio' }, icon('ext'), label);
  const copyCmd = h('button', { class: 'btn sm', onclick: async () => { try { await navigator.clipboard.writeText(st.start); toast('Copied: npm run studio'); } catch { toast('Copy failed — the command is: npm run studio', true); } } }, icon('copy'), 'Copy');
  const banner = h('div', { class: `banner ${st.running ? 'up' : 'down'}` }, h('span', { class: 'dot' }),
    st.running ? h('div', { class: 'grow' }, h('b', 'Creature Lab is running'), h('div', { class: 'small muted' }, `${st.url} · game types it knows: ${(st.gameTypes || []).join(', ')}`))
      : h('div', { class: 'grow' }, h('b', 'Creature Lab is not running'), h('div', { class: 'small muted' }, 'Start it from the game folder with ', h('code', st.start), ' — it opens on ', st.url, '. The Codex only reads its files; it never starts or changes the studio.')),
    st.running ? null : copyCmd, openLab());

  const exportsFor = (id) => lab.exports[id] || [];
  const voiceEntry = (id) => lab.voices.find((v) => v.creature_id === id);
  const enemiesFor = (gt) => lab.enemies.filter((e) => e.game_type === gt);
  const presetFor = (id) => lab.presets.find((p) => p.id === id) || lab.presets.find((p) => id.startsWith(p.id + '-'));
  const capture = async (c) => {
    const p = presetFor(c.id);
    const e = await api.post('/api/entries', { kind: 'voice', title: c.name, status: 'in-progress', summary: c.notes, source: 'Creature Lab (studio/creatures)', tags: ['creature-lab', c.gameType].filter(Boolean), fields: { creature_id: c.id, game_type: c.gameType, preset: p?.name || '' }, image: p?.image || '' });
    for (const en of enemiesFor(c.gameType)) await api.post('/api/links', { from: e.slug, to: en.slug, relation: 'voices', note: `gameType "${c.gameType}"` });
    await ctx.refresh(); toast(`Added ${c.name} to the codex`); ctx.route();
  };

  const creatures = lab.creatures.map((c) => {
    const files = exportsFor(c.id); const p = presetFor(c.id); const ve = voiceEntry(c.id);
    const byCat = {}; for (const f of files) (byCat[f.category] ||= []).push(f);
    const wanted = wantedCategories(c.gameType, lab);
    return h('div', { class: 'creature', style: { '--k': c.color || '#7fb2e5' } },
      h('div', { class: 'art', style: { 'background-image': p?.image ? `url(${p.image})` : `radial-gradient(circle at 40% 30%, ${c.color || '#7fb2e5'}, #0b0f0e 75%)` } }),
      h('div', { class: 'body' },
        h('div', { class: 'row' }, h('h3', { style: { 'font-size': '21px' } }, c.name), h('span', { class: 'chip', style: { 'border-color': c.color, color: c.color } }, c.gameType || 'no game type'), h('code', c.id), h('span', { class: 'spacer' }),
          ve ? h('a', { class: 'btn sm', href: `#/e/${ve.slug}` }, 'Codex entry') : h('button', { class: 'btn sm', onclick: () => capture(c) }, icon('plus'), 'Add to codex'),
          h('a', { class: 'btn sm', href: st.url, target: '_blank', rel: 'noopener', title: `Opens the studio — pick “${c.name}” in its library` }, icon('ext'), 'Open in Creature Lab')),
        c.notes ? h('p', { style: { margin: 0, color: 'var(--ink2)', font: 'italic 15px/1.5 var(--serif)' } }, c.notes) : null,
        h('div', { class: 'small muted' }, `${c.layers.length} layers: ${c.layers.map((l) => `${l.name} (${l.fx.join(' → ') || 'clean'})`).join(' · ')} · ${c.takes} take${c.takes === 1 ? '' : 's'}${p ? ` · preset: ${p.name}` : ''}`),
        h('div', { class: 'small' }, h('b', 'Plays for: '), enemiesFor(c.gameType).length ? enemiesFor(c.gameType).map((e, i) => [i ? ', ' : '', h('a', { href: `#/e/${e.slug}` }, e.title)]) : h('span', { class: 'muted' }, c.gameType ? `no codex entry with game type “${c.gameType}”` : 'nothing (no game type)')),
        files.length ? h('div', h('div', { class: 'field' }, h('div', { class: 'fl' }, `Exported to the game · ${files.length} file${files.length > 1 ? 's' : ''}`)),
          h('div', { class: 'sounds' }, files.map((f) => playBtn(f.url, f.file)))) : h('div', { class: 'small', style: { color: 'var(--gold)' } }, 'Nothing exported to the game yet.'),
        h('div', { class: 'small muted' }, 'Categories: ', wanted.map((cat, i) => [i ? ' · ' : '', h('span', { style: { color: byCat[cat] ? '#9fe0c3' : 'var(--faint)', 'font-weight': byCat[cat] ? 600 : 400 } }, `${cat}${byCat[cat] ? ` ${byCat[cat].length}` : ''}`)]),
          Object.keys(byCat).filter((k) => !wanted.includes(k)).map((k) => [' · ', h('span', { style: { color: '#9fe0c3' } }, `${k} ${byCat[k].length}`)]))));
  });

  // coverage per enemy entry
  const enemies = lab.enemies.filter((e) => e.game_type);
  const vc = lab.voiceConfig && !lab.voiceConfig.error ? lab.voiceConfig : null;
  const cov = h('table', { class: 'cov' },
    h('thead', h('tr', h('th', 'Enemy (game type)'), h('th', 'Sounds'), h('th', { style: { 'text-align': 'left' } }, 'Covered'), h('th', { style: { 'text-align': 'left' } }, 'Still missing'))),
    h('tbody', enemies.map((e) => {
      const c = voiceCoverage(e.game_type, lab);
      const fb = vc?.mapping?.fallback?.[e.game_type];
      return h('tr', h('td', h('a', { href: `#/e/${e.slug}` }, e.title), h('div', { class: 'muted small' }, e.game_type)),
        h('td', c.total ? h('span', { class: 'chip badge-ok' }, `${c.total} file${c.total > 1 ? 's' : ''}`) : h('span', { class: 'chip badge-nc' }, 'needs voice'),
          !c.total && fb ? h('div', { class: 'small muted', style: { 'margin-top': '4px' } }, `meanwhile: ${fb.join(' → ')}${vc.placeholders ? ' → placeholders' : ''}`) : null),
        h('td', { style: { 'text-align': 'left' } }, c.covered.length ? c.covered.map((cat) => h('span', { class: 'chip badge-ok', style: { margin: '2px' }, title: c.via[cat] !== cat ? `answered by “${c.via[cat]}”` : '' }, c.via[cat] !== cat ? `${cat} ← ${c.via[cat]}` : cat)) : h('span', { class: 'muted' }, '—')),
        h('td', { style: { 'text-align': 'left' } }, c.missing.map((cat) => h('span', { class: 'chip', style: { margin: '2px', color: 'var(--muted)' } }, cat))));
    })));

  const m = lab.manifest?.creatures || {};
  const audio = lab.audioSrc;
  const fmtMap = (o) => Object.entries(o || {}).map(([k, v]) => `${k}: ${[v].flat().join(', ')}`).join(' · ') || 'none';
  const mapping = h('div', { class: 'panel' }, h('h3', icon('book'), 'How Creature Lab sounds reach the game'),
    h('div', { class: 'md' },
      h('p', h('b', 'Files. '), 'Each export lands in ', h('code', 'public/audio/zombies/<creatureId>/<category>_NN.wav'), ' and in ', h('code', 'manifest.json'), ' with the creature\'s ', h('code', 'gameType'), '. The category is the file name up to its last ', h('code', '_NN'), '. Game types are the enemy ', h('code', 'TYPES'), ' keys in ', h('code', 'src/enemies/config.js'), ': shambler, runner, crawler, boss.'),
      audio.exists ? [
        h('p', h('b', 'Which creature a zombie uses '), '(', h('code', 'src/audio/zombieVoices.js'), ', decided once per zombie at spawn, first match wins):'),
        h('ol',
          h('li', h('code', 'mapping.byCharacter[zombie.character]'), ' — e.g. every deadman uses one creature. Now: ', h('i', fmtMap(vc?.mapping?.byCharacter))),
          h('li', h('code', 'mapping.byType[zombie.type]'), ' — creature ids or game types per enemy type. Now: ', h('i', fmtMap(vc?.mapping?.byType))),
          h('li', 'every creature whose ', h('b', 'gameType equals the zombie\'s type'), ' — the normal route; several creatures of one type are shared out least-used first, so a crowd sounds varied. ', h('b', 'The creature id never has to match the type.')),
          h('li', h('code', 'mapping.fallback[type]'), ' — a borrowed voice, re-pitched per type (', h('code', fmtMap(vc?.typeRate)), '). Now: ', h('i', fmtMap(vc?.mapping?.fallback))),
          h('li', vc?.placeholders ? 'procedural placeholder voices (so the forest is never silent)' : 'placeholders (switched off)', ' → otherwise silent.')),
        h('p', h('b', 'Which file plays. '), 'Each gameplay moment asks for a category; if the creature has none, the game tries the alias list, and a category also answers to its first word (', h('code', 'roar_big_01'), ' plays for ', h('code', 'roar'), '). That is why the table above can show “alert ← scream”.'),
        vc ? h('details', h('summary', { class: 'small muted' }, `All ${vc.categories.length} categories and their aliases (live from src/audio/config.js)`),
          h('table', { class: 'kv' }, vc.categories.map((c) => h('tr', h('th', c), h('td', (vc.aliases[c] || []).join(' → ') || '—'))))) : null,
        h('p', { class: 'small muted' }, 'Under the Vite dev server the game polls the manifest, so a fresh export from the Creature Lab is heard in the running game a couple of seconds later. Source files: ', audio.files.map((f, i) => [i ? ', ' : '', h('code', f.file)]), '.'),
      ] : h('p', h('b', 'In-game playback: '), h('code', 'src/audio/'), ' does not exist yet — the voices lane is adding it. Until then: the game picks files by ', h('code', 'gameType'), ' and category.'),
      h('p', h('b', 'Manifest today: '), Object.keys(m).length ? Object.entries(m).map(([id, c], i) => [i ? '; ' : '', h('code', id), ` → ${c.gameType || '(none)'}: `, Object.entries(c.sounds).map(([cat, f]) => `${f.length} ${cat}`).join(', ')]) : 'empty.')));

  const presets = h('div', { class: 'presets' }, lab.presets.map((p) => h('div', { class: 'preset' },
    h('div', { class: 'img', style: { 'background-image': p.image ? `url(${p.image})` : `radial-gradient(circle, ${p.color}, #0b0f0e)` } }, h('span', { class: 'chip', style: { color: p.color, 'border-color': p.color } }, p.gameType)),
    h('div', { class: 'b' }, h('b', p.name), h('p', p.blurb), h('a', { class: 'btn sm', href: st.url, target: '_blank', rel: 'noopener', title: 'In the studio: New → pick this preset' }, icon('ext'), 'Use in Creature Lab')))));

  return h('div',
    h('div', { class: 'page-h' }, h('div', { class: 'grow' }, h('div', { class: 'eyebrow' }, icon('wave'), 'Creature Lab'), h('h1', 'Creature voices'),
      h('p', { class: 'lede' }, 'The voices designed in the Creature Lab, the sounds they have exported into the game, and what every enemy still needs. Read live from the studio\'s files.'))),
    banner,
    h('div', { class: 'section-h' }, h('h2', 'Creatures'), h('span', { class: 'n' }, `${lab.creatures.length} saved in studio/creatures`)),
    h('div', { style: { display: 'flex', 'flex-direction': 'column', gap: '14px' } }, creatures.length ? creatures : h('p', { class: 'empty' }, 'No creatures saved yet.')),
    h('div', { class: 'section-h' }, h('h2', 'What each enemy has, and needs')),
    h('div', { class: 'panel', style: { 'overflow-x': 'auto' } }, cov, h('p', { class: 'small muted', style: { margin: '10px 0 0' } }, 'Wanted moments come from the game\'s voice system (', vc ? 'src/audio/config.js, read live' : 'defaults', '). Enemies that are only ideas have no game type yet, so they are not listed.')),
    h('div', { class: 'dash-grid' }, mapping),
    h('div', { class: 'section-h' }, h('h2', 'Preset voices'), h('span', { class: 'n' }, `${lab.presets.length} starting points in the studio`)),
    presets);
}

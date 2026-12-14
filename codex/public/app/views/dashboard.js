import { KINDS, GROUPS, STATUSES } from '/shared/kinds.js';
import { h, icon, kindIcon, kindColor, statusDot, statusOf, api, timeAgo } from '../ui.js';

const TREES = `<svg class="trees" viewBox="0 0 1200 120" preserveAspectRatio="none" aria-hidden="true">
<defs><linearGradient id="tg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0f1714" stop-opacity=".2"/><stop offset="1" stop-color="#0b100e"/></linearGradient></defs>
<path fill="#101a16" d="M0 120V78l20-30 14 20 18-44 22 40 12-18 26 48 18-36 16 26 22-58 26 52 14-22 20 32 18-44 24 50 16-26 22 30 20-60 26 56 14-24 22 34 18-40 22 46 16-28 22 34 24-62 24 56 16-26 20 30 22-46 26 52 12-20 22 32 20-56 24 50 16-24 20 30 22-42 24 48 14-22 22 32 26-64 22 58 16-26 20 30 22-44 26 50 14-20 20 26 22-52 24 48 18-26 20 30 24-50 22 46 16-22 18 28 22-46 26 52 14-24 22 32 20-40 V120Z"/>
<path fill="url(#tg)" d="M0 120V96l30-36 20 26 24-40 26 42 18-20 30 34 22-30 26 30 24-44 28 44 20-22 24 30 26-34 28 36 18-18 26 24 30-46 26 44 18-20 24 28 26-30 28 34 20-24 26 30 30-48 24 46 20-24 24 28 26-36 30 40 18-18 24 26 28-44 26 40 20-20 24 26 28-34 26 38 18-18 26 28 30-50 24 46 18-22 26 26 28-38 30 42 16-16 24 22 26-42 26 38 20-22 24 26 30-40 24 36 18-18 22 24 26-36 28 40 16-20 24 28 24-30 V120Z"/>
</svg>`;

export async function dashboard(ctx) {
  ctx.crumbs([{ label: 'Overview' }]);
  const s = await api.get('/api/stats');
  const ideas = (s.byStatus.idea || 0) + (s.byStatus.planned || 0);
  const kindTile = (id) => {
    const k = KINDS[id]; const n = s.byKind[id] || 0;
    const ss = s.byKindStatus.filter((r) => r.kind === id);
    const live = ss.filter((r) => ['playable', 'done'].includes(r.status)).reduce((a, r) => a + r.n, 0);
    return h('a', { class: 'kind-tile', href: `#/k/${id}`, style: { '--k': k.color } },
      h('span', { class: 'ico' }, kindIcon(id)),
      h('span', h('b', n), h('span', k.plural), live ? h('span', { class: 'muted small', style: { display: 'block' } }, `${live} in the game`) : null));
  };
  const statusBar = h('div', { class: 'statusbar' }, STATUSES.map((st) => {
    const n = s.byStatus[st.id] || 0;
    return n ? h('i', { style: { '--s': st.color, width: `${(100 * n) / s.total}%` }, title: `${st.label}: ${n}` }) : null;
  }));
  const legend = h('div', { class: 'legend' }, STATUSES.map((st) => h('a', { href: `#/board?status=${st.id}` }, h('span', { class: 'status', style: { '--s': st.color } }, `${st.label} ${s.byStatus[st.id] || 0}`))));
  const mini = (e, extra) => h('a', { class: 'mini', href: `#/e/${e.slug}`, style: { '--k': kindColor(e.kind) } },
    h('span', { class: 'k' }, kindIcon(e.kind)), h('span', { class: 't' }, e.title), extra ?? statusDot(e.status));
  const listPanel = (title, items, more, emptyText, extra) => h('div', { class: 'panel' },
    h('h3', title, h('span', { class: 'n' }, items.length), h('span', { class: 'spacer' }), more ? h('a', { class: 'small', href: more }, 'See all') : null),
    items.length ? h('div', { class: 'mini-list' }, items.map((e) => mini(e, extra?.(e)))) : h('p', { class: 'empty' }, emptyText));

  const groupsEl = GROUPS.map((g) => {
    const ids = Object.keys(KINDS).filter((id) => KINDS[id].group === g);
    return h('div', h('div', { class: 'section-h', style: { margin: '18px 0 8px' } }, h('h3', g)), h('div', { class: 'kind-tiles' }, ids.map(kindTile)));
  });

  const feed = h('div', { class: 'panel feed' }, h('h3', 'Change log', h('span', { class: 'spacer' }), h('a', { class: 'small', href: '#/changes' }, 'All changes')),
    s.changes.length ? h('div', { class: 'mini-list' }, s.changes.map((c) => h('a', { class: 'mini', href: c.slug ? `#/e/${c.slug}` : '#/changes' },
      h('span', { class: 'chip', style: { 'min-width': '62px', 'justify-content': 'center' } }, c.action), h('span', { class: 't' }, c.summary), h('span', { class: 'when' }, timeAgo(c.at)))))
      : h('p', { class: 'empty' }, 'Nothing yet.'));

  {
    const hero = h('section', { class: 'hero', html: TREES });
    hero.append(
      h('div', { class: 'page-h', style: { margin: 0, position: 'relative' } }, h('div',
        h('div', { class: 'eyebrow' }, icon('book'), 'Field journal'),
        h('h1', 'The Zombie Forest Codex'))),
      h('p', 'Every idea, creature, camp and gun in one place — what is already in the game, what is being built now, and everything still waiting in the trees.'),
      h('div', { class: 'stats' },
        h('div', { class: 'stat' }, h('b', s.total), h('span', 'entries')),
        h('div', { class: 'stat' }, h('b', (s.byStatus.playable || 0) + (s.byStatus.done || 0)), h('span', 'in the game / done')),
        h('div', { class: 'stat' }, h('b', s.byStatus['in-progress'] || 0), h('span', 'in progress')),
        h('div', { class: 'stat' }, h('b', ideas), h('span', 'ideas & planned')),
        h('div', { class: 'stat' }, h('b', s.questions.length), h('span', 'open questions')),
        h('div', { class: 'stat' }, h('b', s.links), h('span', 'links'))),
    );
    return h('div', hero,
      h('div', { class: 'panel' }, h('h3', 'Where everything stands'), statusBar, legend),
      driftPanel(),
      h('div', { class: 'dash-grid' },
        listPanel('In progress', s.inProgress, '#/board?status=in-progress', 'Nothing is being built right now.'),
        listPanel('Open questions for you', s.questions, '#/k/question', 'No open questions.', (e) => h('span', { class: 'prio' }, [1, 2, 3].map((i) => h('i', { class: i <= e.priority ? 'on' : '' })))),
        listPanel('Playable now', s.playable, '#/board?status=playable', 'Nothing playable yet.'),
        listPanel('Recently changed', s.recent, null, '', (e) => h('span', { class: 'when' }, timeAgo(e.updated_at))),
      ),
      h('div', { class: 'section-h' }, h('h2', 'Everything, by kind'), h('span', { class: 'n' }, `${Object.keys(KINDS).length} kinds`)),
      ...groupsEl,
      h('div', { class: 'dash-grid' }, feed),
    );
  }
}

// "Codex vs game": GET /api/drift (a dry-run seed + coverage check; writes nothing). Same as `node codex/seed.js --check`.
function driftPanel() {
  const panel = h('div', { class: 'panel drift' }, h('h3', icon('search'), 'Codex vs the game', h('span', { class: 'spacer' }), h('span', { class: 'muted small' }, 'checking…')));
  const row = (label, items, more) => h('div', { class: 'small', style: { margin: '4px 0' } }, h('b', label), ' ', items.slice(0, 10).map((x, i) => [i ? ', ' : '', typeof x === 'string' ? h('a', { href: `#/e/${x}` }, x) : x]), items.length > 10 ? ` … (+${items.length - 10})` : '', more || '');
  api.get('/api/drift').then((r) => {
    const head = h('h3', icon('search'), 'Codex vs the game', h('span', { class: 'spacer' }),
      r.ok ? h('span', { class: 'chip badge-ok' }, 'in step') : h('span', { class: 'chip badge-q' }, 'drift'), h('span', { class: 'muted small', style: { 'margin-left': '8px' } }, `checked ${timeAgo(r.checkedAt)}`));
    const body = [];
    if (r.seed.create.length) body.push(row(`New in the game (${r.seed.create.length}):`, r.seed.create.map((x) => x)));
    if (r.seed.refresh.length) body.push(row(`Changed in the game files (${r.seed.refresh.length}):`, r.seed.refresh));
    if (r.seed.revisions.length) body.push(row('Seed revisions not applied:', r.seed.revisions.map((x) => h('code', x))));
    if (r.missing.length) body.push(row(`No entry yet (${r.missing.length}):`, r.missing.map((m) => h('span', `${m.area} “${m.id}”`))));
    if (r.export.checked && !r.export.inSync) body.push(h('p', { class: 'small' }, h('b', 'export.json '), 'does not match the database.'));
    if (r.seed.gone?.length) body.push(row('Gone from the game / Creature Lab files (kept — delete if obsolete):', r.seed.gone));
    if (r.seed.keptStale.length) body.push(row('You edited these while the game moved on (kept as you wrote them — worth a look):', r.seed.keptStale));
    if (!r.ok) body.push(h('p', { class: 'small muted' }, 'Fix: ', h('code', 'node codex/seed.js'), ' — safe: keeps your edits, deletions, links and map positions.'));
    else body.push(h('p', { class: 'small muted' }, 'Every character, voice, weapon, camp and trail in the game files has an entry, and a re-seed would change nothing. Command line: ', h('code', 'node codex/seed.js --check'), '.'));
    panel.replaceChildren(head, ...body);
  }).catch(() => {
    panel.replaceChildren(h('h3', icon('search'), 'Codex vs the game'), h('p', { class: 'small muted' }, 'The drift check needs a newer Codex server: restart it (', h('code', 'npm run codex'), '), or run ', h('code', 'node codex/seed.js --check'), '.'));
  });
  return panel;
}

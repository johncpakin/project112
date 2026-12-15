// North-up field map. Use the same metre coordinates as the world and Codex.
// Arrow keys inspect a leg without committing the squad to it.
export function createTrailMap(ctx) {
  const { world, game, player } = ctx;
  const spider = world.network?.spider;
  if (!spider) return { update() {}, dispose() {}, open: false };
  const { routes, links } = spider;
  const panel = document.createElement('section');
  panel.className = 'trail-map';
  panel.hidden = true;
  panel.setAttribute('aria-label', 'Blackwood trail map');
  panel.innerHTML = `
    <header><h2>Blackwood trails</h2><span class="tm-progress"></span><span><kbd>J</kbd> Close map</span></header>
    <div class="tm-body">
      <div class="tm-chart">
        <svg viewBox="0 0 800 760" role="img" aria-label="Forest paths, camps and squad positions">
          <g transform="translate(748 54)" fill="#c3cfc3">
            <path d="M-9 26L0 0L9 26L0 20Z"/><text y="-8">N</text>
          </g>
          <g class="tm-paths"></g>
          <g class="tm-places"></g>
          <g class="tm-squad"></g>
        </svg>
      </div>
      <aside>
        <small>Current objective</small>
        <div class="tm-objective"></div>
        <div class="tm-routes"></div>
        <small class="tm-inspect"><kbd>←</kbd> <kbd>→</kbd> Inspect route</small>
        <div class="tm-stops"></div>
        <small>Crossovers</small><div class="tm-links"></div>
      </aside>
    </div>
    <footer><span>▲ You</span><span>● Squad</span><span>✓ Secured</span><span>┄ Crossover</span><span>Game continues</span></footer>`;
  ctx.hud.appendChild(panel);
  const find = s => panel.querySelector(s);
  const paths = find('.tm-paths'), places = find('.tm-places'), squad = find('.tm-squad');
  const setText = (node, text) => { if (node.textContent !== text) node.textContent = text; };
  const xy = p => [400 + p.x * 1.75, 380 + p.z * 1.75];
  const at = p => 'translate(' + xy(p).join(' ') + ')';
  const svg = (parent, tag, attrs, text) => {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
    if (text) node.textContent = text;
    parent.appendChild(node);
    return node;
  };
  const stops = new Map();
  const hub = world.trail.sample(0);
  const hubMark = svg(places, 'g', { transform: at(hub), class: 'tm-node hub' });
  svg(hubMark, 'circle', { r: 26 });
  svg(hubMark, 'text', { y: 52, class: 'tm-label' }, 'Clearing');
  function drawTrail(from, to, start, end, className) {
    const trail = world.trails.find(t => t.from === from && t.to === to);
    const points = [start, ...(trail?.points ?? []), end].map(p => xy(p).join(',')).join(' ');
    return svg(paths, 'polyline', { points, class: className });
  }
  const stopsById = new Map(routes.flatMap(r => r.stops.map(s => [s.id, s])));
  for (const link of links) {
    drawTrail(link.from, link.to, stopsById.get(link.from), stopsById.get(link.to), 'crossover');
  }
  find('.tm-links').textContent = links.map(l => l.from + ' ↔ ' + l.to).join('   ·   ');
  const legs = routes.map(route => {
    const end = world.camps.find(c => c.id === route.id).position;
    const path = drawTrail('spawn', route.id, hub, end, 'leg');
    const camp = svg(places, 'g', { transform: at(end), class: 'tm-node camp' });
    svg(camp, 'circle', { r: 33, class: 'ring' });
    svg(camp, 'circle', { r: 25 });
    svg(camp, 'text', { y: 8 }, route.letter);
    svg(camp, 'text', { y: end.z < 0 ? -44 : 57, class: 'tm-label' }, route.name.replace('Blackwood ', ''));
    for (const stop of route.stops) {
      const node = svg(places, 'g', { transform: at(stop), class: 'tm-node stop' });
      svg(node, 'circle', { r: 20 });
      svg(node, 'text', { y: 7 }, stop.id);
      stops.set(stop.id, node);
    }
    const row = document.createElement('div');
    row.innerHTML = '<b></b><span></span><em></em>';
    row.firstChild.textContent = route.letter;
    row.children[1].textContent = route.name;
    find('.tm-routes').appendChild(row);
    return { route, row, camp, end, path };
  });
  const stopRows = [0, 1].map(() => {
    const row = document.createElement('div');
    row.innerHTML = '<b></b><span></span><em></em>';
    find('.tm-stops').appendChild(row);
    return row;
  });

  const arrow = svg(squad, 'path', { d: 'M0 -21L14 14L0 8L-14 14Z', fill: '#fff5d5', stroke: '#0e1513', 'stroke-width': 3 });
  const allies = new Map();
  function drawPlayers() {
    arrow.setAttribute('transform', at(player.position) + ' rotate(' + (-player.yaw * 180 / Math.PI) + ')');
    const remotes = ctx.multiplayer.remotes;
    for (const [id, node] of allies) if (!remotes.has(id)) { node.remove(); allies.delete(id); }
    for (const [id, ally] of remotes) {
      let node = allies.get(id);
      if (!node) {
        // Offset squad numbers in separate directions when everyone spawns together.
        const dx = id % 2 ? -31 : 31, dy = id <= 2 ? -28 : 28;
        node = svg(squad, 'g', {});
        svg(node, 'path', { d: 'M0 0L' + dx + ' ' + dy, stroke: 'currentColor', 'stroke-width': 2 });
        svg(node, 'circle', { r: 6, fill: 'currentColor' });
        svg(node, 'circle', { cx: dx, cy: dy, r: 15, fill: '#0e1513', stroke: 'currentColor', 'stroke-width': 2 });
        svg(node, 'text', { x: dx, y: dy + 7 }, id);
        allies.set(id, node);
      }
      node.setAttribute('transform', at(ally.position));
      node.classList.toggle('down', !!ally.isDead);
    }
  }

  let selected = 0, refresh = 0;
  const distance = p => Math.round(Math.hypot(p.x - player.position.x, p.z - player.position.z)) + ' m';
  function refreshMap() {
    drawPlayers();
    const cleared = game.cleared, visited = game.visitedStops ?? [], destinations = game.destinations;
    setText(find('.tm-progress'), cleared.length + ' / ' + routes.length + ' camps secured');
    setText(find('.tm-objective'), game.objective.text);
    for (const [id, node] of stops) node.classList.toggle('done', visited.includes(id));
    legs.forEach(({ route, row, camp, path, end }, i) => {
      const done = cleared.includes(route.id);
      for (const el of [row, camp, path]) {
        el.classList.toggle('done', done);
        el.classList.toggle('selected', selected === i);
      }
      row.classList.toggle('target', destinations.length === 1 && destinations[0] === route.id);
      setText(row.lastChild, done ? '✓' : distance(end));
    });
    legs[selected].route.stops.forEach((stop, index) => {
      const row = stopRows[index];
      const done = visited.includes(stop.id);
      row.classList.toggle('done', done);
      setText(row.firstChild, stop.id);
      setText(row.children[1], stop.name);
      setText(row.lastChild, done ? '✓' : distance(stop));
    });
  }

  function onKey(e) {
    if ((!player.enabled && !ctx.inventory?.open) || player.isDead || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.code === 'KeyI') { panel.hidden = true; return; }
    if (e.code === 'KeyJ' && !e.repeat) {
      panel.hidden = !panel.hidden;
      if (panel.hidden) return;
      const goals = game.destinations;
      const active = legs.findIndex(l => l.route.id === goals[0]);
      if (goals.length === 1 && active >= 0) selected = active;
    } else if (!panel.hidden && ['ArrowLeft', 'ArrowRight'].includes(e.code)) {
      e.preventDefault();
      e.stopPropagation(); // don't strafe while browsing the map
      selected = (selected + legs.length + (e.code === 'ArrowRight' ? 1 : -1)) % legs.length;
    } else return;
    refreshMap();
  }
  window.addEventListener('keydown', onKey, true);
  function update(dt) {
    if (panel.hidden) return;
    if (player.isDead || ctx.mainMenu?.active) { panel.hidden = true; return; }
    refresh -= dt;
    if (refresh > 0) return;
    refresh = 0.065;
    refreshMap();
  }
  return {
    update, get open() { return !panel.hidden; },
    dispose() { panel.remove(); window.removeEventListener('keydown', onKey, true); },
  };
}

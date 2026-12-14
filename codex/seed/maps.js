// The playable world uses metres east (+x) and south (+z). The spider
// diagram uses the same route order and stops, spaced evenly for readability.
import { routes, links as crossings } from '../../src/world/routes.js';

// Older layouts are also migration baselines. Only move untouched positions.
const M = 3.4; const OX = 250; const OY = 330;
const at = (x, z) => [Math.round(OX + x * M), Math.round(OY + z * M)];
export const WORLD_MAP_V2 = {
  'place-spawn': at(0, 0),
  'camp-survivor': at(76.9, -71.7),
  'camp-generator': at(150, 2),
  'camp-military': at(52, 80),
};
/** The first (schematic) world layout the seed used; a revision moves nodes that still sit exactly here. */
export const WORLD_MAP_V1 = {
  'place-spawn': [500, 640],
  'camp-survivor': [500, 400],
  'camp-generator': [280, 165],
  'camp-military': [730, 175],
};


const centre = [500, 360];
const campSlug = id => id === 'lodge' ? 'camp-hunting-lodge' : 'camp-' + id;
const placeSlug = id => 'place-spider-' + id.toLowerCase();
const mapPoint = ({x, z}) => [Math.round(centre[0] + x * M), Math.round(centre[1] + z * M)];
export const WORLD_MAP = { 'place-spawn': centre };
for (const route of routes) {
  WORLD_MAP[campSlug(route.id)] = mapPoint(route);
  for (const stop of route.stops) WORLD_MAP[placeSlug(stop.id)] = mapPoint(stop);
}

function diagram(legs) {
  const nodes = { 'place-spawn': centre };
  legs.forEach(({ id, stops }, i) => {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / legs.length;
    const wig = (r, w) => [Math.round(centre[0] + Math.cos(a + w) * r * 1.35), Math.round(centre[1] + Math.sin(a + w) * r)];
    nodes[placeSlug(stops[0].id)] = wig(150, 0.18);
    nodes[placeSlug(stops[1].id)] = wig(255, -0.12);
    nodes[campSlug(id)] = wig(330, 0.05);
  });
  return nodes;
}
export const SPIDER_V1 = diagram(routes.slice(0, 6));

export function spiderLayout() {
  const places = [], links = [], trails = [];
  for (const route of routes) {
    const { id, name, letter, stops } = route;
    const via = stops.map(s => placeSlug(s.id));
    for (const [i, stop] of stops.entries()) {
      places.push({
        slug: via[i], kind: 'place', title: stop.id + ' · ' + stop.name, status: 'playable',
        tags: ['in-game', 'small-camp', 'route-' + letter.toLowerCase()], source: 'src/world/routes.js',
        summary: (i ? 'Second' : 'First') + ' stop on route ' + letter + ' to ' + name + '.',
        fields: { node_type: 'small-camp', notes: 'Position (' + stop.x + ', ' + stop.z + ') m from spawn.' },
      });
    }
    const to = campSlug(id);
    links.push(['place-spawn', via[0], 'Leg ' + letter], [via[0], via[1], ''], [via[1], to, '']);
    trails.push({
      slug: id === 'survivor' ? 'trail-spawn-camp1' : 'trail-spawn-' + id,
      kind: 'trail', title: letter + ' · ' + name, status: 'playable', priority: 2,
      tags: ['in-game', 'spider'], source: 'src/world/routes.js',
      summary: ['Spawn clearing', ...stops.map(s => s.id + ' ' + s.name), name].join(' → '),
      fields: { maps: ['world', 'spider'], game_id: 'spawn-' + id, from: 'place-spawn', via, to, bidirectional: true },
    });
  }
  for (const { from, to } of crossings) {
    const a = placeSlug(from), b = placeSlug(to), id = from + '-' + to;
    const summary = 'Cross between routes ' + from[0] + ' and ' + to[0] + ' without returning to spawn.';
    links.push([a, b, summary]);
    trails.push({
      slug: 'trail-' + id.toLowerCase(), kind: 'trail', title: from + ' ↔ ' + to,
      status: 'playable', tags: ['in-game', 'connector'], source: 'src/world/routes.js', summary,
      fields: { maps: ['world', 'spider'], game_id: id, from: a, to: b, bidirectional: true },
    });
  }
  return { places, nodes: diagram(routes), links, trails };
}

export const CREATURE_ART = {
  'zombie-shambler': 'shambler', 'zombie-runner': 'runner', 'zombie-crawler': 'crawler', 'boss-bloodthirsty': 'behemoth',
  'boss-hollow': 'hollow-husk', 'zombie-hooded-demon': 'demon-possession', 'char-soldier-mutation': 'mutation', 'enc-soldier-mutation': 'mutation',
  'zombie-swarm': 'legion', 'char-deadman': 'undead', 'zombie-mimic': 'whisperer', 'boss-infection': 'hellspawn',
};

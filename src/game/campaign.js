// Campaign graph: nodes ('spawn' + camps) and edges (trails), read from the world contract
// (docs/OVERNIGHT.md "World contract for camps": world.camps / world.trails / world.trailFrom) or, until the
// world provides them, from the DEV FALLBACK in ./devWorld.js (built lazily the first time anything past
// camp 1 is needed, so camp 1's flow is untouched by it).
//
//   const graph = createCampaignGraph(world, ctx, tc)
//   graph.camp(id)            camp object (contract shape) or null       graph.camps -> camp[] (camp 1 first)
//   graph.edgesFrom(nodeId)   [{ id, from, to, trail }]  trails leaving a node; trails stored the other way round
//                             are returned reversed (points from -> to), so every edge starts at `from`
//   graph.edge(from, to)      the edge between two nodes (or null)
//   graph.fallback            true while the dev fallback is in use (camps 2/3 are stand-ins)
//   graph.ensure()            build the dev fallback now (no-op with the real world)
//   graph.onReady(fn)         fn(graph) once camps 2/3 exist (immediately if they already do)
import { createPolyTrail } from './trail.js';
import { buildDevWorld } from './devWorld.js';

const reversedCache = new WeakMap();
function reversed(trail) {
  let r = reversedCache.get(trail);
  if (!r) {
    r = createPolyTrail([...trail.points].reverse(), trail.width ?? 3);
    r.lanterns = (trail.lanterns ?? []).map(p => ({ ...p, s: r.length - p.s })).reverse();
    Object.assign(r, { id: (trail.id ?? 'trail') + ':rev', from: trail.to, to: trail.from, reversedOf: trail });
    reversedCache.set(trail, r);
  }
  return r;
}

// Dev aid: ?camps=dev forces the stand-in camps even when the world provides real ones.
const FORCE_DEV = (() => { try { return new URLSearchParams(location.search).get('camps') === 'dev'; } catch { return false; } })();

export function createCampaignGraph(world, ctx, tc) {
  const hasReal = () => !FORCE_DEV && Array.isArray(world.camps) && world.camps.length > 1 && Array.isArray(world.trails) && world.trails.length > 1;
  let dev = null;
  const readyFns = [];
  let readyFired = false;

  /** Camp 1, always from world.camp (or the trail.js fallback) so its flow is unchanged. */
  function camp1() {
    const real = Array.isArray(world.camps) && !FORCE_DEV ? world.camps.find((c) => (c.id ?? 'survivor') === 'survivor') ?? world.camps[0] : null;
    const base = tc.camp;
    if (!c1cache || c1cache._base !== base) {
      c1cache = {
        id: 'survivor', kind: 'survivor', name: real?.name ?? 'Survivor Camp', entrances: real?.entrances ?? [], features: real?.features ?? {},
        ...(real ?? {}),
        _base: base,
      };
      c1cache.id = 'survivor';
    }
    // live geometry from tc.camp (world.camp) — the exact object camp 1's code always used
    c1cache.position = base.position; c1cache.radius = base.radius; c1cache.triggerRadius = base.triggerRadius; c1cache.fire = base.fire;
    return c1cache;
  }
  let c1cache = null;

  function ensure() {
    if (hasReal() || dev) return;
    dev = buildDevWorld(world, ctx, camp1(), tc.trail);
    console.info('[game] world.camps / world.trails missing — using the DEV FALLBACK camps 2/3 + trails', dev.stats);
    fireReady();
  }
  function fireReady() {
    if (readyFired) return;
    readyFired = true;
    for (const fn of readyFns.splice(0)) { try { fn(api); } catch (e) { console.error('[game] campaign onReady listener failed', e); } }
  }

  function camps() {
    if (hasReal()) return world.camps.map((c, i) => (i === 0 || c.id === 'survivor' ? camp1() : c));
    ensure();
    return [camp1(), ...dev.camps];
  }
  function trails() {
    if (hasReal()) return world.trails;
    ensure();
    return [tc.trail, ...dev.trails];
  }
  const fromOf = (t) => t.from ?? (t === tc.trail ? 'spawn' : null);
  const toOf = (t) => t.to ?? (t === tc.trail ? 'survivor' : null);

  function camp(id) {
    if (id === 'survivor') return camp1();
    return camps().find((c) => c.id === id) ?? null;
  }

  /** Edges leaving `node`. Camp 1's own trail (spawn -> survivor) never builds the fallback. */
  function edgesFrom(node) {
    if (node === 'spawn' && !hasReal()) return [{ id: 'spawn-survivor', from: 'spawn', to: 'survivor', trail: tc.trail, primary: true }];
    const out = [];
    for (const t of trails()) {
      const from = fromOf(t), to = toOf(t);
      if (!to) continue;
      if (from === node) out.push({ id: t.id ?? `${from}-${to}`, from, to, trail: t, primary: t === tc.trail });
      else if (to === node && from && from !== 'spawn') out.push({ id: (t.id ?? `${from}-${to}`) + ':rev', from: node, to: from, trail: reversed(t) });
    }
    // world.trailFrom may know extra trails (e.g. a fork that only it lists)
    if (typeof world.trailFrom === 'function' && hasReal()) {
      for (const t of world.trailFrom(node) ?? []) if (t?.to && !out.some((e) => e.to === t.to || e.trail === t || e.trail.reversedOf === t)) out.push({ id: t.id, from: node, to: t.to, trail: t });
    }
    return out;
  }
  function edge(from, to) { return edgesFrom(from).find((e) => e.to === to) ?? null; }

  const api = {
    get fallback() { return !hasReal(); },
    get built() { return hasReal() || !!dev; },
    get camps() { return camps(); },
    get trails() { return trails(); },
    get dev() { return dev; },
    camp, edgesFrom, edge, ensure,
    onReady(fn) { if (hasReal() || dev) fn(api); else readyFns.push(fn); },
  };
  if (hasReal()) readyFired = true;
  return api;
}

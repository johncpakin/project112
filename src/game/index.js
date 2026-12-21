// Game flow / campaign controller (docs/PLAN.md "Stage 5", docs/OVERNIGHT.md lane C2).
//
//   const game = await createGame(ctx)        ctx: { world, player, zombies, weapons?, camera, hud_api, scene, hud }
//   game.update(dt, elapsed)                  (every frame, after the other systems)
//   game.phase                                'trail' | 'choose' | 'camp' | 'cleared' | 'complete' | 'gameOver'
//   game.objective                            { text, sub }
//   game.on(type, fn) -> unsubscribe
//     camp 1 (unchanged):  'phase' { phase, prev }  'objective' { text, sub }  'wave' { number, total, count }
//                          'waveCleared' { number, total, last, kills }  'campReached' { position }  'campCleared' {}
//                          'checkpoint' { x, z, yaw }  boss: 'bossIncoming' 'bossSpawn' 'bossPhase' 'bossCharge' 'bossSlam' 'bossDeath'
//     campaign (new):      'pathChoice' { from, options: [{ to, name, length }] }   'pathCommit' { from, to, trail }
//                          'encounterStart' { id, name }   'encounterCleared' { id, name, cleared: [ids] }
//                          'campaignComplete' { stats, route }   <- hook for what comes next
//                          generator: 'generator' { running, cause }  'blackout' { on }
//                          military: 'mount' {}  'dismount' { forced }  'overheat' {}  'beltPicked' {}  'beltLoaded' { rounds }
//   game.restart()                            back to the spawn, nothing cleared (full reset)
//   game.settings                             live tunables (./config.js)
//   game.campaign                             graph (./campaign.js): camps, edgesFrom(id), fallback …
//   game.interact                             press/hold-E interactions (./interact.js) — ammo boxes register here
//   game.debug                                goto(campId), skipWave(), jumpToBoss(), teleportNearCamp(), stats() …
//
// The live map starts in the clearing. Pick a trail, optionally visit its
// two stops, defend the end camp, then regroup until all seven are secured.
// Other world fixtures can still use the connected-camp travel graph below.
// Solo retries use the last checkpoint. Squad retries preserve active waves.
// Debug keys: P near the current target camp, O next wave (every encounter), B this camp's boss (camp 1's elsewhere), L generator
// fail / restart, M teleport to + mount the gun. URL: ?skip=camp | boss | generator | military | watchtower.
import * as THREE from 'three';
import { GAME, CAMPAIGN, GENERATOR, MILITARY, WATCHTOWER } from './config.js';
import { resolveTrailAndCamp } from './trail.js';
import { createTrailSpawner } from './trailSpawner.js';
import { createCampaignGraph } from './campaign.js';
import { createInteractions } from './interact.js';
import { createSurvivorEncounter } from './camps/survivor.js';
import { createGeneratorEncounter } from './camps/generator.js';
import { createMilitaryEncounter } from './camps/military.js';
import { createReturnGate } from './returnGate.js';
import { createExpedition } from './expedition.js';
import { createOuterEncounter } from './camps/outer.js';
import { createWatchtowerEncounter } from './camps/watchtower.js';
import { createCampHud } from '../ui/campHud.js';
import { runWarmup } from './warmup.js';

function createEmitter() {
  const map = new Map();
  return {
    on(type, fn) {
      if (!map.has(type)) map.set(type, new Set());
      map.get(type).add(fn);
      return () => map.get(type)?.delete(fn);
    },
    off(type, fn) { map.get(type)?.delete(fn); },
    emit(type, payload) {
      const set = map.get(type);
      if (!set) return;
      for (const fn of [...set]) {
        try { fn(payload); } catch (e) { console.error(`[game] '${type}' listener failed`, e); }
      }
    },
  };
}

const merge = (a, b) => ({ ...a, ...(b ?? {}) });
function makeSettings(over = {}) {
  return {
    ...GAME, ...over,
    trail: merge(GAME.trail, over.trail),
    camp: { ...GAME.camp, ...(over.camp ?? {}), boss: { ...GAME.camp.boss, ...(over.camp?.boss ?? {}) } },
    respawn: merge(GAME.respawn, over.respawn),
    waypoint: merge(GAME.waypoint, over.waypoint),
    bossWave: merge(GAME.bossWave, over.bossWave),
    campaign: { ...CAMPAIGN, ...(over.campaign ?? {}), routes: { ...CAMPAIGN.routes, ...(over.campaign?.routes ?? {}) }, profiles: { ...CAMPAIGN.profiles, ...(over.campaign?.profiles ?? {}) } },
    generator: {
      ...GENERATOR, ...(over.generator ?? {}),
      failures: merge(GENERATOR.failures, over.generator?.failures), dark: merge(GENERATOR.dark, over.generator?.dark),
      fuel: merge(GENERATOR.fuel, over.generator?.fuel), trickle: merge(GENERATOR.trickle, over.generator?.trickle),
    },
    watchtower: merge(WATCHTOWER, over.watchtower),
    military: { ...MILITARY, ...(over.military ?? {}), field: merge(MILITARY.field, over.military?.field) },
  };
}

/**
 * @param ctx  { world, player, zombies, weapons?, camera, hud_api }
 * @param opts { settings?: partial overrides, skip?: 'camp'|'boss'|'generator'|'military'|'watchtower' (default: ?skip= URL param) }
 */
export async function createGame(ctx, opts = {}) {
  const { world, player, zombies } = ctx;
  if (!world || !player || !zombies) throw new Error('[game] ctx.world, ctx.player and ctx.zombies are required');
  const hud = () => ctx.hud_api ?? player.hud;
  const settings = makeSettings(opts.settings);
  const emitter = createEmitter();
  const tc = resolveTrailAndCamp(world);
  if (tc.fallback) console.info('[game] world.trail / world.camp missing — using the DEV FALLBACK trail + camp');

  // The game owns the respawn reset (zombies' own reset would fight ours).
  const prevResetOnRespawn = zombies.settings.resetOnRespawn;
  zombies.settings.resetOnRespawn = false;

  // camp 1's trail spawner (the original one, GAME.trail); later legs get their own (route profiles)
  const spawner = createTrailSpawner({ zombies, tc, player, world, settings });
  const graph = createCampaignGraph(world, ctx, tc);

  const st = {
    phase: null,
    objective: { text: '', sub: '' },
    strayed: false,
    restarting: false,
    node: 'spawn',          // last cleared node ('spawn' or a camp id): trail deaths respawn here
    cleared: new Set(),
    order: [],              // camp ids in the order they were secured
    leg: null,              // { edge, trail, camp, spawner, profile, primary } while walking a trail
    options: null,          // [{ edge, trail, camp, route }] while choosing
    campId: null,           // camp of the running / last encounter
    encounter: null,
    nextT: -1,              // pending next objective after "Camp secured"
    arrivalTrail: null,     // trail the player came in on (checkpoints)
    stats: null,
    retryCamp: null,         // death just inside a clearing before its trigger fires
  };
  const campUi = createCampHud(ctx.hud);
  const interact = createInteractions(ctx, { player });
  const spider = world.network?.spider;
  const expedition = spider ? createExpedition(ctx, interact) : null;
  const routeTo = id => spider?.routes.find(r => r.id === id);
  let returns = 0;
  const gate = spider && createReturnGate(ctx, interact, () => enterTravel(st.node));

  // ------------------------------------------------------------------ helpers
  const campOf = (id) => graph.camp(id);
  const dist2d = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
  const yawToward = (fromX, fromZ, toX, toZ) => Math.atan2(-(toX - fromX), -(toZ - fromZ)); // camera forward = (-sin, -cos)
  /** Route look (colour / glyph of the destination) + spawn profile ('quiet' | 'nasty' | 'connector'). */
  const routeOf = (edge) => {
    const C = settings.campaign, look = C.routes?.[edge?.to] ?? {};
    let kind = 'connector';
    if (edge && (edge.from === 'survivor' || edge.from === 'spawn')) {
      const rule = C.forkRule;
      if (rule && typeof rule === 'object' && rule[edge.to]) kind = rule[edge.to];
      else {
        const sib = graph.edgesFrom(edge.from).filter((e) => e.to !== 'survivor' && campOf(e.to));
        if (sib.length >= 2) kind = sib.every((e) => e === edge || e.trail.length <= edge.trail.length) ? 'quiet' : 'nasty';
      }
    }
    const prof = C.profiles?.[kind] ?? {};
    return { kind, color: look.color, glyph: look.glyph ?? '', flavor: prof.flavor ?? '', trail: prof.trail };
  };
  const campLabel = (camp) => (camp.id === 'survivor' ? 'Camp' : camp.name ?? camp.id);

  function setPhase(phase) {
    if (st.phase === phase) return;
    const prev = st.phase;
    st.phase = phase;
    emitter.emit('phase', { phase, prev });
  }

  function setObjective(text, sub = '') {
    if (st.objective.text === text && st.objective.sub === sub) return;
    st.objective = { text, sub };
    hud()?.setObjective?.(text, sub);
    emitter.emit('objective', { text, sub });
  }

  function giveAmmo(amount, why) {
    if (!(amount > 0) || !ctx.weapons?.addAmmo) return 0;
    const added = ctx.weapons.addAmmo(amount);
    if (added > 0) hud()?.toast?.(`+${added} reserve ammo${why ? ' · ' + why : ''}`);
    return added;
  }

  // The arrival trail can be reversed, absent, or still point at the previous
  // objective. Use it only for the preferred bearing, never as the spawn point.
  function checkpoint(camp = campOf(st.campId ?? 'survivor'), trail = st.arrivalTrail) {
    const c = camp.position;
    const build = camp.features?.tower?.buildPoint;
    const entry = build ?? trail?.sample(trail.length) ?? player.position;
    const bearing = Math.atan2(entry.z - c.z, entry.x - c.x);
    const radius = Math.min(camp.triggerRadius, camp.radius) - 1.25;
    for (const r of [build ? dist2d(c, build) + 1.25 : radius, radius * 0.7, radius * 0.35]) {
      for (let i = 0; i < 24; i++) {
        const a = bearing + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * Math.PI / 12;
        const x = c.x + r * Math.cos(a), z = c.z + r * Math.sin(a);
        if (!zombies.isBlocked?.(x, z, 0.85)) return { x, z, yaw: yawToward(x, z, c.x, c.z) };
      }
    }
    return { x: c.x, z: c.z, yaw: 0 };
  }
  // Only the older fork layout gates the tower behind two defences.
  const unlocked = id => !!spider || id !== 'watchtower' || (st.cleared.has('military') && st.cleared.has('generator'));
  /** Safe respawn spot inside a cleared camp (toward the trail you'd take next). */
  function campSafeSpot(id) {
    const c = campOf(id);
    if (!c) return null;
    const out = graph.built ? graph.edgesFrom(id).find((e) => !st.cleared.has(e.to) && unlocked(e.to)) : null;
    let dx = 0, dz = 1;
    if (out) { const p = out.trail.sample(0); dx = p.x - c.position.x; dz = p.z - c.position.z; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l; }
    const k = settings.campaign.campSafeBack;
    const x = c.position.x + dx * k, z = c.position.z + dz * k;
    return { x, z, yaw: yawToward(x, z, x + dx, z + dz) };
  }

  // ------------------------------------------------------------------ stats (end-of-run summary)
  function freshStats() { return { t: 0, kills: 0, shots: 0, shotsHit: 0, mgShots: 0, mgHits: 0, deaths: 0, headshots: 0 }; }
  st.stats = freshStats();
  const lives = () => Math.max(0, settings.respawn.lives - st.stats.deaths);
  const showLives = () => hud()?.setLives?.(lives(), settings.respawn.lives);
  showLives();
  const unsub = [];
  if (ctx.weapons?.on) {
    unsub.push(ctx.weapons.on('fire', (e) => { st.stats.shots++; if (e?.hits?.length) st.stats.shotsHit++; }));
  }
  unsub.push(zombies.on('hit', (e) => { if (e?.killed && !e.zombie?.isAdd) { st.stats.kills++; if (e.headshot) st.stats.headshots++; } }));

  // ------------------------------------------------------------------ encounters
  function makeSvc(campId) {
    return {
      ctx, zombies, player, settings, graph, interact, campUi,
      hud,
      emit: emitter.emit,
      setObjective, giveAmmo,
      camp: () => campOf(campId),
      trail: () => (campId === 'survivor' ? tc.trail : st.arrivalTrail ?? graph.edgesFrom(st.node).find((e) => e.to === campId)?.trail ?? null),
      isActive: (enc) => st.phase === 'camp' && st.encounter === enc,
      running: () => st.phase === 'camp' && st.encounter?.id === campId,
      strayed: () => st.strayed,
      cleared: () => { if (st.phase === 'camp' && st.encounter?.id === campId) enterCleared(); },
      stats: () => st.stats,
      checkpoint: () => checkpoint(campOf(campId)),
    };
  }
  const encounters = new Map();
  encounters.set('survivor', createSurvivorEncounter(makeSvc('survivor')));
  const lazyEnc = { lakeside: createOuterEncounter, bridge: createOuterEncounter, lodge: createOuterEncounter, watchtower: createWatchtowerEncounter, generator: createGeneratorEncounter, military: createMilitaryEncounter };
  function encounterFor(id) {
    if (encounters.has(id)) return encounters.get(id);
    const camp = campOf(id);
    const make = lazyEnc[camp?.kind ?? id] ?? lazyEnc[id];
    if (!make) return null;
    const enc = make(makeSvc(id));
    encounters.set(id, enc);
    return enc;
  }
  // Later camps: build their encounters as soon as the graph has them (generator starts dark, etc.)
  graph.onReady(() => { for (const c of graph.camps) if (c.id !== 'survivor') encounterFor(c.id)?.init?.(); emitter.emit('campsReady', { camps: graph.camps.map((c) => c.id) }); });

  // ------------------------------------------------------------------ travel (trail / choose)
  function makeLeg(edge) {
    const camp = campOf(edge.to);
    if (edge.primary || (edge.from === 'spawn' && edge.to === 'survivor')) return { edge, trail: tc.trail, camp: tc.camp, spawner, primary: true, route: null };
    const route = routeOf(edge);
    const legSettings = { trail: { ...settings.trail, ...(route?.trail ?? {}) } };
    const ltc = { get trail() { return edge.trail; }, get camp() { return camp; } };
    return { edge, trail: edge.trail, camp, spawner: createTrailSpawner({ zombies, tc: ltc, player, world, settings: legSettings }), primary: false, route };
  }
  function dropLeg() {
    const l = st.leg;
    st.leg = null;
    if (!l) return;
    l.spawner.stop();
    if (!l.primary) l.spawner.dispose();
  }

  /** Options leaving `node` toward camps not yet cleared. */
  function optionsFrom(node) {
    return graph.edgesFrom(node).filter((e) => !st.cleared.has(e.to) && unlocked(e.to) && campOf(e.to));
  }

  /** Begin travelling from `node`: one way on -> 'trail'; several -> 'choose'; none -> campaign complete. */
  function enterTravel(node) {
    // Each spoke ends at a wave camp. Once secured, regroup at the hub
    // for a fresh choice without replaying the route in reverse.
    if (spider && node !== 'spawn') {
      st.encounter?.stop?.();
      st.encounter = null;
      st.campId = null;
      zombies.resetAll();
      const origin = player.spawnPoint;
      player.teleport(origin.x, origin.z, origin.yaw);
      returns++;
      node = 'spawn';
    }
    st.node = node;
    const opts = optionsFrom(node);
    if (!opts.length) { enterComplete(); return; }
    if (opts.length === 1 && !spider) enterLeg(opts[0]);
    else enterChoose(opts);
  }

  function enterLeg(edge, o = {}) {
    dropLeg();
    st.options = null;
    st.leg = makeLeg(edge);
    st.strayed = false;
    st.leg.spawner.clear();
    if (spider) {
      const r = routeTo(edge.to);
      player.setRespawnPoint(null);
      setPhase('trail');
      setObjective('Reach ' + r.name, 'Route ' + r.letter + ' · J  Map');
      if (o.committed) emitter.emit('pathCommit', { from: edge.from, to: edge.to, trail: edge.id });
    } else if (st.leg.primary) {
      // camp 1 — exactly the original enterTrail()
      player.setRespawnPoint?.(null);
      hud()?.callout?.(null);
      setPhase('trail');
      setObjective('Reach the camp');
    } else {
      const safe = campSafeSpot(st.node);
      player.setRespawnPoint?.(st.node === 'spawn' ? null : safe);
      setPhase('trail');
      setObjective(`Reach ${st.leg.camp.name}`, st.leg.route?.flavor ?? '');
      if (o.committed) {
        if (!o.quiet) hud()?.callout?.(st.leg.camp.name, st.leg.route?.flavor ?? '', 2600);
        emitter.emit('pathCommit', { from: edge.from, to: edge.to, trail: edge.id });
      }
    }
    if (o.preseed !== false) st.leg.spawner.preseed();
    st.leg.spawner.start();
  }

  function enterChoose(edges) {
    dropLeg();
    st.options = edges.map((e) => ({ edge: e, camp: campOf(e.to), route: routeOf(e), s: 0, dist: Infinity }));
    st.strayed = false;
    player.setRespawnPoint?.(campSafeSpot(st.node));
    setPhase('choose');
    if (spider) {
      hud()?.callout?.(null);
      setObjective('Choose a trail', `${st.cleared.size}/${spider.routes.length} camps secured · J  Map`);
      emitter.emit('pathChoice', { from: 'spawn', options: st.options.map(o => ({ to: o.camp.id, name: o.camp.name, length: o.edge.trail.length })) });
      return;
    }
    hud()?.callout?.('Choose your path', st.options.map((o) => o.camp.name).join('  ·  or  ·  '), 5200);
    const desc = (o) => (o.route.kind === 'quiet' ? `${campLabel(o.camp)} · long, quieter` : o.route.kind === 'nasty' ? `${campLabel(o.camp)} · short, nasty` : campLabel(o.camp));
    setObjective('Choose a path', st.options.map(desc).join('  or  '));
    emitter.emit('pathChoice', { from: st.node, options: st.options.map((o) => ({ to: o.camp.id, name: o.camp.name, length: +o.edge.trail.length.toFixed(1) })) });
  }

  /** While choosing: committed once clearly on one trail (far enough along, near it, clearly nearer than the others). */
  function checkCommit() {
    const C = settings.campaign, px = player.position.x, pz = player.position.z;
    for (const o of st.options) { const cl = o.edge.trail.closest(px, pz); o.s = cl.s; o.dist = cl.dist; }
    let best = null;
    for (const o of st.options) {
      if (o.s < (spider ? 16 : C.commitDist) || o.dist > C.commitLateral) continue;
      if (st.options.some((u) => u !== o && u.dist < o.dist + C.commitMargin)) continue;
      if (!best || o.dist < best.dist) best = o;
    }
    return best;
  }

  // ------------------------------------------------------------------ camps
  function enterCamp(id, o = {}) {
    if (st.phase === 'camp' || st.phase === 'cleared' || st.phase === 'complete') return;
    const camp = campOf(id);
    const enc = encounterFor(id);
    if (!camp || !enc) return;
    expedition?.clearPatrols();
    // A crossover can leave ambient spawns registered on an abandoned trail.
    // They must never count as defenders of a distant end camp.
    if (spider) {
      for (const z of [...zombies.list]) {
        if (dist2d(z.position, camp.position) > camp.radius) zombies.despawn(z);
      }
    }
    gate?.reset();
    if (id === 'survivor') enc.resetBoss?.();
    // arrival trail (checkpoints / stray marker / boss side)
    st.arrivalTrail = id === 'survivor' ? tc.trail : (st.leg?.camp === camp ? st.leg.trail : graph.edge(st.node, id)?.trail ?? st.leg?.trail ?? null);
    const leg = st.leg;
    if (leg) {
      leg.spawner.stop();
      // leftover trail zombies: the near ones join the fight, the rest are dropped
      const c = camp.position;
      for (const zb of [...leg.spawner.tracked]) {
        if (!zb.isAlive) continue;
        if (Math.hypot(zb.position.x - c.x, zb.position.z - c.z) < settings.camp.leftoverRadius) zb.becomeAggro?.(false);
        else zombies.despawn?.(zb);
      }
      leg.spawner.clear();
    } else {
      spawner.stop(); spawner.clear();
    }
    dropLeg();
    st.options = null;
    st.strayed = false;
    st.campId = id;
    st.encounter = enc;
    setPhase('camp');
    emitter.emit('campReached', { position: camp.position.clone?.() ?? { ...camp.position } });
    const cp = checkpoint(camp);
    player.setRespawnPoint?.(cp);
    emitter.emit('checkpoint', cp);
    if (id !== 'survivor') {
      hud()?.callout?.(null);
      campUi.title(camp.name, enc.tagline ?? '', settings.campaign.titleCardMs);
      emitter.emit('encounterStart', { id, name: camp.name });
    }
    enc.start(o);
  }

  function enterCleared() {
    const id = st.campId, camp = campOf(id), enc = st.encounter;
    setPhase('cleared');
    if (id === 'survivor') {
      // camp 1 — exactly the original enterCleared()
      hud()?.callout?.('Camp secured', 'The forest goes quiet… for now', 5500);
      setObjective('Camp secured');
      hud()?.setWaypoint?.(null);
      giveAmmo(settings.camp.ammoOnClear, 'camp secured');
      emitter.emit('campCleared', {});
    } else {
      hud()?.callout?.('Camp secured', camp?.name ?? '', 5500);
      setObjective('Camp secured', camp?.name ?? '');
      hud()?.setWaypoint?.(null);
      giveAmmo(settings.campaign.ammoOnClear, 'camp secured');
      emitter.emit('campCleared', {});
    }
    enc?.onCleared?.();
    st.cleared.add(id);
    st.order.push(id);
    st.node = id;
    player.setRespawnPoint?.(campSafeSpot(id));
    emitter.emit('encounterCleared', { id, name: camp?.name, cleared: [...st.cleared] });
    if (gate?.unlock(id)) {
      setObjective('Camp secured', 'Find the return bunker');
      st.nextT = -1;
      return;
    }
    st.nextT = settings.campaign.nextDelay;
  }

  function summaryStats() {
    const s = st.stats;
    const fmt = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
    const acc = s.shots ? Math.round((s.shotsHit / s.shots) * 100) : null;
    const mgAcc = s.mgShots ? Math.round((s.mgHits / s.mgShots) * 100) : null;
    return {
      time: +s.t.toFixed(1), kills: s.kills, headshots: s.headshots, shots: s.shots, accuracy: acc, mgShots: s.mgShots, mgAccuracy: mgAcc, deaths: s.deaths,
      route: st.order.map((id) => campOf(id)?.name ?? id),
      rows: [
        ['Time', fmt(s.t)], ['Kills', String(s.kills)], ['Headshots', String(s.headshots)],
        ['Shots fired', String(s.shots)], ['Accuracy', acc === null ? '—' : `${acc}%`],
        ...(s.mgShots ? [['MG rounds', String(s.mgShots)], ['MG hit rate', `${mgAcc}%`]] : []),
        ['Deaths', String(s.deaths)],
      ],
    };
  }

  function enterComplete() {
    dropLeg();
    st.options = null;
    setPhase('complete');
    const sum = summaryStats();
    hud()?.callout?.(null);
    setObjective('All camps secured', 'You made it through the night');
    hud()?.setWaypoints?.([]);
    campUi.summary({ title: 'All camps secured', sub: sum.route.join('  ›  '), rows: sum.rows, foot: 'More of the forest is waiting · R restart from the overlay' });
    emitter.emit('campaignComplete', { stats: sum, route: [...st.order] });
  }

  // ------------------------------------------------------------------ player events
  unsub.push(player.on('death', () => {
    if (st.phase === 'gameOver') return;
    st.stats.deaths++;
    interact.reset();
    // A squad death is local. Dismount or cancel this player's climb,
    // keeping the director and the other players' progress intact.
    if (ctx.multiplayer?.active) {
      ctx.multiplayer.currentCamp?.onDeath?.();
      return;
    }
    showLives();
    st.encounter?.onDeath?.();
    if (!lives()) {
      st.nextT = -1;
      setPhase('gameOver');
      zombies.stop();
      campUi.reset();
      hud()?.callout?.(null);
      hud()?.setWaypoints?.([]);
      setObjective(null);
      emitter.emit('gameOver', { stats: summaryStats() });
      return;
    }

    // An active encounter always owns its retry, even if the player strayed.
    // Also catch deaths on the rim before the normal arrival check this frame.
    if (st.phase === 'camp') st.retryCamp = st.campId;
    else if (st.phase === 'trail' || st.phase === 'choose') {
      const candidates = st.leg?.primary ? [campOf('survivor')] : graph.camps;
      const site = candidates.find(c => !st.cleared.has(c.id) && unlocked(c.id) &&
        dist2d(player.position, c.position) <= c.radius);
      st.retryCamp = site?.id ?? null;
    }
    if (st.retryCamp) {
      const camp = campOf(st.retryCamp);
      player.setRespawnPoint?.(checkpoint(camp, st.leg?.trail ?? st.arrivalTrail));
    }
  }));

  unsub.push(player.on('respawn', () => {
    if (ctx.multiplayer?.active && !st.restarting) return;
    if (st.phase === 'gameOver' && !st.restarting) return;
    if (zombies.resetAll) zombies.resetAll(); else { zombies.despawnAll(); zombies.stop(); }
    (st.leg?.spawner ?? spawner).clear();
    interact.reset();
    const retry = st.retryCamp;
    st.retryCamp = null;
    if (st.restarting) enterTravel('spawn');
    else if (st.phase === 'camp') {
      st.strayed = false;
      st.encounter.onRespawn();
    } else if (retry) enterCamp(retry);
    else if (st.phase === 'trail' || st.phase === 'choose' || st.phase === null) enterTravel(st.node);
    for (const enc of encounters.values()) enc.clearFlags?.();
  }));

  // ------------------------------------------------------------------ waypoints + objective per frame
  const markers = [];
  const mk = (i) => (markers[i] ??= { key: '', pos: { x: 0, y: 0, z: 0 } });
  function guideTrail(t, c, px, pz) {
    const { s, dist } = t.closest(px, pz);
    const route = routeTo(c.id);
    if (route) {
      const title = 'Reach ' + route.name;
      const sub = 'Route ' + route.letter + ' · ' + Math.max(0, Math.round(t.length - s)) + 'M';
      if (ctx.multiplayer?.guest) hud().setObjective(title, sub);
      else setObjective(title, sub);
    }
    const lost = dist > t.width * 2.2 && dist2d(c.position, player.position) > c.triggerRadius;
    const next = t.lanterns?.find(p => p.s > s + 6);
    // A blocked last post (or a road with no posts) still leads along the centreline.
    if (lost || next || t.length - s > 18) {
      const p = lost ? t.sample(s) : next ?? t.sample(Math.min(t.length, s + 15));
      return {
        key: 'trail', label: lost ? 'Return to trail' : 'Trail', color: '#e6a852',
        pos: { x: p.x, y: p.y + (p === next ? 2.55 : 1.4), z: p.z },
        keepName: true,
      };
    }
    return { key: 'entrance', label: campLabel(c), color: settings.waypoint.color, hideWithin: c.radius,
      pos: { x: c.position.x, y: c.position.y + settings.waypoint.height, z: c.position.z } };
  }
  function updateWaypoint() {
    const h = hud();
    if (!h?.setWaypoints && !h?.setWaypoint) return;
    const set = (list) => (h.setWaypoints ? h.setWaypoints(list) : h.setWaypoint(list[0]?.pos ?? null, list[0]));
    const W = settings.waypoint;
    const px = player.position.x, pz = player.position.z;
    if (player.isDead) { set([]); return; }
    if (gate?.id) return;

    if (spider && (ctx.multiplayer?.campaign?.phase ?? st.phase) === 'choose') {
      // Only pin the most directly viewed trailhead. The map shows all seven.
      const forward = player.yaw;
      let best = 0.81, pin;
      for (const o of st.options ?? []) {
        if (ctx.multiplayer?.campaign?.cleared.includes(o.camp.id)) continue;
        const p = o.edge.trail.sample(15), x = p.x - px, z = p.z - pz;
        const score = -(x * Math.sin(forward) + z * Math.cos(forward)) / (Math.hypot(x, z) || 1);
        if (score <= best) continue;
        best = score;
        pin = { key: 'fork', label: o.camp.name, glyph: routeTo(o.camp.id).letter, pos: { ...p, y: p.y + 2.7 } };
      }
      set(pin ? [pin] : []);
      return;
    }
    const remote = ctx.multiplayer?.campaign;
    if (remote?.phase === 'trail') {
      const id = remote.destinations[0];
      const trail = world.trails.find(t => t.from === 'spawn' && t.to === id);
      set(trail ? [guideTrail(trail, campOf(id), px, pz)] : []);
      return;
    }
    if (st.phase === 'trail' && st.leg) {
      set([guideTrail(st.leg.trail, st.leg.camp, px, pz)]);
      return;
    }
    if (st.phase === 'choose' && st.options) {
      const list = [];
      st.options.forEach((o, i) => {
        const m = mk(i), c = o.camp, t = o.edge.trail;
        const cl = t.closest(px, pz);
        const end = t.sample(t.length);
        m.key = 'opt:' + c.id; m.pos.x = c.position.x; m.pos.y = c.position.y + settings.campaign.chooseHeight; m.pos.z = c.position.z;
        m.label = campLabel(c); m.color = o.route?.color ?? W.color; m.glyph = o.route?.glyph ?? ''; m.keepName = true;
        m.distance = Math.max(Math.hypot(c.position.x - px, c.position.z - pz), (t.length - cl.s) + Math.hypot(c.position.x - end.x, c.position.z - end.z));
        m.hideWithin = c.radius;
        list.push(m);
      });
      set(list);
      return;
    }
    if (st.phase === 'camp') {
      const c = campOf(st.campId);
      if (st.strayed && c) {
        const m = mk(0);
        m.key = 'return'; m.pos.x = c.position.x; m.pos.y = c.position.y + W.height; m.pos.z = c.position.z;
        m.label = 'Return to camp'; m.color = W.strayColor; m.hideWithin = c.radius; m.distance = undefined; m.glyph = ''; m.keepName = false;
        set([m]);
        return;
      }
      const em = st.encounter?.markers?.();
      set(em ?? []);
      return;
    }
    set([]);
  }

  // ------------------------------------------------------------------ frame
  function update(dt /* , elapsed */) {
    if (ctx.multiplayer?.guest) {
      campUi.update(dt);
      if (['choose', 'trail'].includes(ctx.multiplayer.campaign?.phase)) updateWaypoint();
      ctx.multiplayer.currentCamp?.guestUpdate?.(dt);
      gate?.update(dt);
      interact.update(dt);
      return;
    }
    if ((player.isDead && !(ctx.multiplayer?.active && st.phase === 'camp')) || st.phase === 'gameOver' || (settings.pauseWhenUnlocked && !player.enabled && !ctx.multiplayer?.active)) {
      updateWaypoint();
      return;
    }
    if (st.phase !== 'complete') st.stats.t += dt;
    for (const enc of encounters.values()) enc.tick?.(dt);
    campUi.update(dt);
    if (st.nextT >= 0) {
      st.nextT -= dt;
      if (st.nextT < 0 && st.phase === 'cleared') enterTravel(st.node);
    }
    if (expedition && ctx.multiplayer?.active && (st.phase === 'choose' || st.phase === 'trail')) {
      // A guest who reaches a destination first can start its encounter.
      for (const remote of ctx.multiplayer.remotes.values()) {
        // Ignore positions from before a regroup until that client has
        // received the new hub state and reported its updated position.
        if (remote.isDead || remote.pose.returns !== returns) continue;
        const site = graph.camps.find(c => !st.cleared.has(c.id) && (!st.leg || c.id === st.leg.edge.to) &&
          dist2d(remote.position, c.position) < c.triggerRadius);
        if (site) { enterCamp(site.id); break; }
      }
    }
    if (expedition && (st.phase === 'choose' || st.phase === 'trail')) {
      expedition.update();
      // A different spoke becomes active after crossing over, or when
      // backtracking into the clearing. Don't leave an obsolete marker.
      if (st.leg) {
        const { x, z } = player.position;
        if (Math.hypot(x, z) < 10) enterChoose(optionsFrom('spawn'));
        else if (st.leg.trail.closest(x, z).dist > 8 && !expedition.junction(player.position)) {
          const next = optionsFrom('spawn').find(e => e.trail.closest(x, z).dist < 5);
          if (next) enterLeg(next, { committed: true, preseed: false });
        }
      }
    }
    if (st.phase === 'trail' && st.leg) {
      st.leg.spawner.update(dt);
      const c = st.leg.camp;
      if (!player.isDead && dist2d(player.position, c.position) < c.triggerRadius) enterCamp(st.leg.primary ? 'survivor' : c.id);
      else if (!player.isDead && (spider || !st.leg.primary)) arriveAnywhere();
    } else if (st.phase === 'choose' && st.options) {
      if (!player.isDead) {
        const o = checkCommit();
        if (o) enterLeg(o.edge, { committed: true });
        else arriveAnywhere();
      }
    } else if (st.phase === 'camp') {
      const c = campOf(st.campId);
      const strayDist = st.campId === 'survivor' ? settings.camp.strayDist : (st.encounter?.strayDist ?? settings.campaign.strayDist);
      const defender = c && ctx.multiplayer?.active ? ctx.multiplayer.nearestPlayer(c.position) : player;
      const d = c ? dist2d(defender.position, c.position) : 0;
      if (!st.strayed && d > strayDist) {
        st.strayed = true;
        hud()?.toast?.('Return to the camp');
      } else if (st.strayed && d < strayDist - 5) st.strayed = false;
      st.encounter?.update(dt);
    }
    if (st.phase !== 'camp') for (const enc of encounters.values()) enc.idle?.(dt);
    gate?.update(dt);
    interact.update(dt);
    updateWaypoint();
  }
  /** Cross-country arrival at any uncleared camp (not the one the leg leads to). */
  function arriveAnywhere() {
    if (!graph.built) return;
    for (const c of graph.camps) {
      if ((!spider && c.id === 'survivor') || st.cleared.has(c.id) || !unlocked(c.id)) continue;
      if (dist2d(player.position, c.position) < c.triggerRadius) { enterCamp(c.id); return; }
    }
  }

  // ------------------------------------------------------------------ debug
  /** Target camp of the current objective (leg destination / first option / current camp). */
  function targetCamp() {
    if (st.phase === 'trail' && st.leg) return st.leg.primary ? 'survivor' : st.leg.camp.id;
    if (st.phase === 'choose' && st.options?.length) return st.options[0].camp.id;
    if (st.phase === 'camp') return st.campId;
    return 'survivor';
  }
  function teleportNearCamp(back = settings.skipCampOffset) {
    // A ground teleport here would strand the player below the occupied deck.
    if (st.phase === 'camp' && st.campId === 'watchtower' &&
        ['climbing', 'waves', 'collapse'].includes(st.encounter.st.state)) return;
    const id = targetCamp();
    const lodge = campOf(id)?.features?.lodge;
    if (lodge) {
      const { entry, yaw } = lodge;
      player.teleport(entry.x + Math.sin(yaw) * back, entry.z + Math.cos(yaw) * back, yaw);
      return;
    }
    if (id === 'survivor') {
      const t = tc.trail, c = tc.camp.position;
      const p = t.sample(Math.max(0, t.length - back));
      player.teleport?.(p.x, p.z, yawToward(p.x, p.z, c.x, c.z));
      return;
    }
    const c = campOf(id), e = st.leg?.camp === c ? st.leg.edge : graph.edge(st.node, id) ?? graph.edgesFrom(id)[0];
    const t = e?.trail;
    if (!t) return;
    const toCamp = st.leg?.camp === c || graph.edge(st.node, id) === e;
    const p = toCamp ? t.sample(Math.max(0, t.length - back)) : t.sample(Math.min(t.length, back));
    player.teleport?.(p.x, p.z, yawToward(p.x, p.z, c.position.x, c.position.z));
  }
  function skipWave() {
    if (st.phase !== 'camp') return false;
    return st.encounter?.skipWave?.() ?? false;
  }
  /** Debug: camp 1 at the boss wave, boss spawns at once (B key / ?skip=boss). */
  function jumpToBoss() {
    if (st.phase === 'camp' && st.campId !== 'survivor') {
      zombies.resetAll?.();
      return st.encounter.restartAtBoss();
    }
    const surv = encounters.get('survivor');
    zombies.resetAll?.();
    (st.leg?.spawner ?? spawner).stop();
    (st.leg?.spawner ?? spawner).clear();
    surv.resetBoss();
    if (st.phase !== 'camp' || st.encounter !== surv) {
      if (st.phase === 'camp') { st.encounter?.stop?.(); }
      const c = tc.camp.position, e = tc.trail.sample(tc.trail.length);
      const l = Math.hypot(e.x - c.x, e.z - c.z) || 1;
      const k = settings.bossSkipSpot ?? 4;
      const x = c.x + ((e.x - c.x) / l) * k, z = c.z + ((e.z - c.z) / l) * k;
      if (!player.isDead) player.teleport?.(x, z, yawToward(x, z, c.x, c.z));
      if (st.phase === 'cleared' || st.phase === 'camp' || st.phase === 'complete') st.phase = 'trail'; // enterCamp refuses from those
      st.cleared.delete('survivor');
      st.leg = null; // (camp 1's spawner was stopped + cleared above)
      enterCamp('survivor', { startWave: settings.camp.boss?.wave || settings.camp.maxWaves, bossNow: true, firstDelay: 1.5 });
    } else surv.restartAtBoss();
    return true;
  }
  /**
   * Debug: put the player just outside camp `id` on its arrival trail, earlier camps counted as cleared
   * (camp 1 for camps 2/3). 'survivor' = the old P key from the spawn.
   */
  function goto(id, o = {}) {
    if (!campOf(id) && id !== 'survivor') { graph.ensure(); if (!campOf(id)) return false; }
    zombies.resetAll?.();
    (st.leg?.spawner ?? spawner).clear();
    for (const enc of encounters.values()) if (enc !== encounters.get('survivor')) enc.stop?.();
    st.encounter = null;
    campUi.reset();
    if (spider) {
      gate?.reset();
      const edge = graph.edge('spawn', id);
      if (!edge) return false;
      st.node = 'spawn';
      st.cleared.delete(id);
      st.order = st.order.filter(entry => entry !== id);
      st.nextT = -1;
      enterLeg(edge, { preseed: false });
      teleportNearCamp(o.back ?? settings.skipCampOffset);
      return true;
    }
    if (id === 'survivor') {
      st.cleared.clear(); st.order.length = 0;
      st.phase = null;
      enterTravel('spawn');
      teleportNearCamp();
      return true;
    }
    graph.ensure();
    st.cleared = new Set(['survivor']);
    st.order = ['survivor'];
    st.node = o.from ?? (id === 'watchtower' ? 'military' : 'survivor');
    const previous = id === 'watchtower' ? [st.node === 'military' ? 'generator' : 'military', st.node] : [];
    for (const x of o.alsoCleared ?? previous) { st.cleared.add(x); st.order.push(x); }
    const edge = graph.edge(st.node, id);
    if (!edge) return false;
    st.phase = null;
    enterLeg(edge, { committed: true, preseed: false, quiet: true });
    const t = edge.trail, c = campOf(id).position;
    const p = t.sample(Math.max(0, t.length - (o.back ?? settings.skipCampOffset)));
    player.teleport?.(p.x, p.z, yawToward(p.x, p.z, c.x, c.z));
    return true;
  }
  function onKey(e) {
    if (ctx.multiplayer?.guest || player.isDead || st.phase === 'gameOver' || !settings.debugKeys || e.repeat || e.ctrlKey || e.metaKey) return;
    const tag = e.target?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    if (e.code === 'KeyP') { teleportNearCamp(); hud()?.toast?.('Debug · near the camp'); }
    else if (e.code === 'KeyO') { if (skipWave()) hud()?.toast?.('Debug · next wave'); }
    else if (e.code === 'KeyB' && (st.phase === 'camp' || !st.cleared.has('survivor'))) { if (jumpToBoss()) hud()?.toast?.('Debug · boss'); }
    else if (e.code === 'KeyL') { const g = encounters.get('generator'); if (g?.debugToggle?.()) hud()?.toast?.('Debug · generator'); }
    else if (e.code === 'KeyM') { if (debugMount()) hud()?.toast?.('Debug · mounted gun'); }
  }
  function debugMount() {
    if (!(st.phase === 'camp' && st.campId === 'military')) {
      if (!goto('military', { back: 3 })) return false;
      const c = campOf('military');
      player.teleport?.(c.position.x, c.position.z);
      enterCamp('military');
    }
    return encounterFor('military')?.debugMount?.() ?? false;
  }
  if (typeof window !== 'undefined') window.addEventListener('keydown', onKey);

  function resetCampaign() {
    gate?.reset();
    for (const enc of encounters.values()) { enc.stop?.(); enc.reset?.(); }
    st.encounter = null;
    st.campId = null;
    st.cleared = new Set();
    st.order = [];
    st.node = 'spawn';
    st.nextT = -1;
    st.arrivalTrail = null;
    st.stats = freshStats();
    st.retryCamp = null;
    showLives();
    dropLeg();
    st.options = null;
    interact.reset();
    campUi.reset();
  }

  function restart() {
    resetCampaign();
    ctx.inventory?.reset();
    world.lamps?.forEach(lamp => lamp.setLit(true));
    expedition?.reset();
    returns = 0;
    st.restarting = true;
    try {
      player.setRespawnPoint?.(null);
      player.respawn();
      if (!['trail', 'choose'].includes(st.phase)) { zombies.resetAll?.(); enterTravel('spawn'); } // safety: respawn listener didn't run
    } finally { st.restarting = false; }
  }

  // ------------------------------------------------------------------ init
  zombies.despawnAll();
  enterTravel('spawn');
  const query = new URLSearchParams(globalThis.location?.search);
  const skip = opts.skip ?? query.get('skip') ?? query.get('camp');
  if (skip === 'camp') teleportNearCamp();
  else if (skip === 'boss') jumpToBoss();
  else if ((spider && routeTo(skip)) || skip === 'generator' || skip === 'military' || skip === 'watchtower') goto(skip);

  // GPU warm-up of guns + zombie characters behind the "Click to play" overlay (./warmup.js); the first click waits for it
  const ready = opts.warmup === false ? Promise.resolve({ ms: 0 }) : runWarmup(ctx);
  ctx.ready = ready;

  return {
    /** Resolves ({ ms }) once the boot GPU warm-up is done (the first click-to-play waits for it). */
    ready,
    get phase() { return ctx.multiplayer?.campaign?.phase ?? st.phase; },
    get lives() { return lives(); },
    get gameOver() { return st.phase === 'gameOver' && !st.restarting; },
    get retrySite() {
      const id = st.retryCamp ?? st.node;
      return id === 'spawn' ? null : campOf(id)?.name;
    },
    get objective() { return { ...(ctx.multiplayer?.campaign?.objective ?? st.objective) }; },
    get trail() { return st.leg?.trail ?? tc.trail; },
    get camp() {
      const id = ctx.multiplayer?.campaign?.destinations[0] ?? st.campId;
      return (id && campOf(id)) || tc.camp;
    },
    get campaign() { return graph; },
    get cleared() { return [...(ctx.multiplayer?.campaign?.cleared ?? st.cleared)]; },
    expedition, gate,
    get visitedStops() { return expedition?.visited ?? []; },
    get returns() { return returns; },
    get destinations() {
      if (ctx.multiplayer?.campaign) return ctx.multiplayer.campaign.destinations;
      if (st.phase === 'choose') return st.options.map(o => o.camp.id);
      if (st.phase === 'trail') return [st.leg.camp.id];
      return st.phase === 'camp' ? [st.campId] : [];
    },
    get encounter() { return ctx.multiplayer?.guest ? ctx.multiplayer.currentCamp : st.encounter; },
    interact,
    ui: campUi,
    update,
    on: emitter.on,
    off: emitter.off,
    restart,
    settings,
    encounters,
    debug: {
      st, spawner, tc, graph, encounters, interact, campUi,
      get usingFallback() { return tc.fallback; },
      get campsFallback() { return graph.fallback; },
      teleportNearCamp, skipWave, enterCamp, enterCleared, checkpoint, jumpToBoss, goto,
      get bossBar() { return encounters.get('survivor').bossBar; },
      mount: debugMount,
      /** Debug: mark every camp cleared and show the end state + summary. */
      complete() { graph.ensure(); for (const c of graph.camps) if (!st.cleared.has(c.id)) { st.cleared.add(c.id); st.order.push(c.id); } st.encounter?.stop?.(); st.encounter = null; zombies.resetAll?.(); enterComplete(); },
      encounter: (id) => encounterFor(id),
      summary: summaryStats,
      stats: () => ({ phase: st.phase, node: st.node, cleared: [...st.cleared], ...(st.leg?.spawner ?? spawner).stats(), wave: zombies.waveNumber, wavePhase: zombies.wavePhase, alive: zombies.aliveCount }),
    },
    dispose() {
      for (const u of unsub) u?.();
      gate?.dispose();
      expedition?.dispose();
      spawner.dispose();
      dropLeg();
      for (const enc of encounters.values()) enc.dispose?.();
      interact.dispose();
      campUi.dispose();
      zombies.settings.resetOnRespawn = prevResetOnRespawn;
      if (typeof window !== 'undefined') window.removeEventListener('keydown', onKey);
      hud()?.setWaypoint?.(null);
      hud()?.setObjective?.(null);
    },
  };
}

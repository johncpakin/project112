// Optional stops belong to the expedition, independent of any end-camp wave.
// Only the authority creates a patrol or awards a stop. Guests mirror its ID.
export function createExpedition(ctx, interact) {
  const { player, zombies, world, hud_api: hud } = ctx;
  const { routes, links } = world.network.spider;
  const visits = new Set();
  const patrols = new Map();
  const leaders = {
    A2: ['Ash Walker', 'shambler', 'lurcher', ['runner','shambler']],
    B2: ['The Siren', 'runner', 'screamer', ['shambler','shambler']],
    C2: ['Outrider', 'runner', 'relentless', ['runner','runner']],
    D2: ['Reed Stalker', 'shambler', 'prowler', ['shambler','shambler']],
    E2: ['Tollkeeper', 'shambler', 'relentless', ['runner','runner']],
    F2: ['The Trapper', 'runner', 'feigner', ['shambler','runner']],
    G2: ['Fire Chaser', 'runner', 'sprinter', ['runner','shambler','runner']],
  };
  let crossing;
  let announced;
  function announce(id) {
    if (!id || announced === id || !leaders[id]) return;
    announced = id;
    hud.callout(leaders[id][0], id + ' · Defeat the patrol leader for supplies', 2300);
  }
  const all = routes.flatMap(r => r.stops);
  const near = (a, b, r) => (a.x - b.x) ** 2 + (a.z - b.z) ** 2 < r * r;
  const traveling = () => ['trail', 'choose'].includes(ctx.game?.phase);
  const guest = () => ctx.multiplayer?.guest;
  const prompts = ['Send distress signal', 'Restore relay', 'Call for supplies', 'Tune weather radio',
    'Transmit survey data', 'Disable lure', 'Light signal beacon'];

  const reward = stop => ctx.inventory?.pickups.find(item => item.stop === stop.id && !item.taken)?.name;
  function complete(stop) {
    if (!stop || visits.has(stop.id)) return;
    visits.add(stop.id);
    ctx.waystations?.setVisited([...visits]);
    if (stop.id.endsWith('1')) {
      player.heal(30);
      ctx.weapons.addAmmo(24);
      const gun = reward(stop);
      hud.toast(stop.name + (gun ? ' · ' + gun + ' case unlocked' : ' · Squad resupplied and healed'));
    } else {
      ctx.weapons.addAmmo(48);
      hud.toast(stop.name + ' · Patrol leader down · Ammo recovered');
    }
  }

  function radio(id, actor) {
    const stop = all.find(s => s.id === id && s.id.endsWith('1'));
    if (!stop || !traveling() || actor.isDead || !near(stop, actor.position, 4.5) || visits.has(id)) return;
    complete(stop);
    // The radio draws nearby wanderers. Route F shuts down a lure instead.
    if (id === 'F1') {
      for (const z of [...zombies.list]) if (near(z.position, stop, 24) && !z.aggro) zombies.despawn(z);
    } else zombies.alert(stop, 36);
  }

  const offs = routes.map(({ stops: [s] }, i) => interact.add({
    id: s.id, position: s, range: 4, hold: 1.4,
    visible: () => traveling() && !visits.has(s.id),
    label: () => prompts[i] + ' · ' + (reward(s) ?? 'Squad resupply'),
    onUse() {
      if (guest()) ctx.multiplayer.requestCamp('trail', { stop: s.id });
      else radio(s.id, player);
    },
  }));
  offs.push(zombies.on('death', ({ zombie }) => {
    const patrol = patrols.get(zombie.spawnId);
    if (!patrol) return;
    patrols.delete(zombie.spawnId);
    complete(patrol);
  }));

  function update() {
    for (const id of patrols.keys()) if (!zombies.list.some(z => z.spawnId === id)) patrols.delete(id);
    for (const { stops: [, stop] } of routes) {
      if (visits.has(stop.id) || Array.from(patrols.values()).includes(stop)) continue;
      const actor = ctx.multiplayer?.active ? ctx.multiplayer.nearestPlayer(stop) : player;
      if (actor.isDead || !near(actor.position, stop, 13)) continue;
      const { x, z } = stop;
      const [, type, personality, pack] = leaders[stop.id];
      const boss = zombies.spawn(x, z, {
        type, personality, scale: 1.32, hpScale: ctx.multiplayer?.active ? 7 : 4.5,
        rise: true, force: true, aggro: true, heading: Math.atan2(actor.position.x - x, actor.position.z - z),
      });
      if (!boss) continue;
      patrols.set(boss.spawnId, stop);
      pack.forEach((type, i) => {
        const a = i * 2 * Math.PI / pack.length;
        zombies.spawn(x + 3 * Math.cos(a), z + 3 * Math.sin(a), { type, rise: true, aggro: true });
      });
      announce(stop.id);
    }
  }

  function clearPatrols() {
    for (const z of [...zombies.list]) if (patrols.has(z.spawnId)) zombies.despawn(z);
    patrols.clear();
  }

  // Remember which end was entered. Switching targets halfway would
  // send the player back the way they came.
  function junction(p) {
    for (const link of links) {
      const t = world.trails.find(t => t.from === link.from && t.to === link.to);
      const q = t.closest(p.x, p.z);
      if (q.dist < 7 && q.s > 7 && q.s < t.length - 7) {
        if (crossing?.trail !== t) {
          crossing = { trail: t, target: q.s < t.length / 2 ? link.to : link.from };
        }
        return all.find(s => s.id === crossing.target);
      }
    }
    crossing = null;
    return null;
  }

  return {
    announce,
    get leader() { return Array.from(patrols.values()).at(-1)?.id; },
    radio, update, clearPatrols, junction,
    hasVisited: id => visits.has(id),
    get visited() { return [...visits]; },
    sync(ids) { for (const id of ids) if (!visits.has(id)) complete(all.find(s => s.id === id)); },
    reset() { announced = crossing = null; visits.clear(); patrols.clear(); ctx.waystations?.setVisited([]); },
    dispose() { for (const off of offs) off(); },
  };
}

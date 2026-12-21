// Three end-of-route defences. The host owns the wave director, enemy targets
// and breach damage. Guests render the host's board state and incoming waves.
import { Vector3 } from 'three';
import { createCampRoutes, openGround } from './approach.js';
import { createBossWave } from './bossWave.js';

const defences = {
  lakeside: {
    title: 'Hold the shoreline', tagline: 'They’re rising from the lake',
    counts: [[7, 1, 0], [8, 3, 1], [7, 2, 2]], boss: 'drowned',
  },
  bridge: {
    title: 'Hold the bridge', tagline: 'Runners on the far bank',
    counts: [[5, 0, 3], [7, 0, 5], [6, 0, 5]], boss: 'tolltaker',
  },
  lodge: {
    title: 'Defend the lodge', tagline: 'Left window · Porch · Right window',
    counts: [[5, 2, 1], [7, 3, 2], [6, 3, 2]], boss: 'houndmaster',
  },
};
const breather = 8;
const repairRange = 1.9;

export function createOuterEncounter(svc) {
  const { zombies, player, ctx } = svc;
  const site = svc.camp(), id = site.id, config = defences[id];
  const { lodge } = site.features;
  const lanes = site.features.assault.lanes;
  const waves = config.counts.map(([shambler, crawler, runner], i) => ({
    count: { shambler, crawler, runner }, interval: [0.95 - 0.19 * i, 1.35 - 0.2 * i],
    hpScale: 0.8 + 0.08 * i, speedScale: 0.96 + 0.05 * i,
  }));
  // Every piece takes one hit. Since they always break in the same order,
  // the length of the intact stack fully describes a lane, even for late joins.
  const st = { state: 'idle', wave: 0, hits: lanes.map(l => l.capacity) };
  const barricaded = lanes.some(l => l.capacity);
  const active = () => st.state === 'waves' && svc.isActive(enc);
  const candidate = new Vector3();
  const attackLane = new WeakMap();
  let paths, nextLane = 0, firstWave = 1, bossFirst = false;
  // Keep the reference held by living enemies, replacing only the walk grid.
  const route = (pos, x, z, radius, range, out) => {
    paths ??= createCampRoutes(site, zombies, lodge ? 0.45 : undefined);
    // Stop short of the boards. When chasing a player, search closer to
    // their actual position so a node below the loft cannot end the route.
    const board = lodge && lanes.some(l => l.barrier.x === x && l.barrier.z === z);
    return paths(pos, x, z, radius, lodge && !board ? 0.55 : range, out);
  };
  function defender(pos, margin = 0) {
    const inside = actor => !actor.isDead && lodge.inside(actor.position, margin);
    let best = inside(player) ? player : null;
    if (ctx.multiplayer?.active) {
      for (const actor of ctx.multiplayer.remotes.values()) {
        if (actor.pose.returns !== ctx.game.returns || !inside(actor)) continue;
        if (!best || actor.position.distanceToSquared(pos) < best.position.distanceToSquared(pos)) best = actor;
      }
    }
    return best;
  }
  if (lodge) {
    route.defender = defender;
    route.screened = (p, q, d) => d < 3 && !zombies.pathClear(p.x, p.z, q.x, q.z, 0.05);
  }

  function resetBoards() {
    lanes.forEach((lane, i) => {
      st.hits[i] = lane.capacity;
      lane.setBoards(lane.capacity, st.state === 'waves' || st.state === 'guest');
    });
    paths = null;
  }

  function setCount(i, count) {
    const previous = st.hits[i];
    st.hits[i] = count;
    const lane = lanes[i];
    lane.setBoards(count, true);
    if (count === 0) svc.hud()?.toast?.('Barricade down');
    if (count && previous) return;
    paths = null;
    if (!active()) return;
    const { barrier, spawn } = lane;
    for (const z of zombies.list) {
      if (!z.isAlive || z.isBoss || z.huntRoute !== route) continue;
      if (!count && z.huntTarget === targets[i]) z.setHunt(null, 1, 1, route);
      // A new first board catches attackers still on the spawn side. Those
      // already through the gap keep chasing the player.
      if (!count || z.huntTarget) continue;
      if (lodge) {
        if (lodge.inside(z.position)) continue;
        // A pursuer can follow someone back out through a different window.
        // When the last gap closes, route every stranded attacker to the
        // closest barricade, regardless of its original spawn lane.
        if (attackLane.get(z) !== i && st.hits.includes(0)) continue;
        let nearest = i;
        for (let j = 0; j < lanes.length; j++) {
          if (lanes[j].barrier.distanceToSquared(z.position) < lanes[nearest].barrier.distanceToSquared(z.position)) nearest = j;
        }
        if (st.hits[nearest]) {
          attackLane.set(z, nearest);
          z.setHunt(targets[nearest], 1, 1, route);
        }
      } else if (attackLane.get(z) === i) {
        const dx = z.position.x - barrier.x, dz = z.position.z - barrier.z;
        if (dx * (spawn.x - barrier.x) + dz * (spawn.z - barrier.z) > 0)
          z.setHunt(targets[i], 1, 1, route);
      }
    }
  }
  const targets = lanes.map((lane, i) => ({
    id: id + '-' + i, reach: 0, aimAt: () => lane.barrier,
    takeDamage() {
      if (active() && st.hits[i]) setCount(i, st.hits[i] - 1);
    },
  }));

  // The boss goes for the closest boarded opening, then keeps using that lane.
  const sieges = lanes.map((lane, i) => ({
    reach: 0.7, aimAt: () => lane.barrier,
    takeHit(b, how) {
      if (active() && st.hits[i]) setCount(i, how === 'charge' ? 0 : Math.max(0, st.hits[i] - b.B.boardDamage));
    },
  }));
  let bossLane = -1;
  const beyond = p => {
    const { barrier: b, spawn: s } = lanes[1];
    return (p.x - b.x) * (s.x - b.x) + (p.z - b.z) * (s.z - b.z) > 0;
  };
  const outside = p => lodge ? !lodge.inside(p) : beyond(p);
  const boss = createBossWave(svc, {
    kind: config.boss, wave: () => waves.length, route: () => route, intro: barricaded ? undefined : 'rise',
    spot() {
      bossLane = -1;
      // Whichever approach is farthest from the squad.
      const people = [player, ...(ctx.multiplayer?.active ? ctx.multiplayer.remotes.values() : [])];
      const room = l => Math.min(...people.map(p => Math.hypot(p.position.x - l.spawn.x, p.position.z - l.spawn.z)));
      // On the bridge every charge starts down the middle of the deck.
      const { spawn } = id === 'bridge' ? lanes[1] : lanes.reduce((a, b) => room(b) > room(a) ? b : a);
      return { x: spawn.x, z: spawn.z };
    },
    siegeOf(b) {
      if (!barricaded || !active() || outside(b.position) === outside(b.player.position)) return null;
      if (bossLane < 0) {
        bossLane = 0;
        for (let i = 1; i < lanes.length; i++) {
          if (lanes[i].barrier.distanceToSquared(b.position) < lanes[bossLane].barrier.distanceToSquared(b.position)) bossLane = i;
        }
      }
      return st.hits[bossLane] ? sieges[bossLane] : null;
    },
    summon: () => spawnInSector(0, { type: 'runner', add: true, force: true }),
  });

  function spawnInSector(_angle, opts) {
    // Alternate lanes, then try slightly closer to the opening if players
    // are standing on the far spawn points. Keep the director's queue intact.
    for (const depth of [0, 1.8, 3.2]) {
      for (let i = 0; i < lanes.length; i++) {
        const index = (nextLane + i) % lanes.length;
        const { spawn, barrier } = lanes[index];
        const heading = Math.atan2(barrier.x - spawn.x, barrier.z - spawn.z);
        const x = spawn.x + depth * Math.sin(heading), z = spawn.z + depth * Math.cos(heading);
        const near = p => Math.hypot(p.position.x - x, p.position.z - z);
        candidate.set(x, spawn.y, z);
        const closest = ctx.multiplayer?.active ? ctx.multiplayer.nearestPlayer(candidate) : player;
        if (near(closest) < (depth ? 1.4 : 2.6) || !openGround(zombies, x, z, 0.58) ||
            zombies.list.some(b => b.isAlive && near(b) < 1.15)) continue;
        const enemy = zombies.spawn(x, z, { ...opts, heading, rise: !barricaded, aggro: true });
        if (!enemy) return null;
        if (barricaded) attackLane.set(enemy, index);
        enemy.setHunt(st.hits[index] ? targets[index] : null, 1, 1, route);
        nextLane = (index + 1) % lanes.length;
        return enemy;
      }
    }
    return null;
  }

  const off = [
    zombies.on('wave', e => {
      if (!active()) return;
      st.wave = e.number;
      nextLane = (st.wave - 1) % lanes.length;
      svc.emit('wave', e);
      svc.hud()?.callout?.(`Wave ${e.number} of ${waves.length}`, config.tagline, 2300);
    }),
    zombies.on('waveCleared', e => {
      if (!active()) return;
      svc.emit('waveCleared', e);
      if (!e.last) {
        resetBoards();
        svc.giveAmmo(24, 'resupply');
        svc.hud()?.callout?.(`Wave ${e.number} cleared`, barricaded ? 'Barricades restored' : 'Reload and regroup', 2300);
      }
    }),
    zombies.on('wavesComplete', () => {
      // The lodge checks occupancy in update, including after the last kill.
      if (active() && !lodge) boss.finish(() => svc.cleared());
    }),
  ];

  function canRepair(i) {
    return (st.state === 'waves' || st.state === 'guest') && zombies.wavePhase === 'active' && st.hits[i] < lanes[i].capacity;
  }
  function repair(i, wave, actor) {
    if (!active() || wave !== st.wave || actor.isDead || !Number.isInteger(i) || !lanes[i] || !canRepair(i)) return;
    const p = actor.position, b = lanes[i].barrier;
    if (lodge && !lodge.inside(p)) return;
    if (Math.hypot(p.x - b.x, p.z - b.z) > repairRange || Math.abs(p.y - b.y) > 1.7) return;
    setCount(i, st.hits[i] + 1);
  }
  lanes.forEach((lane, i) => {
    if (!lane.capacity) return;
    off.push(svc.interact.add({
      id: id + '-repair-' + i, position: lane.barrier, range: repairRange, hold: 1, priority: 1,
      visible: () => canRepair(i) && (!lodge || lodge.inside(player.position)),
      label: () => `Replace board · ${st.hits[i]}/${lane.capacity}`,
      onUse() {
        if (ctx.multiplayer?.guest) ctx.multiplayer.requestCamp(id, { kind: 'repair', lane: i, wave: st.wave });
        else repair(i, st.wave, player);
      },
    }));
  });

  // Late arrivals cross inward without changing shared boards.
  const porch = lodge && { key: 'porch', pos: lanes[1].barrier.clone(), label: 'Enter lodge',
    color: '#ffcc77', glyph: 'F', hideWithin: 2, keepName: true };
  if (lodge) {
    porch.pos.y += 1.5;
    off.push(svc.interact.add({
      id: 'lodge-enter', position: lanes[1].barrier, range: 2, hold: 1, priority: 2,
      visible: () => st.state !== 'idle' && st.state !== 'waiting' && st.hits[1] && !lodge.inside(player.position),
      label: () => 'Slip inside the lodge',
      onUse: () => player.teleport(lodge.entry.x, lodge.entry.z, lodge.yaw),
    }));
  }

  const marker = { key: 'last-zombie', pos: new Vector3(), label: 'Last zombie', color: '#ff7955',
    glyph: '!', hideWithin: 3, keepName: true };
  const enc = {
    id, tagline: lodge ? 'Get inside to start the defense' : config.tagline, st,
    tick: dt => boss.tick(dt),
    start({ startWave = 1, bossNow = false } = {}) {
      boss.reset();
      firstWave = startWave;
      bossFirst = bossNow;
      st.wave = startWave - 1;
      if (lodge) {
        // Trail survivors must not start the defense behind the boards.
        zombies.despawnAll();
        if (!defender(site.position, 0.45)) {
          st.state = 'waiting';
          resetBoards();
          svc.setObjective('Enter the lodge', 'Step inside to board up');
          return;
        }
      }
      st.state = 'waves';
      resetBoards();
      for (const z of [...zombies.list]) {
        if (!z.isAlive) continue;
        if (z.position.distanceTo(site.position) > site.radius) zombies.despawn(z);
        else { z.becomeAggro(false); z.setHunt(null, 1, 1, route); }
      }
      svc.setObjective(config.title, config.tagline);
      zombies.startWaves({ waves, startWave, maxWaves: waves.length, maxAlive: 12,
        firstDelay: bossNow ? 1.5 : 5, breather, quiet: true, spawnInSector, boss: boss.options(bossNow) });
    },
    update() {
      if (lodge) {
        if (st.state === 'waiting') {
          if (defender(site.position, 0.45)) enc.start({ startWave: firstWave, bossNow: bossFirst });
          return;
        }
        // A repair can push a body straddling the sill to the room side.
        for (const z of zombies.list) {
          if (z.isAlive && z.huntRoute === route && z.huntTarget && lodge.inside(z.position))
            z.setHunt(null, 1, 1, route);
        }
        if (!defender(site.position)) {
          const hint = st.hits[1] ? 'Hold E at the porch' : 'Porch open';
          return svc.setObjective('Return inside the lodge', hint + ' · Boards ' + st.hits.join(' / '));
        }
        if (zombies.wavePhase === 'complete') {
          // Wait out the boss's fall, then claim it with a defender inside.
          if (boss.st.state !== 'dead') return svc.cleared();
          if (!boss.st.then) boss.finish(() => { boss.reset(); });
          return;
        }
      }
      const n = zombies.waveNumber;
      if (svc.strayed()) return svc.setObjective('Return to the camp', site.name);
      const fight = boss.objective();
      if (fight) return svc.setObjective(fight[0], fight[1] + (barricaded ? ` · Boards ${st.hits.join(' / ')}` : ''));
      if (zombies.wavePhase !== 'active') {
        svc.setObjective(config.title, `Wave ${n + 1} of ${waves.length} in ${Math.ceil(zombies.waveTimer)} s`);
        return;
      }
      const remaining = zombies.waveRemaining + zombies.aliveCount;
      const status = barricaded ? ` · Boards ${st.hits.join(' / ')}` : '';
      svc.setObjective(config.title, `Wave ${n} of ${waves.length} · ${remaining} remaining${status}`);
    },
    markers() {
      if (lodge && !lodge.inside(player.position)) return [porch];
      const threat = boss.marker();
      if (threat) return [threat];
      if (zombies.wavePhase !== 'active' || zombies.waveRemaining || zombies.aliveCount !== 1) return [];
      const last = zombies.list.find(z => z.isAlive);
      if (!last) return [];
      marker.pos.copy(last.position);
      marker.pos.y += last.crawling ? 1 : 2.2;
      return [marker];
    },
    snapshot() { return { wave: st.wave, hits: st.hits.slice(), waiting: st.state === 'waiting' }; },
    remoteAction(_id, { kind, lane, wave }, remote) {
      if (kind === 'repair') repair(lane, wave, remote);
    },
    guestUpdate() {
      if (!player.isDead && player.position.distanceTo(site.position) < 40)
        svc.hud()?.setWaypoints?.(enc.markers());
    },
    receive(data) {
      if (!data) return enc.stop();
      if (!Number.isInteger(data.wave) || data.wave < 0 || data.wave > waves.length) return;
      if (!Array.isArray(data.hits) || data.hits.length !== lanes.length) return;
      if (lodge && data.waiting) {
        if (st.state !== 'waiting') {
          st.state = 'waiting';
          st.wave = data.wave;
          resetBoards();
        }
        return;
      }
      const joining = st.state !== 'guest';
      st.state = 'guest';
      if (data.wave && data.wave !== st.wave)
        svc.hud()?.callout?.(`Wave ${data.wave} of ${waves.length}`, config.tagline, 2300);
      st.wave = data.wave;
      lanes.forEach((lane, i) => {
        const hits = data.hits[i];
        if (!lane.capacity || !Number.isInteger(hits) || hits < 0 || hits > lane.capacity) return;
        if (joining || hits !== st.hits[i]) setCount(i, hits);
      });
    },
    skipWave: () => active() && zombies.skipWave(),
    onDeath() { boss.onDeath(); },
    onRespawn() { enc.start({ startWave: boss.retryWave() }); },
    restartAtBoss() { enc.start({ startWave: waves.length, bossNow: true }); return true; },
    onCleared() { enc.stop(); },
    stop() {
      boss.reset();
      if (st.state === 'waves') {
        for (const z of zombies.list) if (z.isAlive && z.huntRoute === route) z.setHunt();
      }
      st.state = 'idle';
      st.wave = 0;
      resetBoards();
    },
    dispose() {
      for (const unsub of off) unsub();
      boss.dispose();
      enc.stop();
    },
  };
  return enc;
}

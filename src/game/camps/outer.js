// Three end-of-route defences. The host owns the wave director, enemy targets
// and breach damage. Guests render the host's board state and incoming waves.
import { Vector3 } from 'three';
import { createCampRoutes } from './approach.js';

const defences = {
  lakeside: {
    title: 'Hold the shoreline', tagline: 'They’re rising from the lake',
    counts: [[7, 1, 0], [8, 3, 1], [10, 4, 2]],
  },
  bridge: {
    title: 'Hold the bridge', tagline: 'Runners on the far bank',
    counts: [[5, 0, 3], [7, 0, 5], [8, 0, 8]],
  },
  lodge: {
    title: 'Defend the lodge', tagline: 'Watch the door and both windows',
    counts: [[5, 2, 1], [7, 3, 2], [9, 4, 3]],
  },
};
const breather = 8;
const repairRange = 1.9;

export function createOuterEncounter(svc) {
  const { zombies, player, ctx } = svc;
  const site = svc.camp(), id = site.id, config = defences[id];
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
  let paths, nextLane = 0;
  // Keep the reference held by living enemies, replacing only the walk grid.
  const route = (...args) => (paths ??= createCampRoutes(site, zombies))(...args);

  function resetBoards() {
    lanes.forEach((lane, i) => {
      st.hits[i] = lane.capacity;
      lane.setBoards(lane.capacity, st.state !== 'idle');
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
      if (!z.isAlive || z.huntRoute !== route) continue;
      if (!count && z.huntTarget === targets[i]) z.setHunt(null, 1, 1, route);
      // A new first board catches attackers still on the spawn side. Those
      // already through the gap keep chasing the player.
      if (count && !z.huntTarget && attackLane.get(z) === i) {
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
        if (near(closest) < (depth ? 1.4 : 2.6) || zombies.isBlocked(x, z, 0.58) ||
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
    zombies.on('wavesComplete', () => { if (active()) svc.cleared(); }),
  ];

  function canRepair(i) {
    return st.state !== 'idle' && zombies.wavePhase === 'active' && st.hits[i] < lanes[i].capacity;
  }
  function repair(i, wave, actor) {
    if (!active() || wave !== st.wave || actor.isDead || !Number.isInteger(i) || !lanes[i] || !canRepair(i)) return;
    const p = actor.position, b = lanes[i].barrier;
    if (Math.hypot(p.x - b.x, p.z - b.z) > repairRange || Math.abs(p.y - b.y) > 1.7) return;
    setCount(i, st.hits[i] + 1);
  }
  lanes.forEach((lane, i) => {
    if (!lane.capacity) return;
    off.push(svc.interact.add({
      id: id + '-repair-' + i, position: lane.barrier, range: repairRange, hold: 1, priority: 1,
      visible: () => canRepair(i),
      label: () => `Replace board · ${st.hits[i]}/${lane.capacity}`,
      onUse() {
        if (ctx.multiplayer?.guest) ctx.multiplayer.requestCamp(id, { kind: 'repair', lane: i, wave: st.wave });
        else repair(i, st.wave, player);
      },
    }));
  });

  const marker = { key: 'last-zombie', pos: new Vector3(), label: 'Last zombie', color: '#ff7955',
    glyph: '!', hideWithin: 3, keepName: true };
  const enc = {
    id, tagline: config.tagline, st,
    start({ startWave = 1 } = {}) {
      st.state = 'waves';
      st.wave = startWave - 1;
      resetBoards();
      for (const z of [...zombies.list]) {
        if (!z.isAlive) continue;
        if (z.position.distanceTo(site.position) > site.radius) zombies.despawn(z);
        else { z.becomeAggro(false); z.setHunt(null, 1, 1, route); }
      }
      svc.setObjective(config.title, config.tagline);
      zombies.startWaves({ waves, startWave, maxWaves: waves.length, maxAlive: 12,
        firstDelay: 5, breather, quiet: true, spawnInSector });
    },
    update() {
      const n = zombies.waveNumber;
      if (svc.strayed()) return svc.setObjective('Return to the camp', site.name);
      if (zombies.wavePhase !== 'active') {
        svc.setObjective(config.title, `Wave ${n + 1} of ${waves.length} in ${Math.ceil(zombies.waveTimer)} s`);
        return;
      }
      const remaining = zombies.waveRemaining + zombies.aliveCount;
      const status = barricaded ? ` · Boards ${st.hits.join(' / ')}` : '';
      svc.setObjective(config.title, `Wave ${n} of ${waves.length} · ${remaining} remaining${status}`);
    },
    markers() {
      if (zombies.wavePhase !== 'active' || zombies.waveRemaining || zombies.aliveCount !== 1) return [];
      const last = zombies.list.find(z => z.isAlive);
      if (!last) return [];
      marker.pos.copy(last.position);
      marker.pos.y += last.crawling ? 1 : 2.2;
      return [marker];
    },
    snapshot() { return { wave: st.wave, hits: st.hits.slice() }; },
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
    onRespawn() { enc.start(); },
    onCleared() { enc.stop(); },
    stop() {
      if (st.state === 'waves') {
        for (const z of zombies.list) if (z.isAlive && z.huntRoute === route) z.setHunt();
      }
      st.state = 'idle';
      st.wave = 0;
      resetBoards();
    },
    dispose() {
      for (const unsub of off) unsub();
      enc.stop();
    },
  };
  return enc;
}

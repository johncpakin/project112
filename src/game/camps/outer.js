// Three end-of-route defences. The host owns the wave director, enemy targets
// and breach damage. Guests render the host's board state and incoming waves.
import { Vector3 } from 'three';
import { createCampRoutes } from './approach.js';

const defences = {
  lakeside: {
    title: 'Hold the shoreline', tagline: 'They’re rising from the lake', hits: 0,
    counts: [[7, 1, 0], [8, 3, 1], [10, 4, 2]],
  },
  bridge: {
    title: 'Hold the bridge', tagline: 'Runners on the far bank', hits: 2,
    counts: [[5, 0, 3], [7, 0, 5], [8, 0, 8]],
  },
  lodge: {
    title: 'Defend the lodge', tagline: 'Watch the door and both windows', hits: 3,
    counts: [[5, 2, 1], [7, 3, 2], [9, 4, 3]],
  },
};
const breather = 8;

export function createOuterEncounter(svc) {
  const { zombies, player, ctx } = svc;
  const site = svc.camp(), id = site.id, config = defences[id];
  const lanes = site.features.assault.lanes;
  const waves = config.counts.map(([shambler, crawler, runner], i) => ({
    count: { shambler, crawler, runner }, interval: [0.95 - 0.19 * i, 1.35 - 0.2 * i],
    hpScale: 0.8 + 0.08 * i, speedScale: 0.96 + 0.05 * i,
  }));
  const st = { state: 'idle', wave: 0, hits: lanes.map(() => config.hits) };
  const active = () => st.state === 'waves' && svc.isActive(enc);
  const candidate = new Vector3();
  let route, nextLane = 0;

  function boards(hits) {
    lanes.forEach((lane, i) => {
      st.hits[i] = hits;
      lane.setOpen(hits === 0);
    });
  }
  const targets = lanes.map((lane, i) => ({
    id: id + '-' + i, reach: 0, aimAt: () => lane.barrier,
    takeDamage() {
      if (!active() || st.hits[i] <= 0 || --st.hits[i] > 0) return;
      lane.setOpen(true);
      svc.hud()?.toast?.('Barricade down');
      for (const z of zombies.list) {
        if (z.isAlive && z.huntTarget === targets[i]) z.setHunt(null, 1, 1, route);
      }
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
        const enemy = zombies.spawn(x, z, { ...opts, heading, rise: !config.hits, aggro: true });
        if (!enemy) return null;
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
        boards(config.hits);
        svc.giveAmmo(24, 'resupply');
        svc.hud()?.callout?.(`Wave ${e.number} cleared`, config.hits ? 'Barricades restored' : 'Reload and regroup', 2300);
      }
    }),
    zombies.on('wavesComplete', () => { if (active()) svc.cleared(); }),
  ];

  const marker = { key: 'last-zombie', pos: new Vector3(), label: 'Last zombie', color: '#ff7955',
    glyph: '!', hideWithin: 3, keepName: true };
  const enc = {
    id, tagline: config.tagline, st,
    start({ startWave = 1 } = {}) {
      route = createCampRoutes(site, zombies);
      st.state = 'waves';
      st.wave = startWave - 1;
      boards(config.hits);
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
      const status = config.hits ? ` · ${st.hits.filter(Boolean).length} barricades left` : '';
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
    guestUpdate() {
      if (!player.isDead && player.position.distanceTo(site.position) < 40)
        svc.hud()?.setWaypoints?.(enc.markers());
    },
    receive(data) {
      if (!data) return enc.stop();
      if (!Number.isInteger(data.wave) || data.wave < 0 || data.wave > waves.length) return;
      if (!Array.isArray(data.hits) || data.hits.length !== lanes.length) return;
      st.state = 'guest';
      if (data.wave && data.wave !== st.wave)
        svc.hud()?.callout?.(`Wave ${data.wave} of ${waves.length}`, config.tagline, 2300);
      st.wave = data.wave;
      lanes.forEach((lane, i) => {
        const hits = data.hits[i];
        if (!Number.isInteger(hits) || hits < 0 || hits > config.hits || hits === st.hits[i]) return;
        if (hits === 0) svc.hud()?.toast?.('Barricade down');
        st.hits[i] = hits;
        lane.setOpen(!hits);
      });
    },
    skipWave: () => active() && zombies.skipWave(),
    onRespawn() { enc.start(); },
    onCleared() { enc.stop(); },
    stop() {
      if (st.state === 'waves') {
        for (const z of zombies.list) if (z.isAlive && z.huntRoute === route) z.setHunt();
      }
      route = null;
      st.state = 'idle';
      st.wave = 0;
      boards(config.hits);
    },
    dispose() {
      for (const unsub of off) unsub();
      enc.stop();
    },
  };
  return enc;
}

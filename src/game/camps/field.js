// Checkpoint Echo's director may only place runners in the forward fan.
// Keep a clear approach to the first barriers, then path around camp props.
import { createCampRoutes, openGround } from './approach.js';

export function createField(svc, gun) {
  const { ctx, zombies, player } = svc;
  const site = svc.camp(), fan = site.features?.field;
  const apex = fan?.apex ?? gun?.position ?? site.position;
  const bearing = fan?.bearing ?? Math.atan2(-Math.cos(gun?.yawCenter ?? 0), -Math.sin(gun?.yawCenter ?? 0));
  const cfg = svc.settings.military.field;
  const angle = Math.min(cfg.halfAngle * Math.PI / 180, fan?.halfAngle ?? Infinity);
  const far = Math.min(cfg.far, (fan?.depth ?? Infinity) - 2);
  const bound = (ctx.world.size ?? Infinity) / 2 - 1;
  const mid = (far - site.radius) / 2;
  const route = createCampRoutes({
    position: { x: apex.x + Math.cos(bearing) * mid, z: apex.z + Math.sin(bearing) * mid },
    radius: Math.max(far - mid + 4, far * Math.sin(angle) + site.radius),
  }, zombies, 0.8);

  function tooClose(p, x, z) {
    return !p.isDead && Math.hypot(p.position.x - x, p.position.z - z) < cfg.minPlayer;
  }

  function opening() {
    // The path query accounts for trees, fallen logs and wrecks. Never relax
    // the fan bounds on failure. The director retries the same queued runner.
    candidates: for (let i = 0; i < 64; i++) {
      const a = bearing + (Math.random() * 2 - 1) * angle;
      const d = cfg.near + Math.random() * (far - cfg.near);
      const dx = Math.cos(a), dz = Math.sin(a);
      const x = apex.x + dx * d, z = apex.z + dz * d;
      if (Math.max(Math.abs(x), Math.abs(z)) > bound || tooClose(player, x, z) ||
          !openGround(zombies, x, z, 0.85)) continue;
      if (ctx.multiplayer?.active) for (const p of ctx.multiplayer.remotes.values()) {
        if (tooClose(p, x, z)) continue candidates;
      }
      // Require a clear first stride, then let the walkability grid do its
      // job. Requiring an entirely straight line across the forest would
      // concentrate the whole wave in one tiny gap between trees.
      if (!zombies.pathClear(x, z, x - dx * 7, z - dz * 7, 0.55)) continue;
      if (zombies.list.some(zb => zb.isAlive && Math.hypot(zb.position.x - x, zb.position.z - z) < 1.3)) continue;
      return { x, z };
    }
    return null;
  }

  // The boss starts from the far end of the cleared fan.
  function bossSpot() {
    let best = null, far = 0;
    for (let i = 0; i < 24; i++) {
      const p = opening();
      if (!p) continue;
      const d = Math.hypot(p.x - apex.x, p.z - apex.z) - (zombies.isBlocked(p.x, p.z, 1.6) ? 30 : 0);
      if (!best || d > far) { best = p; far = d; }
    }
    return best ?? { x: apex.x + Math.cos(bearing) * cfg.near, z: apex.z + Math.sin(bearing) * cfg.near };
  }

  function spawn(_sector, opts) {
    const pos = opening();
    if (!pos) return null;
    const z = zombies.spawn(pos.x, pos.z, {
      ...opts, type: 'runner', rise: false, personality: 'relentless',
      heading: Math.atan2(apex.x - pos.x, apex.z - pos.z),
    });
    if (z) {
      z.setHunt(null, 1, 1, route);
      z.enterChase(0);
    }
    return z;
  }

  // If a chase remains wedged (even circling a prop), return that same
  // runner to an open lane. No bonus spawn, lost HP, or artificial kill.
  const progress = new WeakMap();
  function update(dt) {
    const recoveryTime = zombies.aliveCount <= 3 ? 6 : 10;
    for (const z of zombies.list) {
      const target = z.player;
      if (z.isBoss || !z.isAlive || z.state !== 'chase' || target.isDead) { progress.delete(z); continue; }
      const d = Math.hypot(target.position.x - z.position.x, target.position.z - z.position.z);
      const last = progress.get(z);
      if (!last || last.id !== z.spawnId || last.target !== target || d < last.best - 1 || d < 2) {
        progress.set(z, { id: z.spawnId, target, best: d, t: 0 });
        continue;
      }
      last.t += dt;
      if (last.t < recoveryTime) continue;
      const pos = opening();
      if (!pos) { last.t -= 1; continue; }
      z.position.set(pos.x, ctx.world.getHeightAt(pos.x, pos.z), pos.z);
      z.setHunt(null, 1, 1, route);
      progress.delete(z);
    }
  }
  return { spawn, update, bossSpot, route };
}

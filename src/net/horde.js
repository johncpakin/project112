// The host owns AI, damage, waves and the lifetime of each spawn. Only the
// transforms and current clip cross the wire. Bones are evaluated locally.
import { LoopOnce, Vector3 } from 'three';

const round = n => Math.round(n * 1000) / 1000;
export const validNumber = n => Number.isFinite(n) && Math.abs(n) < 10000;

export function captureEnemy(z) {
  const { position: p, current: action, model } = z;
  return {
    id: z.spawnId, type: z.type, character: z.character, face: z.faceSeed, walk: z.walkId,
    x: round(p.x), y: round(p.y), z: round(p.z), yaw: round(z.heading),
    scale: round(z.scale), hp: round(z.health), max: z.maxHealth, state: z.state,
    crawl: z.crawling, aggro: z.aggro, phase: z.phase,
    ...z.isBoss && { kind: z.kind, note: z.note, mark: z.mark },
    tower: z.climb ? 'climb' : z.floor ? 'deck' : z.huntTarget?.id === 'support' ? 'base' : undefined,
    offset: model.position.toArray().map(round), clip: z.currentName,
    time: round(action.time), rate: round(action.timeScale), once: action.loop === LoopOnce,
  };
}

export function follow(root, position, yaw, k) {
  if (root.position.distanceToSquared(position) > 16) k = 1;
  root.position.lerp(position, k);
  const d = yaw - root.rotation.y;
  root.rotation.y += Math.atan2(Math.sin(d), Math.cos(d)) * k;
}

export function createHorde(ctx) {
  const { zombies } = ctx;
  const replicas = new Map();
  const ids = new WeakMap();
  const bossBar = ctx.game.encounters.get('survivor').bossBar;

  function receive(rows) {
    if (!Array.isArray(rows) || rows.length > 256) return;
    const active = new Set();
    for (const r of rows) {
      if (!r || !Number.isSafeInteger(r.id) || typeof r.type !== 'string' || !Object.hasOwn(zombies.types, r.type) ||
          !Array.isArray(r.offset) || r.offset.length !== 3 || typeof r.state !== 'string' ||
          typeof r.clip !== 'string' || Object.hasOwn(Object.prototype, r.clip) || r.clip.length > 48 || typeof r.character !== 'string' ||
          ![r.x, r.y, r.z, r.yaw, r.hp, r.max, r.scale, r.time, r.rate, ...r.offset].every(validNumber) ||
          r.scale <= 0 || r.scale > 10 || r.max <= 0) continue;
      active.add(r.id);
      let entry = replicas.get(r.id);
      if (!entry) {
        const z = zombies.spawn(r.x, r.z, {
          type: r.type, character: r.character, faceSeed: Number.isInteger(r.face) ? r.face : undefined, walkId: r.walk,
          scale: r.scale, heading: r.yaw, intro: false, force: true,
          kind: typeof r.kind === 'string' ? r.kind : undefined,
        });
        if (!z) continue;
        z.position.set(r.x, r.y, r.z);
        z.root.rotation.y = r.yaw;
        entry = { z, target: new Vector3() };
        ids.set(z, r.id);
        replicas.set(r.id, entry);
      }
      const { z } = entry;
      entry.target.set(r.x, r.y, r.z);
      entry.yaw = r.yaw;
      z.model.position.fromArray(r.offset);
      z.crawling = !!r.crawl;
      z.aggro = !!r.aggro;
      z.climb = r.tower === 'climb';
      z.floor = r.tower === 'deck';
      z.huntTarget = r.tower === 'base' ? { id: 'support' } : null;
      if (z.isBoss) {
        if (r.hp <= 0 && z.health > 0) bossBar?.defeat();
        else if (r.hp > 0 && r.hp !== z.health) bossBar?.setHealth(r.hp / r.max, true);
        if ([1, 2, 3].includes(r.phase) && z.phase !== r.phase) {
          z.phase = r.phase;
          z.setEyes(r.phase);
          bossBar?.setPhase(r.phase);
        }
        bossBar?.setNote(typeof r.note === 'string' ? r.note.slice(0, 40) : '');
        const m = r.mark;
        z.showMark(m && [m.x, m.z, m.r, m.k].every(validNumber) ? m : null);
      }
      z.health = r.hp;
      z.maxHealth = r.max;
      if (z.state !== r.state) {
        z.setState(r.state);
        const cue = { attack: 'attack', scream: 'alert', dying: 'death', roar: 'roar', slam: 'slam', surface: 'slam', howl: 'roar' }[r.state];
        if (typeof cue === 'string') ctx.zombieVoices?.play(z, cue);
      }
      if (z.currentName !== r.clip || Math.abs(z.current.time - r.time) > 0.22 ||
          (z.current.paused && r.time < z.current.time - 0.02)) {
        z.play(r.clip, { fade: 0.12, loop: !r.once, timeScale: r.rate, at: r.time, restart: true });
      } else z.current.timeScale = r.rate;
    }
    for (const [id, { z }] of replicas) {
      if (active.has(id)) continue;
      if (z.isBoss) bossBar?.hide();
      zombies.despawn(z);
      replicas.delete(id);
    }
  }

  function update(dt) {
    const k = 1 - Math.exp(-18 * dt);
    for (const { z, target, yaw } of replicas.values()) {
      follow(z.root, target, yaw, k);
      z.stateTime += dt;
      if (z.isBoss) z.updateShockwave(dt);
    }
    bossBar?.update(dt);
  }

  return { receive, update, idOf: z => ids.get(z), clear: () => receive([]) };
}

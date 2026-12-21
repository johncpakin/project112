// The boss on a camp's last wave, for every encounter after Survivor Camp (which owns the shared bar).
// Handles the director options, callouts, objective, marker, the pause before "Camp secured" and
// retrying from the boss wave after a death. Combat lives in src/enemies/boss.js and bossKinds.js.
import { Vector3 } from 'three';
import { BOSS_KINDS } from '../../enemies/bossKinds.js';

/** Open ground on a ring around a camp with a clear walk in, away from every living player. */
export function openSpot(svc, { min, max, radius = 1.2, inner = 0.45, clear = 9 }) {
  const { zombies, player, ctx } = svc, c = svc.camp().position;
  const people = [player, ...(ctx.multiplayer?.active ? ctx.multiplayer.remotes.values() : [])].filter(p => !p.isDead);
  const start = Math.random() * Math.PI * 2;
  let best = null;
  for (const strict of [true, false]) {
    for (let i = 0; i < 72; i++) {
      const a = start + i * 2.4, r = max - (max - min) * ((i * 0.38) % 1);
      const x = c.x + Math.sin(a) * r, z = c.z + Math.cos(a) * r;
      if (zombies.isBlocked(x, z, radius)) continue;
      const d = Math.min(99, ...people.map(p => Math.hypot(p.position.x - x, p.position.z - z)));
      if (!best || d > best.d) best = { x, z, d };
      if (d < clear) continue;
      const k = strict ? inner : 0.85;
      if (zombies.pathClear(x, z, c.x + (x - c.x) * k, c.z + (z - c.z) * k, 0.7)) return { x, z };
    }
  }
  return best ?? { x: c.x, z: c.z };
}

/**
 * o: { kind, wave: () => last wave number, spot() -> { x, z }, intro?, route?(), siegeOf?(boss), summon?(boss) }
 */
export function createBossWave(svc, o) {
  const { zombies, player, ctx, settings } = svc;
  const { name, hint } = BOSS_KINDS[o.kind];
  const cfg = () => settings.bossWave;
  const st = { state: 'idle', boss: null, clearT: -1, then: null, retry: false };
  const active = () => svc.running();
  const reset = () => { st.state = 'idle'; st.boss = st.then = null; st.clearT = -1; };
  const off = [
    zombies.on('bossIncoming', e => {
      if (!active()) return;
      st.state = 'incoming';
      svc.emit('bossIncoming', { delay: e.delay });
    }),
    zombies.on('bossSpawn', e => {
      if (!active() || !zombies.director.boss) return;
      st.state = 'alive';
      st.boss = e.zombie;
      if (ctx.ammoBoxes?.restock) { ctx.ammoBoxes.restock(); svc.hud()?.toast?.('Ammo boxes restocked'); }
      svc.hud()?.callout?.(name, hint, 5200);
    }),
    zombies.on('bossDeath', e => {
      if (!active() || e.zombie !== st.boss) return;
      st.state = 'dead';
      svc.hud()?.callout?.(`${name} is dead`, 'The rest of them collapse', 3200);
    }),
    zombies.on('bossPhase', e => {
      if (active() && e.phase === 2 && e.zombie.B.smallArms) svc.hud()?.toast?.('Its plates are broken', 3200);
    }),
    zombies.on('bossInterrupted', e => {
      if (active()) svc.hud()?.toast?.(e.state === 'howl' ? 'You cut its howl short' : 'You stopped the swing');
    }),
    zombies.on('reset', reset),
  ];
  const pin = { key: 'boss', pos: new Vector3(), label: name, color: '#ff5a3c', glyph: '!', hideWithin: 6, keepName: true };
  return {
    st, name,
    get alive() { return st.state === 'alive'; },
    /** Holding the fight open: on its way, alive, or the wave is still collapsing around it. */
    get on() { return st.state !== 'idle'; },
    /** `boss` option of zombies.startWaves(). */
    options(now = false) {
      const C = cfg();
      return {
        kind: o.kind, wave: o.wave(), now,
        triggerKillFrac: C.triggerKillFrac, triggerTime: C.triggerTime, incomingDelay: C.incomingDelay,
        spawn: () => ({
          ...o.spot(), kind: o.kind, intro: o.intro, place: o.spot, route: o.route?.(),
          siegeOf: o.siegeOf, summon: o.summon,
        }),
      };
    },
    /** Objective line while the boss matters. Returns the text for the encounter to show, or null. */
    objective() {
      if (st.state === 'idle') return null;
      const others = zombies.waveRemaining + zombies.aliveCount - (st.state === 'alive' ? 1 : 0);
      const sub = `Final wave${others > 0 ? ` · ${others} other${others === 1 ? '' : 's'}` : ''}`;
      return [st.state === 'dead' ? `${name} is dead` : `Kill ${name.replace(/^The /, 'the ')}`, sub];
    },
    marker() {
      const b = zombies.boss;
      if (!b) return null;
      pin.pos.copy(b.position);
      pin.pos.y += b.state === 'under' ? 0.6 : 3.4;
      return pin;
    },
    /** Let the slowed death play before securing the camp. */
    finish(fn) {
      if (st.state !== 'dead') return fn();
      st.clearT = cfg().clearedDelay;
      st.then = fn;
    },
    tick(dt) {
      if (st.clearT < 0) return;
      st.clearT -= dt;
      if (st.clearT >= 0) return;
      const fn = st.then;
      st.then = null;
      if (active()) fn?.();
    },
    onDeath() {
      if (!ctx.multiplayer?.active) st.retry = active() && zombies.wavePhase === 'active' && zombies.waveNumber === o.wave();
    },
    /** Wave to restart from after a death: the boss wave if that is where it happened. */
    retryWave() {
      const wave = st.retry ? o.wave() : 1;
      st.retry = false;
      reset();
      return wave;
    },
    reset() { reset(); st.retry = false; },
    dispose() { for (const fn of off) fn(); },
  };
}

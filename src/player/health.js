// Health pool with delayed regeneration and a death latch.
import { PLAYER as P } from './config.js';

export function createHealth() {
  const s = { health: P.maxHealth, maxHealth: P.maxHealth, dead: false, sinceDamage: Infinity };

  return {
    get health() { return s.health; },
    get maxHealth() { return s.maxHealth; },
    get dead() { return s.dead; },
    get sinceDamage() { return s.sinceDamage; },

    /** Returns { applied, died } — applied is the HP actually removed. */
    damage(amount) {
      if (s.dead || !(amount > 0)) return { applied: 0, died: false };
      const before = s.health;
      s.health = Math.max(0, s.health - amount);
      s.sinceDamage = 0;
      const died = s.health <= 0;
      if (died) s.dead = true;
      return { applied: before - s.health, died };
    },

    heal(n) {
      if (s.dead || !(n > 0)) return 0;
      const before = s.health;
      s.health = Math.min(s.maxHealth, s.health + n);
      return s.health - before;
    },

    update(dt) {
      s.sinceDamage += dt;
      if (!s.dead && s.sinceDamage > P.regenDelay && s.health < s.maxHealth) {
        s.health = Math.min(s.maxHealth, s.health + P.regenRate * dt);
      }
    },

    reset() { s.health = s.maxHealth; s.dead = false; s.sinceDamage = Infinity; },
  };
}

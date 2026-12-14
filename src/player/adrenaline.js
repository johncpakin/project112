// Adrenaline: a short burst after taking a hit — stamina doesn't drain (unlimited sprint, the
// exhausted lockout is lifted) and sprint is slightly faster. At most once per `cooldown` seconds,
// counted from the trigger. Tunables: PLAYER.adrenaline in ./config.js.
//
//   const adr = createAdrenaline(emitter)
//   adr.trigger() -> bool        (false while cooling down)
//   adr.update(dt)               emits 'adrenaline' { phase: 'start' | 'end', duration, cooldown }
//   adr.active / remaining / cooldownRemaining / reset()
import { PLAYER as P } from './config.js';

export function createAdrenaline(emitter) {
  const A = P.adrenaline;
  const s = { active: false, remaining: 0, cooldownRemaining: 0 };

  function trigger() {
    if (s.cooldownRemaining > 0) return false;
    s.active = true;
    s.remaining = A.duration;
    s.cooldownRemaining = A.cooldown;
    emitter.emit('adrenaline', { phase: 'start', duration: A.duration, cooldown: A.cooldown });
    return true;
  }

  function end() {
    if (!s.active) return;
    s.active = false;
    s.remaining = 0;
    emitter.emit('adrenaline', { phase: 'end', duration: A.duration, cooldown: A.cooldown });
  }

  function update(dt) {
    if (s.cooldownRemaining > 0) s.cooldownRemaining = Math.max(0, s.cooldownRemaining - dt);
    if (s.active) {
      s.remaining -= dt;
      if (s.remaining <= 0) end();
    }
  }

  function reset() {
    if (s.active) end();
    s.remaining = 0;
    s.cooldownRemaining = 0;
  }

  return {
    trigger, update, reset, end,
    get active() { return s.active; },
    get remaining() { return Math.max(0, s.remaining); },
    get cooldownRemaining() { return s.cooldownRemaining; },
    /** Plain snapshot { active, remaining, cooldownRemaining, duration, cooldown }. */
    snapshot() {
      return { active: s.active, remaining: Math.max(0, s.remaining), cooldownRemaining: s.cooldownRemaining, duration: A.duration, cooldown: A.cooldown };
    },
  };
}

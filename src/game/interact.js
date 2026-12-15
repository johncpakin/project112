// Interactions: "press / hold E" at world points (generator, gun, belt crates, ammo boxes, jerry cans).
// One prompt (src/ui/prompt.js) for all of them; the nearest usable interactable in range wins.
//
//   const ia = createInteractions(ctx, { player, hud })
//   const off = ia.add({ id, position (live {x,z}), range, priority?, hold (s, 0 = tap),
//                        label() -> string|null (null = hidden), state()? -> ''|'muted'|'warn',
//                        enabled()? -> bool (false = shown but not usable, e.g. "Ammo full"),
//                        onUse(), onHoldStart?(), onHoldCancel?(), onProgress?(frac) })
//   ia.update(dt)                    (every frame; resolves the focus, advances holds)
//   ia.focus / ia.holding / ia.progress
//   ia.debug.press() / release()     (headless: same as the E key)
//   ia.setSuppressed(bool)           (e.g. while mounted the gun's own E handling wins)
import { createPrompt } from '../ui/prompt.js';

export function createInteractions(ctx, { player, key = 'KeyE' } = {}) {
  const list = new Set();
  const prompt = createPrompt(ctx.hud);
  const st = { focus: null, held: false, holdT: 0, holding: null, consumed: false, suppressed: false, pressQueued: false };

  function add(item) {
    const it = item; // kept as-is so getters (live range / hold) stay live
    if (it.range === undefined) it.range = 2.4;
    if (it.priority === undefined) it.priority = 0;
    if (it.hold === undefined) it.hold = 0;
    list.add(it);
    return () => { list.delete(it); if (st.focus === it) st.focus = null; if (st.holding === it) cancelHold(); };
  }

  function cancelHold() {
    const h = st.holding;
    st.holding = null; st.holdT = 0;
    if (h) h.onHoldCancel?.();
  }

  function press() {
    if (st.suppressed) return;
    st.held = true;
    st.pressQueued = true;
  }
  function release() {
    st.held = false;
    if (st.holding) cancelHold();
    st.consumed = false;
  }

  function onKeyDown(e) {
    if (e.code !== key || e.repeat) return;
    if (!player.enabled || player.isDead) return;
    press();
  }
  function onUnlock() { if (!player.enabled) { release(); st.pressQueued = false; } }
  function onKeyUp(e) { if (e.code === key) release(); }
  if (typeof document !== 'undefined' && document.addEventListener) {
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('keyup', onKeyUp);
    document.addEventListener('pointerlockchange', onUnlock);
  }

  function pickFocus() {
    let best = null, bestScore = Infinity;
    const p = player.position;
    for (const it of list) {
      if (it.visible && !it.visible()) continue;
      const pos = typeof it.position === 'function' ? it.position() : it.position;
      if (!pos) continue;
      const d = Math.hypot(pos.x - p.x, pos.z - p.z);
      if (d > it.range) continue;
      const label = it.label?.();
      if (!label) continue;
      const score = d - (it.priority ?? 0) * 10;
      if (score < bestScore) { bestScore = score; best = it; }
    }
    return best;
  }

  function update(dt) {
    const dead = player.isDead;
    const focus = dead || st.suppressed ? null : pickFocus();
    if (st.holding && st.holding !== focus) cancelHold(); // walked away / something else took focus
    st.focus = focus;
    const usable = !!focus && (focus.enabled ? focus.enabled() : true);
    if (st.pressQueued) {
      st.pressQueued = false;
      if (focus && usable && !st.consumed) {
        // A quick tap can already have received keyup before this frame.
        if (!(focus.hold > 0)) { st.consumed = st.held; focus.onUse?.(); }
        else { st.holding = focus; st.holdT = 0; focus.onHoldStart?.(); }
      }
    }
    if (st.holding) {
      if (!st.held || !usable) cancelHold();
      else {
        st.holdT += dt;
        const f = Math.min(1, st.holdT / st.holding.hold);
        st.holding.onProgress?.(f);
        if (f >= 1) { const h = st.holding; st.holding = null; st.holdT = 0; st.consumed = true; h.onUse?.(); }
      }
    }
    // prompt
    if (!st.focus) prompt.set(null);
    else {
      const it = st.focus;
      const hold = it.hold > 0;
      const prog = st.holding === it ? Math.min(1, st.holdT / it.hold) : 0;
      prompt.set(it.label(), { hold: hold && usable, progress: prog, state: it.state?.() ?? (usable ? '' : 'muted') });
    }
  }

  return {
    add, update,
    get focus() { return st.focus; },
    get holding() { return st.holding; },
    get progress() { return st.holding ? Math.min(1, st.holdT / st.holding.hold) : 0; },
    get promptText() { return prompt.text; },
    get count() { return list.size; },
    /** Interrupt the current hold (e.g. the player got hit). Returns true if something was being held. */
    cancel() { const h = !!st.holding; cancelHold(); return h; },
    setSuppressed(v) { st.suppressed = !!v; if (v) { cancelHold(); prompt.set(null); st.focus = null; } },
    reset() { cancelHold(); st.held = false; st.consumed = false; st.pressQueued = false; prompt.set(null); },
    debug: { press, release, tap() { press(); }, get st() { return st; } },
    dispose() {
      if (typeof document !== 'undefined' && document.removeEventListener) {
        document.removeEventListener('keydown', onKeyDown);
        document.removeEventListener('keyup', onKeyUp);
        document.removeEventListener('pointerlockchange', onUnlock);
      }
      prompt.dispose();
      list.clear();
    },
  };
}

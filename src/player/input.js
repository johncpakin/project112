// Keyboard + mouse + pointer lock. Input is only collected while the pointer is locked;
// everything is cleared when the lock is lost so keys can't get "stuck".
import { PLAYER } from './config.js';

const GAME_KEYS = new Set([
  'KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
  'Space', 'ShiftLeft', 'ShiftRight', 'KeyC', 'ControlLeft', 'ControlRight', 'KeyF', 'KeyK',
]);

export function createInput(canvas) {
  const down = new Set();      // codes currently held
  const pressed = new Set();   // codes pressed since last endFrame()
  const lockListeners = new Set();
  let locked = false;
  let mouseDX = 0, mouseDY = 0;

  const isLocked = () => document.pointerLockElement === canvas;

  function clear() {
    down.clear(); pressed.clear(); mouseDX = 0; mouseDY = 0;
  }

  function onKeyDown(e) {
    // Debug toggle works regardless of lock.
    if (e.code === 'Backquote' && !e.repeat) { pressed.add('Backquote'); return; }
    if (!locked) return;
    if (GAME_KEYS.has(e.code)) e.preventDefault(); // stop Space scrolling, Ctrl shortcuts where possible
    if (!e.repeat) pressed.add(e.code);
    down.add(e.code);
  }
  function onKeyUp(e) { down.delete(e.code); }

  function onMouseMove(e) {
    if (!locked) return;
    const m = PLAYER.maxMouseDelta;
    // Some browsers emit large spurious jumps right after locking; drop them.
    if (Math.abs(e.movementX) > m * 2 || Math.abs(e.movementY) > m * 2) return;
    mouseDX += Math.max(-m, Math.min(m, e.movementX));
    mouseDY += Math.max(-m, Math.min(m, e.movementY));
  }

  function onLockChange() {
    const now = isLocked();
    if (now === locked) return;
    locked = now;
    clear();
    for (const fn of lockListeners) fn(locked);
  }

  function onBlur() { down.clear(); }

  document.addEventListener('keydown', onKeyDown);
  document.addEventListener('keyup', onKeyUp);
  document.addEventListener('mousemove', onMouseMove);
  document.addEventListener('pointerlockchange', onLockChange);
  document.addEventListener('pointerlockerror', () => console.warn('[player] pointer lock refused'));
  window.addEventListener('blur', onBlur);

  async function requestLock() {
    if (isLocked()) return;
    try {
      // unadjustedMovement = raw mouse input where supported (no OS acceleration).
      await canvas.requestPointerLock({ unadjustedMovement: true });
    } catch {
      try { await canvas.requestPointerLock(); } catch (e) {
        // Chrome rejects re-locking within ~1 s of the user pressing Esc.
        console.warn('[player] pointer lock failed:', e?.message || e);
      }
    }
  }

  return {
    get locked() { return locked; },
    isDown: (code) => down.has(code),
    anyDown: (...codes) => codes.some((c) => down.has(c)),
    wasPressed: (code) => pressed.has(code),
    /** Horizontal / vertical axes in [-1, 1]: x = strafe right, y = forward. */
    axes() {
      const f = (down.has('KeyW') || down.has('ArrowUp') ? 1 : 0) - (down.has('KeyS') || down.has('ArrowDown') ? 1 : 0);
      const r = (down.has('KeyD') || down.has('ArrowRight') ? 1 : 0) - (down.has('KeyA') || down.has('ArrowLeft') ? 1 : 0);
      return { x: r, y: f };
    },
    consumeMouse() {
      const d = { x: mouseDX, y: mouseDY };
      mouseDX = 0; mouseDY = 0;
      return d;
    },
    endFrame() { pressed.clear(); },
    requestLock,
    exitLock() { if (isLocked()) document.exitPointerLock(); },
    onLockChange(fn) { lockListeners.add(fn); return () => lockListeners.delete(fn); },
    dispose() {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('keyup', onKeyUp);
      document.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('pointerlockchange', onLockChange);
      window.removeEventListener('blur', onBlur);
    },
  };
}

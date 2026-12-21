// Shooting range rules with no scene or DOM, so tools/range/range.test.mjs can run them in Node.
import layout from './layout.json' with { type: 'json' };
import { BLACKWOOD } from '../weapons/defs/blackwood.js';

export { layout };
export const GUN_ORDER = BLACKWOOD.map(d => d.id);
export const GUN_KEYS = ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8', 'Digit9', 'Digit0', 'Minus', 'Equal'];
export const keyLabel = i => ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', '-', '='][i] ?? '';
export const TARGET_HEALTH = 100; // a shambler
const WHEEL_GAP = 0.09;           // s. One notch, one gun, even from a trackpad.

/** Every owned gun in catalogue order. Guns outside the catalogue (?arsenal=legacy) keep their slot order after it. */
export function orderGuns(list) {
  const rank = id => (GUN_ORDER.indexOf(id) + 1 || GUN_ORDER.length + 1);
  return list.map((w, i) => [w, i]).sort((a, b) => rank(a[0].id) - rank(b[0].id) || a[1] - b[1]).map(([w]) => w);
}

/** Tracks the gun the player asked for, so fast scrolling never waits for a draw animation. */
export function createSelector(weapons) {
  const guns = orderGuns(weapons.list);
  let index = Math.max(0, guns.findIndex(w => w.id === weapons.current.id));
  let nextWheel = -Infinity;
  function select(i) {
    if (!guns[i]) return false;
    index = i;
    weapons.switchTo(guns[i].id);
    return true;
  }
  return {
    guns,
    get index() { return index; },
    get gun() { return guns[index]; },
    select,
    step: dir => select((index + dir + guns.length) % guns.length),
    key: code => select(GUN_KEYS.indexOf(code)),
    wheel(delta, now) {
      if (Math.abs(delta) < 1 || now < nextWheel) return false;
      nextWheel = now + WHEEL_GAP;
      return this.step(delta > 0 ? 1 : -1);
    },
  };
}

/** Temporary property changes, undone in reverse. Leaving the range must restore the campaign exactly. */
export function createSwaps() {
  const undo = [];
  return {
    set(object, key, value) {
      if (!object) return;
      undo.push([object, key, object[key]]);
      object[key] = value;
    },
    restore() { while (undo.length) { const [object, key, value] = undo.pop(); object[key] = value; } },
    get active() { return undo.length > 0; },
  };
}

function inside(points, x, y) {
  let hit = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [ax, ay] = points[i], [bx, by] = points[j];
    if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) hit = !hit;
  }
  return hit;
}

/** Hit zone on the plate, in metres from the hinge: { part, limb } or null for a miss. */
export function hitZone(x, y) {
  const { head, body, arms, legs } = layout.figure;
  if (((x - head.x) / head.rx) ** 2 + ((y - head.y) / head.ry) ** 2 <= 1) return { part: 'head', limb: null };
  if (!inside(body, x, y)) return null;
  if (y < legs) return { part: 'limb', limb: 'leg' };
  if (Math.abs(x) > arms) return { part: 'limb', limb: 'arm' };
  return { part: 'body', limb: null };
}

const FLAT = 1.5, DOWN_TIME = 1.5;

/** One pop-up target: health, a sprung tilt, a fall and a timed return. angle 0 is upright, FLAT is down. */
export function createTargetState({ headshot = 3, limb = 0.75 } = {}) {
  let phase = 'up', timer = 0, speed = 0;
  const t = {
    health: TARGET_HEALTH, maxHealth: TARGET_HEALTH, angle: 0,
    get isDead() { return phase !== 'up'; },
    get phase() { return phase; },
    hit(amount, part) {
      if (phase !== 'up') return 0;
      const dealt = amount * (part === 'head' ? headshot : part === 'limb' ? limb : 1);
      t.health -= dealt;
      speed += Math.min(6, 1.2 + dealt * 0.035);
      if (t.health <= 0) { phase = 'falling'; speed += 1.5; }
      return dealt;
    },
    /** Returns true on the frame the target stands up again. */
    update(dt) {
      if (phase === 'up') {
        // Two substeps keep the stiff spring stable at the 50 ms frame cap.
        for (let i = 0; i < 2; i++) {
          speed += (-260 * t.angle - 15 * speed) * dt / 2;
          t.angle += speed * dt / 2;
        }
      } else if (phase === 'falling') {
        speed += 16 * dt;
        t.angle += speed * dt;
        if (t.angle >= FLAT) {
          t.angle = FLAT;
          speed *= -0.22;
          if (speed > -0.35) { phase = 'down'; timer = DOWN_TIME; speed = 0; }
        }
      } else if (phase === 'down') {
        timer -= dt;
        if (timer <= 0) phase = 'rising';
      } else {
        t.angle -= 4.2 * dt;
        if (t.angle <= 0) { t.reset(); speed = -1.6; return true; }
      }
      return false;
    },
    reset() { phase = 'up'; timer = speed = t.angle = 0; t.health = TARGET_HEALTH; },
  };
  return t;
}

/** Ping-pong position along a rail with eased ends. */
export function moverX({ span, speed }, time) {
  const leg = span * 2 / speed, k = (time / leg) % 2;
  const f = k < 1 ? k : 2 - k;
  const e = 0.1; // share of the run spent easing at each end
  const s = f < e ? f * f / (2 * e) : f > 1 - e ? 1 - e - (1 - f) ** 2 / (2 * e) : f - e / 2;
  return (s / (1 - e) * 2 - 1) * span;
}

/** Ground height at x right of centre and d downrange. Flat yard, earth banks on every side. */
export function bankHeight(x, d) {
  const { half, back, end, berm } = layout.yard;
  const rise = (v, w) => { const k = Math.min(1, Math.max(0, v / w)); return k * k * (3 - 2 * k); };
  const roll = 1 + 0.13 * Math.sin(d * 0.21 + (x > 0 ? 2 : 0)) + 0.06 * Math.sin(d * 0.67 + x * 0.3);
  return berm * roll * Math.max(rise(Math.abs(x) - half, 5.5), rise(d - end, 6), rise(-back - d, 5));
}

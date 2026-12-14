// World-anchored objective marker (DOM). A diamond + "LABEL · 87 m" drawn over a world point;
// when the point is off-screen or behind the camera the marker clamps to an inset screen-edge
// rectangle and turns into a chevron pointing toward it. Transforms / opacity only per frame,
// text is rewritten only when the shown string changes.
//
//   const wp = createWaypoint(parentEl, camera, opts?)
//   wp.set(worldPos | null, { label, color, distance, hideWithin, mode })
//        distance: metres to show (default: straight-line camera -> target, horizontal)
//        hideWithin: hide when the horizontal distance is below this (e.g. inside the camp)
//   wp.update(dt)            (every frame, after the camera moved)
//   projectMarker(camera, target, w, h, inset) -> pure projection (exported for tests)
import * as THREE from 'three';

export const WAYPOINT_DEFAULTS = {
  inset: { left: 56, right: 56, top: 78, bottom: 96 }, // px kept clear at the screen edges
  fadeRange: 10,        // m over which the marker fades in beyond hideWithin
  shrinkRange: 30,      // m over which it grows from minScale to 1
  minScale: 0.78,
  edgeSmoothing: 14,    // 1/s exponential smoothing while clamped to the edge
  screenSmoothing: 60,  // 1/s while on-screen (nearly locked to the world point)
  appearRate: 5,        // 1/s fade in/out when shown / hidden
};

const _v = new THREE.Vector3();

/**
 * Project `target` for a marker. Returns { x, y, onScreen, behind, angle } in CSS px
 * (origin top-left, y down). Off-screen / behind targets are clamped to the inset rectangle along
 * the screen-space direction from the centre; `angle` is that direction (0 = right, PI/2 = down).
 */
export function projectMarker(camera, target, w, h, inset = WAYPOINT_DEFAULTS.inset, out = {}) {
  camera.updateMatrixWorld();
  _v.copy(target).applyMatrix4(camera.matrixWorldInverse); // camera space: -z forward, +y up
  const cx = _v.x, cy = _v.y, cz = _v.z;
  const behind = cz > -(camera.near ?? 0.05);
  const left = inset.left, right = w - inset.right, top = inset.top, bottom = h - inset.bottom;
  const mx = w / 2, my = h / 2;

  if (!behind) {
    _v.applyMatrix4(camera.projectionMatrix);
    const x = (_v.x + 1) * 0.5 * w, y = (1 - _v.y) * 0.5 * h;
    if (x >= left && x <= right && y >= top && y <= bottom) {
      out.x = x; out.y = y; out.onScreen = true; out.behind = false;
      out.angle = Math.atan2(y - my, x - mx);
      return out;
    }
  }
  // Screen-space direction from the centre. For a perspective camera, pixel offsets are
  // proportional to (cx, -cy) / -cz, so (cx, -cy) gives the right direction in front AND behind.
  let dx = cx, dy = -cy;
  if (behind) {
    // Behind the camera: push the arrow to a side edge (turn left / right) rather than the bottom.
    if (Math.abs(dx) < 1e-6) dx = 1e-6;
    if (Math.abs(dx) < Math.abs(dy)) dx = Math.sign(dx) * Math.abs(dy);
  }
  const len = Math.hypot(dx, dy) || 1;
  dx /= len; dy /= len;
  const hw = (dx >= 0 ? right - mx : mx - left), hh = (dy >= 0 ? bottom - my : my - top);
  const t = Math.min(Math.abs(dx) > 1e-6 ? hw / Math.abs(dx) : Infinity, Math.abs(dy) > 1e-6 ? hh / Math.abs(dy) : Infinity);
  out.x = mx + dx * t; out.y = my + dy * t;
  out.onScreen = false; out.behind = behind;
  out.angle = Math.atan2(dy, dx);
  return out;
}

const el = (tag, cls, parent) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  parent?.appendChild(e);
  return e;
};

export function createWaypoint(parent, camera, opts = {}) {
  const S = { ...WAYPOINT_DEFAULTS, ...opts, inset: { ...WAYPOINT_DEFAULTS.inset, ...(opts.inset ?? {}) } };
  const root = el('div', 'hud-wp', parent);
  const icon = el('div', 'hud-wp__icon', root);
  el('i', 'hud-wp__diamond', icon);
  el('i', 'hud-wp__chevron', icon);
  const label = el('div', 'hud-wp__label', root);
  const nameEl = el('span', 'hud-wp__name', label);
  const distEl = el('span', 'hud-wp__dist', label);

  const st = {
    target: new THREE.Vector3(), has: false,
    label: '', color: null, distance: null, hideWithin: 0,
    x: 0, y: 0, init: false, alpha: 0, edge: null, text: '', name: null, colorApplied: null, angle: 0,
    proj: {},
  };
  const camPos = new THREE.Vector3();

  function set(pos, o = {}) {
    if (!pos) { st.has = false; return; }
    st.target.set(pos.x, pos.y ?? 0, pos.z);
    st.has = true;
    st.label = o.label ?? st.label ?? '';
    st.distance = Number.isFinite(o.distance) ? o.distance : null;
    st.hideWithin = o.hideWithin ?? 0;
    const color = o.color ?? null;
    if (color !== st.colorApplied) {
      st.colorApplied = color;
      if (color) root.style.setProperty('--wp-color', color); else root.style.removeProperty('--wp-color');
    }
  }

  function update(dt) {
    const w = window.innerWidth, h = window.innerHeight;
    camera.getWorldPosition(camPos);
    const hd = st.has ? Math.hypot(st.target.x - camPos.x, st.target.z - camPos.z) : 0;
    let want = st.has ? 1 : 0;
    let near = 1;
    if (st.has && st.hideWithin > 0) near = THREE.MathUtils.clamp((hd - st.hideWithin) / S.fadeRange, 0, 1);
    want *= near;
    st.alpha += (want - st.alpha) * (1 - Math.exp(-S.appearRate * dt));
    if (st.alpha < 0.01 && want === 0) { root.style.opacity = '0'; st.init = false; return; }
    if (!st.has) { root.style.opacity = st.alpha.toFixed(3); return; }

    const p = projectMarker(camera, st.target, w, h, S.inset, st.proj);
    if (!st.init) { st.x = p.x; st.y = p.y; st.init = true; }
    const rate = p.onScreen ? S.screenSmoothing : S.edgeSmoothing;
    const k = 1 - Math.exp(-rate * dt);
    st.x += (p.x - st.x) * k;
    st.y += (p.y - st.y) * k;
    // shortest-arc smoothing of the arrow angle
    let da = p.angle - st.angle;
    da = Math.atan2(Math.sin(da), Math.cos(da));
    st.angle += da * (1 - Math.exp(-S.edgeSmoothing * dt));

    const edge = !p.onScreen;
    if (edge !== st.edge) { st.edge = edge; root.classList.toggle('is-edge', edge); }

    const dist = st.distance ?? hd;
    if (st.label !== st.name) { st.name = st.label; nameEl.textContent = st.label; nameEl.classList.toggle('hidden', !st.label); }
    const dtext = `${Math.max(0, Math.round(dist))} m`;
    if (dtext !== st.text) { st.text = dtext; distEl.textContent = dtext; }

    const scale = S.minScale + (1 - S.minScale) * THREE.MathUtils.clamp((hd - st.hideWithin) / S.shrinkRange, 0, 1);
    root.style.transform = `translate3d(${st.x.toFixed(1)}px, ${st.y.toFixed(1)}px, 0) scale(${scale.toFixed(3)})`;
    icon.style.transform = edge ? `rotate(${st.angle.toFixed(3)}rad)` : '';
    root.style.opacity = st.alpha.toFixed(3);
  }

  return {
    root, set, update,
    get visible() { return st.has && st.alpha > 0.01; },
    get state() { return { has: st.has, x: st.x, y: st.y, edge: st.edge, alpha: st.alpha, text: `${st.label} · ${st.text}`, angle: st.angle }; },
    settings: S,
  };
}

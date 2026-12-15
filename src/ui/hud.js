// In-game HUD (DOM, styled in style.css). Created by the player module and exposed as
// ctx.hud_api so weapons / zombies / game-loop systems can drive it.
//
//   setHealth(cur, max)            setStamina(frac 0..1)
//   flashDamage(angle?, strength?) -> handle { setAngle(rad) } | null
//        angle: radians relative to view, 0 = front, +PI/2 = right; null = no direction
//   setAmmo(clip, reserve)         (pass null to hide)
//   setMessage(text, ms?)          (null hides; ms = 0 keeps it up)
//   setCrosshairSpread(px)         setCrosshairVisible(bool)
//   setVisible(bool)               setDebug(text | null)
//   setAdrenaline(active, remainingFrac, cooldownFrac)   (player: stamina glow + edge tint + cooldown tick)
//   setObjective(text | null, sub?)    persistent top-centre objective line
//   callout(title, sub?, ms?)          big centred announcement ("DEFEND THE CAMP")
//   toast(text, ms?)                   small transient note ("+24 reserve ammo")
//   setWaypoint(worldPos | null, { label, color, distance, hideWithin })   world-anchored marker
//   setWaypoints([{ key, pos, label, color, distance, hideWithin, glyph, keepName }])   several keyed markers
//        (path choice); a key missing from the next call fades out. setWaypoint(p, o) = one marker, key '_'.
//   update(dt)                     (called by the player every frame)

import { createWaypointSet } from './waypoint.js';

const el = (tag, cls, parent) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  parent?.appendChild(e);
  return e;
};

export function createHUD(ctx) {
  const root = el('div', 'hud-layer', ctx.hud);

  const vignette = el('div', 'hud-vignette hud-vignette--damage', root);
  const lowHp = el('div', 'hud-vignette hud-vignette--low', root);
  const adrenVig = el('div', 'hud-vignette hud-vignette--adrenaline', root);
  const indicators = el('div', 'hud-indicators', root);

  const crosshair = el('div', 'hud-crosshair', root);
  for (const d of ['t', 'b', 'l', 'r']) el('i', `tick tick--${d}`, crosshair);
  el('i', 'dot', crosshair);

  const bars = el('div', 'hud-bars', root);
  const mkBar = (name, label) => {
    const wrap = el('div', `hud-bar hud-bar--${name}`, bars);
    wrap.setAttribute('aria-label', label);
    const track = el('div', 'hud-bar__track', wrap);
    const lag = el('div', 'hud-bar__lag', track);
    const fill = el('div', 'hud-bar__fill', track);
    return { wrap, fill, lag };
  };
  const lives = el('div', 'hud-lives', bars);
  lives.setAttribute('role', 'img');
  function setLives(count, total) {
    const unlimited = total === Infinity;
    lives.classList.toggle('unlimited', unlimited);
    if (unlimited) count = total = 3;
    lives.setAttribute('aria-label', unlimited ? 'Unlimited retries' : count + ' of ' + total + ' lives remaining');
    if (lives.childElementCount !== total) {
      lives.innerHTML = '<i></i>'.repeat(total);
    }
    for (let i = 0; i < total; i++) lives.children[i].classList.toggle('lost', i >= count);
  }
  const hpBar = mkBar('health', 'Health');
  const stBar = mkBar('stamina', 'Stamina');
  // adrenaline cooldown: hairline under the stamina track that shrinks as the cooldown runs out
  const stCd = el('div', 'hud-bar__cd', stBar.wrap);
  const stCdFill = el('i', 'hud-bar__cd-fill', stCd);

  const waypoints = ctx.camera ? createWaypointSet(root, ctx.camera) : null;

  const objective = el('div', 'hud-objective hidden', root);
  const squad = el('div', 'hud-squad', root);
  squad.hidden = true;
  function setSquad(members) {
    const n = Math.min(members.length, 3);
    squad.hidden = !n;
    while (squad.childElementCount > n) squad.lastChild.remove();
    for (let i = 0; i < n; i++) {
      const { name, healthFrac, distanceM, isDead } = members[i];
      let row = squad.children[i];
      if (!row) {
        row = el('div', 'hud-mate', squad);
        row.innerHTML = '<span></span><b></b><i></i>';
      }
      const distance = Math.round(distanceM);
      if (changed(row, 'name', name)) row.children[0].textContent = name;
      if (changed(row, 'distance', distance)) row.children[1].textContent = distance + 'M';
      putClass(row, 'hurt', healthFrac < 0.5);
      putClass(row, 'down', isDead);
      putScaleX(row.lastChild, Math.min(1, Math.max(0, healthFrac)));
    }
  }
  const objText = el('span', 'hud-objective__text', objective);
  const objSub = el('span', 'hud-objective__sub', objective);

  const calloutEl = el('div', 'hud-callout', root);
  const calloutTitle = el('div', 'hud-callout__title', calloutEl);
  const calloutSub = el('div', 'hud-callout__sub', calloutEl);

  const toasts = el('div', 'hud-toasts', root);

  const ammo = el('div', 'hud-ammo hidden', root);
  const ammoClip = el('span', 'hud-ammo__clip', ammo);
  const ammoReserve = el('span', 'hud-ammo__reserve', ammo);

  const message = el('div', 'hud-message', root);
  const debug = el('pre', 'hud-debug hidden', root);

  const s = {
    hpFrac: 1, hpLag: 1, stFrac: 1,
    damage: 0, lowPulse: 0, msgTimer: 0,
    active: [], // damage indicators { node, life, max }
    adren: false, adrenFrac: 0, adrenCd: 0, adrenPulse: 0, adrenAmt: 0, cdShown: -1,
    objText: null, objSub: null, calloutTimer: 0, toastList: [],
  };

  // Per-frame setters only write the DOM when the (quantised) value changes: no style string building /
  // style invalidation on the many frames where nothing moved.
  const shown = new WeakMap();
  const changed = (e, key, q) => { let m = shown.get(e); if (!m) shown.set(e, (m = {})); if (m[key] === q) return false; m[key] = q; return true; };
  const putScaleX = (e, f) => { const q = Math.round(f * 1e4); if (changed(e, 'sx', q)) e.style.transform = `scaleX(${q / 1e4})`; };
  const putOpacity = (e, a) => { const q = Math.round(a * 1e3); if (changed(e, 'op', q)) e.style.opacity = (q / 1e3).toFixed(3); };
  const putClass = (e, cls, on) => { if (changed(e, cls, on)) e.classList.toggle(cls, on); };

  function setHealth(cur, max = 100) {
    const f = Math.max(0, Math.min(1, cur / max));
    if (f > s.hpLag) s.hpLag = f; // healing: lag bar jumps up, only damage trails
    s.hpFrac = f;
    putScaleX(hpBar.fill, f);
    putClass(hpBar.wrap, 'is-low', f < 0.3);
  }

  function setStamina(frac) {
    s.stFrac = Math.max(0, Math.min(1, frac));
    putScaleX(stBar.fill, s.stFrac);
  }

  function setAdrenaline(active, remainingFrac = 0, cooldownFrac = 0) {
    active = !!active;
    if (active !== s.adren) {
      s.adren = active;
      stBar.wrap.classList.toggle('is-adrenaline', active);
    }
    s.adrenFrac = Math.max(0, Math.min(1, remainingFrac || 0));
    s.adrenCd = Math.max(0, Math.min(1, cooldownFrac || 0));
  }

  function setObjective(text, sub = '') {
    if (!text) { objective.classList.add('hidden'); s.objText = null; return; }
    objective.classList.remove('hidden');
    if (text !== s.objText) {
      s.objText = text;
      objText.textContent = text;
      objective.classList.remove('is-new');
      void objective.offsetWidth; // restart the highlight animation (only on change)
      objective.classList.add('is-new');
    }
    sub = sub || '';
    if (sub !== s.objSub) { s.objSub = sub; objSub.textContent = sub; objSub.classList.toggle('hidden', !sub); }
  }

  function callout(title, sub = '', ms = 3200) {
    if (!title) { calloutEl.classList.remove('visible'); s.calloutTimer = 0; return; }
    calloutTitle.textContent = title;
    calloutSub.textContent = sub || '';
    calloutSub.classList.toggle('hidden', !sub);
    calloutEl.classList.add('visible');
    s.calloutTimer = ms > 0 ? ms / 1000 : Infinity;
  }

  function toast(text, ms = 2600) {
    if (!text) return;
    while (s.toastList.length >= 3) s.toastList.shift().node.remove();
    const node = el('div', 'hud-toast', toasts);
    node.textContent = text;
    requestAnimationFrame?.(() => node.classList.add('visible'));
    s.toastList.push({ node, life: ms / 1000 });
  }

  const _one = [{ key: '_', pos: null }];
  function setWaypoint(pos, opts) {
    if (!pos) { waypoints?.set(null); return; }
    const m = _one[0];
    for (const k in m) if (k !== 'key') delete m[k];
    Object.assign(m, opts ?? {}, { key: '_', pos });
    waypoints?.set(_one);
  }
  function setWaypoints(list) { waypoints?.set(list ?? null); }

  function flashDamage(angle = null, strength = 1) {
    s.damage = Math.min(1, s.damage + 0.45 * strength + 0.25);
    if (angle === null || angle === undefined || Number.isNaN(angle)) return null;
    while (s.active.length >= 6) s.active.shift().node.remove();
    const node = el('div', 'hud-indicator', indicators);
    el('i', 'hud-indicator__arc', node);
    const ind = { node, life: 1.4, max: 1.4 };
    const handle = {
      setAngle(a) { node.style.transform = `rotate(${a}rad)`; },
      get alive() { return ind.life > 0; },
    };
    handle.setAngle(angle);
    s.active.push(ind);
    return handle;
  }

  function setAmmo(clip, reserve) {
    if (clip === null || clip === undefined) { ammo.classList.add('hidden'); return; }
    ammo.classList.remove('hidden');
    ammoClip.textContent = clip;
    ammoReserve.textContent = reserve === undefined || reserve === null ? '' : `/ ${reserve}`;
    ammo.classList.toggle('is-empty', clip === 0);
  }

  function setMessage(text, ms = 2500) {
    if (!text) { message.classList.remove('visible'); s.msgTimer = 0; return; }
    message.textContent = text;
    message.classList.add('visible');
    s.msgTimer = ms > 0 ? ms / 1000 : Infinity;
  }

  // Gap as transforms on the four ticks (compositor only), quantised to half pixels, written on change.
  let _gapQ = -1, _ticks = null;
  function setCrosshairSpread(px) {
    const q = Math.round(Math.max(0, px) * 2);
    if (q === _gapQ) return; _gapQ = q;
    _ticks ??= ['t', 'b', 'l', 'r'].map((k) => crosshair.querySelector('.tick--' + k));
    const g = q / 2;
    if (_ticks[0]) _ticks[0].style.transform = `translateY(${-g}px)`;
    if (_ticks[1]) _ticks[1].style.transform = `translateY(${g}px)`;
    if (_ticks[2]) _ticks[2].style.transform = `translateX(${-g}px)`;
    if (_ticks[3]) _ticks[3].style.transform = `translateX(${g}px)`;
  }
  function setCrosshairVisible(v) { crosshair.classList.toggle('hidden', !v); }
  function setVisible(v) { root.classList.toggle('hidden', !v); }
  function setDebug(text) {
    if (text === null) { debug.classList.add('hidden'); return; }
    debug.classList.remove('hidden');
    debug.textContent = text;
  }

  function update(dt) {
    // damage vignette decay
    s.damage = Math.max(0, s.damage - dt * 1.6);
    putOpacity(vignette, s.damage);

    // low-health heartbeat
    const low = s.hpFrac < 0.3 && s.hpFrac > 0;
    s.lowPulse += dt * (low ? 7 * (1.2 - s.hpFrac) : 0);
    const lowAmt = low ? (0.35 + 0.25 * Math.pow(Math.abs(Math.sin(s.lowPulse)), 3)) * (1 - s.hpFrac / 0.3 * 0.6) : 0;
    putOpacity(lowHp, lowAmt);

    // trailing "lost health" bar
    s.hpLag += (s.hpFrac - s.hpLag) * (1 - Math.exp(-3 * dt));
    putScaleX(hpBar.lag, s.hpLag);

    // adrenaline: warm edge tint that breathes while active, fades out as the burst ends
    const wantAdr = s.adren ? 0.55 + 0.45 * Math.min(1, s.adrenFrac * 3) : 0;
    s.adrenAmt += (wantAdr - s.adrenAmt) * (1 - Math.exp(-(s.adren ? 8 : 2.5) * dt));
    s.adrenPulse += dt * 5.2;
    const adrOp = s.adrenAmt * (0.75 + 0.25 * Math.sin(s.adrenPulse));
    putOpacity(adrenVig, adrOp);
    // cooldown hairline (only while cooling down and not active)
    const cd = s.adren ? 0 : s.adrenCd;
    const cdQ = Math.round(cd * 200) / 200;
    if (cdQ !== s.cdShown) {
      s.cdShown = cdQ;
      stCdFill.style.transform = `scaleX(${cdQ})`;
      stCd.classList.toggle('is-on', cdQ > 0);
    }

    // damage direction indicators
    for (let i = s.active.length - 1; i >= 0; i--) {
      const ind = s.active[i];
      ind.life -= dt;
      if (ind.life <= 0) { ind.node.remove(); s.active.splice(i, 1); continue; }
      putOpacity(ind.node, Math.min(1, ind.life / (ind.max * 0.6)));
    }

    // message timeout
    if (s.msgTimer > 0 && s.msgTimer !== Infinity) {
      s.msgTimer -= dt;
      if (s.msgTimer <= 0) message.classList.remove('visible');
    }

    // callout timeout
    if (s.calloutTimer > 0 && s.calloutTimer !== Infinity) {
      s.calloutTimer -= dt;
      if (s.calloutTimer <= 0) calloutEl.classList.remove('visible');
    }

    // toasts
    for (let i = s.toastList.length - 1; i >= 0; i--) {
      const t = s.toastList[i];
      t.life -= dt;
      if (t.life <= 0.5 && !t.out) { t.out = true; t.node.classList.remove('visible'); }
      if (t.life <= 0) { t.node.remove(); s.toastList.splice(i, 1); }
    }

    waypoints?.update(dt);
  }

  setHealth(100, 100);
  setStamina(1);
  setCrosshairSpread(4);

  return {
    root, setSquad, setHealth, setLives, setStamina, flashDamage, setAmmo, setMessage,
    setCrosshairSpread, setCrosshairVisible, setVisible, setDebug, update,
    setAdrenaline, setObjective, callout, toast, setWaypoint, setWaypoints, waypoints,
    get waypoint() { return waypoints; },
  };
}

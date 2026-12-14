// Boss health bar: wide, top-centre under the objective line. Segmented at the phase thresholds,
// a pale damage-lag trail, a flash on hit, an "enraged" pulse in the last phase. Self-contained:
// injects its own <style> (does not touch style.css / hud.js). Driven by src/game.
//
//   const bar = createBossBar(ctx, { thresholds: [0.66, 0.33] })
//   bar.show(name)            fades in, fills up from empty (intro)
//   bar.setHealth(frac, hit)  0..1; hit = flash + lag trail
//   bar.setPhase(n)           1, 2, 3 (3 = enraged look)
//   bar.defeat()              drains, shows "slain", fades out after a moment
//   bar.hide(immediate?)      fade out (or instantly)
//   bar.update(dt)            every frame (fill / lag animation)

export const BOSS_BAR = {
  top: 50,              // px from the top (the objective line sits at 22 px)
  width: 'min(560px, 46vw)',
  introFill: 1.4,       // s to fill on appear
  lagHold: 0.45,        // s the pale trail waits before draining
  lagRate: 0.55,        // trail drain speed (fraction of the bar per s)
  defeatHold: 4,        // s the drained bar stays after the kill
};

const CSS = `
.bossbar { position: absolute; left: 50%; transform: translate(-50%, -4px); opacity: 0; pointer-events: none;
  transition: opacity .9s ease, transform .9s ease; text-shadow: 0 0 6px rgba(0,0,0,.9); }
.bossbar.is-visible { opacity: 1; transform: translate(-50%, 0); }
.bossbar.is-gone { transition: opacity 1.6s ease, transform 1.6s ease; }
.bossbar__head { display: flex; justify-content: space-between; align-items: baseline; margin-bottom: 6px; }
.bossbar__name { font-size: 12px; font-weight: 600; letter-spacing: .42em; text-transform: uppercase; color: #e2d3c7; }
.bossbar__state { font-size: 9px; letter-spacing: .3em; text-transform: uppercase; color: #c9483a; opacity: 0; transition: opacity .4s; }
.bossbar.is-enraged .bossbar__state, .bossbar.is-dead .bossbar__state { opacity: .95; }
.bossbar.is-dead .bossbar__state { color: #d8cfc4; }
.bossbar__track { position: relative; height: 7px; background: rgba(255,255,255,.06);
  box-shadow: 0 0 0 1px rgba(0,0,0,.55), inset 0 0 0 1px rgba(170,40,30,.22); overflow: hidden; }
.bossbar__lag, .bossbar__fill, .bossbar__flash { position: absolute; inset: 0; transform-origin: left center; }
.bossbar__lag { background: rgba(236,206,178,.5); }
.bossbar__fill { background: linear-gradient(90deg, #4e0b0a, #94201a 55%, #bd3226); }
.bossbar__flash { background: #fff3e6; opacity: 0; mix-blend-mode: screen; }
.bossbar.is-hit .bossbar__flash { animation: bossbar-flash .22s ease-out; }
@keyframes bossbar-flash { 0% { opacity: .55; } 100% { opacity: 0; } }
.bossbar.is-enraged .bossbar__fill { background: linear-gradient(90deg, #6d0c08, #c3261b 55%, #ff4a2a); animation: bossbar-pulse 1.1s ease-in-out infinite; }
.bossbar.is-enraged .bossbar__track { box-shadow: 0 0 0 1px rgba(0,0,0,.55), 0 0 12px rgba(220,40,20,.35); }
@keyframes bossbar-pulse { 0%, 100% { filter: brightness(1); } 50% { filter: brightness(1.35); } }
.bossbar__tick { position: absolute; top: -1px; bottom: -1px; width: 2px; margin-left: -1px; background: rgba(8,6,6,.9);
  box-shadow: 1px 0 0 rgba(255,220,200,.18); }
.bossbar__tick.is-passed { background: rgba(8,6,6,.55); box-shadow: none; }
.bossbar__tick.is-flash { animation: bossbar-tick 1.2s ease-out; }
@keyframes bossbar-tick { 0% { background: #ffcf9e; box-shadow: 0 0 10px #ff7a3a; } 100% { background: rgba(8,6,6,.55); } }
`;

export function createBossBar(ctx, opts = {}) {
  const S = { ...BOSS_BAR, ...(opts.settings ?? {}) };
  const thresholds = opts.thresholds ?? [0.66, 0.33];
  const parent = ctx.hud_api?.root ?? ctx.hud ?? document.body;

  if (!document.getElementById('bossbar-style')) {
    const style = document.createElement('style');
    style.id = 'bossbar-style';
    style.textContent = CSS;
    document.head.appendChild(style);
  }

  const el = (tag, cls, p) => { const e = document.createElement(tag); e.className = cls; p?.appendChild(e); return e; };
  const root = el('div', 'bossbar', parent);
  root.style.top = `${S.top}px`;
  root.style.width = S.width;
  const head = el('div', 'bossbar__head', root);
  const name = el('span', 'bossbar__name', head);
  const state = el('span', 'bossbar__state', head);
  const track = el('div', 'bossbar__track', root);
  const lag = el('div', 'bossbar__lag', track);
  const fill = el('div', 'bossbar__fill', track);
  el('div', 'bossbar__flash', track);
  const ticks = thresholds.map((t) => {
    const k = el('i', 'bossbar__tick', track);
    k.style.left = `${t * 100}%`;
    return k;
  });

  const s = { visible: false, target: 1, shown: 0, lag: 0, lagHold: 0, intro: 0, phase: 1, dead: false, deadT: 0 };

  function render() {
    fill.style.transform = `scaleX(${Math.max(0, s.shown).toFixed(4)})`;
    lag.style.transform = `scaleX(${Math.max(0, s.lag).toFixed(4)})`;
    ticks.forEach((k, i) => k.classList.toggle('is-passed', s.target < thresholds[i]));
  }

  function show(title = 'The Bloodthirsty') {
    name.textContent = title;
    state.textContent = '';
    s.visible = true; s.dead = false; s.target = 1; s.shown = 0; s.lag = 0; s.intro = S.introFill; s.phase = 1;
    root.classList.remove('is-gone', 'is-dead', 'is-enraged', 'is-hit');
    ticks.forEach((k) => k.classList.remove('is-flash'));
    void root.offsetWidth;
    root.classList.add('is-visible');
    render();
  }

  function setHealth(frac, hit = true) {
    if (!s.visible) return;
    const f = Math.max(0, Math.min(1, frac));
    if (f < s.target && hit) {
      s.lag = Math.max(s.lag, s.shown);
      s.lagHold = S.lagHold;
      root.classList.remove('is-hit'); void root.offsetWidth; root.classList.add('is-hit');
    }
    s.target = f;
    if (s.intro <= 0) s.shown = f;
  }

  function setPhase(n) {
    if (n === s.phase) return;
    s.phase = n;
    const i = n - 2;
    if (ticks[i]) { ticks[i].classList.remove('is-flash'); void ticks[i].offsetWidth; ticks[i].classList.add('is-flash'); }
    root.classList.toggle('is-enraged', n >= thresholds.length + 1);
    if (n >= thresholds.length + 1) state.textContent = 'Enraged';
  }

  function defeat() {
    if (!s.visible) return;
    setHealth(0, true);
    s.dead = true; s.deadT = S.defeatHold;
    root.classList.remove('is-enraged');
    root.classList.add('is-dead');
    state.textContent = 'Slain';
  }

  function hide(immediate = false) {
    s.visible = false; s.dead = false;
    if (immediate) { root.classList.remove('is-visible', 'is-gone'); return; }
    root.classList.add('is-gone');
    root.classList.remove('is-visible');
  }

  function update(dt) {
    if (!s.visible) return;
    if (s.intro > 0) {
      s.intro -= dt;
      const k = 1 - Math.max(0, s.intro) / S.introFill;
      s.shown = Math.min(s.target, 1 - (1 - k) * (1 - k));
      s.lag = s.shown;
    }
    if (s.lagHold > 0) s.lagHold -= dt;
    else if (s.lag > s.shown) s.lag = Math.max(s.shown, s.lag - S.lagRate * dt);
    if (s.lag < s.shown) s.lag = s.shown;
    if (s.dead) { s.deadT -= dt; if (s.deadT <= 0) hide(false); }
    render();
  }

  return {
    root, show, setHealth, setPhase, defeat, hide, update, settings: S,
    get visible() { return s.visible; },
    get state() { return { ...s }; },
    dispose() { root.remove(); },
  };
}

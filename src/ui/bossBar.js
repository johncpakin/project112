// Boss health bar: wide, top-centre under the objective line. Segmented at the phase thresholds,
// a pale damage-lag trail, a flash on hit, an "enraged" pulse in the last phase. Self-contained:
// injects its own <style> (does not touch style.css / hud.js). Driven by src/game.
//
//   const bar = createBossBar(ctx, { thresholds: [0.66, 0.33] })
//   bar.show(name)            fades in, fills up from empty (intro)
//   bar.setHealth(frac, hit)  0..1; hit = flash + lag trail
//   bar.setPhase(n)           1, 2, 3 (3 = enraged look)
//   bar.setNote(text)         what it is doing ('Submerged', 'Armoured' …), '' = nothing
//   bar.defeat()              drains, shows "slain", fades out after a moment
//   bar.hide(immediate?)      fade out (or instantly)
//   bar.update(dt)            every frame (fill / lag animation)

export const BOSS_BAR = {
  top: 'max(94px, 14vh)', // clear the two-line objective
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
.bossbar__name { font: 600 20px/1 var(--p112-font-editorial); letter-spacing: .18em; text-transform: uppercase; color: var(--silver); }
.bossbar__state { font-size: 11px; letter-spacing: .2em; text-transform: uppercase; color: var(--red); opacity: 0; transition: opacity .4s; }
.bossbar.has-note .bossbar__state, .bossbar.is-enraged .bossbar__state, .bossbar.is-dead .bossbar__state { opacity: .95; }
.bossbar.is-dead .bossbar__state { color: #d8cfc4; }
.bossbar__track { position: relative; height: 7px; background: rgba(255,255,255,.06);
  box-shadow: 0 0 0 1px rgba(0,0,0,.55), inset 0 0 0 1px rgba(170,40,30,.22); overflow: hidden; }
.bossbar__lag, .bossbar__fill, .bossbar__flash { position: absolute; inset: 0; transform-origin: left center; }
.bossbar__lag { background: rgba(236,206,178,.5); }
.bossbar__fill { background: linear-gradient(90deg, var(--p112-oxblood-deep), var(--p112-arterial) 55%, var(--red)); }
/* flash: plain alpha (a near-white screen blend at .55 over the dark fill is the same colour within ~1 %) */
.bossbar__flash { background: #fff3e6; opacity: 0; }
/* enraged pulse: a 1.35x brighter copy of the fill cross-faded in (was an animated brightness() filter,
   which re-filters the layer every frame; opacity animates on the compositor) */
.bossbar.is-enraged .bossbar__fill { background: linear-gradient(90deg, #6d0c08, #c3261b 55%, #ff4a2a); }
.bossbar__fill::after { content: ''; position: absolute; inset: 0; opacity: 0;
  background: linear-gradient(90deg, #93100b, #ff3324 55%, #ff6439); }
.bossbar.is-enraged .bossbar__fill::after { animation: bossbar-pulse 1.1s ease-in-out infinite; }
.bossbar.is-enraged .bossbar__track { box-shadow: 0 0 0 1px rgba(0,0,0,.55), 0 0 12px rgba(220,40,20,.35); }
@keyframes bossbar-pulse { 0%, 100% { opacity: 0; } 50% { opacity: 1; } }
.bossbar__tick { position: absolute; top: -1px; bottom: -1px; width: 2px; margin-left: -1px; background: var(--amber);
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
  root.style.top = typeof S.top === 'number' ? `${S.top}px` : S.top;
  root.style.width = S.width;
  const head = el('div', 'bossbar__head', root);
  const name = el('span', 'bossbar__name', head);
  const state = el('span', 'bossbar__state', head);
  const track = el('div', 'bossbar__track', root);
  const lag = el('div', 'bossbar__lag', track);
  const fill = el('div', 'bossbar__fill', track);
  const flashEl = el('div', 'bossbar__flash', track);
  const ticks = thresholds.map((t) => {
    const k = el('i', 'bossbar__tick', track);
    k.style.left = `${t * 100}%`;
    return k;
  });

  const s = { visible: false, target: 1, shown: 0, lag: 0, lagHold: 0, intro: 0, phase: 1, dead: false, deadT: 0, note: '' };

  // per frame: only touch the DOM when a value changed (style writes / string building otherwise every frame)
  const shownR = { fill: -1, lag: -1, passed: thresholds.map(() => null) };
  function render() {
    const fs = Math.round(Math.max(0, s.shown) * 1e4), ls = Math.round(Math.max(0, s.lag) * 1e4);
    if (fs !== shownR.fill) { shownR.fill = fs; fill.style.transform = `scaleX(${(fs / 1e4).toFixed(4)})`; }
    if (ls !== shownR.lag) { shownR.lag = ls; lag.style.transform = `scaleX(${(ls / 1e4).toFixed(4)})`; }
    for (let i = 0; i < ticks.length; i++) {
      const p = s.target < thresholds[i];
      if (p !== shownR.passed[i]) { shownR.passed[i] = p; ticks[i].classList.toggle('is-passed', p); }
    }
  }

  function show(title = 'The Bloodthirsty') {
    name.textContent = title;
    state.textContent = s.note = '';
    root.classList.remove('has-note');
    s.visible = true; s.dead = false; s.target = 1; s.shown = 0; s.lag = 0; s.intro = S.introFill; s.phase = 1;
    root.classList.remove('is-gone', 'is-dead', 'is-enraged', 'is-hit');
    ticks.forEach((k) => k.classList.remove('is-flash'));
    void root.offsetWidth;
    root.classList.add('is-visible');
    render();
  }

  // hit flash: Web Animations API (restarting a CSS animation needed a forced synchronous layout per hit)
  const FLASH = [{ opacity: 0.55 }, { opacity: 0 }];
  const FLASH_OPT = { duration: 220, easing: 'ease-out' };
  let flashAnim = null;
  function flashHit() {
    if (!flashEl.animate) return;
    if (flashAnim) { flashAnim.cancel(); flashAnim.play(); } else flashAnim = flashEl.animate(FLASH, FLASH_OPT);
  }

  function setHealth(frac, hit = true) {
    if (!s.visible) return;
    const f = Math.max(0, Math.min(1, frac));
    if (f < s.target && hit) {
      s.lag = Math.max(s.lag, s.shown);
      s.lagHold = S.lagHold;
      flashHit();
    }
    s.target = f;
    if (s.intro <= 0) s.shown = f;
  }

  function setPhase(n) {
    if (n === s.phase) return;
    s.phase = n;
    const i = n - 2;
    if (ticks[i]) { ticks[i].classList.remove('is-flash'); void ticks[i].offsetWidth; ticks[i].classList.add('is-flash'); } // (once per phase change)
    root.classList.toggle('is-enraged', n >= thresholds.length + 1);
    showState();
  }

  const showState = () => {
    if (!s.dead) state.textContent = s.note || (s.phase >= thresholds.length + 1 ? 'Enraged' : '');
  };
  function setNote(text = '') {
    if (text === s.note || s.dead) return;
    s.note = text;
    root.classList.toggle('has-note', !!text);
    showState();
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
    root, show, setHealth, setPhase, setNote, defeat, hide, update, settings: S,
    get visible() { return s.visible; },
    get state() { return { ...s }; },
    dispose() { root.remove(); },
  };
}

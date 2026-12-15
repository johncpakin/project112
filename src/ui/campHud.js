// Camp-flow HUD pieces (DOM, self-contained <style>, driven by src/game):
//   title card on arrival ("BLACKWOOD GENERATOR CAMP"), blackout vignette + "POWER LOST" flicker,
//   end-of-run summary panel.
//
//   const ui = createCampHud(hudEl)
//   ui.title(name, sub?, ms?)        ui.blackout(on, { warn })   (warn = sputter flicker before the lights die)
//   ui.summary(stats | null)         stats: { title, sub, rows: [[label, value], ...], foot }
//   ui.update(dt)                    ui.reset()   (hide everything)   ui.dispose()
const CSS = `
.camp-title { position: absolute; left: 0; right: 0; top: 19%; text-align: center; pointer-events: none; opacity: 0;
  transition: opacity 1.1s ease, letter-spacing 4s ease-out; letter-spacing: .5em; text-shadow: 0 0 16px rgba(0,0,0,.95); }
.camp-title.is-on { opacity: 1; letter-spacing: .62em; }
.camp-title__rule { width: min(420px, 40vw); height: 1px; margin: 0 auto 14px; background: linear-gradient(90deg, transparent, rgba(226,214,190,.55), transparent); }
.camp-title__name { font: 600 32px/1 var(--p112-font-editorial); text-transform: uppercase; color: var(--silver); padding-left: .6em; }
.camp-title__sub { margin-top: 12px; font-size: 11px; letter-spacing: .38em; text-transform: uppercase; color: var(--amber); opacity: .85; }
.camp-dark { position: absolute; inset: 0; pointer-events: none; opacity: 0; transition: opacity .25s;
  background: radial-gradient(ellipse at 50% 50%, transparent 30%, rgba(0,0,6,.55) 72%, rgba(0,0,4,.88) 100%); }
.camp-power { position: absolute; left: 0; right: 0; top: 37%; text-align: center; pointer-events: none; opacity: 0;
  font-size: 15px; font-weight: 600; letter-spacing: .6em; color: var(--red); text-transform: uppercase; text-shadow: 0 0 12px rgba(224,80,60,.55), 0 0 4px #000; }
.camp-power small { display: block; margin-top: 9px; font-size: 10px; letter-spacing: .34em; color: #cdb9a3; opacity: .8; }
.camp-sum { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -46%); min-width: 360px; padding: 26px 34px 22px;
  background: linear-gradient(180deg, rgba(8,10,12,.72), rgba(8,10,12,.86)); border: 1px solid rgba(214,218,220,.14); border-top: 2px solid var(--amber);
  border-radius: 3px; font-family: var(--mono); color: #d6dadc; text-transform: uppercase; opacity: 0;
  transition: opacity 1.2s ease, transform 1.2s ease; pointer-events: none; text-shadow: 0 0 6px rgba(0,0,0,.8); }
.camp-sum.is-on { opacity: 1; transform: translate(-50%, -50%); }
.camp-sum__title { font-size: 20px; font-weight: 600; letter-spacing: .38em; color: #efe5d0; text-align: center; }
.camp-sum__sub { margin-top: 8px; font-size: 10px; letter-spacing: .3em; color: var(--amber); text-align: center; }
.camp-sum__rows { margin-top: 20px; display: grid; grid-template-columns: 1fr auto; gap: 9px 28px; font-size: 11px; letter-spacing: .2em; }
.camp-sum__rows span:nth-child(odd) { opacity: .6; }
.camp-sum__rows span:nth-child(even) { text-align: right; font-weight: 600; color: #eef1f3; font-variant-numeric: tabular-nums; }
.camp-sum__foot { margin-top: 20px; font-size: 9px; letter-spacing: .26em; opacity: .5; text-align: center; }
`;

export function createCampHud(hudEl) {
  const doc = typeof document !== 'undefined' ? document : null;
  const nop = { title() {}, blackout() {}, summary() {}, update() {}, reset() {}, dispose() {}, state: {} };
  if (!doc?.createElement || !hudEl) return nop;
  if (!doc.getElementById('camp-hud-style')) {
    const s = doc.createElement('style'); s.id = 'camp-hud-style'; s.textContent = CSS; doc.head.appendChild(s);
  }
  const mk = (cls, html = '') => { const e = doc.createElement('div'); e.className = cls; e.innerHTML = html; hudEl.appendChild(e); return e; };
  const dark = mk('camp-dark');
  const power = mk('camp-power', 'Power lost<small>They all hunt you · +50% speed and damage</small>');
  const title = mk('camp-title', '<div class="camp-title__rule"></div><div class="camp-title__name"></div><div class="camp-title__sub"></div>');
  const sum = mk('camp-sum');
  const q = (root, sel) => root.querySelector?.(sel);

  const st = { titleT: 0, dark: false, warn: false, flick: 0, powerT: 0, darkAmt: 0, summary: false, titleText: '' };

  function setTitle(name, sub = '', ms = 4200) {
    if (!name) { title.classList.remove('is-on'); st.titleT = 0; return; }
    const n = q(title, '.camp-title__name'), s = q(title, '.camp-title__sub');
    if (n) n.textContent = name;
    if (s) { s.textContent = sub || ''; s.style.display = sub ? '' : 'none'; }
    st.titleText = name;
    title.classList.remove('is-on');
    void title.offsetWidth;
    title.classList.add('is-on');
    st.titleT = ms / 1000;
  }
  function blackout(on, o = {}) {
    const was = st.dark;
    st.dark = !!on;
    st.warn = !!o.warn && !on;
    if (on && !was) st.powerT = 3.2; // "POWER LOST" flashes for a few seconds
    if (!on) st.powerT = 0;
  }
  function summary(s) {
    if (!s) { sum.classList.remove('is-on'); st.summary = false; return; }
    const rows = (s.rows ?? []).map(([a, b]) => `<span>${a}</span><span>${b}</span>`).join('');
    sum.innerHTML = `<div class="camp-sum__title">${s.title ?? ''}</div>${s.sub ? `<div class="camp-sum__sub">${s.sub}</div>` : ''}<div class="camp-sum__rows">${rows}</div>${s.foot ? `<div class="camp-sum__foot">${s.foot}</div>` : ''}`;
    sum.classList.add('is-on');
    st.summary = true;
  }
  function update(dt) {
    if (st.titleT > 0) { st.titleT -= dt; if (st.titleT <= 0) title.classList.remove('is-on'); }
    // vignette: deep while dark; flickers during the sputter telegraph
    st.flick += dt;
    let want = st.dark ? 1 : 0;
    if (st.warn) { const h = Math.sin(Math.floor(st.flick * 22) * 91.7) * 43758.5; want = h - Math.floor(h) < 0.2 ? 0.75 : 0.12 + 0.1 * Math.sin(st.flick * 40); }
    st.darkAmt += (want - st.darkAmt) * Math.min(1, dt * (st.dark ? 10 : 6));
    putOp(dark, st.darkAmt.toFixed(3));
    if (st.powerT > 0) {
      st.powerT -= dt;
      const blink = st.powerT > 2.4 ? (Math.sin(st.powerT * 30) > 0 ? 1 : 0.15) : Math.min(1, st.powerT / 0.8);
      putOp(power, blink.toFixed(2));
    } else putOp(power, '0');
  }
  // per-frame opacity writes only when the value changes
  const opShown = new Map();
  function putOp(e, v) { if (opShown.get(e) === v) return; opShown.set(e, v); e.style.opacity = v; }
  function reset() { setTitle(null); blackout(false); summary(null); st.darkAmt = 0; putOp(dark, '0'); putOp(power, '0'); }
  return {
    title: setTitle, blackout, summary, update, reset,
    get state() { return { title: st.titleT > 0 ? st.titleText : '', dark: st.dark, warn: st.warn, summary: st.summary }; },
    dispose() { for (const e of [dark, power, title, sum]) e.remove(); },
  };
}

// Mounted-gun HUD panel (bottom-right, replaces the weapon panel while mounted — #hud.is-mounted hides .wpn):
// belt rounds (big count + belt bar), spare belts, heat bar (amber -> red, "OVERHEAT" lock), carried-belt /
// loading states and the key hints. Also shows a small "carrying a belt" tag when dismounted with a belt.
//
//   const panel = createMountedPanel(hudEl)
//   panel.set({ mounted, rounds, beltSize, spare, heat (0..1), locked, carrying, loading (0..1|null), hint })
//   panel.dispose()
const CSS = `
#hud.is-mounted .wpn, #hud.is-mounted .hud-ammo { display: none !important; }
#hud.is-mounted .hud-crosshair { opacity: .55; }
.mg { position: absolute; right: 28px; bottom: 24px; width: 268px; padding: 10px 14px 12px; font-family: ui-monospace, Menlo, Consolas, monospace;
  color: #cfd6dc; text-transform: uppercase; background: linear-gradient(180deg, rgba(8,10,12,.30), rgba(8,10,12,.66));
  border: 1px solid rgba(214,218,220,.12); border-right: 2px solid #c9b27a; border-radius: 3px; opacity: 0; transition: opacity .2s; pointer-events: none; }
.mg.is-on { opacity: 1; }
.mg__head { display: flex; justify-content: space-between; align-items: baseline; font-size: 9px; letter-spacing: .22em; opacity: .7; }
.mg__row { display: flex; align-items: baseline; gap: 6px; margin-top: 6px; font-variant-numeric: tabular-nums; }
.mg__rounds { font-size: 38px; font-weight: 600; line-height: .9; color: #f1f4f5; }
.mg__size { font-size: 12px; opacity: .5; }
.mg__spare { margin-left: auto; font-size: 10px; letter-spacing: .18em; opacity: .75; }
.mg__spare b { font-size: 14px; color: #eef1f3; margin-left: 4px; }
.mg__belt { height: 5px; margin-top: 8px; background: rgba(214,218,220,.12); }
.mg__belt i { display: block; height: 100%; background: linear-gradient(90deg, #8c7440, #d8b765); transform-origin: left; }
.mg__heatl { display: flex; justify-content: space-between; margin-top: 9px; font-size: 8.5px; letter-spacing: .22em; opacity: .7; }
.mg__heat { height: 4px; margin-top: 4px; background: rgba(214,218,220,.12); }
.mg__heat i { display: block; height: 100%; transform-origin: left; background: linear-gradient(90deg, #d9a33a, #e46a2e 70%, #ff3a22); }
.mg.is-locked .mg__heat i { animation: mg-blink .35s steps(2) infinite; }
.mg.is-locked .mg__heatl b { color: #ff5a3a; }
@keyframes mg-blink { 50% { opacity: .35; } }
.mg__hint { margin-top: 9px; font-size: 9px; letter-spacing: .2em; opacity: .6; }
.mg__hint b { color: #9fe870; }
.mg.is-empty .mg__rounds { color: #d2463a; }
.mg__load { height: 2px; margin-top: 6px; background: rgba(214,218,220,.1); opacity: 0; }
.mg__load i { display: block; height: 100%; background: #eef1f3; transform-origin: left; }
.mg.is-loading .mg__load { opacity: 1; }
.mg-carry { position: absolute; right: 28px; bottom: 168px; padding: 6px 10px; font: 600 9.5px/1 ui-monospace, Menlo, monospace; letter-spacing: .2em;
  text-transform: uppercase; color: #d8b765; background: rgba(8,10,12,.55); border: 1px solid rgba(216,183,101,.3); border-radius: 3px; opacity: 0; transition: opacity .2s; pointer-events: none; }
.mg-carry.is-on { opacity: 1; }
`;

export function createMountedPanel(hudEl) {
  const doc = typeof document !== 'undefined' ? document : null;
  if (!doc?.createElement || !hudEl) return { set() {}, dispose() {}, get state() { return {}; } };
  if (!doc.getElementById('mg-panel-style')) {
    const s = doc.createElement('style'); s.id = 'mg-panel-style'; s.textContent = CSS; doc.head.appendChild(s);
  }
  const root = doc.createElement('div');
  root.className = 'mg';
  root.innerHTML = `<div class="mg__head"><span>M1919 · mounted</span><span class="mg__state"></span></div>
<div class="mg__row"><span class="mg__rounds">0</span><span class="mg__size">/ 150</span><span class="mg__spare">belts<b>0</b></span></div>
<div class="mg__belt"><i></i></div><div class="mg__load"><i></i></div>
<div class="mg__heatl"><span>heat</span><b></b></div><div class="mg__heat"><i></i></div>
<div class="mg__hint"></div>`;
  hudEl.appendChild(root);
  const carry = doc.createElement('div');
  carry.className = 'mg-carry';
  carry.textContent = 'Carrying an ammo belt · load it at the gun';
  hudEl.appendChild(carry);
  const $ = (s) => root.querySelector?.(s);
  const els = { rounds: $('.mg__rounds'), size: $('.mg__size'), spare: $('.mg__spare b'), belt: $('.mg__belt i'), heat: $('.mg__heat i'),
    heatTag: $('.mg__heatl b'), hint: $('.mg__hint'), state: $('.mg__state'), load: $('.mg__load i') };
  const last = {};
  const put = (k, v, fn) => { if (last[k] !== v) { last[k] = v; fn(v); } };

  function set(s = {}) {
    const on = !!s.mounted;
    put('on', on, (v) => { root.classList.toggle('is-on', v); hudEl.classList.toggle('is-mounted', v); });
    put('carry', !!s.carrying && !on, (v) => carry.classList.toggle('is-on', v));
    if (!on) return;
    put('rounds', s.rounds | 0, (v) => { if (els.rounds) els.rounds.textContent = v; root.classList.toggle('is-empty', v === 0); });
    put('size', s.beltSize | 0, (v) => { if (els.size) els.size.textContent = `/ ${v}`; });
    put('spare', s.spare | 0, (v) => { if (els.spare) els.spare.textContent = v; });
    put('belt', Math.round((s.beltSize ? s.rounds / s.beltSize : 0) * 300) / 300, (v) => { if (els.belt) els.belt.style.transform = `scaleX(${v})`; });
    put('heat', Math.round((s.heat ?? 0) * 200) / 200, (v) => { if (els.heat) els.heat.style.transform = `scaleX(${v})`; });
    put('locked', !!s.locked, (v) => { root.classList.toggle('is-locked', v); if (els.heatTag) els.heatTag.textContent = v ? 'OVERHEAT' : ''; });
    const loading = Number.isFinite(s.loading) ? s.loading : null;
    put('loading', loading === null ? -1 : Math.round(loading * 100) / 100, (v) => { root.classList.toggle('is-loading', v >= 0); if (els.load && v >= 0) els.load.style.transform = `scaleX(${v})`; });
    const state = s.locked ? 'cooling' : loading !== null ? 'loading belt' : s.rounds === 0 ? 'belt empty' : '';
    put('state', state, (v) => { if (els.state) els.state.textContent = v; });
    put('hint', s.hint ?? '<b>LMB</b> fire · <b>E</b> dismount', (v) => { if (els.hint) els.hint.innerHTML = v; });
  }
  return {
    set,
    get state() { return { ...last }; },
    dispose() { root.remove(); carry.remove(); hudEl.classList.remove('is-mounted'); },
  };
}

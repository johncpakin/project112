// Weapon panel (bottom-right): numbered slot strip (owned weapons; the active one expanded with its name),
// silhouette, name + calibre / fire-mode sub-label, fire-mode badge, magazine pips (two thin rows for big
// mags, fat shells for the shotgun), clip / reserve, low / empty / reload states and a reload bar that
// also runs per shell. Reads ctx.weapons each frame and only touches the DOM on change.
//
//   createWeaponHud(ctx) -> { update(dt), dispose() }
export const ICONS = {
  // side-on silhouettes, muzzle to the left, viewBox 0 0 120 64
  pistol: '<path d="M6 12h84l7 5v13H78c-2 0-3 1-2 3l8 27H61l-8-25H42c0 7-4 10-11 10h-9v-4h8c3 0 5-2 5-6H24l-14-4-4-4z"/><path d="M12 16h70v3H12z" opacity=".35"/>',
  arc: '<path d="M4 16h70l8-6h14l6 8v14H82c-2 0-3 1-2 3l8 25H62l-7-22H40c-1 8-5 11-12 11h-8v-4h7c3 0 5-2 6-7H20L6 34l-2-6z"/><path d="M60 4h14v6H60z"/><path class="glow" d="M12 22h54v3H12z"/>',
  fn502: '<path d="M2 17h8v-2h4v-3h6v-3h3v3h64v-3h4v3h6l5 5v12H82c-2 0-3 1-2 3l8 25H63l-7-22H44c-1 7-4 10-11 10h-8v-4h7c3 0 5-2 5-6H24l-10-3H10v-4H2z"/><path d="M16 15h72v3H16z" opacity=".35"/>',
  smg: '<path d="M2 21h12v-2h22v-3h4v-4h54v4l6 3v11H84l-3 3h-4l-3 14 4 1v15H64V48l3-1 2-12H54c-1 5-4 8-9 8h-3v-3h2c3 0 5-2 5-5H40v-3H14v-2H2z"/><path d="M44 9h46v3H44z" opacity=".55"/><path d="M18 20h22v3H18z" opacity=".35"/>',
  ak: '<path d="M1 20h9v-3h2v3h7v-5h2v5h8v-2h29v-1h34l2 2h21l3 3v12l-3 2-20-7h-3l2 11h-8l-3-12h-3c0 10-2 19-6 27l-10-3c4-7 6-15 6-24H57v-2H29v-3H1z"/><path d="M58 12h22v5H58z"/>',
  shotgun: '<path d="M1 17h3v-2h2v2h52v-2h4v-3h20l2 2v1h4l3 3h25l2 3v14l-3 3-23-7h-3l2 12h-8l-3-13h-6l-2 2H60l-2-3H8v-4h50v-1H1z"/><path d="M74 8h6v4h-6z"/>',
  sniper: '<path d="M2 14h12v4h36v-1h8l2 3h28l2-2h28l2 3v14l-3 3-22-7h-6l-1 4h-6l-1-4h-4v4h-8l-1-4H50v-3H14v4H2z"/><path d="M52 6h4v-2h30v2h4v7h-4v2H70v3h-6v-3h-8v-2h-4z"/><path d="M84 24h3v8h3v3h-6z"/>',
};
const SUB = { pistol: '9MM · SEMI-AUTO', arc: 'ARC CELL · HEAVY' };
const MODE = { semi: 'SEMI', auto: 'AUTO', bolt: 'BOLT' };

const h = (tag, cls, parent, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html) e.innerHTML = html; parent?.appendChild(e); return e; };

export function createWeaponHud(ctx) {
  const W = ctx.weapons;
  if (!W || !ctx.hud) return { update() {} };
  ctx.hud.classList.add('has-weapon-panel'); // hides the old plain ammo counter (style.css)

  const root = h('div', 'wpn', ctx.hud);
  const slots = h('div', 'wpn__slots', root);
  const main = h('div', 'wpn__main', root);
  const iconWrap = h('div', 'wpn__icon', main);
  const info = h('div', 'wpn__info', main);
  const name = h('div', 'wpn__name', info);
  const sub = h('div', 'wpn__sub', info);
  const count = h('div', 'wpn__count', main);
  const clip = h('span', 'wpn__clip', count);
  const mag = h('span', 'wpn__mag', count);
  const pips = h('div', 'wpn__pips', root);
  const foot = h('div', 'wpn__foot', root);
  const state = h('span', 'wpn__state', foot);
  const mode = h('span', 'wpn__mode', foot);  // fire-mode badge (SEMI / AUTO / BOLT)
  const reserve = h('span', 'wpn__reserve', foot);
  const bar = h('div', 'wpn__reload', root); const barFill = h('i', '', bar);

  const slotEls = new Map();
  function buildSlots() {
    slots.textContent = '';
    slotEls.clear();
    const all = W.all ?? W.list;
    slots.classList.toggle('is-dense', all.length > 8);
    for (const w of all) {
      if (w.owned === false) continue;
      const key = (w.def.key || '').replace('Digit', '').replace('Minus', '−').replace('Equal', '=');
      const s = h('div', 'wpn__slot', slots, `<b>${key}</b><span>${w.name}</span>`);
      slotEls.set(w.id, s);
    }
    last.id = null; // re-mark the active slot
  }

  let last = {}, pipEls = [], reloadT = 0, reloadDur = 0;
  buildSlots();
  const unsub = [];
  unsub.push(W.on?.('reload', (e) => {
    if (e.phase === 'start' || e.phase === 'next') { reloadT = 0; reloadDur = e.duration || 1.5; root.classList.add('is-reloading'); }
    else if (e.phase === 'shell') { /* pips update from the clip count */ }
    else { reloadDur = 0; root.classList.remove('is-reloading'); }
  }));
  // shot kick (was: remove class + offsetWidth + add class = a forced synchronous layout on every shot)
  const KICK = [{ transform: 'translateY(2px)' }, { transform: 'none' }];
  const KICK_OPT = { duration: 120, easing: 'ease-out' };
  let kickAnim = null;
  unsub.push(W.on?.('fire', () => {
    if (!root.animate) return;
    if (kickAnim) { kickAnim.cancel(); kickAnim.play(); } else kickAnim = root.animate(KICK, KICK_OPT);
  }));
  unsub.push(W.on?.('switch', () => { reloadDur = 0; root.classList.remove('is-reloading'); }));
  unsub.push(W.on?.('unlock', () => buildSlots()));
  unsub.push(W.on?.('inventoryReset', buildSlots));
  unsub.push(W.on?.('variant', buildSlots));

  function buildPips(n, kind) {
    pips.textContent = ''; pipEls = [];
    for (let i = 0; i < n; i++) pipEls.push(h('i', '', pips));
    const rows = kind === 'shell' ? 1 : n > 20 ? 2 : 1;
    pips.style.setProperty('--n', Math.ceil(n / rows));
    pips.classList.toggle('is-shell', kind === 'shell');
    pips.classList.toggle('is-rows', rows > 1);
  }

  function update(dt) {
    const c = W.current; if (!c) return;
    const d = c.def;
    const size = d.magSize ?? 0;
    if (c.id !== last.id) {
      name.textContent = c.name;
      sub.textContent = d.hud?.sub ?? SUB[c.id] ?? '';
      const m = d.fireMode ?? (d.semiAuto === false ? 'auto' : 'semi');
      mode.textContent = MODE[m] ?? '';
      mode.dataset.mode = m;
      iconWrap.innerHTML = `<svg viewBox="0 0 120 64">${ICONS[d.hud?.icon ?? c.id] ?? ICONS.pistol}</svg>`;
      root.dataset.weapon = c.id;
      if (d.hud?.accent) root.style.setProperty('--base-accent', d.hud.accent); else root.style.removeProperty('--base-accent');
      mag.textContent = `/ ${size}`;
      buildPips(size, d.hud?.pips);
      for (const [id, el] of slotEls) el.classList.toggle('is-active', id === c.id);
      last.clip = last.reserve = -1;
    }
    if (c.clip !== last.clip) {
      clip.textContent = c.clip;
      for (let i = 0; i < pipEls.length; i++) pipEls[i].classList.toggle('on', i < c.clip);
    }
    if (c.reserve !== last.reserve) reserve.innerHTML = `RESERVE <b>${c.reserve}</b>`;
    if (c.clip !== last.clip || c.reserve !== last.reserve || c.id !== last.id) {
      const low = c.clip > 0 && c.clip <= Math.max(1, Math.ceil(size * 0.25));
      const empty = c.clip === 0;
      const dry = empty && c.reserve === 0;
      root.classList.toggle('is-low', low);
      root.classList.toggle('is-empty', empty);
      root.classList.toggle('is-dry', dry);
      state.textContent = dry ? 'NO AMMO' : empty ? 'RELOAD  [R]' : low ? 'LOW AMMO' : '';
      reserve.classList.toggle('is-out', c.reserve === 0);
    }
    if (reloadDur > 0) { reloadT += dt; barFill.style.transform = `scaleX(${Math.min(1, reloadT / reloadDur)})`; }
    last.id = c.id; last.clip = c.clip; last.reserve = c.reserve;
  }

  return { update, root, dispose() { for (const u of unsub) u?.(); root.remove(); ctx.hud.classList.remove('has-weapon-panel'); } };
}

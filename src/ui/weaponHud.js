// Both views use the actual model URL. Legacy and shared models sometimes share an ID.
export function weaponArt(def, line = false) {
  const model = def.url.replace(/^\/?models\//, '').replaceAll('/', '-').replace(/\.glb$/, '');
  return '/ui/items/' + model + (line ? '-line' : '') + '.png';
}

function h(tag, cls, parent, text = '') {
  const el = document.createElement(tag);
  el.className = cls;
  el.textContent = text;
  parent.appendChild(el);
  return el;
}

export function createWeaponHud(ctx) {
  const W = ctx.weapons;
  if (!W || !ctx.hud) return { update() {} };
  ctx.hud.classList.add('has-weapon-panel'); // hides the old plain ammo counter (style.css)

  const root = h('div', 'wpn', ctx.hud);
  const head = h('div', 'wpn__head', root);
  const name = h('div', 'wpn__name', head);
  const slots = [1, 2].map(n => h('b', 'wpn__slot', head, String(n)));
  const icon = h('img', 'wpn__icon', root);
  icon.alt = '';
  const count = h('div', 'wpn__count', root);
  const clip = h('span', 'wpn__clip', count);
  const reserve = h('span', 'wpn__reserve', count);
  const pips = h('div', 'wpn__pips', root);
  const state = h('span', 'wpn__state', root);
  const bar = h('div', 'wpn__reload', root);
  const barFill = h('i', '', bar);

  const last = {};
  let pipEls = [], reloadT = 0, reloadDur = 0;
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
      name.textContent = d.ammoType ? c.name + ' · ' + d.ammoType : c.name;
      icon.src = weaponArt(d, true);
      root.dataset.weapon = c.id;
      buildPips(size, d.hud?.pips);
      last.clip = last.reserve = -1;
    }
    const loadout = ctx.inventory?.loadout;
    const active = c.id === loadout?.primary ? 1 : c.id === loadout?.secondary ? 2 : 0;
    if (last.active !== active) {
      slots.forEach((slot, i) => slot.classList.toggle('is-active', i + 1 === active));
      last.active = active;
    }
    if (c.clip !== last.clip) {
      clip.textContent = c.clip;
      for (let i = 0; i < pipEls.length; i++) pipEls[i].classList.toggle('on', i < c.clip);
    }
    if (c.reserve !== last.reserve) reserve.textContent = c.reserve;
    if (c.clip !== last.clip || c.reserve !== last.reserve || c.id !== last.id) {
      const low = c.clip > 0 && c.clip <= Math.max(1, Math.ceil(size * 0.25));
      const empty = c.clip === 0;
      const dry = empty && c.reserve === 0;
      root.classList.toggle('is-low', low);
      root.classList.toggle('is-empty', empty);
      root.classList.toggle('is-dry', dry);
      state.textContent = dry ? 'NO AMMO' : empty || low ? '[R] RELOAD' : '';
      reserve.classList.toggle('is-out', c.reserve === 0);
    }
    if (reloadDur > 0) { reloadT += dt; barFill.style.transform = `scaleX(${Math.min(1, reloadT / reloadDur)})`; }
    last.id = c.id; last.clip = c.clip; last.reserve = c.reserve;
  }

  return { update, root, dispose() { for (const u of unsub) u?.(); root.remove(); ctx.hud.classList.remove('has-weapon-panel'); } };
}

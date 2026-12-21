import { buildTitleSVG, VERSION } from './mainMenu.js';
import { HEAL, hands, packCells, quickSlots } from '../game/fieldPack.js';
import { weaponArt } from './weaponHud.js';
import { createWaypointSet } from './waypoint.js';

const art = id => '/ui/items/' + id + '.png';
const labels = { primary: '[1] Primary', secondary: '[2] Secondary', rig: 'Gear / Rig' };
for (const [id, code] of Object.entries(quickSlots)) labels[id] = '[' + code + '] ' + id;

function tray(slot) {
  return `<button type="button" data-slot="${slot}" class="tray">
    <span>${labels[slot] ?? ''}</span><img alt="" draggable="false" hidden><b></b><small></small>
  </button>`;
}

function renderKeys(plate, keys) {
  // Hang the first recovered pair on the loop. The remaining five rest in the stamped plate.
  const sorted = [...keys].sort((a, b) => Number(b.recovered) - Number(a.recovered));
  const key = k => `<div class="key ${k.recovered ? 'recovered' : ''}" data-route="${k.route}" title="${k.label}">
    <img alt="${k.recovered ? 'Recovered' : 'Locked'}" src="${k.recovered ? art('bunker-key') : '/ui/items/key-imprint.svg'}">
    <span>Route ${k.route}<br>${k.label}</span></div>`;
  plate.innerHTML = `<div class="key-loop"><img alt="" src="${art('ring')}">${sorted.slice(0, 2).map(key).join('')}</div>
    <div class="key-bed">${sorted.slice(2).map(key).join('')}</div>`;
}

export function createInventoryHud(ctx, { pack, move, activate, close, refusal }) {
  const root = document.createElement('div');
  root.className = 'pack';
  root.hidden = true;
  root.innerHTML = `
    <div class="pack-markers"></div>
    <div class="pack-quick"><span><kbd>H</kbd> Bandage <b></b></span><span class="empty"><kbd>G</kbd> Frag 0</span><span><kbd>I</kbd> Bag</span><span><kbd>J</kbd> Map</span></div>
    <section class="pack-panel" aria-label="Inventory" hidden>
      <header>${buildTitleSVG('pack')}<h1>Inventory</h1></header>
      <div class="pack-body">
        <section><h2>Loadout</h2><div class="loadout">
          ${[...hands, 'rig'].map(tray).join('')}
          <div class="quick-slots">${Object.keys(quickSlots).map(tray).join('')}</div>
        </div></section>
        <section><h2>Field Pack <span class="pack-total"></span></h2><div class="pack-grid">${packCells.map(tray).join('')}<div class="pack-ghost" hidden></div></div></section>
        <section><h2>Keyring <span class="key-total"></span></h2><div class="key-plate"></div></section>
      </div>
      <output aria-live="polite"></output>
      <footer><button class="pack-close"><kbd>[I]</kbd> Close</button><span><kbd>[J]</kbd> Trail Map</span>
        <span><kbd>[L-Click / Drag]</kbd> Equip</span><span><kbd>[R-Click]</kbd> Use / Move</span>
        <span data-slot="drop">Drop here</span><small>${VERSION} · Build 112</small>
      </footer>
    </section>`;
  ctx.hud.appendChild(root);
  const get = s => root.querySelector(s);
  const panel = get('.pack-panel');
  const quick = get('.pack-quick b');
  const marks = createWaypointSet(get('.pack-markers'), ctx.camera, { appearRate: 12 });
  const trays = panel.querySelectorAll('.tray');
  const output = get('output');
  const grid = get('.pack-grid'), ghost = get('.pack-ghost');
  const COLUMNS = 3, ROWS = packCells.length / COLUMNS;
  // Pin a tray or the drag preview over one or more cells.
  function place(el, cells) {
    const first = +cells[0], last = +cells.at(-1);
    const area = [Math.floor(first / COLUMNS) + 1, first % COLUMNS + 1, Math.floor(last / COLUMNS) + 2, last % COLUMNS + 2].join(' / ');
    if (el.style.gridArea !== area) el.style.gridArea = area;
  }
  // A gun covers several cells, so read the exact one from the pointer position.
  function cellAt(e) {
    const r = grid.getBoundingClientRect();
    const x = Math.floor((e.clientX - r.left) / r.width * COLUMNS), y = Math.floor((e.clientY - r.top) / r.height * ROWS);
    return x < 0 || y < 0 || x >= COLUMNS || y >= ROWS ? null : String(y * COLUMNS + x);
  }
  let lastCount = -1, signature = '', timer, dragging, target, grab = 0, hover = null;
  function notify(text) {
    output.textContent = text;
    clearTimeout(timer);
    timer = setTimeout(() => { output.textContent = ''; }, 2400);
  }
  function render() {
    const { slots, keys } = pack;
    const list = ctx.weapons.list;
    const current = ctx.weapons.current.id;
    const next = JSON.stringify([slots, packCells.filter(pack.isUpright), keys, current, ctx.player.flashlight.on, list.map(w => [w.clip, w.reserve])]);
    if (next === signature) return;
    signature = next;
    const covered = new Set(packCells.flatMap(s => pack.cellsOf(s).slice(1)));
    for (const button of trays) {
      const slot = button.dataset.slot, item = slots[slot];
      const w = item?.kind === 'weapon' && list.find(w => w.id === item.id);
      const label = w?.name ?? item?.name;
      const size = item ? pack.sizeOf(item) : 1;
      const wide = packCells.includes(slot) && size > 1;
      if (packCells.includes(slot)) {
        button.hidden = covered.has(slot);
        place(button, item ? pack.cellsOf(slot) : [slot]);
        button.classList.toggle('wide', wide);
        button.classList.toggle('long', size > 2);
        button.classList.toggle('upright', pack.isUpright(slot));
      }
      const [caption, img, amount, name] = button.children;
      const src = w ? weaponArt(w.def) : item ? art(item.id) : quickSlots[slot] ? art(slot) : null;
      if (src && img.getAttribute('src') !== src) img.src = src;
      img.hidden = !src;
      button.draggable = !!item;
      button.title = label ? label + (item.kind === 'bandage' ? ' · +' + HEAL + ' HP' : '') + (size > 1 ? ' · ' + size + ' slots' : '') : 'Empty';
      button.setAttribute('aria-label', (labels[slot] ?? 'Pack ' + (+slot + 1)) + ' · ' + button.title);
      button.classList.toggle('vacant', !item);
      button.classList.toggle('selected', current === item?.id);
      name.textContent = wide || (caption.textContent && !quickSlots[slot]) ? label ?? '' : '';
      amount.textContent = w ? w.clip + '/' + w.reserve : item?.count ? '×' + item.count
        : item?.kind === 'flashlight' && ctx.player.flashlight.on ? 'On' : '';
    }
    get('.pack-total').textContent = '[ ' + pack.used + ' / ' + packCells.length + ' ]';
    get('.key-total').textContent = '[ ' + keys.filter(k => k.recovered).length + ' / 7 ]';
    renderKeys(get('.key-plate'), keys);
  }

  // Show where the held item would land, or why it can't.
  function preview(to, el) {
    if (to === hover) return;
    hover = to;
    target?.classList.remove('target', 'invalid');
    target = null;
    ghost.hidden = true;
    output.textContent = '';
    clearTimeout(timer);
    if (to === null) return;
    const from = dragging.dataset.slot;
    const result = to === 'drop' || (to === from && !packCells.includes(to)) ? { ok: true } : pack.check(from, to, grab);
    if (packCells.includes(to)) {
      place(ghost, result.cells.length ? result.cells : [to]);
      ghost.classList.toggle('invalid', !result.ok);
      ghost.hidden = false;
    } else {
      target = el;
      target.classList.add('target');
      target.classList.toggle('invalid', !result.ok);
    }
    if (!result.ok) output.textContent = refusal(result);
  }
  function slotAt(e) {
    const el = e.target.closest('[data-slot]');
    return e.target.closest('.pack-grid') ? [cellAt(e)] : [el?.dataset.slot ?? null, el];
  }
  function endDrag() {
    preview(null);
    dragging?.classList.remove('dragging');
    dragging = null;
  }
  panel.addEventListener('dragstart', e => {
    dragging = e.target.closest('.tray');
    if (!dragging) return e.preventDefault();
    const cells = pack.cellsOf(dragging.dataset.slot);
    grab = Math.max(0, cells.indexOf(cellAt(e)));
    e.dataTransfer.setData('text/plain', dragging.dataset.slot);
    e.dataTransfer.effectAllowed = 'move';
    requestAnimationFrame(() => dragging?.classList.add('dragging'));
  });
  panel.addEventListener('dragover', e => {
    if (!dragging) return;
    e.preventDefault();
    preview(...slotAt(e));
  });
  panel.addEventListener('drop', e => {
    e.preventDefault();
    const from = dragging?.dataset.slot, [to] = slotAt(e);
    endDrag(); // clears the preview text, so a refusal from the move stays up
    if (from && to !== null) move(from, to, grab);
    render();
  });
  panel.addEventListener('dragend', endDrag);
  for (const event of ['click', 'contextmenu']) panel.addEventListener(event, e => {
    e.preventDefault();
    const button = e.target.closest('.tray');
    if (button) {
      activate(button.dataset.slot, event === 'contextmenu');
      render();
    }
  });
  get('.pack-close').addEventListener('click', close);
  function update(dt, markers, playing, open, bandages) {
    if (root.hidden === playing) root.hidden = !playing;
    if (!playing) return;
    marks.set(markers);
    marks.update(dt);
    if (panel.hidden === open) panel.hidden = !open;
    if (bandages !== lastCount) {
      quick.textContent = bandages;
      lastCount = bandages;
    }
    if (open && !dragging) render();
  }
  function reset() {
    endDrag();
    clearTimeout(timer);
    output.textContent = '';
    panel.hidden = true;
    marks.clear();
  }
  return { update, reset, notify, dispose() { reset(); root.remove(); } };
}

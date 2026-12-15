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

export function createInventoryHud(ctx, { pack, move, activate, close }) {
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
        <section><h2>Field Pack <span class="pack-total"></span></h2><div class="pack-grid">${packCells.map(tray).join('')}</div></section>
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
  let lastCount = -1, signature = '', timer, dragging, target;
  function notify(text) {
    output.textContent = text;
    clearTimeout(timer);
    timer = setTimeout(() => { output.textContent = ''; }, 2400);
  }
  function render() {
    const { slots, keys } = pack;
    const list = ctx.weapons.list;
    const current = ctx.weapons.current.id;
    const next = JSON.stringify([slots, keys, current, ctx.player.flashlight.on, list.map(w => [w.clip, w.reserve])]);
    if (next === signature) return;
    signature = next;
    for (const button of trays) {
      const slot = button.dataset.slot, item = slots[slot];
      const w = item?.kind === 'weapon' && list.find(w => w.id === item.id);
      const label = w?.name ?? item?.name;
      const [caption, img, amount, name] = button.children;
      const src = w ? weaponArt(w.def) : item ? art(item.id) : quickSlots[slot] ? art(slot) : null;
      if (src && img.getAttribute('src') !== src) img.src = src;
      img.hidden = !src;
      button.draggable = !!item;
      button.title = label ? label + (item.kind === 'bandage' ? ' · +' + HEAL + ' HP' : '') : 'Empty';
      button.setAttribute('aria-label', (labels[slot] ?? 'Pack ' + (+slot + 1)) + ' · ' + button.title);
      button.classList.toggle('vacant', !item);
      button.classList.toggle('selected', current === item?.id);
      name.textContent = caption.textContent && !quickSlots[slot] ? label ?? '' : '';
      amount.textContent = w ? w.clip + '/' + w.reserve : item?.count ? '×' + item.count
        : item?.kind === 'flashlight' && ctx.player.flashlight.on ? 'On' : '';
    }
    get('.pack-total').textContent = '[ ' + packCells.filter(s => slots[s]).length + ' / 12 ]';
    get('.key-total').textContent = '[ ' + keys.filter(k => k.recovered).length + ' / 7 ]';
    renderKeys(get('.key-plate'), keys);
  }

  function highlight(el) {
    if (el === target) return;
    target?.classList.remove('target');
    target = el;
    target?.classList.add('target');
  }
  function endDrag() {
    dragging?.classList.remove('dragging');
    dragging = null;
    highlight(null);
  }
  panel.addEventListener('dragstart', e => {
    dragging = e.target.closest('.tray');
    if (!dragging) return e.preventDefault();
    e.dataTransfer.setData('text/plain', dragging.dataset.slot);
    e.dataTransfer.effectAllowed = 'move';
    requestAnimationFrame(() => dragging?.classList.add('dragging'));
  });
  panel.addEventListener('dragover', e => {
    if (!dragging) return;
    e.preventDefault();
    highlight(e.target.closest('[data-slot]'));
  });
  panel.addEventListener('drop', e => {
    e.preventDefault();
    const to = e.target.closest('[data-slot]');
    if (dragging && to) move(dragging.dataset.slot, to.dataset.slot);
    endDrag();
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

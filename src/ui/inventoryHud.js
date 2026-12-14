import { ICONS } from './weaponHud.js';
import { createWaypointSet } from './waypoint.js';

export function createInventoryHud(ctx, { capacity, heal }) {
  const root = document.createElement('div');
  root.className = 'pack';
  root.hidden = true;
  root.innerHTML = `
    <div class="pack-markers"></div>
    <div class="pack-quick"><kbd>I</kbd> Inventory <kbd>H</kbd> Bandage <b></b>${ctx.world.network?.spider ? '<kbd>J</kbd> Map' : ''}</div>
    <section class="pack-panel" aria-label="Inventory" hidden>
      <header><span>Inventory</span><small>Personal kit</small></header>
      <div class="pack-medical"><kbd>H</kbd><span>Bandages <small>+ ${heal} HP</small></span><strong></strong></div>
      <div class="pack-sub"><span>Equipment</span><span>Loaded / Reserve</span></div>
      <div class="pack-list"></div>
      <footer><kbd>E</kbd> Collect supplies along trails and at camps.<br>Use number keys to equip. Press <kbd>I</kbd> to close.</footer>
    </section>`;
  ctx.hud.appendChild(root);
  const panel = root.querySelector('.pack-panel');
  const count = root.querySelector('.pack-medical strong');
  const quick = root.querySelector('.pack-quick b');
  const list = root.querySelector('.pack-list');
  const marks = createWaypointSet(root.querySelector('.pack-markers'), ctx.camera, { appearRate: 12 });
  let lastCount = -1, signature = '';
  function update(dt, markers, playing, open, bandages) {
    if (root.hidden === playing) root.hidden = !playing;
    if (!playing) return;
    marks.set(markers);
    marks.update(dt);
    if (panel.hidden === open) panel.hidden = !open;
    if (bandages !== lastCount) {
      quick.textContent = '×' + bandages;
      count.textContent = bandages + ' / ' + capacity;
      lastCount = bandages;
    }
    if (!open) return;
    const current = ctx.weapons.current.id;
    const gear = ctx.weapons.list;
    const next = current + gear.map(w => w.id + ':' + w.clip + '/' + w.reserve).join(',');
    if (next === signature) return;
    signature = next;
    list.innerHTML = gear.map(w => `
      <div class="pack-row${w.id === current ? ' equipped' : ''}">
        <kbd>${w.def.key.replace('Digit', '')}</kbd>
        <svg viewBox="0 0 120 64">${ICONS[w.def.hud?.icon ?? w.id] ?? ICONS.pistol}</svg>
        <span>${w.name}</span>
        <strong>${w.clip} / ${w.reserve}</strong>
      </div>`).join('');
  }
  return {
    update,
    reset() { marks.clear(); panel.hidden = true; },
    dispose() { marks.clear(); root.remove(); },
  };
}

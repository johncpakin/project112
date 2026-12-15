import { routes } from '../world/routes.js';

export const CAPACITY = 5, HEAL = 35;
export const quickSlots = { bandage: 'H', grenade: 'G', flashlight: 'F', flare: 'Q' };
export const packCells = Array.from({ length: 12 }, (_, i) => String(i));
export const hands = ['primary', 'secondary'];
const sidearm = w => ['pistol', 'arc', 'fn502'].includes(w.def.family ?? w.id);
const accepts = (slot, item) => !item || packCells.includes(slot) ||
  (hands.includes(slot) ? item.kind === 'weapon' : slot === item.kind);

// Slots hold references to owned guns by ID. The weapons system remains the only
// source of clip and reserve counts, even when a gun is stowed or changes model.
export function createFieldPack() {
  const slots = {};
  const keys = routes.map(({ letter, id, name }) => ({
    route: letter, campId: id, label: name.replace('Blackwood ', '').replace('Fire ', ''), recovered: false,
  }));
  const free = () => packCells.find(s => !slots[s]);
  const find = id => Object.keys(slots).find(s => slots[s]?.id === id);
  const loadout = {
    get primary() { return slots.primary?.id; },
    get secondary() { return slots.secondary?.id; },
    get rig() { return slots.rig; },
    get quickSlots() { return Object.fromEntries(Object.keys(quickSlots).map(s => [s, slots[s]])); },
  };

  function swap(a, b) {
    const item = slots[a], other = slots[b];
    if (!item || !Object.hasOwn(slots, b) || a === b || !accepts(b, item) || !accepts(a, other)) return false;
    // Never leave the player holding a gun which isn't in either hand slot.
    if (hands.includes(a) && !other && !hands.includes(b) && !slots[hands.find(s => s !== a)]) return false;
    slots[b] = item;
    slots[a] = other;
    return true;
  }

  function equip(w) {
    const from = find(w.id);
    if (hands.includes(from)) return from;
    const to = sidearm(w) ? 'secondary' : 'primary';
    if (from) swap(from, to);
    else {
      if (slots[to]) {
        const cell = free();
        if (!cell) return null;
        slots[cell] = slots[to];
      }
      slots[to] = { kind: 'weapon', id: w.id };
    }
    return to;
  }

  function reset(owned, current) {
    for (const s of [...hands, 'rig', ...Object.keys(quickSlots), ...packCells]) slots[s] = null;
    slots.rig = { kind: 'rig', id: 'chest-rig', name: 'Ranger Chest Rig' };
    slots.flashlight = { kind: 'flashlight', id: 'flashlight', name: 'Flashlight' };
    for (const key of keys) key.recovered = false;
    equip(current);
    for (const w of owned) {
      if (w.id === current.id) continue;
      if (!slots[sidearm(w) ? 'secondary' : 'primary']) equip(w);
      else slots[free()] = { kind: 'weapon', id: w.id };
    }
  }

  function recover(id) {
    const k = keys.find(k => k.campId === id);
    if (!k || k.recovered) return null;
    k.recovered = true;
    return k;
  }

  return { slots, keys, loadout, free, find, swap, equip, reset, recover };
}

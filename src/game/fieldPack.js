import { routes } from '../world/routes.js';

export const CAPACITY = 5, HEAL = 35;
export const quickSlots = { bandage: 'H', grenade: 'G', flashlight: 'F', flare: 'Q' };
export const packCells = Array.from({ length: 12 }, (_, i) => String(i));
export const hands = ['primary', 'secondary'];
const sidearm = w => ['pistol', 'arc', 'fn502'].includes(w.def.family ?? w.id);
const COLUMNS = 3;
// Pack cells by weapon ID. Rifles, shotguns and snipers fill a whole row.
const WEAPON_CELLS = { pistol: 1, ember: 1, arc: 1, fn502: 1, uzi: 2, mp5: 2, p90: 2, smg: 2 };
const itemSize = item => item?.kind === 'weapon' ? WEAPON_CELLS[item.id] ?? COLUMNS : 1;
const accepts = (slot, item) => !item || packCells.includes(slot) ||
  (hands.includes(slot) ? item.kind === 'weapon' : slot === item.kind);

// Cells covered by an item anchored at its top-left cell, or null off the grid.
// Two-cell guns can stand upright, which lets any mix fit when the total does.
function footprint(size, at, tall = false) {
  const step = tall ? COLUMNS : 1;
  if (at < 0 || (tall ? at + step * (size - 1) >= packCells.length : at % COLUMNS + size > COLUMNS)) return null;
  return Array.from({ length: size }, (_, i) => at + i * step);
}

// Fill open cells from the top left, longest items first. Returns [{ item, at, tall }] or null.
function fill(open, items, sizeOf, upright) {
  const queues = { 1: [], 2: [], 3: [] };
  let need = 0;
  for (const item of items) { queues[sizeOf(item)].push(item); need += sizeOf(item); }
  if (open.size < need) return null;
  const taken = new Set(), placed = [];
  let skips = open.size - need + queues[1].length;
  function visit(at) {
    if (!queues[2].length && !queues[3].length) return true;
    if (at >= packCells.length) return false;
    if (!open.has(at) || taken.has(at)) return visit(at + 1);
    for (const [size, tall] of [[3, false], [2, false], ...(upright ? [[2, true]] : [])]) {
      const cells = queues[size].length && footprint(size, at, tall);
      if (!cells || cells.some(c => !open.has(c) || taken.has(c))) continue;
      placed.push({ item: queues[size].shift(), at, tall });
      for (const c of cells) taken.add(c);
      if (visit(at + 1)) return true;
      queues[size].unshift(placed.pop().item);
      for (const c of cells) taken.delete(c);
    }
    if (!skips) return false;
    skips--;
    if (visit(at + 1)) return true;
    skips++;
    return false;
  }
  if (!visit(0)) return null;
  const rest = [...open].filter(c => !taken.has(c)).sort((a, b) => a - b);
  for (const item of queues[1]) placed.push({ item, at: rest.shift(), tall: false });
  return placed;
}

// Slots hold references to owned guns by ID. The weapons system remains the only
// source of clip and reserve counts, even when a gun is stowed or changes model.
// A stowed item lives in its top-left cell. `upright` marks a gun standing on end.
// The debug arsenal carries more guns than the pack could hold, so it uses one cell each.
export function createFieldPack({ sized = true } = {}) {
  const slots = {};
  let upright = new Set();
  const sizeOf = sized ? itemSize : () => 1;
  const keys = routes.map(({ letter, id, name }) => ({
    route: letter, campId: id, label: name.replace('Blackwood ', '').replace('Fire ', ''), recovered: false,
  }));
  const find = id => Object.keys(slots).find(s => slots[s]?.id === id);
  const cellsOf = slot => slots[slot] && packCells.includes(slot)
    ? footprint(sizeOf(slots[slot]), +slot, upright.has(slot)).map(String) : [];
  const ownerAt = cell => packCells.find(s => cellsOf(s).includes(cell));
  const used = () => packCells.reduce((n, s) => n + (slots[s] ? sizeOf(slots[s]) : 0), 0);
  const loadout = {
    get primary() { return slots.primary?.id; },
    get secondary() { return slots.secondary?.id; },
    get rig() { return slots.rig; },
    get quickSlots() { return Object.fromEntries(Object.keys(quickSlots).map(s => [s, slots[s]])); },
  };

  // Work out a new grid without touching the current one. Try the vacated cells, then
  // open cells, and only repack everything when loose gaps would block the item.
  function plan({ out = [], add = [], pin = null }) {
    const stay = packCells.filter(s => slots[s] && !out.includes(s))
      .map(s => ({ item: slots[s], at: +s, tall: upright.has(s), cells: cellsOf(s).map(Number) }));
    const pins = pin ? [pin] : [];
    const kept = stay.filter(p => !pin?.cells.some(c => p.cells.includes(c)));
    const loose = [...stay.filter(p => !kept.includes(p)).map(p => p.item), ...add];
    const fixed = [...kept, ...pins];
    const without = list => new Set(packCells.map(Number).filter(c => !list.some(p => p.cells.includes(c))));
    const open = without(fixed);
    const vacated = new Set(out.flatMap(cellsOf).map(Number).filter(c => open.has(c)));
    const attempt = (area, items, base, tall) => {
      const placed = fill(area, items, sizeOf, tall);
      return placed && [...base, ...placed];
    };
    const everything = [...stay.map(p => p.item), ...add];
    return attempt(vacated, loose, fixed, out.some(s => upright.has(s))) ?? attempt(open, loose, fixed, false) ??
      attempt(without(pins), everything, pins, false) ??
      attempt(open, loose, fixed, true) ?? attempt(without(pins), everything, pins, true);
  }

  function commit(layout) {
    for (const s of packCells) slots[s] = null;
    upright = new Set();
    for (const { item, at, tall } of layout) {
      slots[at] = item;
      if (tall) upright.add(String(at));
    }
  }

  const fits = item => !!plan({ add: [item] });
  function add(item) {
    const layout = plan({ add: [item] });
    if (layout) commit(layout);
    return !!layout;
  }

  // Ways to lay an item over the pointed cell. `grab` is the part of the gun being held.
  function pinsAt(item, cell, grab) {
    const size = sizeOf(item), options = [];
    for (const tall of size === 2 ? [false, true] : [false]) {
      for (const offset of [grab, ...Array(size).keys()]) {
        const at = cell - offset * (tall ? COLUMNS : 1);
        const cells = offset < size && footprint(size, at, tall);
        if (cells && cells.includes(cell)) options.push({ item, at, tall, cells });
      }
    }
    return options;
  }

  // Describe a move without making it, for the drag preview. `to` can be 'pack' for any space.
  // A refusal gives a reason: 'type', 'last', or 'room' with the cells needed and available.
  function check(from, to, grab = 0) {
    const item = slots[from];
    const no = reason => ({ ok: false, reason, cells: [] });
    if (!item || from === to && !packCells.includes(to) || (to !== 'pack' && !Object.hasOwn(slots, to))) return no('type');
    const stowed = packCells.includes(from);
    const room = (item, out) => ({ ...no('room'), item, need: sizeOf(item),
      free: packCells.length - used() + out.reduce((n, s) => n + sizeOf(slots[s]), 0) });

    if (to !== 'pack' && !packCells.includes(to)) {
      const other = slots[to];
      if (!accepts(to, item)) return no('type');
      if (!stowed) return accepts(from, other) ? { ok: true, cells: [], set: { [from]: other, [to]: item } } : no('type');
      const layout = plan({ out: [from], add: other ? [other] : [] });
      return layout ? { ok: true, cells: [], layout, set: { [to]: item } } : room(other, [from]);
    }

    const target = to === 'pack' ? null : ownerAt(to);
    // Dropping a held item onto a compatible stowed one trades places with it.
    const trade = !stowed && target && accepts(from, slots[target]) ? target : null;
    // Never leave the player holding a gun which isn't in either hand slot.
    if (hands.includes(from) && !trade && !slots[hands.find(s => s !== from)]) return no('last');
    const out = stowed ? [from] : trade ? [trade] : [];
    const set = stowed ? {} : { [from]: trade ? slots[trade] : null };
    const pins = to === 'pack' ? [] : pinsAt(item, +to, grab);
    const others = new Set(packCells.filter(s => slots[s] && !out.includes(s)).flatMap(cellsOf).map(Number));
    const clear = pins.filter(p => !p.cells.some(c => others.has(c)));
    for (const pin of [...clear, ...pins]) {
      const layout = plan({ out, pin });
      if (layout) return { ok: true, cells: pin.cells.map(String), layout, set };
    }
    const layout = plan({ out, add: [item] });
    if (!layout) return { ...room(item, out), cells: (pins[0]?.cells ?? []).map(String) };
    const { at, tall } = layout.find(p => p.item === item);
    return { ok: true, cells: footprint(sizeOf(item), at, tall).map(String), layout, set };
  }

  function swap(from, to, grab) {
    const move = check(from, to, grab);
    if (!move.ok) return false;
    if (move.layout) commit(move.layout);
    Object.assign(slots, move.set);
    return true;
  }

  // Pick a hand for a gun, preferring its usual one. When the displaced gun has no
  // room, fall back to the other hand, which may be empty or hold something smaller.
  function checkEquip(w) {
    const from = find(w.id);
    if (hands.includes(from)) return { ok: true, to: from };
    const item = from ? slots[from] : { kind: 'weapon', id: w.id };
    const out = from ? [from] : [];
    const first = sidearm(w) ? 'secondary' : 'primary';
    for (const to of [first, hands.find(s => s !== first)]) {
      const layout = plan({ out, add: slots[to] ? [slots[to]] : [] });
      if (layout) return { ok: true, to, layout, set: { [to]: item } };
    }
    const other = slots[first];
    return { ok: false, reason: 'room', item: other, need: sizeOf(other),
      free: packCells.length - used() + (from ? sizeOf(item) : 0) };
  }

  function equip(w) {
    const move = checkEquip(w);
    if (!move.ok) return null;
    if (move.layout) commit(move.layout);
    Object.assign(slots, move.set);
    return move.to;
  }

  function reset(owned, current) {
    for (const s of [...hands, 'rig', ...Object.keys(quickSlots), ...packCells]) slots[s] = null;
    upright.clear();
    slots.rig = { kind: 'rig', id: 'chest-rig', name: 'Ranger Chest Rig' };
    slots.flashlight = { kind: 'flashlight', id: 'flashlight', name: 'Flashlight' };
    for (const key of keys) key.recovered = false;
    equip(current);
    for (const w of owned) {
      if (w.id === current.id) continue;
      if (!slots[sidearm(w) ? 'secondary' : 'primary']) equip(w);
      else add({ kind: 'weapon', id: w.id });
    }
  }

  function recover(id) {
    const k = keys.find(k => k.campId === id);
    if (!k || k.recovered) return null;
    k.recovered = true;
    return k;
  }

  return {
    slots, keys, loadout, find, fits, add, check, swap, checkEquip, equip, reset, recover, cellsOf, sizeOf,
    isUpright: slot => upright.has(slot),
    get used() { return used(); },
    get free() { return packCells.length - used(); },
  };
}

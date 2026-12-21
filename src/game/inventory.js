// A pack belongs to one player, including in co-op. Case locations are deterministic,
// but looting one never removes a teammate's copy. Only a new run restores the cases.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createInventoryHud } from '../ui/inventoryHud.js';
import { routeGear } from './routeGear.js';
import { CAPACITY, HEAL, createFieldPack, hands, packCells } from './fieldPack.js';

const COLORS = { gear: '#fbc681', bandage: '#8ff3ce', ammo: '#b8e67b' };

// Shared two-draw cases, with corner guards and a luminous lid marking.
function buildCase(kind) {
  const shell = [], lights = [];
  const box = (list, w, h, d, x, y, z) => list.push(new THREE.BoxGeometry(w, h, d).translate(x, y, z));
  const w = kind === 'gear' ? 1.1 : 0.54;
  box(shell, w, 0.26, 0.43, 0, 0.12, 0);
  box(shell, w + 0.018, 0.06, 0.45, 0, 0.29, 0);
  for (const side of [-1, 1]) {
    box(shell, 0.065, 0.34, 0.46, side * (w / 2 - 0.07), 0.16, 0);
    box(lights, w * 0.55, 0.022, 0.018, 0, 0.241, side * 0.218);
  }
  if (kind === 'bandage') {
    box(lights, 0.24, 0.01, 0.075, 0, 0.32, 0);
    box(lights, 0.075, 0.01, 0.24, 0, 0.321, 0);
  } else {
    for (const side of [-1, 0, 1]) box(lights, 0.04, 0.01, 0.20, side * 0.083, 0.32, 0);
  }
  const root = new THREE.Mesh(mergeGeometries(shell), new THREE.MeshStandardMaterial({
    color: kind === 'bandage' ? 0x417162 : kind === 'ammo' ? 0x535f39 : 0x63533d,
    roughness: 0.75, metalness: 0.18,
  }));
  root.add(new THREE.Mesh(mergeGeometries(lights), new THREE.MeshBasicMaterial({ color: COLORS[kind], toneMapped: false })));
  return root;
}

export function createInventory(ctx) {
  const { player, weapons, world, scene, game } = ctx;
  const query = new URLSearchParams(globalThis.location?.search);
  const full = ['full', 'legacy', 'mixed'].includes(query.get('arsenal')) || query.has('prop') || query.has('demo');
  const pickups = [], templates = new Map();
  const pack = createFieldPack({ sized: !full });
  const { slots } = pack;
  const ui = createInventoryHud(ctx, { pack, move, activate, close, refusal });
  let open = false;
  const toast = text => open ? ui.notify(text) : ctx.hud_api?.toast(text);
  const bandages = () => slots[pack.find('bandage')]?.count ?? 0;
  const slotsText = n => n + (n === 1 ? ' slot' : ' slots');
  const itemName = item => weapons.all.find(w => w.id === item.id)?.name ?? item.name;
  function refusal({ reason, item, need, free }) {
    if (reason === 'last') return 'Keep one weapon in hand';
    if (reason !== 'room') return 'Does not fit that slot';
    return 'No room · ' + itemName(item) + ' needs ' + slotsText(need) + ', ' + free + ' free';
  }
  const closeEnough = (a, b, distance) => (a.x - b.x) ** 2 + (a.z - b.z) ** 2 < distance ** 2;

  function recoverKey(id) {
    const key = pack.recover(id);
    if (key) toast('Bunker Key Recovered · Route ' + key.route);
  }

  const off = [
    game.on('encounterCleared', ({ id }) => recoverKey(id)),
    // The shooting range has its own rack of guns and leaves the pack alone.
    weapons.on('switch', () => { if (!ctx.range?.active) pack.equip(weapons.current); }),
    weapons.on('variant', ({ from, id }) => {
      const slot = pack.find(from);
      if (slot) slots[slot].id = id;
    }),
    weapons.on('unlock', ({ weapon, owned }) => {
      const slot = pack.find(weapon);
      if (owned === false) {
        if (slot) slots[slot] = null;
      } else if (!slot) pack.add({ kind: 'weapon', id: weapon });
    }),
  ];

  const available = item => !item.taken && (!item.stop || game.expedition?.hasVisited(item.stop));
  const ammoType = w => w.def.ammoType ?? w.def.family ?? w.id;
  function canTake(item) {
    if (!available(item)) return false;
    if (item.kind === 'bandage') return bandages() + (item.drop?.count ?? 1) <= CAPACITY;
    if (item.drop) return pack.fits(item.drop) || !!vacantFor(item.drop);
    if (item.kind === 'gear') return pack.checkEquip(item.gear).ok;
    const { reserve, def } = weapons.current;
    return reserve < def.reserveMax || pack.free > 0;
  }
  const vacantFor = item => (item.kind === 'weapon' ? hands : [item.kind]).find(s => slots[s] === null);
  function blockedLabel(item) {
    if (item.kind === 'bandage') return 'Bandages full';
    if (item.drop) return item.name + ' · Needs ' + slotsText(pack.sizeOf(item.drop)) + ', ' + pack.free + ' free';
    if (item.kind !== 'gear') return 'Field pack full';
    const { item: held, need, free } = pack.checkEquip(item.gear);
    return item.name + ' · Stowing ' + itemName(held) + ' needs ' + slotsText(need) + ', ' + free + ' free';
  }

  function take(item) {
    if (!canTake(item) || player.isDead || !player.enabled) return;
    if (item.kind === 'bandage') {
      const slot = pack.find('bandage') ?? 'bandage';
      slots[slot] ??= { kind: 'bandage', id: 'bandage', name: 'Bandage', count: 0 };
      slots[slot].count += item.drop?.count ?? 1;
      toast('Bandage recovered · H to heal');
    } else if (item.drop) {
      const { kind, id } = item.drop;
      if (kind === 'weapon') {
        if (weapons.isOwned(id)) return;
        // A full pack still leaves room in an empty hand.
        if (!pack.add({ kind, id })) slots[vacantFor(item.drop)] = { kind, id };
        weapons.unlock(id);
      } else if (vacantFor(item.drop)) slots[kind] = item.drop;
      else pack.add(item.drop);
      toast(item.name + ' recovered');
    } else if (item.kind === 'gear') {
      // Place it before unlocking, so only the gun leaving the hand needs pack space.
      if (weapons.isOwned(item.id) || !pack.equip(item.gear)) return;
      weapons.unlock(item.id, { equip: true });
      for (const other of pickups) if (other.id === item.id) other.taken = true;
      toast(item.name + ' equipped');
    } else {
      const w = weapons.current;
      const added = weapons.addAmmo(w.def.magSize);
      if (added) toast('+' + added + ' reserve · ' + w.name);
      else {
        const family = ammoType(w);
        const type = family === 'shotgun' ? 'shotgun' : ['pistol', 'arc', 'fn502'].includes(family) ? 'pistol' : 'rifle';
        pack.add({ kind: 'ammo', id: 'ammo-' + type, name: w.name + ' ammo', family, count: w.def.magSize });
        toast('Spare ammo · I to use');
      }
    }
    item.taken = true;
    item.mesh.visible = false;
    if (item.drop) {
      item.off();
      item.mesh.removeFromParent();
      pickups.splice(pickups.indexOf(item), 1);
    }
  }

  let nextPickup = 0;
  function add(what, x, z, angle, drop = null, stop = null) {
    const kind = ['ammo', 'bandage', 'gear'].includes(what) ? what : 'gear';
    const gear = kind === 'gear' && !drop && weapons.all.find(w => w.id === what);
    if (kind === 'gear' && !drop && (full || !gear)) return;
    const name = drop?.name ?? gear?.name ?? (kind === 'bandage' ? 'Bandage' : 'Ammo pack');
    if (!templates.has(kind)) templates.set(kind, buildCase(kind));
    const mesh = templates.get(kind).clone();
    mesh.name = 'Pickup · ' + name;
    mesh.position.set(x, world.getHeightAt(x, z), z);
    mesh.rotation.y = angle;
    mesh.visible = false;
    scene.add(mesh);
    const item = { kind, name, stop, drop, gear, id: gear?.id, mesh, position: mesh.position, taken: false };
    item.marker = {
      key: nextPickup++, pos: mesh.position.clone(), label: name,
      color: COLORS[kind], glyph: kind === 'gear' ? '◆' : kind === 'bandage' ? '+' : '•',
    };
    item.marker.pos.y += 0.66;
    item.off = game.interact.add({
      id: 'pickup-' + item.marker.key, position: item.position, range: 2.35,
      visible: () => available(item) && Math.abs(item.position.y - player.position.y) < 1.6,
      label: () => item.taken ? null : !canTake(item) ? blockedLabel(item)
        : drop ? 'Recover ' + name
        : gear ? 'Equip ' + name : kind === 'bandage' ? 'Take bandage' : 'Ammo · ' + weapons.current.name,
      enabled: () => canTake(item), onUse: () => take(item),
    });
    pickups.push(item);
  }

  function trailItem(trail, distance, side, what) {
    // Avoid competing with the radio prompt or a patrol spawning in the clearing.
    const stops = world.network?.spider?.routes.find(r => r.id === trail.to)?.stops ?? [];
    let p = trail.sample(distance);
    if (stops.some(stop => closeEnough(stop, p, 7))) p = trail.sample(distance - 13);
    const x = p.x - side * p.dirZ, z = p.z + side * p.dirX;
    add(what, x, z, Math.atan2(p.dirX, p.dirZ));
  }
  // The approaches carry supplies only. Each radio opens a personal case.
  for (const [s, side, item] of [
    [10, 0.95, 'bandage'], [22, -1, 'ammo'],
    [64, -1, 'bandage'], [109, -1, 'ammo'], [132, 1, 'bandage'],
  ]) trailItem(world.trail, s * Math.min(1, world.trail.length / 150), side, item);
  for (const trail of world.trails ?? []) {
    if (trail === world.trail) continue;
    trailItem(trail, trail.length * 0.34, 1, 'bandage');
    trailItem(trail, trail.length * 0.7, -1, 'ammo');
  }
  for (const { id, stops: [stop] } of world.network?.spider?.routes ?? []) {
    const trail = world.trails.find(t => t.from === 'spawn' && t.to === id);
    const p = trail.sample(trail.closest(stop.x, stop.z).s);
    add(routeGear[id].radio, stop.x - p.dirZ * 1.1, stop.z + p.dirX * 1.1,
      Math.atan2(p.dirX, p.dirZ), null, stop.id);
  }
  for (const camp of world.camps ?? []) {
    const center = camp.position;
    const supplies = camp.features?.lodge?.supplies;
    for (const what of [routeGear[camp.id].camp, 'bandage']) {
      if (supplies) {
        const p = what === 'bandage' ? supplies.bandage : supplies.weapon;
        add(what, p.x, p.z, camp.features.lodge.yaw);
        continue;
      }
      for (let i = 0; i < 96; i++) {
        const angle = i * 2.4, radius = 4 + i % 6;
        const x = center.x + Math.sin(angle) * radius, z = center.z + Math.cos(angle) * radius;
        if (ctx.zombies.isBlocked(x, z, 1.05) || ctx.ammoBoxes.boxes.some(b => closeEnough(b, { x, z }, 3)) ||
            pickups.some(item => closeEnough(item.position, { x, z }, 4.8))) continue;
        add(what, x, z, angle);
        break;
      }
    }
  }

  const permanentCount = pickups.length;
  function useBandage() {
    if (player.isDead || (!player.enabled && !open)) return false;
    const slot = pack.find('bandage');
    if (!slot) { toast('No bandages · Look for green crosses'); return false; }
    const healed = player.heal(HEAL);
    if (!healed) { toast('Health full'); return false; }
    if (!--slots[slot].count) slots[slot] = null;
    toast('+' + Math.ceil(healed) + ' health');
    return true;
  }

  function dropItem(from) {
    const item = slots[from];
    if (item.kind === 'weapon') {
      const w = weapons.list.find(w => w.id === item.id);
      if (!weapons.lock(item.id)) return toast('Switch weapons before dropping this one');
      item.name = w.name;
    }
    slots[from] = null;
    const { x, z } = player.position;
    add(item.kind === 'ammo' || item.kind === 'bandage' ? item.kind : 'gear', x, z, player.yaw, item);
    toast(item.name + ' dropped · E to recover');
  }

  function move(from, to, grab) {
    if (!open || !slots[from] || (from === to && !packCells.includes(to))) return;
    const item = slots[from];
    if (to === 'drop') dropItem(from);
    else if (!pack.swap(from, to, grab)) return toast(refusal(pack.check(from, to, grab)));
    else if (hands.includes(to)) weapons.switchTo(item.id);
    else if (hands.includes(from)) weapons.switchTo(slots[from]?.id ?? slots.primary?.id ?? slots.secondary.id);
    if (!slots.flashlight) player.flashlight.set(false);
  }

  function activate(slot, use) {
    const item = slots[slot];
    if (!open || !item) return;
    if (use && item.kind === 'bandage') return useBandage();
    if (use && item.kind === 'flashlight' && slots.flashlight) return player.flashlight.toggle();
    if (item.kind === 'ammo') {
      const w = weapons.current;
      if (ammoType(w) !== item.family) return toast('Equip a compatible weapon · ' + item.name);
      const added = weapons.addAmmo(item.count);
      item.count -= added;
      if (!item.count) slots[slot] = null;
      return toast(added ? '+' + added + ' reserve' : 'Ammo full');
    }
    if (packCells.includes(slot)) {
      if (item.kind === 'weapon') {
        const w = weapons.list.find(w => w.id === item.id);
        if (!pack.equip(w)) return toast(refusal(pack.checkEquip(w)));
        weapons.switchTo(item.id);
      } else move(slot, item.kind);
    } else if (hands.includes(slot) && !use) weapons.switchTo(item.id);
    else move(slot, 'pack');
  }

  function close() {
    if (!open) return;
    open = false;
    ui.reset();
    player.requestLock().then(() => {
      if (!document.pointerLockElement && !open) ctx.mainMenu?.pause();
    });
  }

  function onKey(e) {
    if ((!player.enabled && !open) || player.isDead || e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
    if (open && (e.code === 'Escape' || e.code === 'Tab')) {
      open = false;
      ui.reset();
      ctx.mainMenu?.pause();
    } else if (open && (e.code === 'KeyI' || e.code === 'KeyJ')) close();
    else if (e.code === 'KeyI') {
      open = true;
      document.exitPointerLock();
    } else if (e.code === 'KeyH') useBandage();
    else if (open && e.code === 'KeyF' && slots.flashlight) player.flashlight.toggle();
  }
  document.addEventListener('keydown', onKey);
  function reset() {
    open = false;
    nextPickup = permanentCount;
    for (const item of pickups.splice(permanentCount)) { item.off(); item.mesh.removeFromParent(); }
    for (const item of pickups) item.taken = false;
    weapons.resetInventory(full);
    pack.reset(weapons.list, weapons.current);
    ui.reset();
  }
  reset();

  const markers = [];
  function update(dt) {
    if (open && (player.isDead || ctx.mainMenu?.active)) {
      open = false;
      ui.reset();
      if (player.isDead && ctx.multiplayer?.active) ctx.mainMenu.pause();
    }
    const playing = (player.enabled || open) && !player.isDead;
    markers.length = 0;
    const p = player.position;
    for (const item of pickups) {
      item.mesh.visible = available(item) && ctx.mainMenu?.mode !== 'title' && closeEnough(item.position, p, 42);
      if (!playing || !item.mesh.visible || Math.abs(p.y - item.position.y) > 4) continue;
      if (closeEnough(item.position, p, 14) && !closeEnough(item.position, p, 2.35)) markers.push(item.marker);
    }
    ui.update(dt, markers, playing, open, bandages());
  }

  return {
    update, reset, pickups, full, useBandage, recoverKey, loadout: pack.loadout, keyring: pack.keys,
    get bandages() { return bandages(); },
    get open() { return open; },
    dispose() {
      for (const unsub of off) unsub();
      document.removeEventListener('keydown', onKey);
      for (const item of pickups) { item.off(); item.mesh.removeFromParent(); }
      for (const root of templates.values()) root.traverse(m => { m.geometry.dispose(); m.material.dispose(); });
      ui.dispose();
    },
  };
}

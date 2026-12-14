// A pack belongs to one player, including in co-op. Case locations are deterministic,
// but looting one never removes a teammate's copy. Only a new run restores the cases.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createInventoryHud } from '../ui/inventoryHud.js';

const CAPACITY = 5, HEAL = 35;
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
  const ui = createInventoryHud(ctx, { capacity: CAPACITY, heal: HEAL });
  const toast = text => ctx.hud_api?.toast(text);
  let bandages = 0, open = false;
  const closeEnough = (a, b, distance) => (a.x - b.x) ** 2 + (a.z - b.z) ** 2 < distance ** 2;

  function canTake(item) {
    if (item.taken) return false;
    if (item.kind === 'bandage') return bandages < CAPACITY;
    if (item.kind === 'gear') return true;
    const { reserve, def } = weapons.current;
    return reserve < def.reserveMax;
  }

  function take(item) {
    if (!canTake(item) || player.isDead || !player.enabled) return;
    if (item.kind === 'gear') {
      if (!weapons.unlock(item.id, { equip: true })) return;
      // Other routes can offer the same slot. Once carried, suppress duplicate cases.
      for (const other of pickups) if (other.slot === item.slot) other.taken = true;
      toast(item.name + ' · Slot ' + item.slot);
    } else if (item.kind === 'bandage') {
      bandages++;
      toast('+1 bandage · H to heal');
    } else {
      const added = weapons.addAmmo(weapons.current.def.magSize);
      if (!added) return;
      toast('+' + added + ' reserve · ' + weapons.current.name);
    }
    item.taken = true;
    item.mesh.visible = false;
  }

  function add(what, x, z, angle) {
    const slot = typeof what === 'number' ? what : null;
    if (slot && full) return;
    const gear = slot && weapons.all[slot - 1];
    if (slot && !gear) return;
    const kind = slot ? 'gear' : what;
    const name = gear ? gear.name : kind === 'bandage' ? 'Bandage' : 'Ammo pack';
    if (!templates.has(kind)) templates.set(kind, buildCase(kind));
    const mesh = templates.get(kind).clone();
    mesh.name = 'Pickup · ' + name;
    mesh.position.set(x, world.getHeightAt(x, z), z);
    mesh.rotation.y = angle;
    mesh.visible = false;
    scene.add(mesh);
    const item = { kind, name, slot, id: gear?.id, mesh, position: mesh.position, taken: false };
    item.marker = {
      key: pickups.length, pos: mesh.position.clone(), label: name,
      color: COLORS[kind], glyph: slot ?? (kind === 'bandage' ? '+' : '•'),
    };
    item.marker.pos.y += 0.66;
    item.off = game.interact.add({
      id: 'pickup-' + pickups.length, position: item.position, range: 2.35,
      visible: () => !item.taken && Math.abs(item.position.y - player.position.y) < 1.6,
      label: () => item.taken ? null : !canTake(item) ? (slot ? null : kind === 'bandage' ? 'Bandages full' : 'Ammo full')
        : slot ? 'Equip ' + name + ' · ' + slot : kind === 'bandage' ? 'Take bandage' : 'Ammo · ' + weapons.current.name,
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
  // The first two cases are visible from the starting clearing.
  for (const [s, side, item] of [
    [6, -0.95, 3], [10, 0.95, 'bandage'], [22, -1, 'ammo'], [39, 1, 2],
    [64, -1, 'bandage'], [86, 1, 6], [109, -1, 'ammo'], [132, 1, 'bandage'],
  ]) trailItem(world.trail, s * Math.min(1, world.trail.length / 150), side, item);
  for (const trail of world.trails ?? []) {
    if (trail === world.trail) continue;
    if (trail.from === 'spawn') {
      const route = world.network?.spider?.routes.find(r => r.id === trail.to);
      const gear = { B: 6, C: 4, D: 2, E: 7, F: 5, G: 8 };
      trailItem(trail, 15, -1, gear[route?.letter] ?? 3);
    }
    trailItem(trail, trail.length * 0.34, 1, 'bandage');
    trailItem(trail, trail.length * 0.7, -1, 'ammo');
  }
  const caches = { survivor: [4, 7], generator: [5], military: [8], watchtower: [9], lakeside: [6], bridge: [3], lodge: [9] };
  for (const camp of world.camps ?? []) {
    const center = camp.position;
    for (const what of [...(caches[camp.id] ?? []), 'bandage']) {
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

  function useBandage() {
    if (player.isDead || !player.enabled) return false;
    if (!bandages) { toast('No bandages · Look for green crosses'); return false; }
    const healed = player.heal(HEAL);
    if (!healed) { toast('Health full'); return false; }
    bandages--;
    toast('+' + Math.ceil(healed) + ' health');
    return true;
  }
  function onKey(e) {
    if (!player.enabled || player.isDead || e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.code === 'KeyI') open = !open;
    if (e.code === 'KeyH') useBandage();
  }
  document.addEventListener('keydown', onKey);
  function reset() {
    open = false;
    bandages = 0;
    for (const item of pickups) item.taken = false;
    weapons.resetInventory(full);
    ui.reset();
  }
  reset();

  const markers = [];
  function update(dt) {
    const playing = player.enabled && !player.isDead;
    if (!playing || ctx.trailMap?.open) open = false;
    markers.length = 0;
    const p = player.position;
    for (const item of pickups) {
      item.mesh.visible = !item.taken && ctx.mainMenu?.mode !== 'title' && closeEnough(item.position, p, 42);
      if (!playing || !item.mesh.visible || Math.abs(p.y - item.position.y) > 4) continue;
      if (closeEnough(item.position, p, 14) && !closeEnough(item.position, p, 2.35)) markers.push(item.marker);
    }
    ui.update(dt, markers, playing, open, bandages);
  }

  return {
    update, reset, pickups, useBandage,
    get bandages() { return bandages; },
    get open() { return open; },
    dispose() {
      document.removeEventListener('keydown', onKey);
      for (const item of pickups) { item.off(); item.mesh.removeFromParent(); }
      for (const root of templates.values()) root.traverse(m => { m.geometry.dispose(); m.material.dispose(); });
      ui.dispose();
    },
  };
}

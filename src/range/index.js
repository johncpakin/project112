// Shooting range: every campaign gun, reactive targets and live zombies on request.
//   ctx.range = createRange(ctx) -> { prepare(), enter(), exit(), reset(), update(dt), active, timeScale, suspends(system) }
// Entered from the main menu or with ?range=1. The yard sits far outside the forest, and enter() swaps the
// world's ground, colliders and bullet targets for its own. exit() restores each one, then the menu starts a
// fresh campaign as usual, so nothing carries over.
import * as THREE from 'three';
import { createSelector, createSwaps, orderGuns } from './rules.js';
import { loadRangeScene } from './scene.js';
import { createTargets } from './targets.js';
import { createRangeHud } from './hud.js';
import { compileAsync, uploadTextures } from '../game/gpuWarm.js';

const FAR = 900;
const SLOW = 0.25;
const LOOK = ['exposure', 'moon', 'ambient', 'fog', 'bloom', 'vignette', 'saturation', 'contrast'];
// Inspection light. The forest's own values return with B, and on the way out.
const BRIGHT = { exposure: 1.2, moon: 2.8, ambient: 2.2, fog: 0.0022, bloom: 0.35, vignette: 0.2, saturation: 0.95, contrast: 1.02 };
// Campaign and debug keys with no meaning here. Some would start waves or teleport away.
const BLOCKED = new Set(['KeyE', 'KeyI', 'KeyJ', 'KeyK', 'KeyL', 'KeyM', 'KeyN', 'KeyO', 'KeyP', 'KeyQ']);

export function createRange(ctx) {
  const { world, player, zombies, weapons, scene, renderer, camera } = ctx;
  const swaps = createSwaps();
  const S = { active: false, bright: true, slow: false, safe: true };
  let stage = null, targets = null, hud = null, selector = null, loading = null;
  let lamps = [], unsub = [];

  function prepare() {
    return (loading ??= (async () => {
      const spawn = player.spawnPoint;
      // A little above the clearing, clear of the ground mist baked into the fog shader.
      const origin = new THREE.Vector3(0, world.getHeightAt(spawn.x, spawn.z) + 4, FAR);
      const loaded = await loadRangeScene(ctx, origin);
      targets = createTargets(ctx, loaded);
      loaded.root.visible = false;
      scene.add(loaded.root);
      await weapons.ready; // all view models are warm, so switching never hitches
      uploadTextures(renderer, loaded.root);
      loaded.root.visible = true;
      const compiled = compileAsync(renderer, loaded.root, camera, scene);
      loaded.root.visible = false;
      await compiled;
      stage = { ...loaded, origin };
    })().catch(e => { loading = null; throw e; }));
  }

  const spot = () => player.teleport(stage.origin.x, stage.origin.z - 0.15, Math.PI, 0);

  function applyLook() {
    const { tuning } = ctx;
    for (const id of LOOK) if (id in tuning.values) {
      const saved = tuning.values[id];
      tuning.set(id, S.active && S.bright ? BRIGHT[id] : saved, { silent: true });
      tuning.values[id] = saved; // a preview, never a saved setting
    }
    if (S.active) {
      const lit = S.bright;
      world.hemi.color.set(lit ? 0xb9c6d6 : hemi.sky);
      world.hemi.groundColor.set(lit ? 0x57493a : hemi.ground);
      world.moon.color.set(lit ? 0xfff0dc : hemi.moon);
    }
  }
  const hemi = { sky: world.hemi.color.getHex(), ground: world.hemi.groundColor.getHex(), moon: world.moon.color.getHex() };

  /** Lend the camps' pooled floodlights to the lamp posts. A fixed light count avoids shader rebuilds. */
  function placeLamps() {
    const { origin } = stage;
    const at = (x, y, d) => new THREE.Vector3(origin.x - x, origin.y + y, origin.z + d);
    const rigs = [
      { from: at(-6.9, 3.2, 14), to: at(2.5, 0.8, 24), intensity: 210 },
      { from: at(1.75, 2.7, 3.6), to: at(-0.4, 0.6, 12), intensity: 110 },
      { from: at(6.9, 3.2, 45.5), to: at(-1.5, 0.8, 53), intensity: 260 },
    ];
    lamps = [];
    scene.getObjectByName('campLightPool')?.traverse(light => {
      if (!light.isSpotLight || !rigs.length) return;
      const { from, to, intensity } = rigs.shift();
      lamps.push({ light, from, to, intensity });
    });
  }
  function light() {
    for (const { light: l, from, to, intensity } of lamps) {
      l.color.set(0xffc284);
      l.position.copy(from);
      l.target.position.copy(to);
      l.target.updateMatrixWorld();
      l.angle = 0.72; l.penumbra = 0.7; l.distance = 42; l.decay = 1.7;
      l.intensity = S.bright ? 0 : intensity;
      l.updateMatrixWorld();
      if (l.castShadow) l.shadow.autoUpdate = !S.bright;
    }
  }

  function enter() {
    if (S.active) return;
    if (!stage) throw new Error('[range] enter() before prepare()');
    Object.assign(S, { active: true, bright: true, slow: false, safe: true });
    swaps.set(world, 'size', (FAR + 160) * 2);
    swaps.set(world, 'getHeightAt', stage.getHeightAt);
    swaps.set(world, 'colliders', stage.colliders);
    swaps.set(world, 'raycastTargets', stage.raycastTargets);
    swaps.set(zombies.settings, 'debugKeys', false);
    swaps.set(ctx.game.settings, 'debugKeys', false);
    const hitZombie = zombies.raycast;
    swaps.set(zombies, 'raycast', raycaster => {
      const a = hitZombie(raycaster), b = targets.raycast(raycaster);
      return !a || (b && b.distance < a.distance) ? b : a;
    });
    // These follow the camera everywhere and would drift through the yard.
    for (const name of ['grass', 'groundMist', 'fireflies']) swaps.set(scene.getObjectByName(name), 'visible', false);
    zombies.resetAll();
    stage.root.visible = true;
    weapons.resetInventory(true);
    selector = createSelector(weapons);
    targets.reset();
    placeLamps();
    player.setInvulnerable(true);
    ctx.hud_api.callout(null);
    ctx.hud_api.setWaypoints([]);
    ctx.hud.classList.add('is-range');
    hud = createRangeHud(ctx, orderGuns(weapons.list), S);
    unsub = [
      weapons.on('hit', e => { if (e.zombie) hud.hit(e); }),
      player.on('damage', ({ health }) => {
        // A real death would spend a campaign life, so close calls reset the drill instead.
        if (health > 35) return;
        player.heal(player.maxHealth);
        zombies.resetAll();
        ctx.hud_api.toast('Down · zombies cleared');
      }),
    ];
    applyLook();
    spot();
  }

  function exit() {
    if (!S.active) return;
    S.active = S.slow = false;
    zombies.resetAll();
    swaps.restore();
    for (const off of unsub) off();
    for (const { light: l } of lamps) {
      l.intensity = 0;
      if (l.castShadow) l.shadow.autoUpdate = false;
    }
    world.hemi.color.set(hemi.sky);
    world.hemi.groundColor.set(hemi.ground);
    world.moon.color.set(hemi.moon);
    applyLook();
    targets.reset();
    stage.root.visible = false;
    hud.dispose();
    hud = selector = null;
    ctx.hud.classList.remove('is-range');
    player.setInvulnerable(false);
    player.heal(player.maxHealth);
  }

  function reset() {
    if (!S.active) return;
    zombies.resetAll();
    targets.reset();
    const { id } = selector.gun;
    weapons.resetInventory(true);
    weapons.switchTo(id);
    player.heal(player.maxHealth);
    spot();
  }

  function spawnGroup() {
    const { origin } = stage;
    const types = ['shambler', 'shambler', 'runner', 'shambler', 'crawler'];
    types.forEach((type, i) => zombies.spawn(origin.x + (i - 2) * 1.9, origin.z + 19 + (i % 2) * 3.5,
      { type, rise: false, intro: false, aggro: true, heading: Math.PI }));
  }

  const actions = {
    KeyB() { S.bright = !S.bright; applyLook(); },
    KeyZ: spawnGroup,
    KeyX() { zombies.resetAll(); },
    KeyG() { S.safe = !S.safe; player.setInvulnerable(S.safe); },
    KeyV() { S.slow = !S.slow; },
    KeyH() { hud.toggleHelp(); },
  };

  // Capture phase: the range hears its keys first and keeps them from the campaign's handlers.
  function onKey(e) {
    if (!S.active || !player.enabled || e.metaKey || e.altKey) return;
    if (BLOCKED.has(e.code)) return e.stopImmediatePropagation();
    if (!actions[e.code] && !/^(Digit\d|Minus|Equal)$/.test(e.code)) return;
    e.stopImmediatePropagation();
    e.preventDefault();
    if (e.repeat || e.ctrlKey) return;
    if (actions[e.code]) actions[e.code]();
    else selector.key(e.code);
  }
  function onWheel(e) {
    if (!S.active || !player.enabled) return;
    e.stopImmediatePropagation();
    // Shift-wheel can arrive as horizontal scroll while sprinting.
    selector.wheel(e.deltaY || e.deltaX, performance.now() / 1000);
  }
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('wheel', onWheel, { capture: true, passive: true });

  function update(dt) {
    if (!S.active) return;
    light();
    // The fog thickens near the forest's edge. The yard is far past it.
    world.fogControl.edgeDensity = world.fogControl.baseDensity;
    if (player.enabled) targets.update(dt);
    weapons.addAmmo(Infinity); // reserve stays full, magazines still run dry
    hud.update(dt, selector.index, zombies.aliveCount);
  }

  const suspended = () => [ctx.game, ctx.ammoBoxes, ctx.inventory, ctx.trailMap, ctx.waystations];
  return {
    prepare, enter, exit, reset, update,
    get active() { return S.active; },
    get timeScale() { return S.active && S.slow ? SLOW : 1; },
    suspends: system => S.active && suspended().includes(system),
    debug: { state: S, get targets() { return targets; }, get stage() { return stage; }, get selector() { return selector; }, spawnGroup },
  };
}

// Zombie Forest — entry point / orchestration.
// OWNED BY THE ORCHESTRATOR. Feature modules plug in through the contracts below
// (see docs/PLAN.md "Module contracts"). Do not restructure this file from a feature module.
import * as THREE from 'three';
import { createWorld } from './world/index.js';
import { createPostFX } from './core/postfx.js';
import { createPlayer } from './player/index.js';
import { createZombies } from './enemies/index.js';
import { createWeapons } from './weapons/index.js';
import { createGame } from './game/index.js';
import { createWaystations } from './world/waystations.js';
import { createTrailMap } from './ui/trailMap.js';
import { createInventory } from './game/inventory.js';
import { createAmmoBoxes } from './game/ammoBoxes.js';
import { createWeaponHud } from './ui/weaponHud.js';
import { createTuning } from './ui/tuning.js';
import { createPerfMonitor } from './ui/perfMonitor.js';
import { createSession } from './net/session.js';
import { createMultiplayer } from './net/multiplayer.js';
import { createRange } from './range/index.js';
import { createMainMenu } from './ui/mainMenu.js';
import { createPacer } from './core/pacer.js';
import { createZombieVoices } from './audio/zombieVoices.js';

const canvas = document.getElementById('game');
const overlay = document.getElementById('overlay');
const overlayMsg = document.getElementById('overlay-msg');

// depth/stencil off on the canvas itself: the scene is always drawn into the post-processing
// targets (src/core/postfx.js) and only a full-screen pass reaches the canvas.
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.05, 600);
scene.add(camera); // camera is in the scene so view-model children (weapons, flashlight) render

const ctx = { renderer, scene, camera, canvas, overlay, overlayMsg, hud: document.getElementById('hud') };
const systems = []; // anything with update(dt, elapsed)
let warmed = false;
const systemNames = ['world', 'player', 'zombies', 'weapons', 'game flow', 'ammo boxes', 'weapon panel', 'zombie voices', 'main menu', 'multiplayer', 'inventory', 'trail map', 'waystations', 'range'];

async function boot() {
  ctx.world = await createWorld(ctx);
  ctx.pacer = pacer;
  applyRenderScale();
  ctx.postfx = createPostFX(ctx);
  ctx.player = await createPlayer(ctx);
  ctx.zombies = await createZombies(ctx);
  ctx.weapons = await createWeapons(ctx);
  ctx.zombieVoices = await createZombieVoices(ctx); // Creature Lab voices; shares the guns' AudioContext
  ctx.game = await createGame(ctx);
  ctx.ready.then(() => { warmed = true; });
  ctx.ammoBoxes = createAmmoBoxes(ctx);
  ctx.inventory = createInventory(ctx);
  ctx.waystations = createWaystations(ctx);
  ctx.weaponHud = createWeaponHud(ctx);
  ctx.tuning = createTuning(ctx); // look-tuning panel (gear, top-right / Tab)
  ctx.session = createSession();
  ctx.multiplayer = createMultiplayer(ctx);
  ctx.trailMap = createTrailMap(ctx);
  ctx.range = createRange(ctx); // shooting range (menu entry or ?range=1)
  ctx.mainMenu = createMainMenu(ctx); // live 3D Canopy & Monolith watchtower title + pause menu
  renderer.info.autoReset = false; // the perf monitor resets it once per frame so all passes are counted
  ctx.perf = createPerfMonitor(ctx); // performance monitor (top-left, F2)
  systems.push(ctx.world, ctx.player, ctx.zombies, ctx.weapons, ctx.game, ctx.ammoBoxes, ctx.weaponHud, ctx.zombieVoices, ctx.mainMenu, ctx.multiplayer, ctx.inventory, ctx.trailMap, ctx.waystations, ctx.range); // order matters: weapons read the final camera, game runs last

  overlayMsg.textContent = 'Entering the timberline…';
  // Dev aid: ?demo=zombies puts a few zombies in front of the spawn point (used for headless screenshots).
  if (new URLSearchParams(location.search).get('demo') === 'zombies') {
    overlay.classList.add('hidden');
    ctx.zombies.settings.pauseWhenUnlocked = false;
    ctx.game.settings.pauseWhenUnlocked = false;
    const types = ['shambler', 'runner', 'crawler', 'shambler', 'shambler'];
    types.forEach((type, i) => ctx.zombies.spawn(-4 + i * 2, -5 - (i % 2) * 2, { type, rise: false, aggro: i > 1 }));
  }
  window.game = ctx; // debug handle
  renderer.setAnimationLoop(frame);
}

const timer = new THREE.Timer();
const pacer = createPacer(); // frame pacing (src/core/pacer.js); setting lives in the Tab panel
let renderScale;
function applyRenderScale() {
  renderScale = pacer.renderScale;
  const ratio = Math.min(window.devicePixelRatio || 1, ctx.world.settings.maxPixelRatio) * renderScale;
  if (renderer.getPixelRatio() !== ratio) {
    renderer.setPixelRatio(ratio);
    ctx.postfx?.setSize(window.innerWidth, window.innerHeight);
  }
}
function frame(now) {
  // Keep the live 3D Watchtower Title Menu animating smoothly (zombies, fog, beacon);
  // still throttle when paused mid-run on an inactive window.
  const onTitleMenu = ctx.mainMenu?.mode === 'title';
  const idle = !ctx.multiplayer.active && !onTitleMenu && warmed && !ctx.player.enabled && !ctx.player.isDead && !ctx.perf.recording &&
    ctx.game.settings.pauseWhenUnlocked && ctx.zombies.settings.pauseWhenUnlocked &&
    !overlay.classList.contains('hidden') && !document.body.classList.contains('tune-open');
  if (!pacer.shouldRender(now, idle)) return;
  if (renderScale !== pacer.renderScale) applyRenderScale();
  timer.setTimescale(ctx.range.timeScale);
  timer.update(now);
  const dt = Math.min(timer.getDelta(), 0.05);
  const t = timer.getElapsed();
  const perf = ctx.perf;
  perf.begin(now);
  for (let i = 0; i < systems.length; i++) {
    if (ctx.range.suspends(systems[i])) continue; // no campaign flow while practising
    const t0 = performance.now();
    systems[i].update?.(dt, t);
    perf.mark(systemNames[i] ?? 'system ' + i, performance.now() - t0);
  }
  const r0 = performance.now();
  ctx.postfx.render(dt);
  perf.mark('render (draw submit)', performance.now() - r0);
  perf.end();
}

window.addEventListener('resize', () => {
  const w = window.innerWidth, h = window.innerHeight;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  if (ctx.world) applyRenderScale();
  renderer.setSize(w, h);
  ctx.postfx?.setSize(w, h);
});

boot().catch((e) => { console.error(e); overlayMsg.textContent = 'Failed to start: ' + e.message; });

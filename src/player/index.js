// Player module — first-person controller, camera feel, flashlight, health, HUD wiring.
// Contract: docs/PLAN.md "Module contracts". Tunables: ./config.js.
import * as THREE from 'three';
import { PLAYER as P } from './config.js';
import { createEmitter } from './events.js';
import { createInput } from './input.js';
import { createController } from './controller.js';
import { createCameraRig } from './cameraRig.js';
import { createFlashlight } from './flashlight.js';
import { createHealth } from './health.js';
import { createAdrenaline } from './adrenaline.js';
import { createHUD } from '../ui/hud.js';

const MSG_RESUME = 'Click to resume';
const MSG_PLAY = 'Click to play';

export async function createPlayer(ctx) {
  const { camera, world, overlay, overlayMsg } = ctx;

  const emitter = createEmitter();
  const input = createInput(ctx.canvas);
  const ctl = createController(world, emitter);
  const rig = createCameraRig(camera, emitter);
  const flashlight = createFlashlight(ctx, emitter);
  const health = createHealth();
  const adrenaline = createAdrenaline(emitter);
  const hud = ctx.hud_api ?? (ctx.hud_api = createHUD(ctx));

  // A ?camp preview can override the initial placement. A fresh campaign
  // always starts at the forest trailhead.
  const spawnInfo = world.network?.legacy?.spawn ?? world.spawn ?? world.spawnPoint ?? null;
  const spawn = { x: spawnInfo?.x ?? 0, z: spawnInfo?.z ?? 0, yaw: spawnInfo?.yaw ?? 0 };
  let respawnPoint = world.spawn ?? null;  // initial placement, then in-run checkpoints

  const st = {
    deathTimer: -1,       // seconds since death, -1 when alive
    deathOverlayShown: false,
    debug: false,
    debugTimer: 0,
    fps: 60,
    indicators: [],       // { handle, x, z } live damage-direction arrows
    sprintBlocked: false, // set by weapons (aim / fire cancels sprint)
    moveLocked: false,    // set by src/game (mounted gun): no walking / jumping / crouching / sprinting
    invulnerable: false,  // set by src/ui/mainMenu while on the live title screen
    viewOverride: null,   // fn(camera, dt) run after the camera rig each frame (mounted gun eye)
  };

  // ---------------------------------------------------------------- overlay / lock
  const heading = overlay.querySelector('h1');
  const title = heading.textContent;
  const detail = document.createElement('div');
  detail.className = 'death-detail';
  heading.after(detail);
  function showOverlay(text) {
    const game = ctx.game;
    const over = health.dead && game?.gameOver;
    overlay.classList.toggle('is-dead', health.dead);
    heading.textContent = health.dead ? (over ? 'GAME OVER' : 'YOU DIED') : title;
    detail.textContent = '';
    if (health.dead) {
      const remaining = game?.lives ?? 0;
      detail.textContent = over ? 'No lives left' : remaining === 1 ? '1 life left' : remaining + ' lives left';
      text = over ? 'Click to start a new run' : 'Click to retry' + (game?.retrySite ? ' at ' + game.retrySite : '');
    }
    overlayMsg.textContent = text;
    overlay.classList.remove('hidden');
  }

  // holdStart(promise): clicks do nothing until it settles (boot GPU warm-up; the overlay shows its progress)
  let startGate = null;
  overlay.addEventListener('click', () => {
    if (startGate) return;
    // When the Canopy & Monolith Main Menu owns the overlay, its menu buttons handle clicks.
    const mode = overlay.dataset.mode;
    if ((!health.dead || ctx.multiplayer?.active) && (mode === 'title' || mode === 'pause' || mode === 'boot')) return;
    if (health.dead) {
      if (ctx.game?.gameOver) ctx.game.restart();
      else respawn();
      showOverlay(MSG_PLAY);
    }
    input.requestLock();
  });

  input.onLockChange((locked) => {
    if (locked) overlay.classList.add('hidden');
    else if ((health.dead && !ctx.multiplayer?.active) || !ctx.mainMenu) showOverlay(MSG_RESUME);
  });

  // ---------------------------------------------------------------- damage
  /** Angle of a world point relative to the view: 0 = ahead, +PI/2 = right. */
  function angleTo(x, z) {
    const dx = x - ctl.position.x, dz = z - ctl.position.z;
    const s = Math.sin(rig.look.yaw), c = Math.cos(rig.look.yaw);
    return Math.atan2(dx * c - dz * s, -dx * s - dz * c);
  }

  function takeDamage(amount, fromPosition) {
    if (health.dead || st.invulnerable) return 0;
    const { applied, died } = health.damage(amount);
    if (!applied) return 0;
    const hasFrom = fromPosition && Number.isFinite(fromPosition.x) && Number.isFinite(fromPosition.z);
    const angle = hasFrom ? angleTo(fromPosition.x, fromPosition.z) : null;
    const strength = THREE.MathUtils.clamp(applied / 25, 0.3, 1.5);
    rig.flinch(angle, strength);
    const handle = hud.flashDamage(angle, strength);
    if (handle) st.indicators.push({ handle, x: fromPosition.x, z: fromPosition.z });
    hud.setHealth(health.health, health.maxHealth);
    emitter.emit('damage', { amount: applied, health: health.health, fromPosition, angle });
    if (died) die();
    else if (applied > P.adrenaline.minDamage) adrenaline.trigger();
    return applied;
  }

  function heal(n) {
    const healed = health.heal(n);
    if (healed > 0) {
      hud.setHealth(health.health, health.maxHealth);
      emitter.emit('heal', { amount: healed, health: health.health });
    }
    return healed;
  }

  let lastCountdown;
  function countdown() {
    const remaining = Math.max(1, Math.ceil(3 - st.deathTimer));
    const squad = ctx.multiplayer;
    const line = `${squad.livingCount} of ${ctx.session.state.players.length} alive · Rejoining in ${remaining}s`;
    if (lastCountdown !== line) hud.callout('You died', line, 1050);
    lastCountdown = line;
  }

  function die() {
    st.deathTimer = 0;
    st.deathOverlayShown = false;
    rig.startDeath();
    hud.setCrosshairVisible(false);
    emitter.emit('death', { position: ctl.position.clone() });
    if (ctx.multiplayer?.active) {
      lastCountdown = null;
      countdown();
      return;
    }
    if (!input.locked) { showOverlay(); st.deathOverlayShown = true; }
  }

  function respawn() {
    if (ctx.game?.gameOver) return;
    const at = respawnPoint ?? spawn;
    health.reset();
    adrenaline.reset();
    ctl.reset(at.x, at.z);
    rig.reset(at.yaw ?? 0);
    rig.update(0, ctl, { hDist: 0, landSpeed: 0, groundDy: 0 }, false);
    flashlight.snap();
    st.deathTimer = -1;
    st.deathOverlayShown = false;
    st.indicators.length = 0;
    hud.setHealth(health.health, health.maxHealth);
    hud.setStamina(1);
    hud.setCrosshairVisible(true);
    emitter.emit('respawn', { position: ctl.position.clone() });
  }

  // ---------------------------------------------------------------- frame
  function update(dt /* , elapsed */) {
    const active = input.locked && !health.dead;

    if (input.wasPressed('Backquote')) { st.debug = !st.debug; if (!st.debug) hud.setDebug(null); }

    const mouse = input.consumeMouse();
    if (active) {
      rig.addLook(mouse.x, mouse.y);
      if (input.wasPressed('KeyF') && (!ctx.inventory || ctx.inventory.loadout.quickSlots.flashlight)) flashlight.toggle();
      if (input.wasPressed('KeyK')) {
        const a = Math.random() * Math.PI * 2;
        takeDamage(20, { x: ctl.position.x + Math.cos(a) * 4, z: ctl.position.z + Math.sin(a) * 4 });
      }
    }

    const moving = active && !st.moveLocked;
    const axes = moving ? input.axes() : { x: 0, y: 0 };
    const frame = ctl.step(dt, {
      x: axes.x,
      y: axes.y,
      sprint: moving && input.anyDown('ShiftLeft', 'ShiftRight'),
      crouch: moving && input.anyDown('KeyC', 'ControlLeft', 'ControlRight'),
      crouchPressed: moving && (input.wasPressed('KeyC') || input.wasPressed('ControlLeft') || input.wasPressed('ControlRight')),
      locked: !moving,
      jump: moving && input.wasPressed('Space'),
      yaw: rig.look.yaw,
      adrenaline: adrenaline.active,
      sprintBlocked: st.sprintBlocked,
    });

    if (!health.dead) adrenaline.update(dt);
    health.update(dt);
    rig.update(dt, ctl, frame, health.dead);
    if (st.viewOverride && !health.dead) {
      try { st.viewOverride(camera, dt); } catch (e) { console.error('[player] view override failed', e); st.viewOverride = null; }
    }
    flashlight.update(dt, rig.bob);

    // death → overlay after the fall plays out
    if (st.deathTimer >= 0) {
      st.deathTimer += dt;
      if (ctx.multiplayer?.active) {
        if (st.deathTimer >= 3) respawn();
        else countdown();
      } else if (!st.deathOverlayShown && st.deathTimer > P.deathOverlayDelay) {
        st.deathOverlayShown = true;
        if (input.locked) input.exitLock();
        else showOverlay();
      }
    }

    // keep damage arrows pointing at their source as the player turns
    for (let i = st.indicators.length - 1; i >= 0; i--) {
      const ind = st.indicators[i];
      if (!ind.handle.alive) { st.indicators.splice(i, 1); continue; }
      ind.handle.setAngle(angleTo(ind.x, ind.z));
    }

    hud.setHealth(health.health, health.maxHealth);
    hud.setStamina(ctl.state.stamina / P.maxStamina);
    hud.setAdrenaline?.(adrenaline.active, adrenaline.remaining / P.adrenaline.duration, adrenaline.cooldownRemaining / P.adrenaline.cooldown);
    hud.update(dt);

    if (st.debug) updateDebug(dt);
    input.endFrame();
  }

  function updateDebug(dt) {
    if (dt > 0) st.fps += (1 / dt - st.fps) * 0.1;
    st.debugTimer -= dt;
    if (st.debugTimer > 0) return;
    st.debugTimer = 0.1;
    const p = ctl.position, v = ctl.velocity, s = ctl.state;
    hud.setDebug([
      `pos   ${p.x.toFixed(2)} ${p.y.toFixed(2)} ${p.z.toFixed(2)}`,
      `speed ${Math.hypot(v.x, v.z).toFixed(2)} m/s  vy ${v.y.toFixed(2)}`,
      `ground ${s.grounded ? 'Y' : 'n'}  crouch ${s.crouching ? 'Y' : 'n'}  sprint ${s.sprinting ? 'Y' : 'n'}`,
      `stam  ${s.stamina.toFixed(0)}${s.exhausted ? ' (exhausted)' : ''}  hp ${health.health.toFixed(0)}`,
      `adren ${adrenaline.active ? adrenaline.remaining.toFixed(1) + 's' : '-'}  cd ${adrenaline.cooldownRemaining.toFixed(1)}${st.sprintBlocked ? '  sprint BLOCKED' : ''}`,
      `slope ${s.slope.toFixed(2)}  yaw ${rig.look.yaw.toFixed(2)} pitch ${rig.look.pitch.toFixed(2)}`,
      `fps   ${st.fps.toFixed(0)}  colliders ${world.colliders?.length ?? 0}`,
    ].join('\n'));
  }

  // ---------------------------------------------------------------- init
  respawn();

  const aimRay = new THREE.Ray();
  const eye = new THREE.Vector3();

  return {
    position: ctl.position,
    velocity: ctl.velocity,
    setSurface: ctl.setSurface,
    get isSliding() { return ctl.state.slideTime > 0; },
    get isSprinting() { return ctl.state.sprinting; },
    get isGrounded() { return ctl.state.grounded; },
    get isCrouching() { return ctl.state.crouching; },
    get stamina() { return ctl.state.stamina; },
    get maxStamina() { return P.maxStamina; },
    get health() { return health.health; },
    get maxHealth() { return health.maxHealth; },
    get isDead() { return health.dead; },
    get enabled() { return input.locked; },
    get yaw() { return rig.look.yaw; },
    get pitch() { return rig.look.pitch; },
    radius: P.radius,
    /** { active, remaining, cooldownRemaining } — live view of the adrenaline burst (see config.adrenaline). */
    adrenaline,

    takeDamage,
    heal,
    respawn,
    update,
    requestLock() { return input.requestLock(); },

    /** Weapons: aiming / firing cancels sprint. While blocked, sprint ends immediately and can't start. */
    setSprintBlocked(v) { st.sprintBlocked = !!v; if (v) ctl.state.sprinting = false; },
    get sprintBlocked() { return st.sprintBlocked; },
    /** Override where respawn() puts the player ({ x, z, yaw } — checkpoints); null = world spawn. */
    setRespawnPoint(p) { respawnPoint = p ? { x: p.x, z: p.z, yaw: p.yaw ?? 0 } : null; },
    get respawnPoint() { return respawnPoint ?? spawn; },
    /** Mounted gun etc.: true = walking, sprinting, crouching and jumping are ignored (looking still works). */
    setMovementLocked(v) { st.moveLocked = !!v; if (v) { ctl.state.sprinting = false; ctl.velocity.x = 0; ctl.velocity.z = 0; } },
    get movementLocked() { return st.moveLocked; },
    setInvulnerable(v) { st.invulnerable = !!v; },
    get invulnerable() { return st.invulnerable; },
    /** Look limits { yawCenter, yawRange, pitchMin, pitchMax, soft } (radians, camera yaw convention) or null. */
    setLookClamp(c) { rig.setLookClamp(c); },
    get lookClamp() { return rig.lookClamp; },
    /** fn(camera, dt) runs every frame right after the camera rig (before the flashlight): reposition the camera (mounted gun eye). null = off. */
    setViewOverride(fn) { st.viewOverride = typeof fn === 'function' ? fn : null; },
    /** Set the look angles directly (mounting: face the gun). */
    setLook(yaw, pitch = rig.look.pitch) { rig.look.yaw = yaw; rig.look.pitch = pitch; },
    get spawnPoint() { return spawn; },
    /** Move the (living) player to (x, z) on the ground, facing yaw (and optional pitch). Debug / scripted moves. */
    teleport(x, z, yaw = rig.look.yaw, pitch = 0) {
      if (!Number.isFinite(x) || !Number.isFinite(z)) { console.warn('[player] teleport ignored: non-finite position', x, z); return; }
      if (!Number.isFinite(yaw)) yaw = rig.look.yaw;
      if (!Number.isFinite(pitch)) pitch = 0;
      const stamina = ctl.state.stamina;
      ctl.reset(x, z);
      ctl.state.stamina = stamina;
      rig.reset(yaw);
      rig.look.pitch = pitch;
      rig.update(0, ctl, { hDist: 0, landSpeed: 0, groundDy: 0 }, health.dead);
      flashlight.snap();
      emitter.emit('teleport', { position: ctl.position.clone() });
    },

    /** The overlay's click-to-play waits for `promise` (boot warm-up, src/game/warmup.js). */
    holdStart(promise) {
      const gate = Promise.resolve(promise).catch(() => {}).finally(() => { if (startGate === gate) startGate = null; });
      startGate = gate;
    },
    get startHeld() { return !!startGate; },
    /** Events: 'damage' | 'heal' | 'death' | 'respawn' | 'step' | 'land' | 'jump' | 'flashlight' | 'adrenaline' | 'teleport'. Returns an unsubscribe fn. */
    on: emitter.on,
    off: emitter.off,

    /** Stable aim ray from the eye (ignores bob/flinch). Pass a Ray to avoid allocation. */
    getAimRay(target) { return rig.getAimRay(ctl, target ?? aimRay.clone()); },
    /** Eye position (no bob). */
    getEyePosition(target = eye.clone()) { return target.copy(rig.getAimRay(ctl, aimRay).origin); },
    /** View kick in radians that recovers over time; affects aim. */
    addRecoil: rig.addRecoil,
    /** Additive FOV offset in degrees (e.g. weapon ADS zoom: negative). */
    setFovOffset(deg) { rig.fov.extra = deg; },
    setLookScale(k) { rig.setLookScale(k); },

    flashlight,
    colliderGrid: ctl.grid,  // spatial hash of world.colliders: query(x,z), resolve(pos, vel, r)
    hud,

    dispose() { input.dispose(); flashlight.rig.removeFromParent(); hud.root.remove(); },
  };
}

// Character movement: acceleration/friction ground model, air control, gravity, jumping
// with coyote time + buffering, sprint with stamina, crouch, terrain following, slope
// slowdown, world-bounds clamp and sliding against static circle colliders.
import * as THREE from 'three';
import { PLAYER as P } from './config.js';
import { createColliderGrid } from './collision.js';
import { damp } from './events.js';

const MAX_SUBSTEP = 0.15; // metres of horizontal travel per collision substep

export function createController(world, emitter) {
  const position = new THREE.Vector3();
  const velocity = new THREE.Vector3();
  const grid = createColliderGrid(() => world.colliders, { cellSize: 4, padding: P.radius + 0.15 });

  const s = {
    grounded: true,
    crouching: false,
    slideTime: 0,
    sprinting: false,
    stamina: P.maxStamina,
    exhausted: false,
    staminaIdle: 0,
    airTime: 0,          // time since last grounded
    jumpBufferT: 0,
    eyeHeight: P.eyeHeight,
    slope: 0,            // uphill gradient along movement (debug)
  };

  // Scripted ladder travel and bounded elevated floors are local to this actor.
  // The ground below remains walkable for the rest of the horde.
  let floor = null, climbing = false;
  function setSurface(surface, onLadder = false) {
    floor = surface;
    climbing = onLadder;
    velocity.set(0, 0, 0);
    s.grounded = !climbing;
    s.sprinting = false;
    s.jumpBufferT = 0;
    s.slideTime = 0;
  }

  const heightAt = (x, z) => {
    if (floor) return floor.y;
    const h = world.getHeightAt(x, z);
    return Number.isFinite(h) ? h : 0;
  };
  const halfExtent = () => Math.max(1, (world.size ?? 400) / 2 - P.boundsMargin);

  function clampBounds() {
    const e = halfExtent();
    if (position.x > e) { position.x = e; if (velocity.x > 0) velocity.x = 0; }
    else if (position.x < -e) { position.x = -e; if (velocity.x < 0) velocity.x = 0; }
    if (position.z > e) { position.z = e; if (velocity.z > 0) velocity.z = 0; }
    else if (position.z < -e) { position.z = -e; if (velocity.z < 0) velocity.z = 0; }
  }

  function moveToward(tx, tz, maxDelta) {
    const dx = tx - velocity.x, dz = tz - velocity.z;
    const len = Math.hypot(dx, dz);
    if (len <= maxDelta || len < 1e-6) { velocity.x = tx; velocity.z = tz; return; }
    velocity.x += (dx / len) * maxDelta;
    velocity.z += (dz / len) * maxDelta;
  }

  /**
   * intent: { x: strafe [-1,1], y: forward [-1,1], sprint, crouch, jump (pressed this frame), yaw }
   * Returns { hDist, landSpeed, groundDy } — horizontal ground distance travelled, impact
   * speed (0 if none) and terrain-following vertical change.
   */
  function step(dt, intent) {
    if (climbing) return { hDist: 0, landSpeed: 0, groundDy: 0 };
    // ---- wish direction (camera yaw space) ----
    const sinY = Math.sin(intent.yaw), cosY = Math.cos(intent.yaw);
    let wx = intent.x * cosY - intent.y * sinY;
    let wz = -intent.x * sinY - intent.y * cosY;
    const wLen = Math.hypot(wx, wz);
    const hasInput = wLen > 1e-3;
    if (hasInput) { wx /= wLen; wz /= wLen; }

    // ---- sprint + stamina ----
    // intent.adrenaline: stamina doesn't drain, exhaustion is ignored, sprint is a bit faster.
    // intent.sprintBlocked: (e.g. aiming / firing) sprint ends immediately and can't start.
    const hSpeed = Math.hypot(velocity.x, velocity.z);
    const adren = !!intent.adrenaline;
    const staminaOk = adren || (!s.exhausted && s.stamina > 0);
    // Carry the actual approach velocity through a slide. Looking around
    // doesn't steer it, and a held crouch can't retrigger it on recovery.
    const slide = P.slide;
    s.slideTime = Math.max(0, s.slideTime - dt);
    if (!s.grounded || intent.jump || intent.locked || hSpeed < 1) s.slideTime = 0;
    else if (intent.crouchPressed && s.sprinting && hSpeed >= slide.minSpeed &&
             (adren || s.stamina >= slide.cost)) {
      s.slideTime = slide.duration;
      velocity.x *= slide.speed / hSpeed;
      velocity.z *= slide.speed / hSpeed;
      if (!adren) {
        s.stamina -= slide.cost;
        s.staminaIdle = 0;
      }
    }
    s.crouching = !!intent.crouch || s.slideTime > 0;
    const targetEye = s.slideTime > 0 ? slide.eye : s.crouching ? P.crouchEyeHeight : P.eyeHeight;
    s.eyeHeight += (targetEye - s.eyeHeight) * damp(P.eyeHeightRate, dt);

    const canSprint = intent.sprint && intent.y > 0 && !s.crouching && !intent.sprintBlocked && staminaOk;
    s.sprinting = canSprint && (s.grounded || s.sprinting);
    if (s.sprinting && hSpeed > 1) {
      if (!adren) {
        s.stamina -= P.staminaDrain * dt;
        s.staminaIdle = 0;
        if (s.stamina <= 0) { s.stamina = 0; s.exhausted = true; s.sprinting = false; }
      }
    } else {
      s.staminaIdle += dt;
      if (s.staminaIdle > P.staminaRegenDelay) s.stamina = Math.min(P.maxStamina, s.stamina + P.staminaRegen * dt);
    }
    if (s.exhausted && (adren || s.stamina >= P.staminaExhaustedUntil)) s.exhausted = false;

    // ---- target speed incl. slope ----
    let speed = s.crouching ? P.crouchSpeed : s.sprinting ? P.sprintSpeed * (adren ? P.adrenaline.sprintSpeedMult : 1) : P.walkSpeed;
    if (intent.y < 0) speed *= P.backpedalFactor;
    s.slope = 0;
    if (hasInput && s.grounded) {
      const d = P.slopeSampleDist;
      s.slope = (heightAt(position.x + wx * d, position.z + wz * d) - heightAt(position.x - wx * d, position.z - wz * d)) / (2 * d);
      if (s.slope > P.slopeSlowStart) {
        speed *= Math.max(P.slopeMinFactor, 1 - (s.slope - P.slopeSlowStart) * P.slopeSlowFactor);
      }
    }

    // ---- horizontal acceleration ----
    if (s.slideTime > 0) {
      moveToward(0, 0, slide.drag * dt);
    } else if (s.grounded) {
      moveToward(hasInput ? wx * speed : 0, hasInput ? wz * speed : 0, (hasInput ? P.groundAccel : P.groundFriction) * dt);
    } else if (hasInput) {
      moveToward(wx * speed, wz * speed, P.airAccel * dt);
    }

    // ---- jump (buffered, with coyote time) ----
    if (intent.jump) s.jumpBufferT = P.jumpBuffer;
    else s.jumpBufferT = Math.max(0, s.jumpBufferT - dt);
    if (s.jumpBufferT > 0 && (s.grounded || s.airTime < P.coyoteTime) && velocity.y <= 0) {
      velocity.y = P.jumpSpeed;
      s.grounded = false;
      s.airTime = P.coyoteTime; // consume coyote window
      s.jumpBufferT = 0;
      if (!adren) {
        s.stamina = Math.max(0, s.stamina - P.staminaJumpCost);
        s.staminaIdle = 0;
      }
      emitter.emit('jump', { position: position.clone() });
    }

    // ---- integrate horizontal with collision substeps ----
    const startX = position.x, startZ = position.z;
    const travel = Math.hypot(velocity.x, velocity.z) * dt;
    const n = Math.max(1, Math.ceil(travel / MAX_SUBSTEP));
    const sdt = dt / n;
    for (let i = 0; i < n; i++) {
      position.x += velocity.x * sdt;
      position.z += velocity.z * sdt;
      if (floor) floor.constrain(position);
      else grid.resolve(position, velocity, P.radius);
      clampBounds();
    }

    // ---- vertical ----
    const wasGrounded = s.grounded;
    const yBefore = position.y;
    if (!s.grounded) velocity.y = Math.max(velocity.y - P.gravity * dt, -P.terminalVelocity);
    position.y += velocity.y * dt;
    const terrain = heightAt(position.x, position.z);
    // Test reach before gravity as well. A foot crossing the lip on the
    // way down still lands even if this frame ends below the reach limit.
    const h = floor ? terrain : grid.support(position, P.radius, terrain, Math.max(yBefore, position.y));
    let landSpeed = 0;
    const snap = P.groundSnap + travel * 1.5; // cover steep downhill without leaving the ground
    if (position.y <= h) {
      if (!wasGrounded) landSpeed = -velocity.y;
      position.y = h; velocity.y = 0; s.grounded = true;
    } else if (wasGrounded && velocity.y <= 0 && position.y - h <= snap) {
      position.y = h; velocity.y = 0; s.grounded = true;
    } else {
      s.grounded = false;
    }
    s.airTime = s.grounded ? 0 : s.airTime + dt;

    if (!s.grounded || Math.hypot(velocity.x, velocity.z) < 1) s.slideTime = 0;
    if (landSpeed > P.minLandSpeed) emitter.emit('land', { speed: landSpeed, position: position.clone() });

    const hDist = s.grounded ? Math.hypot(position.x - startX, position.z - startZ) : 0;
    // vertical change caused purely by walking over terrain (camera smooths this)
    const groundDy = wasGrounded && s.grounded ? position.y - yBefore : 0;
    return { hDist, landSpeed, groundDy };
  }

  /** Place the player at (x, z) on the ground, pushed out of any collider. */
  function reset(x = 0, z = 0) {
    setSurface(null);
    position.set(x, 0, z);
    velocity.set(0, 0, 0);
    for (let i = 0; i < 8; i++) grid.resolve(position, null, P.radius + 0.05, 4);
    clampBounds();
    position.y = heightAt(position.x, position.z);
    Object.assign(s, {
      grounded: true, crouching: false, sprinting: false, stamina: P.maxStamina,
      exhausted: false, staminaIdle: 0, airTime: 0, jumpBufferT: 0, eyeHeight: P.eyeHeight,
    });
  }

  return { position, velocity, state: s, step, reset, setSurface, grid, heightAt };
}

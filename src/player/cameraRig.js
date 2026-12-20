// First-person camera: look angles, recoil, head bob (stride based, emits 'step'),
// landing dip, damage flinch, strafe roll, sprint FOV kick and the death fall.
// All feel effects are offsets on top of the aim angles — getAimRay() ignores them.
import * as THREE from 'three';
import { PLAYER as P } from './config.js';
import { damp } from './events.js';

// Damped spring for a scalar: x'' = -k x - c x'.
function spring(k, c) {
  return {
    x: 0, v: 0,
    kick(v) { this.v += v; },
    update(dt) {
      // semi-implicit Euler, sub-stepped for stability at low frame rates
      const n = Math.ceil(dt / 0.008), h = dt / n;
      for (let i = 0; i < n; i++) { this.v += (-k * this.x - c * this.v) * h; this.x += this.v * h; }
    },
    reset() { this.x = 0; this.v = 0; },
  };
}

export function createCameraRig(camera, emitter) {
  camera.rotation.order = 'YXZ';
  const look = { yaw: 0, pitch: 0, recoilPitch: 0, recoilYaw: 0 };
  const fov = { base: camera.fov, extra: 0, kick: 0 }; // extra: for weapons (ADS etc.)

  const dip = spring(P.dipStiffness, P.dipDamping);
  const flinchP = spring(P.flinchStiffness, P.flinchDamping);
  const flinchY = spring(P.flinchStiffness, P.flinchDamping);
  const flinchR = spring(P.flinchStiffness, P.flinchDamping);

  const st = {
    viewOffset: 0,
    bobPhase: 0, bobWeight: 0, stepIndex: 0,
    roll: 0,
    deathT: -1, // <0 alive, else seconds since death
    deathLanded: false,
    bob: { v: 0, lateral: 0, roll: 0 }, // last computed bob (flashlight sway reads it)
  };

  let lookScale = 1; // <1 while scoped (set by the weapon system)
  function setLookScale(k) { lookScale = k > 0 ? k : 1; }
  // Optional look limits (mounted gun): { yawCenter, yawRange, pitchMin, pitchMax, soft } in radians,
  // camera convention (forward = (-sin yaw, -cos yaw)). Within `soft` of a limit, outward mouse motion is
  // progressively damped (a felt soft stop) and the angle never passes the limit.
  let clamp = null;
  const wrapA = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  function soft(cur, d, lo, hi, s) {
    if (s > 0) {
      if (d > 0 && cur > hi - s) d *= Math.max(0, (hi - cur) / s);
      else if (d < 0 && cur < lo + s) d *= Math.max(0, (cur - lo) / s);
    }
    return THREE.MathUtils.clamp(cur + d, lo, hi);
  }
  function applyClamp(dYaw = 0, dPitch = 0) {
    const c = clamp;
    const rel = wrapA(look.yaw - c.yawCenter);
    look.yaw = wrapA(c.yawCenter + soft(rel, dYaw, -c.yawRange, c.yawRange, c.soft ?? 0));
    look.pitch = soft(look.pitch, dPitch, c.pitchMin ?? -P.pitchLimit, c.pitchMax ?? P.pitchLimit, c.soft ?? 0);
  }
  function setLookClamp(c) {
    clamp = c ? { ...c } : null;
    if (clamp) applyClamp(0, 0);
  }
  function addLook(dx, dy) {
    if (clamp) { applyClamp(-dx * P.mouseSensitivity * lookScale, -dy * P.mouseSensitivity * lookScale); return; }
    look.yaw -= dx * P.mouseSensitivity * lookScale;
    look.pitch -= dy * P.mouseSensitivity * lookScale;
    look.pitch = THREE.MathUtils.clamp(look.pitch, -P.pitchLimit, P.pitchLimit);
    if (look.yaw > Math.PI) look.yaw -= Math.PI * 2;
    else if (look.yaw < -Math.PI) look.yaw += Math.PI * 2;
  }

  function addRecoil(pitch = 0, yaw = 0) { look.recoilPitch += pitch; look.recoilYaw += yaw; }

  /** angle: direction of the hit relative to view (0 = front, +PI/2 = right), or null. */
  function flinch(angle, strength = 1) {
    const a = angle ?? 0;
    flinchP.kick(P.flinchPitch * strength * (0.6 + 0.4 * Math.cos(a)));
    flinchY.kick(P.flinchYaw * strength * Math.sin(a));
    flinchR.kick(P.flinchRoll * strength * Math.sin(a) * 0.5);
  }

  function aimPitch() {
    return THREE.MathUtils.clamp(look.pitch + look.recoilPitch, -P.pitchLimit, P.pitchLimit);
  }

  /**
   * ctl: controller (position, velocity, state). frame: { hDist, landSpeed, groundDy }.
   */
  function update(dt, ctl, frame, dead) {
    const { position, velocity, state } = ctl;

    // ---- recoil recovery ----
    const rk = Math.exp(-P.recoilRecovery * dt);
    look.recoilPitch *= rk; look.recoilYaw *= rk;

    // ---- smooth terrain-induced vertical motion (not jumps/falls) ----
    st.viewOffset -= frame.groundDy;
    st.viewOffset = THREE.MathUtils.clamp(st.viewOffset * Math.exp(-P.viewYSmoothing * dt), -0.6, 0.6);

    // ---- head bob driven by stride distance ----
    const hSpeed = Math.hypot(velocity.x, velocity.z);
    const stride = state.crouching ? P.strideCrouch : state.sprinting ? P.strideSprint : P.strideWalk;
    const prevStep = Math.floor(st.bobPhase / Math.PI);
    if (!state.slideTime) st.bobPhase += (frame.hDist / stride) * Math.PI;
    const curStep = Math.floor(st.bobPhase / Math.PI);
    if (curStep !== prevStep && !dead) {
      st.stepIndex++;
      emitter.emit('step', {
        foot: st.stepIndex % 2 ? 'left' : 'right',
        speed: hSpeed, sprinting: state.sprinting, crouching: state.crouching,
        position: position.clone(),
      });
    }
    const speedRatio = state.grounded && !state.slideTime ? hSpeed / P.walkSpeed : 0;
    st.bobWeight += (Math.min(speedRatio, P.sprintSpeed / P.walkSpeed) - st.bobWeight) * damp(10, dt);
    const sprintRatio = P.sprintSpeed / P.walkSpeed;
    let amp = st.bobWeight <= 1
      ? st.bobWeight
      : 1 + ((st.bobWeight - 1) / (sprintRatio - 1)) * (P.bobSprintScale - 1);
    if (state.crouching) amp *= P.bobCrouchScale;
    if (dead) amp = 0;
    const ph = st.bobPhase;
    st.bob.v = -P.bobVertical * amp * 0.5 * (1 + Math.cos(2 * ph)); // lowest at each footfall
    st.bob.lateral = P.bobLateral * amp * Math.sin(ph);
    st.bob.roll = P.bobRollAmount * amp * Math.sin(ph);

    // ---- landing dip ----
    if (frame.landSpeed > P.minLandSpeed) dip.kick(-Math.min(frame.landSpeed * P.landDipPerSpeed, P.landDipMax));
    dip.update(dt);
    flinchP.update(dt); flinchY.update(dt); flinchR.update(dt);

    // ---- strafe roll ----
    const sinY = Math.sin(look.yaw), cosY = Math.cos(look.yaw);
    const vRight = velocity.x * cosY - velocity.z * sinY;
    const rollTarget = dead ? 0 : state.slideTime ? -0.055 : -THREE.MathUtils.clamp(vRight / P.walkSpeed, -1.2, 1.2) * P.strafeRoll;
    st.roll += (rollTarget - st.roll) * damp(P.rollRate, dt);

    // ---- FOV kick ----
    const sprintAmt = state.sprinting
      ? THREE.MathUtils.clamp((hSpeed - P.walkSpeed) / (P.sprintSpeed - P.walkSpeed), 0, 1) : 0;
    fov.kick += (sprintAmt * P.sprintFovKick - fov.kick) * damp(P.fovRate, dt);
    const targetFov = fov.base + fov.extra + fov.kick;
    if (Math.abs(camera.fov - targetFov) > 0.01) { camera.fov = targetFov; camera.updateProjectionMatrix(); }

    // ---- death fall ----
    let eye = state.eyeHeight, deathRoll = 0, deathPitch = 0;
    if (st.deathT >= 0) {
      st.deathT += dt;
      const tDrop = Math.min(1, st.deathT / (P.deathDuration * 0.6));
      const tRoll = Math.min(1, st.deathT / P.deathDuration);
      const easeRoll = 1 - Math.pow(1 - tRoll, 3);
      eye = THREE.MathUtils.lerp(state.eyeHeight, P.deathEyeHeight, tDrop * tDrop);
      if (tDrop >= 1 && !st.deathLanded) { st.deathLanded = true; dip.kick(-1.5); }
      deathRoll = P.deathRoll * easeRoll;
      deathPitch = 0.25 * easeRoll - look.pitch * 0.5 * easeRoll; // drift toward slightly up
    }

    // ---- compose camera transform ----
    const viewY = position.y + st.viewOffset;
    camera.position.set(
      position.x + cosY * st.bob.lateral,
      viewY + eye + st.bob.v + dip.x,
      position.z - sinY * st.bob.lateral,
    );
    camera.rotation.set(
      aimPitch() + flinchP.x + dip.x * P.landDipPitch + deathPitch,
      look.yaw + look.recoilYaw + flinchY.x,
      st.roll + st.bob.roll + flinchR.x + deathRoll,
    );
  }

  /** Stable aim ray from the eye (no bob / dip / flinch / roll). */
  function getAimRay(ctl, target = new THREE.Ray()) {
    const p = aimPitch(), y = look.yaw + look.recoilYaw;
    target.origin.set(ctl.position.x, ctl.position.y + st.viewOffset + ctl.state.eyeHeight, ctl.position.z);
    target.direction.set(-Math.sin(y) * Math.cos(p), Math.sin(p), -Math.cos(y) * Math.cos(p));
    return target;
  }

  function startDeath() { st.deathT = 0; st.deathLanded = false; }

  function reset(yaw = 0) {
    look.yaw = yaw; look.pitch = 0; look.recoilPitch = 0; look.recoilYaw = 0;
    dip.reset(); flinchP.reset(); flinchY.reset(); flinchR.reset();
    Object.assign(st, { viewOffset: 0, bobWeight: 0, roll: 0, deathT: -1, deathLanded: false });
    fov.kick = 0;
  }

  return { look, fov, bob: st.bob, addLook, setLookScale, setLookClamp, get lookClamp() { return clamp; }, addRecoil, flinch, update, getAimRay, startDeath, reset };
}

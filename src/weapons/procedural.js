// Procedural view-model motion layered on top of the clips: look sway/lag, movement bob and
// strafe tilt, jump/land dip, recoil kick, sprint pose, draw/holster, and ADS alignment.
// Produces the transform of the `root` group (child of the camera) that holds the active gun.
import * as THREE from 'three';

class Spring {
  constructor() { this.x = 0; this.v = 0; }
  update(dt, k, c, target = 0) {
    const n = dt > 0.02 ? 2 : 1, h = dt / n;
    for (let i = 0; i < n; i++) {
      this.v += (-k * (this.x - target) - c * this.v) * h;
      this.x += this.v * h;
    }
  }
  reset() { this.x = 0; this.v = 0; }
}

const _e = new THREE.Euler(0, 0, 0, 'YXZ');
const _q = new THREE.Quaternion();
const _qa = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _p2 = new THREE.Vector3();
const _t = new THREE.Vector3();
const IDENT = new THREE.Quaternion();
const easeInOut = (t) => t * t * (3 - 2 * t);

export function createProcedural(S) {
  const sp = {
    swayYaw: new Spring(), swayPitch: new Spring(), swayX: new Spring(), swayY: new Spring(),
    jump: new Spring(),
    kickZ: new Spring(), kickPitch: new Spring(), kickYaw: new Spring(), kickRoll: new Spring(),
  };
  const st = {
    prevYaw: null, prevPitch: 0,
    bobPhase: 0, bobAmp: 0, roll: 0, moveX: 0, moveZ: 0,
    time: 0,
  };

  function kick(def, adsAmt) {
    const R = def.recoil, f = def.feel.kick * (1 - adsAmt * (1 - S.ads.kickScale));
    sp.kickZ.v += R.kickBack * 30 * f;
    sp.kickPitch.v += R.kickUp * 30 * f;
    sp.kickYaw.v += (Math.random() - 0.5) * R.kickUp * 12 * f;
    sp.kickRoll.v += (Math.random() - 0.3) * R.kickRoll * 30 * f;
  }

  function onJump() { sp.jump.v += S.jump.kick; }
  function onLand(speed) { sp.jump.v += Math.max(S.jump.landMax, speed * S.jump.landPerSpeed); }
  function onStep() { sp.jump.v -= S.bob.stepKick * st.bobAmp; }

  /**
   * in: { dt, player, def, vm, ads (0..1), sprint (0..1), draw (0..1, 1 = lowered) }
   * Writes root.position / root.quaternion.
   */
  function update(root, i) {
    const { dt, player, def, vm } = i;
    const W = S.sway, B = S.bob, feel = def.feel, V = def.view;
    st.time += dt;
    const swayK = (1 - i.ads * (1 - S.ads.swayScale)) * feel.sway;
    const bobK = (1 - i.ads * (1 - S.ads.swayScale)) * feel.bob;

    // ---- look sway (lag behind camera rotation) ----
    const yaw = player?.yaw ?? 0, pitch = player?.pitch ?? 0;
    if (st.prevYaw === null) { st.prevYaw = yaw; st.prevPitch = pitch; }
    let dYaw = yaw - st.prevYaw;
    if (dYaw > Math.PI) dYaw -= Math.PI * 2; else if (dYaw < -Math.PI) dYaw += Math.PI * 2;
    const dPitch = pitch - st.prevPitch;
    st.prevYaw = yaw; st.prevPitch = pitch;
    const yawVel = dt > 0 ? dYaw / dt : 0, pitchVel = dt > 0 ? dPitch / dt : 0;
    const cl = THREE.MathUtils.clamp;
    sp.swayYaw.update(dt, W.stiffness, W.damping, cl(-yawVel * W.lookLag, -W.lookLagMax, W.lookLagMax) * swayK);
    sp.swayPitch.update(dt, W.stiffness, W.damping, cl(-pitchVel * W.lookLag, -W.lookLagMax, W.lookLagMax) * swayK);
    sp.swayX.update(dt, W.stiffness, W.damping, cl(yawVel * W.posLag, -W.posLagMax, W.posLagMax) * swayK);
    sp.swayY.update(dt, W.stiffness, W.damping, cl(-pitchVel * W.posLag, -W.posLagMax, W.posLagMax) * swayK);

    // ---- movement: bob, strafe tilt, sag ----
    const v = player?.velocity;
    const grounded = player?.isGrounded ?? true;
    const hSpeed = v ? Math.hypot(v.x, v.z) : 0;
    const sprinting = !!player?.isSprinting;
    const walkSpeed = 4.2;
    const ampTarget = grounded && !player?.isSliding ? Math.min(hSpeed / walkSpeed, 1) * (sprinting ? B.sprintScale : 1) : 0;
    st.bobAmp += (ampTarget - st.bobAmp) * (1 - Math.exp(-8 * dt));
    st.bobPhase += (hSpeed * dt / (sprinting ? B.strideSprint : B.strideWalk)) * Math.PI;
    const ph = st.bobPhase;
    const bx = Math.sin(ph) * B.x * st.bobAmp * bobK;
    const by = (Math.cos(2 * ph) - 1) * 0.5 * B.y * st.bobAmp * bobK;
    const broll = Math.sin(ph) * B.roll * st.bobAmp * bobK;
    // velocity in view space
    let vRight = 0, vFwd = 0;
    if (v) {
      const s = Math.sin(yaw), c = Math.cos(yaw);
      vRight = (v.x * c - v.z * s) / walkSpeed;
      vFwd = (-v.x * s - v.z * c) / walkSpeed;
    }
    st.roll += (cl(-vRight, -1.3, 1.3) * W.strafeRoll * swayK - st.roll) * (1 - Math.exp(-6 * dt));
    st.moveX += (cl(-vRight, -1.3, 1.3) * 0.006 * swayK - st.moveX) * (1 - Math.exp(-6 * dt));
    st.moveZ += (cl(vFwd, -1, 1.6) * 0.006 * swayK - st.moveZ) * (1 - Math.exp(-6 * dt));

    // breathing drift (gun-only models have no idle clip)
    const br = W.idleBreath * feel.breath * (1 - i.ads * (1 - (S.ads.breathScale ?? 0))); // nothing may move the sights off the aim point in ADS
    const bX = Math.sin(st.time * 1.1) * br, bY = Math.sin(st.time * 1.7) * br * 0.7, bP = Math.sin(st.time * 0.9) * br * 1.6;

    // ---- springs ----
    sp.jump.update(dt, S.jump.stiffness, S.jump.damping);
    const K = S.kickSpring;
    sp.kickZ.update(dt, K.stiffness, K.damping);
    sp.kickPitch.update(dt, K.stiffness, K.damping);
    sp.kickYaw.update(dt, K.stiffness, K.damping);
    sp.kickRoll.update(dt, K.stiffness, K.damping);

    // ---- compose local offsets (camera space) ----
    const s = easeInOut(i.sprint), d = easeInOut(i.draw);
    const sP = V.sprintPos, sR = V.sprintRot, dP = V.drawPos, dR = V.drawRot;
    _p.set(
      sp.swayX.x + bx + st.moveX + bX + sP[0] * s + dP[0] * d,
      sp.swayY.x + by + sp.jump.x * (1 - i.ads * (1 - S.ads.swayScale)) - Math.min(hSpeed / walkSpeed, 1) * W.moveDrop * swayK + bY + sP[1] * s + dP[1] * d,
      sp.kickZ.x + st.moveZ + sP[2] * s + dP[2] * d,
    );
    _e.set(
      sp.swayPitch.x + sp.kickPitch.x + bP + sR[0] * s + dR[0] * d,
      sp.swayYaw.x + sp.kickYaw.x + sR[1] * s + dR[1] * d,
      st.roll + broll + sp.kickRoll.x + sR[2] * s + dR[2] * d,
      'YXZ',
    );
    _q.setFromEuler(_e);

    // ---- ADS (outermost) + rotation about the gun pivot ----
    const a = i.ads;
    _qa.slerpQuaternions(IDENT, vm.ads.q, a);
    _t.copy(vm.ads.t).multiplyScalar(a);
    // position = adsT + adsQ * (pivot - R * pivot) + offsets
    _p2.copy(vm.pivot).applyQuaternion(_q).negate().add(vm.pivot).applyQuaternion(_qa);
    root.position.copy(_t).add(_p2).add(_p);
    root.quaternion.copy(_qa).multiply(_q);
  }

  function reset() { for (const k in sp) sp[k].reset(); st.prevYaw = null; st.roll = st.moveX = st.moveZ = 0; }

  return { update, kick, onJump, onLand, onStep, reset, state: st, springs: sp };
}

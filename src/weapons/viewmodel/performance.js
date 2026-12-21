// Camera-space acting for the shared gloves: recoil, the pump stroke, inspect
// and handing over to the reload takes. Every pose is sampled from clip time.
import * as T from 'three';
import { reloadRig } from './reload.js';

const smooth = (a, b, t) => T.MathUtils.smoothstep(t, a, b);
const pulse = (a, b, c, t) => smooth(a, b, t) * (1 - smooth(b, c, t));
const hold = (a, b, c, d, t) => smooth(a, b, t) * (1 - smooth(c, d, t));

// Recoil: pitch strength and settling time.
const recoil = {
  pistol: [0.102, 0.18],
  ember: [0.065, 0.15],
  uzi: [0.062, 0.115],
  mp5: [0.052, 0.11],
  p90: [0.048, 0.105],
  ak: [0.083, 0.17],
  m4a1: [0.064, 0.145],
  garand: [0.122, 0.27],
  double: [0.16, 0.34],
  pump: [0.135, 0.31],
  auto: [0.106, 0.205],
  sniper: [0.145, 0.36],
};
// Parts that travel with each shot. Magazines and barrels stay put.
const cyclers = { pistol: 0.032, ember: 0.016, garand: 0.016 };

export function performanceRig(id, model, pose, actor, anchor) {
  const motion = model.getObjectByName('Motion');
  const [strength, recovery] = recoil[id];
  const reload = reloadRig(id, model, pose, actor, anchor);
  const { left } = actor, elbow = new T.Vector3();
  const shotP = new T.Vector3(), shotQ = new T.Quaternion(), euler = new T.Euler();

  function perform(s, since, dt = 0) {
    const inspecting = s.action?.clip === 'inspect';
    const inspect = inspecting ? Math.sin(Math.PI * Math.min(1, s.action.t / 2.4)) ** 2 : 0;
    const turn = inspect * Math.cos(2.7 * (s.action?.t ?? 0));
    const kick =
      (pulse(0, recovery * 0.22, recovery, since) - 0.12 * pulse(recovery * 0.67, recovery, recovery * 1.52, since)) *
      (1 - s.ads * 0.65);
    if (motion) {
      motion.position.set(0, 0, 0);
      motion.quaternion.identity();
    }
    actor.arm.L = actor.arm.R = 0;
    pose.position.set(0, 0, 0);
    pose.quaternion.identity();
    reload.idle();
    const active = reload.perform(s.reload, since, s.ads);

    // Recoil and inspect sit on top of whatever the hands are doing.
    shotQ.setFromEuler(euler.set(strength * kick + 0.28 * inspect, -0.64 * inspect, 0.48 * turn + 0.025 * kick, 'YXZ'));
    pose.quaternion.multiply(shotQ);
    pose.position.add(shotP.set(-0.13 * inspect, 0.02 * inspect, 0.019 * kick - 0.075 * inspect));
    if (motion && !s.reload) {
      const flick = pulse(0, 0.032, Math.min(0.123, recovery), since);
      if (id === 'pump') {
        const slide = hold(0.1, 0.295, 0.34, 0.59, since);
        motion.position.z = 0.071 * slide;
        left.position.z += 0.071 * slide;
        pose.rotation.x -= 0.046 * slide;
        pose.position.z += 0.012 * slide;
      } else if (cyclers[id]) motion.position.z = flick * cyclers[id];
      else if (id !== 'double' && id !== 'p90') motion.rotation.x = 0.025 * flick;
    }
    const easing = reload.blend(s.reload, dt, active);
    const moving = active || easing;
    actor.flex(pose, moving || inspect > 0, 'relaxed', 0, 0, 0, id);
    if (moving) {
      actor.pose('L', reload.fingers.L);
      actor.pose('R', reload.fingers.R);
      for (const side of ['L', 'R']) {
        if (actor.arm[side] > 0) actor.flex.arm(side, elbow.copy(actor.arm.elbow[side]).applyMatrix4(actor.arm.camera), actor.arm[side]);
      }
    }
  }
  return { perform, motion, reload, reset: reload.reset, dispose: reload.dispose };
}

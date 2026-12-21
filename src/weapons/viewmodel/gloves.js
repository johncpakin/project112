import { Quaternion, Vector3 } from 'three';
import { grips } from './grips.js';

// Offsets from the sculpt in the glove's frame, from the base to the tip of
// each digit. Positive flexion around local Z closes the fingers. The thumb
// moves oppositely. Splay is applied at the base knuckles only.
const poses = {
  reach: [
    [-0.5, -0.86, -0.79],
    [-0.46, -0.76, -0.71],
    [-0.38, -0.68, -0.58],
    [-0.3, -0.59, -0.52],
    [0.47, -0.05, -0.18],
  ],
  wrap: [
    [-0.17, -0.18, -0.33],
    [-0.12, -0.12, -0.24],
    [-0.18, -0.18, -0.29],
    [-0.3, -0.3, -0.33],
    [0.92, -0.23, -0.17],
  ],
};
poses.relaxed = [...poses.wrap.slice(0, 4), [0.58, -0.58, -0.32]];
const fan = [0.115, 0.04, -0.04, -0.15, -0.12];
const x = new Vector3(1, 0, 0);
const y = new Vector3(0, 1, 0);
const z = new Vector3(0, 0, 1);
const scratch = new Quaternion(),
  parent = new Quaternion(),
  dir = new Vector3();

// Convert the glove axes into the exported bones' different local frames once.
// Each sample starts at bind so scrubbing and a cancelled gesture can't accumulate twist.
export function gloveControls(scene) {
  const bones = [];
  const fitted = !!scene.getObjectByName('Fingerless_L');
  const opposition = new Vector3(0.62, 0.7, 0.56).normalize();
  for (const [digit, name] of ['Index', 'Middle', 'Ring', 'Little', 'Thumb'].entries()) {
    parent.copy(scene.getObjectByName('Palm_L').quaternion);
    for (let segment = 0; segment < 3; segment++) {
      const joint = scene.getObjectByName(name + '_0' + (segment + 1) + '_L');
      const inverse = parent.clone().invert();
      bones.push({
        joint,
        digit,
        segment,
        bind: joint.quaternion.clone(),
        curl: (fitted && digit === 4 ? opposition : z).clone().applyQuaternion(inverse),
        spread: y.clone().applyQuaternion(inverse),
      });
      parent.multiply(joint.quaternion);
    }
  }
  // Align each phalanx separately. A single rotation at the base leaves
  // the tip sticking out when the camera looks down the length of the hand.
  const thumb = bones.filter((b) => b.digit === 4);
  if (fitted) {
    const direction = scene
      .getObjectByName('Grip_L')
      .quaternion.clone()
      .multiply(scene.getObjectByName('Palm_L').quaternion);
    const source = [new Vector3(2, 11, -25), new Vector3(5, 11, -20), new Vector3(12, 0, -21)];
    const aim = [new Vector3(10, 16, -21), new Vector3(6, 15, -16), new Vector3(2, 9, -22)];
    const rest = scene.getObjectByName('Grip_L').quaternion.clone();
    const neutral = direction.clone();
    for (let i = 0; i < thumb.length; i++) {
      const b = thumb[i];
      const from = source[i].normalize().applyQuaternion(rest);
      const correction = new Quaternion().setFromUnitVectors(from, aim[i].normalize());
      const q = direction.clone().invert().multiply(correction);
      // Convert a target expressed in the glove frame back to this joint.
      neutral.multiply(b.bind);
      b.tucked = q.multiply(neutral);
      direction.multiply(b.tucked);
    }
  }
  const brace = [];
  const right = fitted ? ['Index', 'Middle', 'Ring', 'Little'] : ['Index', 'Thumb'];
  for (const name of right) {
    parent.copy(scene.getObjectByName('Palm_R').quaternion);
    for (let i = 0; i < 3; i++) {
      const joint = scene.getObjectByName(name + '_0' + (i + 1) + '_R');
      const bind = joint.quaternion.clone();
      const inverse = parent.clone().invert();
      const axis = y.clone().applyQuaternion(inverse);
      brace.push({ joint, bind, axis });
      parent.multiply(bind);
    }
  }
  const sleeves = ['L', 'R'].map((side) => {
    const joint = scene.getObjectByName('Sleeve_' + side);
    const control = scene.getObjectByName('Grip_' + side);
    const palm = joint.parent.quaternion;
    const axis = y.clone().applyQuaternion(joint.quaternion);
    const neutral = axis.clone().applyQuaternion(palm).applyQuaternion(control.quaternion);
    return { joint, control, palm, axis, neutral, bind: joint.quaternion.clone() };
  });
  let dirty = false,
    lastProfile;
  // Direct control. Four fingers x three curls, fan, then the thumb's swing,
  // opposition and two bends, in radians from the sculpted pose. Null rests.
  const controls = { L: jointControls(scene, 'L'), R: jointControls(scene, 'R') };
  const flex = (pose, moving, shape, contact, release, tuck, id) => {
    const profile = fitted && grips[id];
    if (profile && profile !== lastProfile) {
      for (const [i, b] of brace.entries()) {
        b.joint.quaternion.copy(b.bind).premultiply(scratch.setFromAxisAngle(b.axis, 0.01 * profile[1][i]));
      }
    }
    if (!moving && !dirty && lastProfile === profile) return;
    lastProfile = profile;
    const closing = poses[shape];
    if (!fitted) for (const b of brace) b.joint.quaternion.copy(b.bind);
    for (const b of bones) {
      const { joint, bind, digit, segment } = b;
      joint.quaternion.copy(bind);
      if (profile && digit < 4 && profile[0].length) {
        const settle = Math.max(0, 1 - release * 2 - contact);
        joint.quaternion.premultiply(scratch.setFromAxisAngle(b.curl, 0.01 * profile[0][digit * 3 + segment] * settle));
      }
      if (!moving) continue;
      // The index leads on release. The little finger closes first.
      const amount = release * (1 + (1 - release) * (0.36 - 0.21 * digit));
      const hold = closing[digit][segment];
      // The fingerless model has a different thumb axis and contact pose.
      const angle = fitted && digit === 4 && shape === 'wrap'
        ? hold * Math.min(1.32, contact + release * 5)
        : poses.reach[digit][segment] * amount + hold * contact;
      joint.quaternion.premultiply(scratch.setFromAxisAngle(b.curl, angle));
      if (segment === 0) joint.quaternion.premultiply(scratch.setFromAxisAngle(b.spread, fan[digit] * amount));
      if (b.tucked && tuck > 0) joint.quaternion.slerp(b.tucked, tuck);
    }
    for (const s of sleeves) {
      s.joint.quaternion.copy(s.bind);
      if (!moving && !fitted) continue;
      // Correct only elbow direction. Rolling the hand must still roll the
      // cuff and watch about the forearm.
      parent.copy(pose.quaternion).multiply(s.control.quaternion).multiply(s.palm);
      dir.copy(s.neutral).applyQuaternion(parent.invert());
      s.joint.quaternion.premultiply(scratch.setFromUnitVectors(s.axis, dir));
    }
    dirty = moving;
  };
  // Point the forearm at an elbow instead of keeping the rest angle, so the
  // sleeve always leaves the frame the way an attached arm would. The wrist
  // gives up to `bend` radians and the rest of the turn is refused.
  const wristAxis = { L: new Vector3(-1, -0.05, 0.05), R: new Vector3(0.05, 0.141, 0.989) };
  const twist = Object.fromEntries(['L', 'R'].map((side) => [side, ['Mid', 'Elbow'].map((k) => scene.getObjectByName('Forearm_' + k + '_' + side))]));
  const along = new Vector3(), inner = new Vector3(), level = new Vector3(), facing = new Quaternion();
  const outward = new Vector3(), straight = new Vector3(), turnTo = new Quaternion();
  flex.arm = (side, elbow, weight, up = y, bend = 1.1) => {
    if (weight <= 0) return;
    const s = sleeves[side === 'L' ? 0 : 1];
    const { control, joint } = s;
    // Both in the glove's frame. The palm bone is the sleeve's parent.
    dir.copy(elbow).sub(control.position).applyQuaternion(parent.copy(control.quaternion).invert());
    dir.sub(outward.copy(joint.position).applyQuaternion(s.palm).add(joint.parent.position)).normalize();
    straight.copy(wristAxis[side]).normalize();
    // The elbow gives way to the hand for part of the turn and the wrist takes
    // what is left. An arm hangs from the shoulder, so the forearm may only
    // give way while it still runs downhill to the elbow.
    level.copy(up).applyQuaternion(parent);
    const angle = dir.angleTo(straight), hang = Math.max(-0.42, dir.dot(level));
    if (angle > 1e-4) {
      scratch.setFromUnitVectors(straight, dir);
      dir.copy(straight).applyQuaternion(turnTo.identity().slerp(scratch, 0.6));
      const drop = dir.dot(level);
      if (drop > hang) {
        // Keep its heading and lower it until it hangs.
        dir.addScaledVector(level, -drop).normalize().multiplyScalar(Math.sqrt(1 - hang * hang)).addScaledVector(level, hang);
      }
      s.angle = dir.angleTo(straight);
      if (s.angle > bend) {
        scratch.setFromUnitVectors(straight, dir);
        dir.copy(straight).applyQuaternion(turnTo.identity().slerp(scratch, bend / s.angle));
        s.angle = bend;
      }
    } else s.angle = angle;
    dir.applyQuaternion(parent.copy(s.palm).invert());
    const sign = s.out ??= Math.sign(outward.copy(s.axis).applyQuaternion(s.palm).dot(straight)) || 1;
    turnTo.copy(s.bind).premultiply(scratch.setFromUnitVectors(outward.copy(s.axis).multiplyScalar(sign), dir));
    joint.quaternion.slerp(turnTo, weight);
    // The radius crosses the ulna: the cuff keeps the whole roll of the hand,
    // the middle of the forearm half of it and the elbow none.
    if (twist[side][0]) {
      facing.copy(control.quaternion).multiply(s.palm).multiply(joint.quaternion);
      along.copy(y).applyQuaternion(facing);
      inner.copy(x).applyQuaternion(facing);
      level.copy(up).addScaledVector(along, -up.dot(along)).normalize();
      let roll = Math.atan2(outward.crossVectors(level, inner).dot(along), level.dot(inner));
      // A hand turned right over has no nearer way round, so relax toward none
      // instead of flipping from one full turn to the other.
      const past = Math.min(1, Math.max(0, (Math.abs(roll) - 1.4) / (Math.PI - 1.4)));
      roll *= 1 - past * past * (3 - 2 * past);
      twist[side][0].quaternion.setFromAxisAngle(y, -0.5 * roll * weight);
      twist[side][1].quaternion.setFromAxisAngle(y, -roll * weight);
    }
    dirty = true;
  };
  flex.bend = (side) => sleeves[side === 'L' ? 0 : 1].angle ?? 0;
  flex.set = (side, angles) => {
    controls[side](angles);
    if (angles) dirty = true;
  };
  return flex;
}

const spreads = [1, 0.25, -0.45, -1.15];
function jointControls(scene, side) {
  // Curl, palm normal and finger axes of each glove. See docs/blackwood/arms.md.
  const [curl, normal, along] = side === 'L' ? [z, y, x] : [y, new Vector3(-1, 0, 0), new Vector3(0, 0, -1)];
  const joints = [];
  for (const [digit, name] of ['Index', 'Middle', 'Ring', 'Little', 'Thumb'].entries()) {
    parent.copy(scene.getObjectByName('Palm_' + side).quaternion);
    for (let segment = 0; segment < 3; segment++) {
      const joint = scene.getObjectByName(name + '_0' + (segment + 1) + '_' + side);
      const inverse = parent.clone().invert();
      const turn = (axis) => axis.clone().applyQuaternion(inverse);
      joints.push({ joint, digit, segment, bind: joint.quaternion.clone(), curl: turn(curl), normal: turn(normal), along: turn(along) });
      parent.multiply(joint.quaternion);
    }
  }
  const spin = (q, axis, angle) => q.premultiply(scratch.setFromAxisAngle(axis, angle));
  return (angles) => {
    for (const j of joints) {
      const q = j.joint.quaternion.copy(j.bind);
      if (!angles) continue;
      if (j.digit < 4) {
        spin(q, j.curl, angles[j.digit * 3 + j.segment]);
        if (j.segment === 0) spin(q, j.normal, 0.1 * angles[12] * spreads[j.digit]);
      } else if (j.segment === 0) {
        spin(q, j.curl, angles[13]);
        spin(q, j.along, angles[14]);
      } else spin(q, j.curl, angles[14 + j.segment]);
    }
  };
}

import { Quaternion, Vector3 } from 'three';
import { grips, reloadGrips } from './grips.js';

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
  pinch: [
    [0.09, 0.15, -0.16],
    [0.12, 0.22, 0.02],
    [0.22, 0.21, 0.18],
    [0.32, 0.17, 0.2],
    [-0.15, -0.13, -0.11],
  ],
  narrow: [
    [0.03, 0.06, 0.08],
    [0.05, 0.1, 0.1],
    [0.08, 0.09, 0.11],
    [0.11, 0.08, 0.12],
    [0.18, -0.09, -0.05],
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
        across: digit === 4 && segment === 0 ? x.clone().applyQuaternion(inverse) : null,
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
  // The index lifts off the trigger and the thumb braces against the
  // receiver while the support hand is busy. Cache the local targets here.
  const right = fitted ? ['Index', 'Middle', 'Ring', 'Little'] : ['Index', 'Thumb'];
  for (const name of right) {
    parent.copy(scene.getObjectByName('Palm_R').quaternion);
    for (let i = 0; i < 3; i++) {
      const joint = scene.getObjectByName(name + '_0' + (i + 1) + '_R');
      const bind = joint.quaternion.clone();
      const inverse = parent.clone().invert();
      const axis = y.clone().applyQuaternion(inverse);
      const target = bind.clone();
      if (!fitted) {
        const angle = name === 'Index' ? [-0.76, -0.88, -0.91][i] : [0.05, -0.02, -0.03][i];
        target.premultiply(scratch.setFromAxisAngle(axis, angle));
        const tilt = name === 'Index' ? [0.19, 0.03, -0.08][i] : [0.16, 0.15, -0.18][i];
        target.premultiply(scratch.setFromAxisAngle(x.clone().applyQuaternion(inverse), tilt));
      }
      brace.push({ joint, bind, axis, target });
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
  return (pose, moving, shape, contact, release, samples, tuck = 0, id, stage = 0) => {
    const profile = fitted && grips[id];
    if (profile && profile !== lastProfile) {
      for (const [i, b] of brace.entries()) {
        b.joint.quaternion.copy(b.bind).premultiply(scratch.setFromAxisAngle(b.axis, 0.01 * profile[1][i]));
      }
    }
    if (!moving && !dirty && lastProfile === profile) return;
    lastProfile = profile;
    const grip = !fitted && reloadGrips[id];
    const closing = grip || poses[shape];
    const wrap = grip && shape === 'wrap' && id !== 'garand';
    const weight = wrap ? 1 - (1 - contact) ** 2 : contact;
    if (!fitted) {
      for (const b of brace) b.joint.quaternion.copy(b.bind).slerp(b.target, stage);
    }
    for (const b of bones) {
      const { joint, bind, digit, segment } = b;
      joint.quaternion.copy(bind);
      if (profile && digit < 4 && profile[0].length) {
        const settle = Math.max(0, 1 - release * 2 - contact);
        joint.quaternion.premultiply(scratch.setFromAxisAngle(b.curl, 0.01 * profile[0][digit * 3 + segment] * settle));
      }
      if (!moving) continue;
      // The index leads on release. The little finger closes first.
      // The reference stores travel, not a compatible bind rotation. Preserve
      // its individual knuckle timing only while the hand is free to move.
      const travel = samples ? samples[14 + digit * 3 + segment] * 0.01 : 0;
      const amount = release * (1 + (1 - release) * (0.36 - 0.21 * digit) + 0.24 * travel * (1 - contact));
      const hold = closing[digit][segment];
      // The fingerless model has a different thumb axis and contact pose.
      const angle = fitted && digit === 4 && shape === 'wrap'
        ? hold * Math.min(1.32, contact + release * 5)
        : poses.reach[digit][segment] * amount + hold * weight * (grip ? 0.01 : 1);
      joint.quaternion.premultiply(scratch.setFromAxisAngle(b.curl, angle));
      // Oppose at the thumb saddle before the pads close. Keep the pad
      // flush with the broad face of a rifle magazine until the fingers clear.
      if (wrap && b.across) {
        const oppose = weight + (1 - weight) * release * 0.7;
        joint.quaternion.premultiply(scratch.setFromAxisAngle(b.across, -0.84 * oppose));
      }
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
}

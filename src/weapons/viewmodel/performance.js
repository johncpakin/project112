// Camera-space acting for the shared gloves and the decorative Motion nodes.
// Every pose is sampled from clip time, including the studio's backwards scrub.
import * as T from 'three';
import { handSamples } from './handSamples.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const smooth = (a, b, t) => T.MathUtils.smoothstep(t, a, b);
const pulse = (a, b, c, t) => smooth(a, b, t) * (1 - smooth(b, c, t));
const hold = (a, b, c, d, t) => smooth(a, b, t) * (1 - smooth(c, d, t));
const V = T.Vector3;
const chamberReach = (beat, t) => hold(beat - 0.4, beat - 0.105, beat + 0.034, beat + 0.36, t);
const chamberPinch = (beat, t) => hold(beat - 0.43, beat - 0.29, beat - 0.085, beat + 0.055, t);
const isExitCue = (e) => e[1] === 'magOut';
const isSlideCue = (e) => e[1] === 'slide';
const origin = new V();
const hinge = new V(0, 0.043, -0.115);

// Screen staging: pitch, yaw, roll, horizontal shift, lift, depth, kick, settling time.
const takes = {
  pistol: [0.33, 0.47, -0.63, -0.052, 0.107, -0.045, 0.102, 0.18],
  ember: [0.17, 0.68, -0.35, -0.061, 0.096, -0.04, 0.065, 0.15],
  uzi: [0.3, 0.43, -0.76, -0.055, 0.13, -0.09, 0.062, 0.115],
  mp5: [0.16, 0.57, -0.63, -0.055, 0.104, -0.058, 0.052, 0.11],
  p90: [0.01, 0.54, 0.44, -0.064, 0.062, -0.095, 0.048, 0.105],
  ak: [0.13, 0.72, -0.56, -0.03, 0.099, -0.064, 0.083, 0.17],
  m4a1: [0.25, 0.52, -0.36, -0.038, 0.09, -0.054, 0.064, 0.145],
  garand: [-0.015, 0.43, 0.29, -0.02, 0.075, -0.106, 0.122, 0.27],
  double: [0.12, 0.43, 0.13, -0.024, 0.125, -0.113, 0.16, 0.34],
  pump: [0.2, 0.57, -0.91, -0.034, 0.087, -0.045, 0.135, 0.31],
  auto: [0.09, 0.5, -0.52, -0.047, 0.099, -0.049, 0.106, 0.205],
  sniper: [0.22, 0.68, -0.38, -0.047, 0.103, -0.115, 0.145, 0.36],
};
// Visual centres in the artists' rest space. Each row ends in a different
// sideways sweep and roll, so even related props have different arcs.
const travel = {
  mp5: [0, -0.072, -0.133, -0.18, -0.45],
  ak: [0, -0.064, -0.135, -0.24, -0.67],
  m4a1: [0, -0.064, -0.128, -0.135, -0.12],
  uzi: [0, -0.094, 0.011, -0.19, -0.38],
  sniper: [0, -0.024, -0.112, -0.21, -0.27],
  pistol: [0, -0.088, 0, -0.185, -0.34],
  ember: [0, -0.075, 0.005, -0.21, -0.63],
};

// One vertex-coloured draw per visible pickup. All shapes are closed artwork.
function propDetail(id) {
  const parts = [];
  function paint(g, color) {
    const c = new T.Color(color),
      p = g.attributes.position;
    const rgb = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) c.toArray(rgb, i * 3);
    g.setAttribute('color', new T.BufferAttribute(rgb, 3));
    parts.push(g.index ? g.toNonIndexed() : g);
  }
  if (['double', 'pump', 'auto'].includes(id)) {
    const ring = (r, h, y, c) => paint(new T.CylinderGeometry(r, r, h, 20).translate(0, y, 0).rotateX(Math.PI / 2), c);
    ring(0.012, 0.055, -0.004, 0xb32e1e);
    ring(0.0122, 0.002, 0.012, 0xe69d4b);
    ring(0.0127, 0.012, 0.028, 0xc48c45);
    ring(0.0138, 0.002, 0.034, 0xe5b674);
    ring(0.006, 0.001, 0.035, 0x71412a);
    ring(0.004, 0.001, 0.036, 0xe3bd89);
  } else {
    const warm = id === 'garand',
      accent = id === 'ember' ? 0x58e5f3 : 0xb98b4a;
    const block = (w, h, d, x, y, z, c) => paint(new RoundedBoxGeometry(w, h, d, 2, 0.002).translate(x, y, z), c);
    const width = warm ? 0.057 : 0.034;
    block(width, 0.078, 0.049, 0, 0, 0, 0x3b4348);
    block(width + 0.004, 0.009, 0.053, 0, -0.036, 0, 0x24282c);
    block(width + 0.001, 0.004, 0.05, 0, -0.023, 0, accent);
    for (let i = -1; i <= 1; i++) block(0.006, 0.05, 0.003, i * width * 0.27, 0.009, 0.025, 0x20272a);
    block(width - 0.003, 0.006, 0.043, 0, 0.04, 0, accent);
  }
  const geometry = mergeGeometries(parts);
  const m = new T.Mesh(geometry, new T.MeshStandardMaterial({ vertexColors: true, metalness: 0.48, roughness: 0.38 }));
  m.name = 'GestureDetail';
  m.visible = false;
  return m;
}

// Local hand frames measured on the exported art. Each frame sits on
// the moving mesh, so contact is rigid throughout its entire curved path.
// Centre, lean and the offset of the palm from the centre line.
const contacts = {
  ak: [-0.079, -0.143, 0.433, 0.015, -0.021],
  m4a1: [-0.082, -0.13, 0.29, 0.015, -0.021],
  mp5: [-0.094, -0.137, 0.397, 0.001, -0.007],
  sniper: [-0.042, -0.113, 0, 0.010, -0.024],
  uzi: [-0.109, 0.011, 0, 0.001, -0.009],
  pistol: [-0.088, 0, 0, 0.004, -0.008],
  ember: [-0.075, 0.005, 0, 0.004, -0.008],
};

export function performanceRig(id, model, pose, actor) {
  const motion = model.getObjectByName('Motion');
  const [pitch, yaw, roll, x, y, z, strength, recovery] = takes[id];
  const arc = travel[id];
  const side = id === 'pistol' || id === 'ember';
  const centre = arc ? new V(...arc.slice(0, 3)) : null;
  const detail = !arc || side ? propDetail(id) : null;
  const second = id === 'double' ? detail.clone() : null;
  if (detail) pose.add(detail);
  if (second) pose.add(second);
  const target = new V(),
    offset = new V(),
    point = new V(),
    rot = new T.Quaternion(),
    euler = new T.Euler();
  const left = actor.left;
  const sample = new Float32Array(handSamples[0].length);
  const sourceRotation = new T.Quaternion(),
    mixRotation = new T.Quaternion();
  const wrist = new T.Quaternion(),
    contact = new V();
  const frame = contacts[id];
  const wide = id === 'ak' || id === 'm4a1' || id === 'sniper';
  const grip = new T.Quaternion();
  if (frame) {
    grip.setFromEuler(euler.set(Math.PI / 2 + frame[2], 0, -Math.PI / 2));
    contact.set(frame[3], frame[4], 0).applyQuaternion(grip);
    contact.y += frame[0];
    contact.z += frame[1];
  }
  function transform(node, pivot, q, shift) {
    node.quaternion.copy(q);
    node.position.copy(pivot).applyQuaternion(q).negate().add(pivot).add(shift);
  }
  function present(node, p, rx, ry, rz) {
    node.visible = true;
    node.position.copy(p);
    node.rotation.set(rx, ry, rz, 'YXZ');
  }
  // The glove curls around its Z axis. Nest each shell between index and
  // thumb, then let it slip forward out of the fingers as it seats.
  function cradle(position, rotation, reach) {
    point.set(0, 0, 0.022).applyQuaternion(rotation).add(position);
    left.position.lerp(point, reach);
    left.quaternion.slerp(rotation, reach);
  }
  // Chamber coordinates rotate with the open barrels. The same frame
  // guides the hand in, then holds the shell while the barrels close.
  function chamber(side, depth) {
    return target.set(side * 0.018, 0.075, -0.116 + depth).sub(hinge).applyQuaternion(rot).add(hinge);
  }
  function perform(s, since) {
    const r = s.reload,
      spec = r?.spec,
      t = r?.clipT ?? r?.t ?? 0,
      end = spec?.duration ?? r?.duration ?? 1;
    const beat = spec?.ammoAt ?? spec?.insertAt ?? spec?.inserts?.[0] ?? end * 0.62;
    const inspecting = s.action?.clip === 'inspect';
    const inspect = inspecting ? Math.sin(Math.PI * Math.min(1, s.action.t / 2.4)) ** 2 : 0;
    const turn = inspect * Math.cos(2.7 * (s.action?.t ?? 0));
    const kick =
      (pulse(0, recovery * 0.22, recovery, since) - 0.12 * pulse(recovery * 0.67, recovery, recovery * 1.52, since)) *
      (1 - s.ads * 0.65);
    let shape = 'narrow';
    let stage = 0,
      accent = 0,
      open = 0,
      pinch = 0;
    let carried = null, seated = 0;
    if (detail) detail.visible = false;
    if (second) second.visible = false;
    if (motion) {
      motion.position.set(0, 0, 0);
      motion.quaternion.identity();
    }
    if (r) {
      const start = r.cycle > 0 ? 1 : smooth(0, Math.min(0.41, end * 0.23), t);
      stage = start * (r.loop != null && !r.last ? 1 : 1 - smooth(end - Math.min(0.5, end * 0.24), end, t));
      accent = pulse(beat - 0.09, beat + 0.042, beat + 0.23, t);
      if (spec?.inserts && !r.interrupted) {
        for (let i = 1; i < spec.inserts.length; i++) {
          const cue = spec.inserts[i];
          accent += pulse(cue - 0.09, cue + 0.042, cue + 0.23, t);
        }
      }
    }
    const lead = r ? pulse(0, 0.105, 0.29, r.t) : 0;
    const settle = r && (r.loop == null || r.last) ? pulse(end - 0.25, end - 0.09, end, t) : 0;
    pose.rotation.set(
      strength * kick + pitch * stage + 0.28 * inspect - 0.061 * lead - 0.04 * settle - 0.035 * accent,
      yaw * stage - 0.64 * inspect + 0.035 * accent,
      roll * stage + 0.48 * turn + 0.025 * kick + 0.052 * lead - 0.047 * settle,
      'YXZ',
    );
    pose.position.set(
      x * stage - 0.13 * inspect + 0.015 * lead,
      y * stage + 0.02 * inspect - 0.012 * lead - 0.013 * accent,
      0.019 * kick + z * stage - 0.075 * inspect + 0.017 * settle,
    );

    if (r) {
      // Retime the two halves of the reference around each model's own
      // contact beat. Apply bracing motion to the whole group so the right
      // fingers never drift relative to the artwork.
      const phase = t < beat ? (0.535 * t) / beat : 0.535 + (0.465 * (t - beat)) / Math.max(0.001, end - beat);
      const frame = T.MathUtils.clamp(phase, 0, 1) * (handSamples.length - 1);
      const i = Math.min(Math.floor(frame), handSamples.length - 2);
      for (let j = 0; j < sample.length; j++)
        sample[j] = T.MathUtils.lerp(handSamples[i][j], handSamples[i + 1][j], frame - i);
      const mix = stage * (wide ? 0.66 : arc ? 0.45 : 0.29);
      sourceRotation.fromArray(sample, 3).normalize();
      pose.quaternion.premultiply(mixRotation.identity().slerp(sourceRotation, mix));
      pose.position.x += sample[0] * mix * 0.00065;
      pose.position.y += sample[1] * mix * 0.001;
      pose.position.z += sample[2] * mix * 0.00045;
    }

    if (id === 'pump') {
      const slide = r ? 0 : hold(0.1, 0.295, 0.34, 0.59, since);
      if (motion) motion.position.z = 0.071 * slide;
      left.position.z += 0.071 * slide;
      pose.rotation.x -= 0.046 * slide;
      pose.position.z += 0.012 * slide;
    } else if (motion && id !== 'double') {
      const flick = pulse(0, 0.032, Math.min(0.123, recovery), since);
      if (side || id === 'garand' || id === 'p90') motion.position.z = flick * (id === 'pistol' ? 0.032 : 0.016);
      else motion.rotation.x = 0.025 * flick;
    }
    if (r && id === 'double') {
      const close = spec?.closeFrom ?? end - 0.6;
      const fold = hold(0.16, 0.56, close + 0.025, close + 0.36, t);
      const angle = -0.84 * fold;
      rot.setFromEuler(euler.set(angle, 0, 0));
      if (motion) transform(motion, hinge, rot, origin);
      left.position.sub(hinge).applyQuaternion(rot).add(hinge);
      left.quaternion.premultiply(rot);
      pose.rotation.x += 0.068 * pulse(0.33, 0.58, 0.88, t) + 0.083 * pulse(close + 0.19, close + 0.37, end, t);
      const first = spec?.inserts?.[0] ?? end * 0.48;
      const next = spec?.inserts?.[1];
      // An interrupted take skips directly to the closing gesture.
      const skip = r.interrupted;
      const time = skip ? first + 0.17 + (t - close) : t;
      const reach = hold(0.38, 0.705, close + 0.015, close + 0.41, t);
      // The second pickup begins before the midpoint of the two beats.
      // Sample both continuously, so the open fingers never snap shut.
      const away = 1 - chamberReach(first, time) - (next && !skip ? chamberReach(next, time) : 0);
      const sign = next && !skip ? 2 * smooth(first + 0.24, next - 0.22, time) - 1 : -1;
      offset.set(-0.18 * away, 0.032 * away, 0.055 * away).add(chamber(sign, 0.048));
      wrist.setFromEuler(euler.set(angle + 0.24 * away, 0.16 * away, 1.18 + 0.45 * away, 'YXZ'));
      cradle(offset, wrist, reach);
      shape = 'pinch';
      pinch = reach * (chamberPinch(first, time) + (next && !skip ? chamberPinch(next, time) : 0));
      open =
        (1 - pinch) *
        (0.94 * pulse(0.36, 0.595, 0.87, t) +
          (next && !skip ? 0.7 * pulse(first + 0.04, first + 0.24, next - 0.19, time) : 0) +
          0.87 * pulse(close - 0.13, close + 0.12, close + 0.49, t));
      for (let i = 0; i < 2; i++) {
        const when = i ? next : first;
        if (!when || (i && skip) || time < when - 0.395 || fold < 0.19) continue;
        const part = i ? second : detail;
        part.visible = true;
        part.position.copy(chamber(i ? 1 : -1, -0.026));
        part.quaternion.copy(rot);
        if (time < when) {
          carried = part;
          seated = smooth(when - 0.105, when, time);
        }
        part.scale.setScalar(smooth(when - 0.395, when - 0.315, time));
      }
    } else if (r && (id === 'auto' || id === 'pump')) {
      const beats = spec?.inserts;
      const local = r.interrupted ? end : t;
      let when = spec?.insertAt ?? end * 0.48;
      if (beats) {
        when = beats[0];
        for (let i = 1; i < beats.length; i++) if (local > (beats[i - 1] + beats[i]) * 0.5) when = beats[i];
      }
      const duration = beats ? 0.385 : Math.min(0.55, when * 0.87);
      const u = hold(when - duration, when - 0.038, when + 0.034, when + duration, local);
      const isAuto = id === 'auto';
      // Roll the palm up to expose the shell and keep the cuff below the port.
      const away = 1 - u;
      target.set(isAuto ? -0.051 : -0.018, isAuto ? -0.062 : -0.014, isAuto ? -0.113 : -0.092);
      offset.set(-0.135 * away, -0.19 * away, 0.055 * away).add(target);
      wrist.setFromEuler(euler.set(0.27 - 0.12 * away, 0.14 + 0.41 * away, 0.79 + 0.24 * away, 'YXZ'));
      // Repeated takes stay connected at the boundary. The last pump
      // stroke waits until the fingers have returned to the fore-end.
      const held = !isAuto && r.last ? stage * (1 - smooth(when + 0.11, end - 0.39, t)) : stage;
      cradle(offset, wrist, held);
      shape = 'pinch';
      pinch = held * hold(when - duration, when - duration * 0.73, when, when + 0.16, local);
      open = held * (1 - pinch) * (0.42 + 0.54 * pulse(when + 0.02, when + 0.2, when + 0.39, local));
      if (local > when - duration && local < when + 0.105 && stage > 0.1) {
        detail.visible = true;
        carried = detail;
        seated = smooth(when, when + 0.105, local);
        detail.quaternion.setFromEuler(euler.set(0.27, 0.14, 0.79, 'YXZ'));
        detail.position.set(0, 0, -0.048).applyQuaternion(detail.quaternion).add(target);
        detail.scale.setScalar(hold(when - duration, when - duration + 0.09, when + 0.01, when + 0.105, local));
      }
      if (!isAuto && r.last) {
        const finish = hold(end - 0.395, end - 0.23, end - 0.19, end - 0.025, t);
        if (motion) motion.position.z = 0.071 * finish;
        left.position.z += 0.071 * finish;
        pose.rotation.x -= 0.05 * finish;
        pose.position.z += 0.013 * finish;
      }
      if (isAuto && motion) motion.position.y = -0.012 * u;
      pose.position.y += 0.012 * u;
    } else if (r && (id === 'garand' || id === 'p90')) {
      const walnut = id === 'garand';
      const reach = hold(0.05, 0.54, beat + 0.29, end - 0.055, t);
      const lift = hold(0.29, beat - 0.36, beat + 0.05, beat + 0.43, t);
      const drop = smooth(beat - 0.78, beat, t);
      const away = smooth(beat + 0.045, beat + 0.48, t);
      const sweep = 1 - drop + away;
      const baseY = walnut ? 0.115 : 0.102,
        baseZ = walnut ? -0.093 : 0.036;
      const carry = pulse(beat - 0.81, beat - 0.29, beat + 0.01, t);
      const scoop = pulse(0.16, beat - 0.78, beat - 0.28, t);
      point.set(
        -0.125 * sweep - 0.114 * scoop,
        baseY + 0.026 * sweep + 0.044 * lift + 0.06 * carry - 0.16 * scoop,
        baseZ - 0.045 * sweep + 0.054 * carry + 0.107 * scoop,
      );
      if (motion) motion.position.z = (walnut ? 0.052 : 0.029) * hold(0.18, 0.51, beat + 0.2, beat + 0.36, t);
      // Continue the push through release. Hiding the seated clip used
      // to snap the wrist up 41 mm in a single frame.
      point.y -= 0.041 * hold(beat - 0.04, beat + 0.15, beat + 0.16, beat + 0.42, t);
      if (t > beat - 0.78 && t < beat + 0.15) {
        present(detail, point, -0.19 * sweep, 0.4 * sweep, 0.26 * sweep);
        detail.scale.setScalar(hold(beat - 0.78, beat - 0.63, beat + 0.07, beat + 0.15, t));
      }
      point.x -= 0.028;
      point.y += 0.032;
      point.z -= 0.008;
      left.position.lerp(point, reach);
      wrist.setFromEuler(euler.set(1.45 + 0.23 * carry, -0.61, -1.77 - 0.24 * drop + 0.18 * away, 'YXZ'));
      left.quaternion.slerp(wrist, reach);
      shape = walnut ? 'wrap' : 'narrow';
      pose.position.y -= 0.018 * pulse(beat - 0.06, beat + 0.11, beat + 0.23, t);
      pinch = reach * lift;
      open = (1 - pinch) * (0.94 * pulse(0.055, 0.32, 0.75, t) + 0.91 * pulse(beat + 0.19, beat + 0.5, end, t));
    } else if (r && arc) {
      const out = spec?.events?.find(isExitCue)?.[0] ?? beat * 0.36;
      const release = beat + Math.min(0.11, (end - beat) * 0.2);
      const reach = hold(0, out * 0.82, release + (end - release) * 0.23, end, t);
      pinch = hold(out * 0.61, out * 0.97, release + (end - release) * 0.14, release + (end - release) * 0.36, t);
      shape = wide ? 'wrap' : 'narrow';
      open =
        0.98 * pulse(0, out * 0.46, out * 0.94, t) + 0.94 * pulse(release, release + (end - release) * 0.45, end, t);
      // Clear the well along its axis first. Only swing and roll the
      // magazine once it is free, and line it up before seating it.
      const span = beat - out;
      const pull = hold(out, out + span * 0.44, beat - span * 0.46, beat, t);
      const free = smooth(0.2, 0.92, pull);
      const wind = free * pulse(out, out + span * 0.48, beat, t);
      offset.set(arc[3] * wind, -0.39 * pull, 0.14 * wind);
      rot.setFromEuler(euler.set(0.19 * free, 0.23 * wind, arc[4] * free, 'YXZ'));
      if (!side && motion) transform(motion, centre, rot, offset);
      if (side) {
        left.visible = true;
        left.position.set(-0.28, -0.46, 0.01);
        if (t > out && t < beat + 0.04) {
          detail.visible = true;
          detail.position.copy(centre).add(offset);
          detail.quaternion.copy(rot);
        }
        const slide = spec?.events?.find(isSlideCue)?.[0];
        if (motion && slide) motion.position.z = 0.028 * hold(0, 0.07, slide - 0.045, slide + 0.045, t);
      }
      // Sample the same transform as the art, including rotation around
      // its local pivot. The open hand approaches from outside the silhouette.
      point.copy(contact).sub(centre).applyQuaternion(rot).add(centre).add(offset);
      left.position.lerp(point, reach);
      left.position.x -= 0.104 * open;
      left.position.y -= 0.022 * open;
      wrist.copy(rot).multiply(grip);
      left.quaternion.slerp(wrist, reach);
      // Rotate through the open pose, then converge exactly on the contact frame.
      left.rotateY(-0.25 * open);
      left.rotateX(0.18 * open);
      pose.rotation.x -= 0.055 * pulse(out - 0.09, out + 0.1, out + 0.3, t);
    }
    if (r && open > 0) {
      // Transfer reach and wrist roll in the free part of the gesture.
      // At contact the per-prop pose takes over completely.
      const mix = open * (1 - pinch) * (wide ? 0.3 : 0.17);
      sourceRotation.fromArray(sample, 10).normalize();
      left.quaternion.premultiply(mixRotation.identity().slerp(sourceRotation, mix));
      left.position.x += Math.min(0, sample[7]) * mix * 0.00065;
      left.position.y += sample[8] * mix * 0.00065;
      left.position.z += sample[9] * mix * 0.00055;
    }
    if (carried) {
      // Follow the final animated hand, including the free wrist roll.
      point.set(0, 0, -0.022).applyQuaternion(left.quaternion).add(left.position);
      carried.position.lerp(point, 1 - seated);
      carried.quaternion.slerp(left.quaternion, 1 - seated);
    }
    actor.flex(pose, !!r || inspect > 0, shape, pinch, open, r ? sample : null, 0, id, stage);
  }
  return { perform, motion, detail, second };
}

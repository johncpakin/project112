// wburton's GLB contains the prop animation only. Sample its authored motion
// directly and compute both wrist frames in the local space of the actor.
import * as T from 'three';
const smooth = (a, b, t) => T.MathUtils.smoothstep(t, a, b);
const hold = (a, b, c, d, t) => smooth(a, b, t) * (1 - smooth(c, d, t));
export function importedPerformance(gltf, pose, actor, anchor) {
  const model = gltf.scene,
    mixer = new T.AnimationMixer(model);
  const tracks = new Map(
    gltf.animations.map((clip) => {
      const action = mixer.clipAction(clip).setLoop(T.LoopOnce, 1);
      action.clampWhenFinished = true;
      action.paused = true;
      action.play();
      return [clip.name, action];
    }),
  );
  const main = model.getObjectByName('Bone_00'),
    moving = model.getObjectByName('Bone002_01');
  const delta = new T.Matrix4(),
    inv = new T.Matrix4(),
    rest = new T.Matrix4(),
    art = new T.Matrix4();
  const q = new T.Quaternion(),
    local = new T.Quaternion(),
    p = new T.Vector3();
  function sample(name, time, amount) {
    const clip = tracks.get(name);
    for (const a of tracks.values()) a.setEffectiveWeight(a === clip ? amount : 0);
    if (name !== 'idle') tracks.get('idle').setEffectiveWeight(1 - amount);
    clip.time = T.MathUtils.clamp(time, 0, clip.getClip().duration - 0.00001);
    mixer.update(0);
    model.updateWorldMatrix(true, true);
    inv.copy(model.matrixWorld).invert();
    delta.multiplyMatrices(inv, main.matrixWorld);
  }
  sample('idle', 0, 1);
  rest.copy(delta).invert();
  const { left, right } = actor;
  function perform(s, since) {
    const r = s.reload,
      inspect = s.action?.clip === 'inspect',
      t = r?.clipT ?? r?.t ?? 0;
    let clip = 'idle',
      time = 0,
      w = 1;
    if (r) {
      clip = r.spec?.clip ?? 'reload';
      // Leave time for the shared hand to move into the shot. The artist
      // clip starts immediately, with the second shape already in flight.
      const lead = clip === 'reload_alt' ? 0.12 : 0.19;
      time = Math.max(0, t - lead * (1 - smooth(lead, 0.56, t)));
    } else if (inspect) {
      clip = 'inspect';
      time = s.action.t;
    } else if (since < tracks.get('fire').getClip().duration) {
      clip = 'fire';
      time = since;
    } else if (s.speed > 0.3 && s.ads < 0.2) {
      clip = s.sprint > 0.5 ? 'run' : 'walk';
      time = (s.time ?? 0) % tracks.get(clip).getClip().duration;
      w = Math.min(0.36, s.speed * 0.08);
    }
    sample(clip, time, w);
    delta.multiply(rest);
    q.setFromRotationMatrix(art.extractRotation(delta));
    right.position.copy(anchor.right).applyMatrix4(delta);
    right.quaternion.copy(q);
    left.position.copy(anchor.left).applyMatrix4(delta);
    left.quaternion.copy(q).multiply(actor.rest);
    let reach = 0,
      contact = 0,
      open = 0,
      tuck = 1;
    if (r) {
      const alt = clip === 'reload_alt';
      const a = alt ? 0.24 : 0.23,
        b = alt ? 1.29 : 1.53;
      // Fold the thumb against the palm before the other fingers settle.
      tuck = 1 - hold(0, 0.14, b + 0.08, b + 0.47, t);
      reach = hold(0.012, a, b, b + 0.65, t);
      contact = hold(a - 0.095, a + 0.02, b, b + 0.23, t);
      open = 0.92 * (hold(0.01, 0.098, 0.104, a, t) + hold(b + 0.01, b + 0.18, b + 0.28, b + 0.62, t));
      art.multiplyMatrices(inv, moving.matrixWorld);
      local.setFromRotationMatrix(delta.extractRotation(art));
      p.set(-0.036, 0.139, -0.02).applyQuaternion(local).add(qpos.setFromMatrixPosition(art));
      local.multiply(grasp);
      p.add(offset.set(0.05, 0.022, -0.021).applyQuaternion(local));
      local.multiply(align);
      left.position.lerp(p, reach);
      left.position.x -= 0.086 * open;
      left.position.y -= (t < a ? 0.112 : 0.042) * open;
      left.quaternion.slerp(local, reach);
    }
    actor.flex(pose, true, 'relaxed', contact, open, null, tuck, 'ak47');
  }
  const align = new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), 0.052);
  const offset = new T.Vector3(),
    qpos = new T.Vector3(),
    grasp = new T.Quaternion().setFromEuler(new T.Euler(-1.2, 0, -Math.PI / 2));
  return { perform, motion: moving, duration: (key) => tracks.get(key)?.getClip().duration };
}

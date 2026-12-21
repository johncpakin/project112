// Use the campaign presentation code and event clock, without a game or audio.
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { sharedActor, createBlackwoodViewModel } from '../../src/weapons/viewmodel/blackwood.js';
import { createRiggedViewModel } from '../../src/weapons/viewmodel/rigged.js';
import { SETTINGS } from '../../src/weapons/config.js';

const actors = new WeakMap();
const models = new Map();
function copyForCamera(root) {
  const model = clone(root);
  model.traverse((o) => {
    if (o.isMesh) o.material = o.material.clone();
  });
  return model;
}
export function playback(def, source, arms, action, hands) {
  if (!actors.has(arms)) actors.set(arms, sharedActor(copyForCamera(arms), SETTINGS.vm));
  const actor = actors.get(arms);
  const key = def.id + arms.uuid;
  actor.scene.visible = hands;
  if (!models.has(key)) {
    const asset = { scene: copyForCamera(source), animations: source.animations };
    models.set(key, createBlackwoodViewModel(def, asset, SETTINGS, actor));
  }
  const vm = models.get(key);
  if (action === 'orbit') {
    vm.reset();
    vm.update(0, { ads: 0 });
    const base = vm.debug.pose.parent;
    base.updateMatrix();
    // Cancel the first-person framing without changing the hand pose.
    const mount = vm.mount;
    mount.matrix.copy(base.matrix).invert();
    mount.matrix.decompose(mount.position, mount.quaternion, mount.scale);
    return { mount };
  }
  vm.mount.position.set(0, 0, 0);
  vm.mount.quaternion.identity();
  vm.mount.scale.setScalar(1);
  const R = def.reload;
  const spec = action === 'short' ? (R.single ?? R.one?.[0] ?? R.tactical) : (R.full ?? R.one?.[0] ?? R.empty);
  const take = Array.isArray(spec) ? spec[0] : spec;
  const rate = take.rate ?? (take.insertAt ? R.oneRate : 1) ?? 1;
  // Sampling is absolute, so the view model must not blend between samples.
  const duration = action === 'inspect' ? vm.clipDuration('inspect') : action === 'fire' ? 0.87 : (take.lastDuration ?? take.duration) / rate;
  const state = { ads: 0, action: null, reload: null };
  if (action === 'inspect') state.action = { clip: 'inspect', t: 0 };
  else if (action !== 'fire') state.reload = { spec: take, duration, last: true };
  return {
    mount: vm.mount,
    actor,
    duration,
    sample(time) {
      const t = Math.min(time, duration);
      if (state.reload) {
        state.reload.t = t;
        state.reload.clipT = t * rate;
        state.reload.loop = take.insertAt ? t / duration : null;
      }
      if (state.action) state.action.t = t;
      if (action === 'fire') vm.fire();
      else vm.reset();
      vm.update(action === 'fire' ? t : 0, state);
    },
  };
}

// The artist's clip owns the entire pose. Sampling at zero delta keeps a
// backward scrub independent of which frame the viewer visited last.
export function originalPlayback(def, gltf, action) {
  const key = def.url;
  if (!models.has(key)) models.set(key, createRiggedViewModel(def, gltf, SETTINGS));
  const vm = models.get(key);
  const R = def.reload;
  const choice = action === 'short' ? (R.one ?? R.tactical) : (R.full ?? R.empty);
  const spec = Array.isArray(choice) ? choice[0] : choice;
  const rate = spec.rate ?? (spec.insertAt ? R.oneRate : 1) ?? 1;
  const reload = action === 'reload' || action === 'short';
  const clip = reload ? spec.clip : action;
  const duration = reload ? spec.duration / rate : vm.clipDuration(clip);
  const mixer = vm.debug.mixer;
  mixer.stopAllAction();
  const name = def.rig?.clips?.[clip] ?? clip;
  const track = mixer.clipAction(gltf.animations.find((c) => c.name === name));
  track.reset().setEffectiveWeight(1).play();
  track.paused = true;
  return {
    mount: vm.mount,
    duration,
    sample(time) {
      track.time = Math.max(0, Math.min(track.getClip().duration - 0.00001, time * (reload ? rate : 1)));
      mixer.update(0);
    },
  };
}

import * as THREE from 'three';
import { importedPerformance } from './imported.js';
import { gloveControls } from './gloves.js';
import { performanceRig } from './performance.js';
import { prepareViewModel, solveAds } from './common.js';

// One skinned actor shared across the entire loadout. A switch moves the actor to
// the selected mount. Background GLB loads must never move the active hands.
export function sharedActor(scene, settings) {
  const left = scene.getObjectByName('Grip_L'),
    right = scene.getObjectByName('Grip_R');
  if (!left || !right) throw new Error('Blackwood avatar missing wrist controls');
  prepareViewModel(scene, settings, true);
  const flex = gloveControls(scene);
  return {
    scene,
    left,
    right,
    fitted: !!scene.getObjectByName('Fingerless_L'),
    rest: left.quaternion.clone(),
    flex,
    pose: flex.set,
    // Set by the reload each frame: how strongly each forearm aims at its elbow.
    arm: { L: 0, R: 0, camera: null, elbow: null },
  };
}

export function contacts(scene) {
  scene.updateMatrixWorld(true);
  const read = (name) => {
    const n = scene.getObjectByName(name);
    if (!n) throw new Error('Missing prop marker ' + name);
    return scene.worldToLocal(n.getWorldPosition(new THREE.Vector3()));
  };
  return { left: read('Grip_L'), right: read('Grip_R'), aim: read('Aim'), tip: read('Tip') };
}

export function createBlackwoodViewModel(def, gltf, S, actor) {
  const mount = new THREE.Group(),
    base = new THREE.Group(),
    pose = new THREE.Group();
  const model = gltf.scene,
    anchor = contacts(model);
  const short = def.group === 'Sidearm',
    compact = def.family === 'smg';
  const oneHand = short;
  mount.name = 'vm_blackwood_' + def.id;
  mount.add(base);
  base.add(pose);
  pose.add(model);
  const rig = def.imported
    ? importedPerformance(gltf, pose, actor, anchor)
    : performanceRig(def.id, model, pose, actor, anchor);
  prepareViewModel(pose, S.vm, true);
  base.position.set(
    short ? 0.112 : 0.155,
    -anchor.aim.y - (short ? 0.081 : 0.102),
    short ? -0.39 : compact ? -0.36 : -0.39,
  );
  base.rotation.set(0.05, short ? 0.105 : 0.14, -0.035, 'YXZ');
  const rest = actor.rest.clone();
  if (actor.fitted && !def.imported && !oneHand) {
    // Bring the knuckle row under the model while retaining the elbow direction.
    rest.premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -0.5));
    anchor.left.y -= 0.007;
  }
  const muzzle = model.getObjectByName('Tip');
  const ejection = new THREE.Object3D();
  ejection.position.set(0.03, anchor.aim.y - 0.045, -0.065);
  model.add(ejection);
  base.updateMatrix();
  const rear = anchor.aim.clone().applyMatrix4(base.matrix);
  const front = anchor.aim.clone();
  front.z -= 0.2;
  front.applyMatrix4(base.matrix);
  const up = new THREE.Vector3(0, 1, 0).transformDirection(base.matrix);
  const ads = solveAds(rear, front, up, Math.max(0.12, 0.31 + anchor.aim.z));
  const pivot = base.position.clone();
  let since = 10;
  function update(dt, s) {
    if (actor.scene.parent !== pose) pose.add(actor.scene);
    const { left, right } = actor;
    left.position.copy(anchor.left);
    right.position.copy(anchor.right);
    left.visible = !oneHand;
    left.quaternion.copy(rest);
    right.rotation.set(0, 0, 0);
    since += dt;
    rig.perform(s, since, dt);
  }
  function sightWorld(r, f) {
    pose.updateWorldMatrix(true, false);
    r.copy(anchor.aim).applyMatrix4(pose.matrixWorld);
    f.copy(anchor.aim);
    f.z -= 0.2;
    f.applyMatrix4(pose.matrixWorld);
  }
  return {
    def,
    mount,
    muzzle,
    ejection,
    ads,
    pivot,
    update,
    sightWorld,
    muzzleDir: (out) => out.set(0, 0, -1).transformDirection(pose.matrixWorld),
    ejectDir: (out) => out.set(0.9, 0.7, 0.2).transformDirection(pose.matrixWorld),
    fire() {
      since = 0;
    },
    reset() {
      since = 10;
      rig.reset?.();
    },
    startReload() {},
    stopReload() {},
    setEmpty() {},
    has: (name) => name === 'inspect',
    clipDuration: (key) => rig.duration?.(key) ?? 2.4,
    debug: { actor, anchor, pose, rig },
  };
}

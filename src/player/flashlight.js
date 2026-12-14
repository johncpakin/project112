// Camera-mounted flashlight. The SpotLight and its target both live on a rig that is a
// child of the camera; the rig lags slightly behind camera rotation and sways with the
// head bob so the beam feels hand-held.
// Toggling uses intensity (not .visible) so the light count never changes — no shader
// recompile hitch — and pauses shadow-map updates while off.
import * as THREE from 'three';
import { PLAYER } from './config.js';
import { damp } from './events.js';

export function createFlashlight({ camera, renderer }, emitter) {
  const F = PLAYER.flashlight;

  const rig = new THREE.Object3D();
  rig.name = 'flashlightRig';
  rig.position.fromArray(F.offset);
  camera.add(rig);

  const light = new THREE.SpotLight(F.color, F.intensity, F.distance, F.angle, F.penumbra, F.decay);
  light.name = 'flashlight';
  light.castShadow = true;
  light.shadow.mapSize.set(F.shadowMapSize, F.shadowMapSize);
  light.shadow.camera.near = 0.2;
  light.shadow.camera.far = F.distance;
  light.shadow.bias = F.shadowBias;
  light.shadow.normalBias = F.shadowNormalBias;
  light.shadow.radius = 3;
  rig.add(light);
  light.target.position.set(0, 0, -10);
  rig.add(light.target);

  // The flashlight needs the shadow map; turn it on if the world didn't already.
  // (Safe here: the player is created before the first frame renders.)
  if (!renderer.shadowMap.enabled) {
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
  }

  const smoothed = new THREE.Quaternion().copy(camera.quaternion);
  const inv = new THREE.Quaternion();
  const swayQ = new THREE.Quaternion();
  const swayE = new THREE.Euler();
  let on = true;

  function set(value) {
    on = !!value;
    light.intensity = on ? F.intensity : 0;
    light.shadow.autoUpdate = on;
    emitter.emit('flashlight', { on });
  }

  /** bob: { v, lateral } from the camera rig. */
  function update(dt, bob) {
    smoothed.slerp(camera.quaternion, damp(F.lagRate, dt));
    // rig local rotation = camera^-1 * smoothedWorld  (camera is a direct child of the scene)
    inv.copy(camera.quaternion).invert();
    rig.quaternion.multiplyQuaternions(inv, smoothed);
    swayE.set(
      (bob.v / Math.max(PLAYER.bobVertical, 1e-4)) * F.swayAmount * 0.5,
      (bob.lateral / Math.max(PLAYER.bobLateral, 1e-4)) * F.swayAmount,
      0,
    );
    rig.quaternion.multiply(swayQ.setFromEuler(swayE));
  }

  function snap() { smoothed.copy(camera.quaternion); rig.quaternion.identity(); }

  return {
    light, rig,
    get on() { return on; },
    set,
    toggle() { set(!on); },
    update,
    snap,
  };
}

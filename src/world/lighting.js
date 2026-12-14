// Moonlight: a cold DirectionalLight whose shadow frustum follows the camera (biased forward along
// the view direction) and is snapped to shadow-map texels in light space to stop shimmering.
// Plus a very dim blue hemisphere fill so shadows read as deep blue rather than pure black.
import * as THREE from 'three';

export function createLighting({ scene, renderer, settings, moonDir }) {
  const { look } = settings;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap; // PCFSoft was removed in r18x; PCF + radius = soft

  const moon = new THREE.DirectionalLight(look.moonColor, look.moonIntensity);
  moon.name = 'moon';
  moon.castShadow = true;
  const d = settings.shadowDistance;
  const sc = moon.shadow.camera;
  sc.left = -d; sc.right = d; sc.top = d; sc.bottom = -d;
  sc.near = 1; sc.far = 260;
  moon.shadow.mapSize.set(settings.shadowMapSize, settings.shadowMapSize);
  moon.shadow.radius = settings.shadowRadius;
  moon.shadow.bias = -0.0004;
  moon.shadow.normalBias = 0.04;
  scene.add(moon);
  scene.add(moon.target);

  const hemi = new THREE.HemisphereLight(look.hemiSky, look.hemiGround, look.hemiIntensity);
  hemi.name = 'skyFill';
  scene.add(hemi);

  // Constant light-space basis (the light direction never changes).
  const lightRot = new THREE.Matrix4().lookAt(moonDir, new THREE.Vector3(), new THREE.Vector3(0, 1, 0));
  const lightRotInv = lightRot.clone().transpose();
  const texel = (2 * d) / settings.shadowMapSize;
  const fwd = new THREE.Vector3();
  const c = new THREE.Vector3();

  return {
    moon, hemi,
    update(camera) {
      camera.getWorldDirection(fwd);
      fwd.y = 0;
      if (fwd.lengthSq() > 1e-6) fwd.normalize();
      c.copy(camera.position).addScaledVector(fwd, d * 0.45);
      // Snap the centre to the shadow texel grid in light space.
      c.applyMatrix4(lightRotInv);
      c.x = Math.round(c.x / texel) * texel;
      c.y = Math.round(c.y / texel) * texel;
      c.applyMatrix4(lightRot);
      moon.target.position.copy(c);
      moon.position.copy(c).addScaledVector(moonDir, 120);
      moon.target.updateMatrixWorld();
      moon.updateMatrixWorld();
    },
  };
}

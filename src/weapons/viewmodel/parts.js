// View-model for a split gun-only GLB (scifi_pistol.glb and friends; docs/WEAPONS.md §2–4).
// Everything is code-animated: slide blowback (+Z), trigger pull, magazine drop & insert along
// the magwell axis, gun tilt during reload, emissive glow pulses.
import * as THREE from 'three';
import { prepareViewModel, solveAds } from './common.js';

const _v = new THREE.Vector3();
const _box = new THREE.Box3();
const clamp01 = (x) => Math.min(1, Math.max(0, x));
const smooth = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const easeOut = (t) => 1 - (1 - t) * (1 - t) * (1 - t);

export function createPartsViewModel(def, gltf, S) {
  const V = def.view, P = def.parts;
  const mount = new THREE.Group();
  mount.name = `vm_${def.id}`;
  const base = new THREE.Group();          // hip placement
  const anim = new THREE.Group();          // reload tilt etc. (pivot at grip)
  base.position.fromArray(V.hipPosition);
  base.rotation.set(V.hipRotation[0], V.hipRotation[1], V.hipRotation[2], 'YXZ');
  base.scale.setScalar(V.scale ?? 1);
  const model = gltf.scene;
  anim.add(model);
  base.add(anim);
  mount.add(base);
  prepareViewModel(model, S.vm);

  const node = (n) => model.getObjectByName(n);
  const slide = node('Slide'), mag = node('Magazine'), trigger = node('Trigger');
  const muzzle = node('Muzzle'), ejection = node('Ejection');
  const sight = node('Sight_5') ?? node('Sight_1') ?? slide;
  if (!slide || !mag || !muzzle || !ejection) throw new Error(`${def.url}: missing Slide/Magazine/Muzzle/Ejection`);
  const slideRest = slide.position.clone();
  const magRest = mag.position.clone();
  const trigRest = trigger ? trigger.rotation.x : 0;
  const magDir = new THREE.Vector3().fromArray(P.magDropDir).normalize();

  // glowing materials (those with an emissive map)
  const glowMats = [];
  model.traverse((o) => {
    if (!o.isMesh) return;
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      if (m.emissiveMap && !glowMats.includes(m)) glowMats.push(m);
    }
  });

  // ---- ADS: centre of the holo-sight glass on the view axis, gun level & parallel to view ----
  mount.updateMatrixWorld(true);
  const mountInv = new THREE.Matrix4().copy(mount.matrixWorld).invert();
  _box.setFromObject(sight);
  const rear = _box.getCenter(new THREE.Vector3());
  rear.y += V.adsSightLift ?? 0;
  const fwd = new THREE.Vector3(0, 0, -1).transformDirection(model.matrixWorld);
  const front = rear.clone().addScaledVector(fwd, 0.1);
  const up = new THREE.Vector3(0, 1, 0).transformDirection(model.matrixWorld);
  up.transformDirection(mountInv);
  const modelInv = new THREE.Matrix4().copy(model.matrixWorld).invert();
  const sightLocal = { rear: rear.clone().applyMatrix4(modelInv), front: front.clone().applyMatrix4(modelInv) };
  rear.applyMatrix4(mountInv); front.applyMatrix4(mountInv);
  const sol = solveAds(rear, front, up, V.adsRearSightDist, V.adsLevel ?? 1);
  const pivot = new THREE.Vector3().setFromMatrixPosition(model.matrixWorld).applyMatrix4(mountInv);
  pivot.y += 0.06; // a bit above the grip (wrist)
  const ads = { ...sol, rear, front, pivot, hipRearDist: rear.length() };

  // ---- runtime state ----
  const st = {
    fireT: 10,              // s since last shot
    holdOpen: false, holdPending: false,
    reloadKind: null,
    glow: def.fx.glow?.base ?? 1,
    glowKick: 0,
    magIn: true,
  };

  function fire(lastRound) {
    st.fireT = 0;
    st.holdPending = !!lastRound;
    st.glowKick = 1;
  }
  function startReload(kind) { st.reloadKind = kind; }
  function stopReload() {
    st.reloadKind = null;
    mag.position.copy(magRest); mag.visible = true; st.magIn = true;
    anim.position.set(0, 0, 0); anim.rotation.set(0, 0, 0);
  }
  function setEmpty(empty) { st.holdOpen = empty; st.holdPending = false; }

  function update(dt, s) {
    st.fireT += dt;
    // slide: snap back 25 ms, return by ~110 ms
    const ft = st.fireT;
    let slideK = ft < 0.025 ? ft / 0.025 : Math.max(0, 1 - (ft - 0.025) / 0.085);
    if (st.holdPending && ft >= 0.02) { st.holdOpen = true; st.holdPending = false; }
    let hold = st.holdOpen ? 1 : 0;

    // reload choreography (time from the controller)
    anim.position.set(0, 0, 0); anim.rotation.set(0, 0, 0);
    mag.visible = true;
    _v.set(0, 0, 0);
    if (s.reload && st.reloadKind) {
      const t = s.reload.t, D = s.reload.duration;
      const ev = def.reload[st.reloadKind].events;
      const tOut = ev.find((e) => e[1] === 'magOut')?.[0] ?? 0.28;
      const tIn = ev.find((e) => e[1] === 'magIn')?.[0] ?? 1.0;
      const tSlide = ev.find((e) => e[1] === 'slide')?.[0];
      // whole-gun tilt: roll toward the player, muzzle up, pulled in
      const w = smooth(0, 0.25, t) * (1 - smooth(D - 0.32, D, t));
      const seat = t > tIn ? Math.exp(-(t - tIn) * 22) * Math.sin((t - tIn) * 40) * 0.5 : 0;
      anim.rotation.set(0.32 * w + 0.05 * seat, -0.25 * w, 0.55 * w);
      anim.position.set(-0.035 * w, 0.03 * w + 0.006 * seat, 0.03 * w);
      // magazine: drops out after tOut, new one rises in from below and seats at tIn
      if (t < tOut) _v.set(0, 0, 0);
      else if (t < tOut + 0.3) { const k = (t - tOut) / 0.3; _v.copy(magDir).multiplyScalar(0.012 + 0.3 * k * k); }
      else if (t < tIn - 0.36) mag.visible = false;
      else if (t < tIn) { const k = easeOut((t - (tIn - 0.36)) / 0.36); _v.copy(magDir).multiplyScalar(0.16 * (1 - k)); }
      if (t >= tOut && t < tIn) { st.magIn = false; } else st.magIn = true;
      // slide release on the empty reload
      if (st.reloadKind === 'empty') {
        if (tSlide !== undefined && t >= tSlide) { st.holdOpen = false; hold = Math.max(0, 1 - (t - tSlide) / 0.035); }
        else hold = 1;
      }
    }
    mag.position.copy(magRest).add(_v);

    const k = Math.max(slideK, hold);
    slide.position.copy(slideRest);
    slide.position.z += P.slideTravel * k;
    if (trigger) {
      const pull = ft < 0.05 ? 1 : Math.max(0, 1 - (ft - 0.05) / 0.1);
      trigger.rotation.x = trigRest + P.triggerPull * pull;
    }

    // glow: emissive lights pulse on fire, dim when empty / mag out
    const G = def.fx.glow;
    if (G) {
      st.glowKick *= Math.exp(-G.decay * dt);
      const target = (s.mag === 0 || !st.magIn) ? G.empty : G.base * (0.92 + 0.08 * Math.sin(s.time * 5.3));
      st.glow += (target - st.glow) * (1 - Math.exp(-6 * dt));
      const g = st.glow + G.fire * st.glowKick;
      for (const m of glowMats) m.emissiveIntensity = g;
    }
  }

  const ejectLocal = new THREE.Vector3(0.45, 1, 0.25).normalize();
  function ejectDir(target) { return target.copy(ejectLocal).transformDirection(model.matrixWorld); }
  function muzzleDir(target) { return target.set(0, 0, -1).transformDirection(model.matrixWorld); }
  function reset() { stopReload(); st.fireT = 10; }

  function sightWorld(r, f) {
    model.updateWorldMatrix(true, false);
    r.copy(sightLocal.rear).applyMatrix4(model.matrixWorld);
    f.copy(sightLocal.front).applyMatrix4(model.matrixWorld);
  }
  return {
    def, mount, muzzle, ejection, ads, pivot, sightWorld,
    fire, startReload, stopReload, setEmpty, update, ejectDir, muzzleDir, reset,
    debug: { slide, mag, trigger, glowMats, base, anim },
  };
}

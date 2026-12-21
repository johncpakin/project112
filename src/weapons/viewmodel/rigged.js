// View-model for an animated arms+gun GLB (fps_pistol.glb and the Cransh packs). See docs/WEAPONS.md §1.
//  - idle <-> walk blended by ground speed (walk rate matched to stride), optional run clip while sprinting
//  - fire = ADDITIVE one-shot (delta from its own first frame, which is the idle pose), so rapid
//    clicks restart it crisply and it layers over walking (optional fire_scoped variant)
//  - full-body "actions" (reloads, draw, fire_last, inspect): time and weight are driven by the
//    weapon controller (s.action = { clip, t, w, from? }); when the controller drops the action the
//    view-model fades it out itself
//  - slide/bolt held open on an empty gun (pistol: Rif bone offset; others: a pose sampled from a clip)
//  - ADS alignment from def.view.sights (gun-bone-local rear/front points) or, for the pistol, from
//    the slide's skinned vertices (front/rear sight tops)
//
// Per-gun data lives in def.rig (see defs/*.js); the defaults reproduce fps_pistol.glb exactly.
import * as THREE from 'three';
import { prepareViewModel, solveAds } from './common.js';

const _v = new THREE.Vector3();
const RIG_DEFAULTS = {
  eye: [0, 0.2158, 0],       // eye point in the GLB's scene space (the rig looks down +Z)
  gunBone: 'PBody',          // gun body bone (prefix match)
  slideBone: 'Rif',          // slide / bolt bone (optional)
  clips: {},                 // logical name -> clip name in the GLB (default: same name)
  runStepsPerLoop: 2,
  runRateRange: [0.7, 1.5],
  actionFade: 0.14,          // s, fade-out when the controller drops an action
};

function findBone(root, name) {
  if (!name) return null;
  let hit = root.getObjectByName(name);
  if (!hit) root.traverse((o) => { if (!hit && o.name && o.name.startsWith(name)) hit = o; });
  return hit;
}

export function createRiggedViewModel(def, gltf, S) {
  const A = def.anim;
  const R = { ...RIG_DEFAULTS, ...(def.rig ?? {}) };
  const mount = new THREE.Group();
  mount.name = `vm_${def.id}`;
  const base = new THREE.Group();
  base.rotation.y = Math.PI;                                   // rig looks down +Z -> camera -Z
  // eye -> camera origin: base.position = -(Ry(PI) * eye)
  base.position.set(R.eye[0], -R.eye[1], R.eye[2]).add(_v.fromArray(def.view.hipNudge ?? [0, 0, 0]));
  base.add(gltf.scene);
  mount.add(base);
  prepareViewModel(gltf.scene, S.vm, !!R.softKey);

  const gun = findBone(gltf.scene, R.gunBone);
  const slide = findBone(gltf.scene, R.slideBone);
  const muzzle = gltf.scene.getObjectByName('Muzzle');
  const ejection = gltf.scene.getObjectByName('Ejection');
  if (!gun || !muzzle || !ejection) throw new Error(`${def.url}: missing ${R.gunBone}/Muzzle/Ejection`);

  // ---- animation ----
  const mixer = new THREE.AnimationMixer(gltf.scene);
  const clipName = (key) => R.clips[key] ?? key;
  const findClip = (key) => THREE.AnimationClip.findByName(gltf.animations, clipName(key));
  const clip = (key) => {
    const c = findClip(key);
    if (!c) throw new Error(`${def.url}: missing clip ${clipName(key)}`);
    return c;
  };
  const has = (key) => !!findClip(key);
  // the FN 502 has no idle clip: hold a frame of walk instead (def.rig.idleFrom = { clip, t })
  let idle;
  if (R.idleFrom) {
    const src = clip(R.idleFrom.clip);
    const fps = 60, i0 = Math.round(R.idleFrom.t * fps);
    const still = THREE.AnimationUtils.subclip(src, 'idle_still', i0, i0 + 1, fps);
    idle = mixer.clipAction(still);
  } else idle = mixer.clipAction(clip('idle'));
  const walk = mixer.clipAction(clip('walk'));
  // ADS still pose: the exact frame the ADS alignment is solved on (idle t=0). It replaces idle/walk/run
  // as ADS comes in, so the sight picture can't drift with the idle breathing / walk cycle.
  const stillSrc = R.idleFrom ? clip(R.idleFrom.clip) : clip('idle');
  const stillT = R.idleFrom ? R.idleFrom.t : 0;
  const adsStill = mixer.clipAction(THREE.AnimationUtils.subclip(stillSrc, 'ads_still', Math.round(stillT * 60), Math.round(stillT * 60) + 1, 60));
  const run = R.useRun !== false && has('run') ? mixer.clipAction(clip('run')) : null;
  const additive = (key) => {
    const c = THREE.AnimationUtils.makeClipAdditive(clip(key).clone(), 0, undefined, 60);
    const a = mixer.clipAction(c, undefined, THREE.AdditiveAnimationBlendMode);
    a.setLoop(THREE.LoopOnce, 1);
    a.clampWhenFinished = false;
    return a;
  };
  const fire = additive('fire');
  const fireScoped = has('fire_scoped') ? additive('fire_scoped') : null;

  // full-body actions, created on demand; slot 1 = a second instance of the same clip for crossfades
  const actions = new Map();
  function actionFor(key, slot = 0) {
    const id = `${key}#${slot}`;
    if (!actions.has(id)) {
      let c = clip(key);
      if (slot) c = c.clone();
      const a = mixer.clipAction(c);
      a.setLoop(THREE.LoopOnce, 1);
      a.clampWhenFinished = true;
      a.timeScale = 0; // time is driven by the controller
      actions.set(id, a);
    }
    return actions.get(id);
  }
  // legacy reload actions (pistol): pre-create so the first reload doesn't allocate
  for (const kind of ['tactical', 'empty']) {
    const spec = def.reload?.[kind];
    for (const s of Array.isArray(spec) ? spec : spec ? [spec] : []) if (s.clip) actionFor(s.clip);
  }

  // ---- bolt / slide hold-open pose sampled from a clip (shotgun: bolt locked back) ----
  let holdPose = null;
  const H = R.hold;
  if (H) {
    const hb = findBone(gltf.scene, H.bone);
    const a = actionFor(H.clip);
    a.reset(); a.play(); a.time = H.t; a.setEffectiveWeight(1);
    mixer.update(0);
    holdPose = { bone: hb, p: hb.position.clone(), q: hb.quaternion.clone() };
    a.stop();
  }

  idle.play(); walk.play(); adsStill.play();
  idle.setEffectiveWeight(1); walk.setEffectiveWeight(0); adsStill.setEffectiveWeight(0);
  if (run) { run.play(); run.setEffectiveWeight(0); }
  const walkDur = walk.getClip().duration;
  const runDur = run ? run.getClip().duration : 1;

  // evaluate idle t=0 once to capture rest data
  mixer.update(0);
  mount.updateMatrixWorld(true); // (SkinnedMesh refreshes bindMatrixInverse here, needed by getVertexPosition)
  const slideRestZ = slide ? slide.position.z : 0;

  // ---- ADS alignment ----
  const mountInv = new THREE.Matrix4().copy(mount.matrixWorld).invert();
  const gunInv = new THREE.Matrix4().copy(gun.matrixWorld).invert();
  const sightLocal = { rear: new THREE.Vector3(), front: new THREE.Vector3() }; // gun-bone local, for sightError()
  const ads = computeAds();

  function slideSights() {
    let slideMesh = null;
    gltf.scene.traverse((o) => {
      if (slideMesh || !o.isSkinnedMesh) return;
      const si = o.geometry.attributes.skinIndex, sw = o.geometry.attributes.skinWeight;
      let best = 0, bi = 0;
      for (let c = 0; c < 4; c++) if (sw.getComponent(0, c) > best) { best = sw.getComponent(0, c); bi = si.getComponent(0, c); }
      if (slide && o.skeleton.bones[bi] === slide) slideMesh = o;
    });
    if (!slideMesh) return null;
    const pts = [];
    const n = slideMesh.geometry.attributes.position.count;
    for (let i = 0; i < n; i++) {
      slideMesh.getVertexPosition(i, _v);
      _v.applyMatrix4(slideMesh.matrixWorld).applyMatrix4(gunInv);
      pts.push(_v.x, _v.y, _v.z);
    }
    let zMin = Infinity, zMax = -Infinity, xMin = Infinity, xMax = -Infinity;
    for (let i = 0; i < pts.length; i += 3) {
      zMin = Math.min(zMin, pts[i + 2]); zMax = Math.max(zMax, pts[i + 2]);
      xMin = Math.min(xMin, pts[i]); xMax = Math.max(xMax, pts[i]);
    }
    const xMid = (xMin + xMax) / 2;
    const band = (zMax - zMin) * 0.2;
    let yF = -Infinity, zF = zMax, yR = -Infinity, zR = zMin;
    for (let i = 0; i < pts.length; i += 3) {
      const y = pts[i + 1], z = pts[i + 2];
      if (z > zMax - band && y > yF) { yF = y; zF = z; }
      if (z < zMin + band && y > yR) { yR = y; zR = z; }
    }
    // front post top vs rear sight top -> sight line (PBody-local; +Z = muzzle, +Y = up)
    return { front: new THREE.Vector3(xMid, yF, zF), rear: new THREE.Vector3(xMid, yR, zR), upLocal: new THREE.Vector3(0, 1, 0) };
  }

  function computeAds() {
    let sights;
    const V = def.view;
    if (V.sights) {
      sights = {
        rear: new THREE.Vector3().fromArray(V.sights.rear), front: new THREE.Vector3().fromArray(V.sights.front),
        upLocal: new THREE.Vector3().fromArray(V.sights.up ?? [0, 1, 0]),
      };
    } else sights = slideSights();
    if (!sights) { // fallback: bore line through the Muzzle marker
      const front = muzzle.position.clone().add(new THREE.Vector3(0, 0.02, 0));
      sights = { front, rear: front.clone().add(new THREE.Vector3(0, 0, -0.15)), upLocal: new THREE.Vector3(0, 1, 0) };
    }
    const { rear, front } = sights;
    const lift = V.adsSightLift ?? 0;
    // lift along the gun's up axis (local units)
    const scaleLocal = new THREE.Vector3().setFromMatrixScale(gun.matrixWorld).x;
    rear.addScaledVector(sights.upLocal, lift / scaleLocal); front.addScaledVector(sights.upLocal, lift / scaleLocal);
    sightLocal.rear.copy(rear); sightLocal.front.copy(front);
    const toMount = (p) => p.applyMatrix4(gun.matrixWorld).applyMatrix4(mountInv);
    toMount(front); toMount(rear);
    const up = sights.upLocal.clone().transformDirection(gun.matrixWorld).transformDirection(mountInv);
    const pivot = V.adsPivot ? new THREE.Vector3().fromArray(V.adsPivot).applyMatrix4(gun.matrixWorld).applyMatrix4(mountInv)
      : new THREE.Vector3().setFromMatrixPosition(gun.matrixWorld).applyMatrix4(mountInv);
    const sol = solveAds(rear, front, up, V.adsRearSightDist, V.adsLevel ?? 1);
    return { ...sol, rear, front, pivot, hipRearDist: rear.length() };
  }

  // ---- runtime state ----
  const st = {
    walkW: 0,
    runW: 0,
    reloadKind: null,
    holdOpen: false,
    holdPending: false,
    cur: null,            // { key, slot } of the action currently weighted
    fading: [],           // [{ a, w }] actions fading out after the controller dropped them
  };

  function fireShot(lastRound, opts = {}) {
    const a = opts.scoped && fireScoped ? fireScoped : fire;
    if (opts.noClip) { st.holdPending = !!lastRound; return; }
    a.reset();
    a.setEffectiveWeight(1);
    a.play();
    st.holdPending = !!lastRound;
  }

  // legacy API (pistol reloads used to be started here; the controller now sends s.action)
  function startReload(kind) { st.reloadKind = kind; }
  function stopReload() {
    for (const a of actions.values()) a.stop();
    st.reloadKind = null; st.cur = null; st.fading.length = 0;
  }
  function setEmpty(empty) { st.holdOpen = empty; st.holdPending = false; }

  function applyAction(spec, wMul = 1) {
    const a = actionFor(spec.clip, spec.slot ?? 0);
    if (!a.isRunning()) { a.reset(); a.timeScale = 0; a.play(); }
    a.time = Math.min(Math.max(0, spec.t), a.getClip().duration - 1e-4);
    a.setEffectiveWeight(spec.w * wMul);
    return a;
  }

  /**
   * s: { speed, walkSpeed, sprinting, sprint (0..1), ads (0..1), scoped, action: { clip, t, w, slot?, releaseHold?, from? } | null }
   */
  const _used = new Set();
  function isFading(a) { for (let i = 0; i < st.fading.length; i++) if (st.fading[i].a === a) return true; return false; }

  function update(dt, s) {
    // locomotion blend
    const wTarget = THREE.MathUtils.clamp(s.speed / s.walkSpeed, 0, 1) * (1 - s.ads * (1 - A.adsWalkWeight));
    st.walkW += (wTarget - st.walkW) * (1 - Math.exp(-8 * dt));
    const stride = s.sprinting ? 2.1 : 1.5;
    const rate = s.speed > 0.2 ? (walkDur * s.speed) / (A.walkClipStepsPerLoop * stride) : 1;
    walk.timeScale = THREE.MathUtils.clamp(rate, A.walkRateRange[0], A.walkRateRange[1]);
    idle.timeScale = 1 - s.ads * (1 - A.adsIdleRate);
    if (run) {
      st.runW = s.sprint ?? 0;
      const rr = s.speed > 0.2 ? (runDur * s.speed) / (R.runStepsPerLoop * 2.1) : 1;
      run.timeScale = THREE.MathUtils.clamp(rr, R.runRateRange[0], R.runRateRange[1]);
    }

    // full-body action (controller-driven), plus fade-out of dropped ones
    let r = 0;
    const act = s.action;
    const used = _used; // (reused every frame)
    used.clear();
    if (act) {
      const a = applyAction(act);
      used.add(a);
      r = act.w;
      if (act.from) { const b = applyAction(act.from); used.add(b); r = Math.min(1, r + act.from.w); }
      if (act.releaseHold) st.holdOpen = false;
      st.cur = a;
    } else if (st.cur) {
      st.fading.push({ a: st.cur, w: st.cur.getEffectiveWeight() });
      st.cur = null;
    }
    for (let i = st.fading.length - 1; i >= 0; i--) {
      const f = st.fading[i];
      if (used.has(f.a)) { st.fading.splice(i, 1); continue; }
      f.w -= dt / R.actionFade;
      if (f.w <= 0) { f.a.stop(); st.fading.splice(i, 1); continue; }
      f.a.setEffectiveWeight(f.w);
      r = Math.max(r, f.w);
    }
    for (const a of actions.values()) if (!used.has(a) && a.isRunning() && !isFading(a)) a.stop();

    const loco = 1 - Math.min(1, r);
    const runW = run ? st.runW : 0;
    const adsW = S.ads.stillPose === false ? 0 : s.ads * s.ads * (3 - 2 * s.ads); // smoothstep: the still pose takes over as the sights come up
    idle.setEffectiveWeight(loco * (1 - st.walkW) * (1 - runW) * (1 - adsW));
    walk.setEffectiveWeight(loco * st.walkW * (1 - runW) * (1 - adsW));
    if (run) run.setEffectiveWeight(loco * runW * (1 - adsW));
    adsStill.setEffectiveWeight(loco * adsW);
    if (fire.isRunning()) fire.setEffectiveWeight(loco);
    if (fireScoped?.isRunning()) fireScoped.setEffectiveWeight(loco);

    mixer.update(dt);

    // hold the slide / bolt open on an empty gun
    if (A.slideHold) {
      if (st.holdPending && fire.time >= A.slideHoldAt) { st.holdOpen = true; st.holdPending = false; }
      if (st.holdOpen && slide) slide.position.z = Math.min(slide.position.z, slideRestZ - A.slideHold);
    } else if (holdPose) {
      if (st.holdPending) { st.holdOpen = true; st.holdPending = false; }
      if (st.holdOpen) { holdPose.bone.position.copy(holdPose.p); holdPose.bone.quaternion.copy(holdPose.q); }
    }
  }

  // casing ejection direction (world): gun's right, up, slightly back (in gun-bone axes, def.rig.ejectLocal)
  const ejectLocal = new THREE.Vector3().fromArray(R.ejectLocal ?? [-1, 0.75, -0.25]).normalize();
  function ejectDir(target) { return target.copy(ejectLocal).transformDirection(gun.matrixWorld); }
  // barrel direction (world)
  const fwdLocal = new THREE.Vector3().fromArray(R.muzzleAxis ?? [0, 0, 1]).normalize();
  function muzzleDir(target) { return target.copy(fwdLocal).transformDirection(gun.matrixWorld); }

  function reset() {
    stopReload();
    fire.stop();
    fireScoped?.stop();
    st.walkW = 0; st.runW = 0;
  }

  /** Current world positions of the rear / front sight points (for the ADS alignment check). */
  function sightWorld(rear, front) {
    gun.updateWorldMatrix(true, false);
    rear.copy(sightLocal.rear).applyMatrix4(gun.matrixWorld);
    front.copy(sightLocal.front).applyMatrix4(gun.matrixWorld);
  }

  return {
    def, mount, muzzle, ejection, ads, pivot: ads.pivot, sightWorld,
    fire: fireShot, startReload, stopReload, setEmpty, update, ejectDir, muzzleDir, reset,
    has, clipDuration: (key) => findClip(key)?.duration ?? 0,
    debug: { mixer, gun, slide, actions, idle, walk, run, fireAction: fire },
  };
}

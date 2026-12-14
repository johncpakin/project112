// Zombie character loading: one GLTFLoader pass per character, then cheap per-instance clones
// (SkeletonUtils.clone shares geometry, materials and AnimationClips).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { CHARACTERS, CLIP_DEFAULTS } from './config.js';

/** Mixamo bone name -> canonical ("mixamorig5:LeftArm", "mixamorigLeftArm_26" -> "LeftArm"). */
export function canonicalBoneName(name) {
  return name.replace(/^mixamorig\d*[:_]?/, '').replace(/_\d+$/, '');
}

const PROXY_BONES = [
  'Hips', 'Spine2', 'Neck', 'Head', 'HeadTop_End',
  'LeftArm', 'LeftForeArm', 'LeftHand', 'RightArm', 'RightForeArm', 'RightHand',
  'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'RightUpLeg', 'RightLeg', 'RightFoot',
];
const FLINCH_BONES = ['Spine1', 'Spine2', 'Neck'];

function defaultBase() {
  try { return import.meta.env?.BASE_URL ?? '/'; } catch { return '/'; }
}

async function loadManifest(base) {
  try {
    const res = await fetch(`${base}models/zombie.anims.json`);
    if (!res.ok) throw new Error(res.status);
    return await res.json();
  } catch (e) {
    console.warn('[zombies] manifest not loaded, using defaults', e);
    return null;
  }
}

/** Clip metadata { name -> { duration, loop, speed?, hitTime?, rootDisplacement? } } for a character. */
function clipMeta(manifest, key, clips) {
  const out = {};
  const section = manifest?.characters?.[key];
  for (const c of clips) out[c.name] = { duration: c.duration, ...(CLIP_DEFAULTS[c.name] ?? {}) };
  for (const m of section?.clips ?? []) {
    out[m.name] = { ...(out[m.name] ?? {}), ...m, ...(m.name === 'bite_2' ? { hitTime: CLIP_DEFAULTS.bite_2.hitTime } : {}) };
  }
  return out;
}

function prepareTemplate(key, def, gltf, manifest, settings) {
  const scene = gltf.scene;
  const clips = new Map(gltf.animations.map((c) => [c.name, c]));
  let eyeMaterial = null;

  scene.updateMatrixWorld(true);
  const box = new THREE.Box3();
  scene.traverse((o) => {
    if (!o.isMesh) return;
    o.castShadow = true;
    o.receiveShadow = true;
    o.frustumCulled = false; // skinned bounds are stale; zombies do their own sphere/frustum test
    if (def.eyeGlow && o.isSkinnedMesh) {
      // deadman eyes are small separate meshes ~1.7 m up (bind-space positions are final).
      o.geometry.computeBoundingBox();
      o.geometry.boundingBox.getSize(_v);
      const c = o.geometry.boundingBox.getCenter(_v2);
      if (_v.x < 0.05 && _v.y < 0.05 && c.y > 1.55 && o.geometry.attributes.position.count < 2000 &&
          _v.x > 0.012 && Math.abs(_v.x - _v.y) < 0.01) {
        if (!eyeMaterial) {
          eyeMaterial = o.material.clone();
          eyeMaterial.name = `${key}_eyes`;
          eyeMaterial.emissive = new THREE.Color(settings.eyeColor);
          eyeMaterial.emissiveIntensity = settings.eyeIntensity;
          eyeMaterial.color.setRGB(0.25, 0.1, 0.05);
        }
        o.material = eyeMaterial;
        o.castShadow = false;
        o.userData.isEye = true;
      }
    }
  });
  box.setFromObject(scene, false);

  // Rest-pose bone positions (world == model space here) for proxy sizing.
  const bones = {};
  scene.traverse((o) => { if (o.isBone) bones[canonicalBoneName(o.name)] = o; });
  const rest = {};
  for (const n of PROXY_BONES) if (bones[n]) rest[n] = bones[n].getWorldPosition(new THREE.Vector3());
  const headLen = rest.Head && rest.HeadTop_End ? rest.Head.distanceTo(rest.HeadTop_End) : 0.2;

  return {
    key, def, scene, clips,
    meta: clipMeta(manifest, def.manifestKey, gltf.animations),
    height: box.max.y - box.min.y,
    headRadius: THREE.MathUtils.clamp(headLen * 0.56, 0.09, 0.15),
    headLen: rest.Head && rest.HeadTop_End ? headLen : null,
    eyeMaterial,
    hasClip: (n) => clips.has(n),
  };
}

const _v = new THREE.Vector3(), _v2 = new THREE.Vector3();

/**
 * Loads all characters in parallel. Returns { templates: Map(key -> template), keys, manifest }.
 * Characters that fail to load are skipped (the game keeps working with the rest).
 */
export async function loadZombieAssets(settings, { baseUrl = defaultBase(), loadingManager } = {}) {
  const loader = new GLTFLoader(loadingManager);
  const manifest = await loadManifest(baseUrl);
  const templates = new Map();
  await Promise.all(Object.entries(CHARACTERS).filter(([, def]) => !def.lazy).map(async ([key, def]) => {
    try {
      const gltf = await loader.loadAsync(`${baseUrl}${def.file}`);
      templates.set(key, prepareTemplate(key, def, gltf, manifest, settings));
    } catch (e) {
      console.warn(`[zombies] character '${key}' failed to load`, e);
    }
  }));
  if (!templates.size) throw new Error('[zombies] no zombie character could be loaded');
  return { templates, manifest };
}

/**
 * Hips displacement (model space, scale 1) of `clipName` at time t relative to t = 0.
 * Sampled once on a throwaway clone and cached on the template — used to keep corpses from
 * jumping when a death clip with baked root motion starts mid-way (crawler deaths).
 */
export function hipsOffset(template, clipName, t) {
  const cache = (template._hips ??= new Map());
  const k = `${clipName}@${t.toFixed(3)}`;
  if (cache.has(k)) return cache.get(k);
  const clip = template.clips.get(clipName);
  let out = new THREE.Vector3();
  if (clip) {
    const inst = instantiate(template);
    const mixer = new THREE.AnimationMixer(inst.model);
    const action = mixer.clipAction(clip);
    action.play();
    const sample = (time) => {
      action.time = time;
      mixer.update(0);
      inst.model.updateMatrixWorld(true);
      return inst.bones.Hips ? inst.bones.Hips.getWorldPosition(new THREE.Vector3()) : new THREE.Vector3();
    };
    const p0 = sample(0);
    out = sample(Math.min(t, clip.duration)).sub(p0);
    mixer.stopAllAction();
    mixer.uncacheRoot(inst.model);
  }
  cache.set(k, out);
  return out;
}

/** New renderable instance of a template: { model, bones{canonical->Bone}, meshes[] }. */
export function instantiate(template) {
  const model = SkeletonUtils.clone(template.scene);
  const bones = {};
  const meshes = [];
  const alias = template.boneAlias; // { canonicalInFile: canonicalWeUse } (boss rigs with odd head names)
  model.traverse((o) => {
    if (o.isBone) {
      let n = canonicalBoneName(o.name);
      if (alias?.[n]) n = alias[n];
      if ((PROXY_BONES.includes(n) || FLINCH_BONES.includes(n)) && !bones[n]) bones[n] = o;
    } else if (o.isMesh) {
      meshes.push(o);
    }
  });
  return { model, bones, meshes };
}

// ====================================================================== boss character
// Loaded lazily (never blocks boot). A valid boss GLB has a skinned mesh, Hips + a head bone and the
// required clips; anything else (missing file, static mesh, missing clips, parse error) makes the game
// use a tinted, scaled-up copy of the fallback character instead.

const clipKey = (name) => name.replace(/^.*\|/, '').trim().toLowerCase(); // "Armature|Walk" -> "walk"
let bossWarned = false;
function warnBossOnce(msg, e) {
  if (bossWarned) return;
  bossWarned = true;
  console.warn(`[zombies] ${msg} — using the fallback boss (scaled-up, tinted deadman)`, e ?? '');
}

/** Validates a parsed boss glTF. Returns null if usable, else a reason string. */
export function validateBossGltf(gltf, def = CHARACTERS.boss) {
  let skinned = false;
  const bones = new Set();
  gltf.scene.traverse((o) => {
    if (o.isSkinnedMesh) skinned = true;
    if (o.isBone) bones.add(canonicalBoneName(o.name));
  });
  if (!skinned) return 'no skinned mesh (static model)';
  const clips = new Set(gltf.animations.map((c) => clipKey(c.name)));
  const missing = (def.requiredClips ?? []).filter((c) => !clips.has(c));
  if (!clips.has('death') && !clips.has('dying')) missing.push('death|dying');
  if (missing.length) return `missing clips: ${missing.join(', ')}`;
  if (!bones.has('Hips')) return 'no Hips bone';
  return null;
}

/**
 * Builds a boss template from a parsed glTF (assumed valid). `section` = manifest.characters.boss
 * (optional: height, headBone, headRadius, torsoRadius, limbRadius, clips[] with speed / hitTime / hitReach).
 */
export function prepareBossTemplate(gltf, manifest, settings) {
  const def = CHARACTERS.boss;
  for (const c of gltf.animations) c.name = clipKey(c.name);
  const section = manifest?.characters?.[def.manifestKey] ?? null;
  // eyes: meshes / materials named *eye* glow (the deadman heuristic is size/position based)
  const t = prepareTemplate('boss', { ...def, eyeGlow: false }, gltf, manifest, settings);
  let eyeMaterial = null;
  t.scene.traverse((o) => {
    if (!o.isMesh || Array.isArray(o.material) || !/eye/i.test(`${o.name} ${o.material?.name ?? ''}`)) return;
    eyeMaterial ??= Object.assign(o.material.clone(), { name: 'boss_eyes' });
    eyeMaterial.emissive = new THREE.Color(settings.boss.eyes.color[0]);
    eyeMaterial.emissiveIntensity = settings.boss.eyes.intensity[0];
    o.material = eyeMaterial;
    o.castShadow = false;
    o.userData.isEye = true;
  });
  t.eyeMaterial = eyeMaterial;

  const hb = section?.hitbox ?? section?.hitboxes ?? section ?? {};
  // the bind pose may be a sculpted pose: the manifest's (idle) height is what the player sees
  if (Number.isFinite(section?.height) && section.height > 0.5) t.height = section.height;
  // a head bone with a non-Mixamo name -> alias it to 'Head'
  const headBone = hb.headBone ?? section?.headBone;
  if (headBone && canonicalBoneName(headBone) !== 'Head') t.boneAlias = { [canonicalBoneName(headBone)]: 'Head' };

  // natural speeds: manifest, else the ch10/deadman defaults scaled by the authored height
  const hk = t.height / 1.8;
  for (const n of ['walk', 'run']) {
    const m = t.meta[n];
    if (m && !section?.clips?.some((c) => c.name === n && c.speed)) m.speed = (CLIP_DEFAULTS[n]?.speed ?? 1) * hk;
  }
  if (Number.isFinite(hb.headRadius)) t.headRadius = hb.headRadius;
  else t.headRadius = t.headLen ? THREE.MathUtils.clamp(t.headLen * 0.56, 0.08, 0.35) : 0.12 * hk;
  if (Array.isArray(hb.headCenterInHeadBoneSpace)) t.headLocal = new THREE.Vector3(...hb.headCenterInHeadBoneSpace);
  else if (Number.isFinite(hb.headCenterOffsetAlongHeadBone)) t.headOffset = hb.headCenterOffsetAlongHeadBone;
  // no eye meshes: glow sprites on the head bone (spots in head-local space, from the rest pose)
  if (!eyeMaterial) t.eyeSpots = eyeSpotsFromRest(t, settings);
  // the source texture is dark (and was authored unlit): a modest self-lit lift keeps the silhouette readable
  const L = settings.boss.look ?? {};
  t.scene.traverse((o) => {
    if (!o.isMesh || o.userData.isEye || Array.isArray(o.material)) return;
    const m = o.material;
    if (m.color && L.baseColor) m.color.multiplyScalar(L.baseColor);
    if (m.emissive && L.emissiveLift > 0) {
      m.emissiveMap = m.map ?? null;
      m.emissive.setHex(L.emissiveColor ?? 0xffffff).multiplyScalar(L.emissiveLift);
      m.needsUpdate = true;
    }
  });
  if (Number.isFinite(hb.torsoRadius)) t.proxyRadii = { torso: hb.torsoRadius, limb: hb.limbRadius };
  else t.proxyMul = hk; // proportional guess: everything scales with authored height
  t.proxyTune = { ...(settings.boss.hitbox ?? {}) };
  t.source = 'glb';
  return finishBossTemplate(t, settings);
}

/**
 * Two eye spots in the head bone's local frame: in front of the head-sphere centre (model +Z at rest),
 * a little up, spread sideways. Returns { spots: [Vector3, Vector3], size } (size in head-local units).
 */
function eyeSpotsFromRest(t, settings) {
  let head = null;
  t.scene.updateMatrixWorld(true);
  t.scene.traverse((o) => { if (o.isBone && !head && (canonicalBoneName(o.name) === 'Head' || t.boneAlias?.[canonicalBoneName(o.name)] === 'Head')) head = o; });
  if (!head) return null;
  const E = settings.boss.eyes;
  const ws = head.getWorldScale(new THREE.Vector3()).x || 1;     // local units -> metres
  const r = (t.headRadius ?? 0.15) / ws;
  const inv = head.getWorldQuaternion(new THREE.Quaternion()).invert();
  const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(inv);
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(inv);
  const side = new THREE.Vector3().crossVectors(up, fwd).normalize();
  const c = t.headLocal ? t.headLocal.clone() : new THREE.Vector3();
  const base = c.addScaledVector(fwd, r * (E.forward ?? 0.8)).addScaledVector(up, r * (E.up ?? 0.15));
  return {
    spots: [-1, 1].map((k) => base.clone().addScaledVector(side, k * r * (E.spread ?? 0.3))),
    size: (E.spriteSize ?? 0.1) / ws,
  };
}

function finishBossTemplate(t, settings) {
  t.bossScale = settings.boss.height / Math.max(0.5, t.height);
  t.boundY = t.height * 0.5;          // template units (x zombie scale)
  t.boundR = t.height * 0.62;
  return t;
}

/**
 * Fallback boss: SkeletonUtils clone of `base` (shares geometry + clips), with its own darker / redder
 * body materials and much brighter eyes.
 */
export function buildFallbackBossTemplate(base, settings) {
  const def = CHARACTERS.boss;
  const F = def.fallback;
  const scene = SkeletonUtils.clone(base.scene);
  const cache = new Map();
  const eyeMaterial = base.eyeMaterial ? base.eyeMaterial.clone() : null;
  if (eyeMaterial) {
    eyeMaterial.name = 'boss_eyes';
    eyeMaterial.emissive = new THREE.Color(settings.boss.eyes.color[0]);
    eyeMaterial.emissiveIntensity = settings.boss.eyes.intensity[0];
    eyeMaterial.color.setRGB(0.3, 0.02, 0.01);
  }
  scene.traverse((o) => {
    if (!o.isMesh) return;
    if (o.userData.isEye && eyeMaterial) { o.material = eyeMaterial; return; }
    const src = o.material;
    if (Array.isArray(src)) return; // (deadman has single materials)
    if (!cache.has(src)) {
      const m = src.clone();
      m.name = `${src.name || 'mat'}_boss`;
      m.color?.multiply(new THREE.Color().setRGB(...F.tint));
      if (m.emissive) m.emissive.setHex(F.emissive);
      if ('roughness' in m) m.roughness = F.roughness;
      cache.set(src, m);
    }
    o.material = cache.get(src);
  });
  const t = {
    ...base,
    _hips: base._hips,
    key: 'boss', def: { ...def, idleVariants: ['idle'] }, scene, eyeMaterial,
    source: 'fallback', baseKey: base.key,
    proxyMul: 1,
  };
  return finishBossTemplate(t, settings);
}

/**
 * Fetches + validates models/zombie_boss.glb. Resolves to a template, or null (after one console.warn)
 * if it is missing / static / incomplete. Never rejects. `bust` adds a cache-buster (re-check).
 */
export async function loadBossTemplate(settings, { baseUrl = defaultBase(), bust = false, quiet = false } = {}) {
  const def = CHARACTERS.boss;
  const url = `${baseUrl}${def.file}${bust ? `?v=${Date.now()}` : ''}`;
  try {
    const res = await fetch(url, { cache: bust ? 'no-store' : 'default' });
    const type = res.headers.get('content-type') || '';
    if (!res.ok || type.includes('text/html')) throw new Error(`not found (${res.status})`); // Vite SPA fallback serves index.html
    const buf = await res.arrayBuffer();
    const loader = new GLTFLoader();
    const gltf = await loader.parseAsync(buf, `${baseUrl}models/`);
    const why = validateBossGltf(gltf, def);
    if (why) { if (!quiet) warnBossOnce(`${def.file}: ${why}`); return null; }
    let manifest = null;
    try {
      const m = await fetch(`${baseUrl}models/zombie.anims.json${bust ? `?v=${Date.now()}` : ''}`, { cache: bust ? 'no-store' : 'default' });
      if (m.ok) manifest = await m.json();
    } catch { /* manifest optional */ }
    return prepareBossTemplate(gltf, manifest, settings);
  } catch (e) {
    if (!quiet) warnBossOnce(`${def.file} unavailable (${e?.message ?? e})`);
    return null;
  }
}

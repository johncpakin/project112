// Zombie character loading: one GLTFLoader pass per character, then cheap per-instance clones
// (SkeletonUtils.clone shares geometry, materials and AnimationClips).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { prepareHollow } from './hollowRuntime.js';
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

// The camps' floodlight shadow camera renders only this layer (src/world/campKit.js CAMP_SHADOW_LAYER, also
// exported from src/world/index.js). Kept as a local copy so src/enemies stays importable without the world
// modules (Node sims); zombie meshes opt in so they keep casting the floodlight shadows.
const CAMP_SHADOW_LAYER = 6;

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
    o.layers.enable(CAMP_SHADOW_LAYER); // (layer 0 stays on) camp floodlights' shadow pass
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
  if (key === 'deadman') batchDeadman(scene);
  box.setFromObject(scene, false);
  splitTwoPass(scene);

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

// The Deadman GLB splits one skin across five sibling meshes. Batch the three
// body pieces and the two emissive eyes separately, once before cloning. Keep
// the same bone indices, normals, material assignments and shadow flags.
function batchDeadman(scene) {
  const groups = new Map();
  scene.traverse((mesh) => {
    if (!mesh.isSkinnedMesh || mesh.children.length || mesh.morphTargetInfluences ||
        Array.isArray(mesh.material) || mesh.material.transparent) return;
    if (!groups.has(mesh.material)) groups.set(mesh.material, []);
    groups.get(mesh.material).push(mesh);
  });
  for (const parts of groups.values()) {
    const [first, ...rest] = parts;
    if (!rest.length || !rest.every(m => m.parent === first.parent && m.matrix.equals(first.matrix) &&
        m.skeleton === first.skeleton && m.bindMatrix.equals(first.bindMatrix) && m.castShadow === first.castShadow)) continue;
    const merged = mergeGeometries(parts.map(m => m.geometry));
    if (!merged) continue;
    first.geometry = merged;
    first.boundingBox = first.boundingSphere = null;
    for (const m of rest) m.removeFromParent();
  }
}

/**
 * three draws a transparent DoubleSide material in two passes (back faces, then front faces) and sets
 * material.needsUpdate before each pass, which re-runs the program lookup (parameter object + cache-key
 * strings) twice per mesh per frame (the 'girl' skin's hair cut-outs / eyes). Same picture without that: a
 * back-face copy of the mesh drawn right before a front-face one — same position, so the same depth-sort key,
 * and the lower object id (inserted first) draws first, exactly like the two passes. The front mesh casts the
 * shadow double-sided like the original; the back copy casts none (userData.noShadow).
 */
function splitTwoPass(scene) {
  const todo = [];
  scene.traverse((o) => {
    const m = o.material;
    if (o.isMesh && m && !Array.isArray(m) && m.transparent && m.side === THREE.DoubleSide && !m.forceSinglePass) todo.push(o);
  });
  const mats = new Map(); // shared material -> [back, front]
  for (const o of todo) {
    const src = o.material;
    if (!mats.has(src)) {
      const back = src.clone();
      back.side = THREE.BackSide;
      back.name = `${src.name}_back`;
      src.side = THREE.FrontSide;
      src.shadowSide = THREE.DoubleSide; // shadow depth pass as for the double-sided original
      mats.set(src, back);
    }
    const copy = o.clone(); // SkinnedMesh: shares geometry + skeleton
    copy.name = `${o.name}_back`;
    copy.material = mats.get(src);
    copy.castShadow = false;
    copy.userData = { ...o.userData, noShadow: true };
    const parent = o.parent;
    parent.add(copy);
    // draw order: the back faces first (ids are assigned in clone traversal order, so keep the copy first)
    parent.children.splice(parent.children.indexOf(copy), 1);
    parent.children.splice(parent.children.indexOf(o), 0, copy);
  }
}

/**
 * Meshes of one character that are bound to the same skin each got their own Skeleton (GLTFLoader, then
 * SkeletonUtils.clone) — i.e. their own bone matrices + bone texture, recomputed and re-uploaded every frame.
 * Rebind them to one shared Skeleton per (bones, inverses) set: identical deformation, 1 upload per zombie.
 */
function shareSkeletons(model) {
  const groups = [];
  model.traverse((o) => {
    if (!o.isSkinnedMesh || !o.skeleton) return;
    const s = o.skeleton;
    let g = groups.find((x) => x.bones.length === s.bones.length && x.bones.every((b, i) => b === s.bones[i]) &&
      x.boneInverses.every((m, i) => m.equals(s.boneInverses[i])));
    if (!g) groups.push(s);
    else if (g !== s) o.bind(g, o.bindMatrix);
  });
}

/**
 * Loads all characters in parallel. Returns { templates: Map(key -> template), keys, manifest }.
 * Characters that fail to load are skipped (the game keeps working with the rest).
 */
/**
 * Regular (non-boss) characters: CHARACTERS (non-lazy) plus every other manifest character with a `file`
 * that is not the boss (so a later skin, e.g. 'girl', needs only a manifest section + its GLB).
 */
export function regularCharacters(manifest, settings = {}) {
  const out = {};
  for (const [key, def] of Object.entries(CHARACTERS)) if (!def.lazy && def.weight !== 0) out[key] = def;
  for (const [key, sec] of Object.entries(manifest?.characters ?? {})) {
    if (out[key] || CHARACTERS[key] || key === 'boss' || sec?.boss || !sec?.file) continue;
    const names = new Set((sec.clips ?? []).map((c) => c.name));
    if (!names.has('walk') && !names.has('run') && !names.has('crawl')) continue; // not a usable zombie
    out[key] = {
      file: sec.file, manifestKey: key, weight: settings.skins?.defaultWeight ?? 0.35,
      idleVariants: names.has('original') ? ['idle', 'original'] : ['idle'], eyeGlow: false, fromManifest: true,
    };
  }
  if (settings.hollow) out.hollow = {
    ...CHARACTERS.ch10, file: 'models/characters/hollow-runtime.glb', weight: 0,
  };
  if (settings.wardrobe) out.civilian = {
    ...CHARACTERS.ch10, file: 'models/characters/civilian.glb', weight: 0,
  };
  return out;
}

export async function loadZombieAssets(settings, { baseUrl = defaultBase(), loadingManager } = {}) {
  const loader = new GLTFLoader(loadingManager);
  const climbs = fetch(baseUrl + 'models/watchtower-climb.json').then(r => r.json())
    .then(takes => takes.map(take => ({ clip: THREE.AnimationClip.parse(take.clip), path: take.path })))
    .catch(e => { console.warn('[zombies] climbing clips unavailable', e); return []; });
  const manifest = await loadManifest(baseUrl);
  const templates = new Map();
  const definitions = regularCharacters(manifest, settings);
  await Promise.all(Object.entries(definitions).map(async ([key, def]) => {
    try {
      const gltf = await loader.loadAsync(`${baseUrl}${def.file}`);
      const face = key === 'hollow' ? await prepareHollow(gltf, settings.hollow, loader, baseUrl) : null;
      const template = prepareTemplate(key, def, gltf, manifest, settings);
      if (def.manifestKey === 'ch10') {
        for (const { clip, path } of await climbs) {
          template.clips.set(clip.name, clip);
          template.meta[clip.name] = { duration: clip.duration, path };
        }
      }
      if (face) template.face = face;
      if (key === 'civilian') {
        // Alternative fitted meshes use the same bind pose. Keep just the
        // active mesh in the scene and share variant buffers across the pool.
        const parts = await gltf.parser.getDependencies('mesh');
        template.suits = new Map(parts.map(({ material, geometry }) => [material.name, { material, geometry }]));
      }
      templates.set(key, template);
    } catch (e) {
      console.warn(`[zombies] character '${key}' failed to load`, e);
    }
  }));
  if (!templates.size) throw new Error('[zombies] no zombie character could be loaded');
  // Asset download order must not change seeded skin selection.
  const ordered = new Map(Object.keys(definitions).filter(k => templates.has(k)).map(k => [k, templates.get(k)]));
  return { templates: ordered, manifest };
}

/**
 * Hips displacement (model space, scale 1) of `clipName` at time t relative to t = 0.
 * Sampled once on a throwaway clone and cached on the template — used to keep corpses from
 * jumping when a death clip with baked root motion starts mid-way (crawler deaths).
 */
export function hipsOffset(template, clipName, t) {
  return hipsAt(template, clipName, t).clone().sub(hipsAt(template, clipName, 0));
}

/**
 * One private (never rendered) instance per template for hipsAt(): built once (at load — see precomputeHips
 * in zombie.js) instead of a whole skeleton clone + mixer on the first crawler death / rise in play.
 * Every sample starts from the rest pose, as a fresh clone did.
 */
function hipsSampler(template) {
  if (template._hipsSampler) return template._hipsSampler;
  const inst = instantiate(template);
  const rest = [];
  inst.model.traverse((o) => rest.push([o, o.position.clone(), o.quaternion.clone(), o.scale.clone()]));
  const mixer = new THREE.AnimationMixer(inst.model);
  template._hipsSampler = { inst, rest, mixer };
  return template._hipsSampler;
}

/** Hips position (model space, scale 1, root at the origin facing +Z) of `clipName` at time t. Cached. */
export function hipsAt(template, clipName, t) {
  const cache = (template._hipsAbs ??= new Map());
  const k = `${clipName}@${t.toFixed(3)}`;
  if (cache.has(k)) return cache.get(k);
  const clip = template.clips.get(clipName);
  let out = new THREE.Vector3();
  if (clip) {
    const { inst, rest, mixer } = hipsSampler(template);
    for (const [o, p, q, s] of rest) { o.position.copy(p); o.quaternion.copy(q); o.scale.copy(s); }
    const action = mixer.clipAction(clip);
    action.reset();
    action.play();
    action.time = Math.min(t, clip.duration);
    mixer.update(0);
    inst.model.updateMatrixWorld(true);
    if (inst.bones.Hips) inst.bones.Hips.getWorldPosition(out);
    mixer.stopAllAction();
  }
  cache.set(k, out);
  return out;
}

/** New renderable instance of a template: { model, bones{canonical->Bone}, meshes[] }. */
export function instantiate(template) {
  const model = SkeletonUtils.clone(template.scene);
  shareSkeletons(model);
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
export function buildFallbackBossTemplate(base, settings, { tint, emissive, source = 'fallback' } = {}) {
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
      m.color?.multiply(new THREE.Color().setRGB(...(tint ?? F.tint)));
      if (m.emissive) m.emissive.setHex(emissive ?? F.emissive);
      if (source !== 'fallback' && m.emissive) m.emissiveMap = m.map; // self-light keeps the skin's detail
      if ('roughness' in m) m.roughness = F.roughness;
      cache.set(src, m);
    }
    o.material = cache.get(src);
  });
  const t = {
    ...base,
    _hipsAbs: base._hipsAbs,
    _hipsSampler: base._hipsSampler,
    key: 'boss', def: { ...def, idleVariants: ['idle'] }, scene, eyeMaterial,
    source, baseKey: base.key,
    proxyMul: 1,
  };
  if (!eyeMaterial) t.eyeSpots = eyeSpotsFromRest(t, settings);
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

// A local developer gallery using the game's actual GLBs, rigs and wardrobe.
import * as T from 'three';
import { loadHollow } from './hollow.js';
import { outfits, outfitKey, tops, allowsTop, hasHat } from '../../src/enemies/hollowWardrobe.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { loadZombieAssets, loadBossTemplate, instantiate } from '../../src/enemies/assets.js';
import { advanceJaw, jawSettings, jawControls, writeJaw } from '../../src/enemies/jaw.js';
import { SETTINGS, CLIP_DEFAULTS } from '../../src/enemies/config.js';
import { dress, OUTFITS, MUTATIONS, HEADWEAR, PACKS, mixLook } from '../../src/enemies/wardrobe.js';
import { DEFS, AK47, AK74M, actorFile, campaignLoadout, originalRig } from '../../src/weapons/defs/index.js';
import { BLACKWOOD } from '../../src/weapons/defs/blackwood.js';
import { playback, originalPlayback } from './playback.js';

let hat, bag;
const el = (id) => document.getElementById(id);
const canvas = document.querySelector('canvas');
const renderer = new T.WebGLRenderer({ canvas, alpha: true, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.toneMapping = T.ACESFilmicToneMapping;
const scene = new T.Scene(),
  camera = new T.PerspectiveCamera(35, 1, 0.01, 35);
const pmrem = new T.PMREMGenerator(renderer),
  room = new RoomEnvironment();
scene.environment = pmrem.fromScene(room, 0.04).texture;
scene.environmentIntensity = 0.65;
pmrem.dispose();
room.dispose();
const orbit = new OrbitControls(camera, canvas);
orbit.enableDamping = true;
orbit.enablePan = false;
orbit.autoRotateSpeed = 1.6;
const stage = new T.Group();
scene.add(stage);
const lights = [];
for (const [x, y, z, color, intensity] of [
  [3, 4, 5, 0xffe3bc, 2.4],
  [-4, 3, -2, 0xaedcff, 4],
  [-3, 1, 2, 0xc2dfff, 0.7],
]) {
  const key = new T.DirectionalLight(color, intensity);
  key.position.set(x, y, z);
  scene.add(key);
  lights.push(key);
}
const [keyLight, , fillLight] = lights;
keyLight.target.position.y = 0.97;
scene.add(keyLight.target);
Object.assign(keyLight.shadow.camera, { left: -1.2, right: 1.2, top: 1.2, bottom: -1.2, near: 0.1, far: 12 });
keyLight.shadow.camera.updateProjectionMatrix();
keyLight.shadow.mapSize.set(2048, 2048);
keyLight.shadow.normalBias = 0.0018;
keyLight.shadow.bias = -0.00012;
keyLight.shadow.radius = 3;
renderer.shadowMap.type = T.PCFShadowMap;
function studioLighting(study) {
  renderer.shadowMap.enabled = keyLight.castShadow = study;
  scene.environmentIntensity = study ? 0.32 : 0.65;
  keyLight.target.position.y = study ? 0.97 : 0;
  keyLight.intensity = study ? 2.85 : 2.4;
  fillLight.intensity = study ? 0.37 : 0.7;
}
const q = new URLSearchParams(location.search);
const take = el('take');
const gloves = el('gloves');
gloves.value = actorFile(q);
gloves.onchange = () => {
  hands = true;
  show();
};
const art = el('art');
if (q.get('art') === 'download') art.value = 'download';
art.onchange = () => show();
const isStudy = () => isProp && take.value === 'study';
const artPair = () => isProp && prop.id === 'm4a1' && (isStudy() || take.value === 'orbit');
const downloaded = () => artPair() && art.value === 'download';
const rigChoice = el('rig');
if (q.get('rig') === 'original') rigChoice.value = 'original';
const compare = () => isProp && ['reload', 'short'].includes(take.value) && originalRig(prop.id);
const original = () => rigChoice.value === 'original' && compare();
rigChoice.onchange = () => {
  paused = false;
  show();
};
if ([...take.options].some((o) => o.value === q.get('take'))) take.value = q.get('take');
const orbitTake = () => isProp && take.value.startsWith('orbit-');
const inCamera = () => isProp && take.value !== 'orbit' && !orbitTake();
const animated = () => inCamera() || orbitTake();
const authored = () => isProp && prop.id === AK74M.id;
let player,
  playhead = 0;
function seek(time) {
  if (!player) return;
  playhead = time;
  player.sample(time);
  const t = Math.min(time, player.duration);
  el('cursor').value = Math.round((1000 * t) / player.duration);
  el('clock').textContent = t.toFixed(2) + ' / ' + player.duration.toFixed(2) + ' s';
}
take.onchange = () => {
  paused = false;
  show();
};
el('cursor').oninput = () => {
  if (!player) return;
  paused = true;
  el('pause').textContent = 'Resume';
  seek((Number(el('cursor').value) * player.duration) / 1000);
};
const bodies = {
  hollow: 'Hollow',
  civilian: 'Civilian (old)',
  deadman: 'Deadman',
  ch10: 'Wanderer',
  girl: 'Survivor',
  possessed: 'Possessed',
  boss: 'Boss',
};
const viewerProps = [
  ...DEFS,
  ...BLACKWOOD.filter((model) => !DEFS.some((d) => d.id === model.id)).map((model) => ({
    ...campaignLoadout(model.id).find((d) => d.id === model.id),
    alternate: true,
  })),
  { ...AK47, alternate: true },
  { ...AK74M, alternate: true },
];
let prop = viewerProps.find((d) => d.id === q.get('prop')) ?? viewerProps[0];
let isProp = q.has('prop'),
  base = Object.hasOwn(bodies, q.get('base')) ? q.get('base') : q.has('look') ? 'civilian' : 'hollow';
const bodyStudy = () => !isProp && base === 'hollow';
let outfit = outfitKey(q.get('outfit'));
const wardrobeSelect = el('outfit');
listOptions(wardrobeSelect, Object.entries(outfits), outfit);
listOptions(el('shirt'), Object.entries(tops), 'original');
function outfitControls() {
  const state = active?.hollow?.state();
  el('shirtRow').hidden = !allowsTop(outfit);
  el('capRow').hidden = !hasHat(outfit);
  el('garmentLayers').hidden = !hasHat(outfit) && !allowsTop(outfit);
  el('shirt').value = state?.top ?? 'original';
  el('cap').value = state?.cap ?? 'on';
  wardrobeSelect.value = outfit;
  el('category').textContent = 'Infected · ' + outfits[outfit];
}
function countTriangles() {
  let tris = 0;
  stage.traverseVisible((m) => {
    if (m.isMesh) tris += (m.geometry.index?.count ?? m.geometry.attributes.position.count) / 3;
  });
  el('readout').textContent = Math.round(tris).toLocaleString() + ' tris';
}
let outfitTicket = 0;
el('shirt').onchange = el('cap').onchange = wardrobeSelect.onchange = async () => {
  const actor = active;
  if (!bodyStudy() || !actor?.hollow) return;
  const ticket = ++outfitTicket;
  const id = wardrobeSelect.value;
  el('save').disabled = el('export').disabled = true;
  el('message').textContent = 'Fitting ' + outfits[id] + '…';
  try {
    const applied = await actor.hollow.dress(id, el('shirt').value, el('cap').value);
    if (!applied || ticket !== outfitTicket) return;
    outfit = applied;
    if (actor !== active || !bodyStudy()) return;
    outfitControls();
    countTriangles();
    url();
    el('message').textContent = '';
  } catch (error) {
    if (ticket !== outfitTicket || !bodyStudy()) return;
    outfitControls();
    el('message').textContent = error.message;
  } finally {
    if (ticket === outfitTicket && actor === active && bodyStudy()) {
      el('save').disabled = el('export').disabled = false;
    }
  }
};
for (const [id, step] of [['prevOutfit', -1], ['nextOutfit', 1]]) {
  el(id).onclick = () => {
    const count = wardrobeSelect.length;
    wardrobeSelect.selectedIndex = (wardrobeSelect.selectedIndex + step + count) % count;
    wardrobeSelect.onchange();
  };
}
const hollowFile = '/models/characters/hollow.glb';
const views = {
  full: ['Full body', null, 3.48, -0.29],
  portrait: ['Head & neck', 'Head', 0.57, -0.45],
  torso: ['Chest & shoulders', 'Spine2', 1.23, -0.32],
  back: ['Back', 'Spine2', 1.52, Math.PI - 0.25],
  hand: ['Left hand', 'LeftHandMiddle1', 0.52, 0.21],
  profile: ['Head profile', 'Head', 0.49, -1.30],
};
let view = Object.hasOwn(views, q.get('view')) ? q.get('view') : 'full';
let look = q.get('look'),
  movement = q.get('clip') ?? (bodyStudy() ? 'study_pose' : 'idle'),
  paused = false,
  hands = q.get('hands') !== 'off';
hat = q.get('hat');
bag = q.get('bag');
const preset = () => (base === 'boss' || look === 'original' ? look : mixLook(look, hat, bag));
let active,
  mixer,
  seq = 0,
  regular,
  specials,
  study,
  focus = 1,
  radius = 1;
const loader = new GLTFLoader(),
  files = new Map(),
  instances = new Map();
function load(file) {
  if (!files.has(file))
    files.set(
      file,
      loader.loadAsync('/models/blackwood/' + file + '.glb').then((g) => {
        g.scene.animations = g.animations;
        return g.scene;
      }),
    );
  return files.get(file);
}
// The owner's comparison copy stays in ignored local source art. It is
// fetched only by explicit selection and never enters the campaign build.
async function studyModel(reference) {
  const key = reference ? 'study/download' : 'study/custom';
  if (!files.has(key))
    files.set(
      key,
      (async () => {
        const root = new T.Group();
        const mesh = reference
          ? (await loader.loadAsync('/assets/raw/weapons/visual-reference/m4a1.glb')).scene
          : (await load('m4a1')).clone();
        if (reference) {
          // Ignore the long translucent effect when framing the visible surface.
          mesh.traverse((o) => {
            if (o.material?.name === 'Laser') o.visible = false;
          });
          root.rotation.y = -Math.PI / 2;
        }
        root.add(mesh);
        root.updateMatrixWorld(true);
        const box = new T.Box3();
        root.traverseVisible((o) => {
          if (o.isMesh) box.expandByObject(o, true);
        });
        const scale = 0.89 / box.getSize(new T.Vector3()).z;
        root.scale.setScalar(scale);
        root.position.copy(box.getCenter(new T.Vector3())).multiplyScalar(-scale);
        return root;
      })(),
    );
  return files.get(key);
}
function listOptions(select, entries, id) {
  select.replaceChildren(...entries.map(([k, label]) => new Option(label, k, false, k === id)));
}
// Use the original bind-space landmark so the camera follows the moving
// face or hand while still allowing free orbit, zoom and turntable playback.
const landmark = new T.Vector3();
function followBody() {
  if (!bodyStudy() || !active?.skeleton || !views[view][1]) return;
  const { skeleton, anchors } = active;
  const { index, point } = anchors[views[view][1]];
  skeleton.bones[index].updateWorldMatrix(true, false);
  landmark.copy(point).applyMatrix4(skeleton.bones[index].matrixWorld);
  camera.position.sub(orbit.target).add(landmark);
  orbit.target.copy(landmark);
}
// Lower the arms for a neutral silhouette check. Express the offsets in
// bind-space axes so the saved rig and the imported clips stay untouched.
function studyPose(skeleton, armAngle = 1.26) {
  const tracks = [];
  function rotate(name, x, y, z) {
    const bone = skeleton.bones.find((b) => b.name.endsWith(name));
    const world = bone.getWorldQuaternion(new T.Quaternion());
    const delta = new T.Quaternion().setFromEuler(new T.Euler(x, y, z, 'ZYX'));
    const local = bone.quaternion.clone().multiply(world.clone().invert()).multiply(delta).multiply(world);
    tracks.push(new T.QuaternionKeyframeTrack(bone.name + '.quaternion', [0], local.toArray()));
  }
  for (const [side, sign] of [['Left', 1], ['Right', -1]]) {
    rotate(side + 'Arm', 0, sign * 0.10, -sign * armAngle);
    rotate(side + 'ForeArm', 0.35, -sign * 0.22, -sign * 0.17);
    rotate(side + 'Hand', 0.09, 0, -sign * 0.1);
    for (const finger of ['Index', 'Middle', 'Ring', 'Pinky']) {
      rotate(side + 'Hand' + finger + '1', 0, 0, -sign * 0.16);
      rotate(side + 'Hand' + finger + '2', 0, 0, -sign * 0.27);
    }
  }
  rotate('Spine2', 0.075, 0, 0.019);
  rotate('Head', 0.035, -0.06, -0.075);
  return new T.AnimationClip('study_pose', 1, tracks);
}
const jaw = jawSettings(q);
let jawPanel = q.get('panel') === 'motion', jawClock = 0, roarPreview = false;
for (const [key, [caption, min, max, step]] of Object.entries(jawControls)) {
  const label = document.createElement('label');
  const input = document.createElement('input');
  const output = document.createElement('output');
  Object.assign(input, { type: 'range', id: 'jaw-' + key, min, max, step });
  input.setAttribute('aria-label', caption);
  output.id = 'value-' + key;
  output.setAttribute('for', input.id);
  label.append(caption, output, input);
  el('jawSliders').append(label);
  input.oninput = () => {
    jaw[key] = Number(input.value);
    syncJawPanel();
    url();
  };
}
function syncJawPanel() {
  el('motionTab').setAttribute('aria-pressed', String(jawPanel));
  el('looksTab').setAttribute('aria-pressed', String(!jawPanel));
  el('jawPanel').hidden = !jawPanel;
  el('hollowOptions').hidden = jawPanel;
  el('jawEnabled').checked = jaw.motion;
  el('roar').disabled = !jaw.motion || !active?.face;
  el('pause').hidden = movement === 'bind_pose' || (movement === 'study_pose' && !jaw.motion);
  if (active?.face) Object.assign(active.face.profile, jaw);
  for (const key in jawControls) {
    const input = el('jaw-' + key);
    input.value = jaw[key];
    input.disabled = !jaw.motion;
    const unit = key === 'response' ? '×' : key === 'breath' || key === 'twitch' ? '' : '%';
    el('value-' + key).value = jaw[key] + unit;
  }
  el('jawHint').textContent = !jaw.motion ? 'The selected mouth stays fixed.' :
    movement === 'bind_pose' ? 'Bind pose keeps the mouth fixed.' :
    'Crowd variation applies in the forest. Save view keeps these settings.';
}
el('looksTab').onclick = el('motionTab').onclick = (event) => {
  jawPanel = event.currentTarget.id === 'motionTab';
  syncJawPanel();
  url();
};
function applyJawControls() {
  syncJawPanel();
  if (active?.face) {
    if (!jaw.motion || movement === 'bind_pose') active.hollow.apply();
    else writeJaw(active.face.meshes, active.face.value);
  }
  url();
}
el('jawEnabled').onchange = () => {
  jaw.motion = el('jawEnabled').checked;
  applyJawControls();
};
el('jawReset').onclick = () => {
  Object.assign(jaw, jawSettings(new URLSearchParams()));
  applyJawControls();
};
el('roar').onclick = () => {
  paused = false;
  el('pause').textContent = 'Pause';
  view = 'portrait';
  movement = 'scream';
  el('clip').value = movement;
  roarPreview = true;
  menu();
  animate();
  frame();
  url();
};
async function loadBodyStudy() {
  const hollow = await loadHollow(loader, hollowFile, q);
  const { scene: model, animations } = hollow;
  const { choice, options } = hollow;

  for (const [key, items] of Object.entries(options)) {
    const id = key === 'skin' ? 'finish' : key;
    const group = el(id);
    group.replaceChildren(...items.map((label, i) => {
      const button = document.createElement('button');
      button.textContent = label;
      button.setAttribute('aria-pressed', String(choice[key] === i));
      if (key === 'skin') button.style.setProperty('--skin', ['#cfb8a1', '#96b3c8', '#b66d47'][i]);
      button.onclick = () => {
        group.children[choice[key]].setAttribute('aria-pressed', 'false');
        choice[key] = i;
        button.setAttribute('aria-pressed', 'true');
        hollow.apply();
        if (key === 'build' && movement === 'study_pose') animate();
        if (key === 'mouth') {
          jaw.rest = [50, 0, 100][i];
          syncJawPanel();
          active.face.value = jaw.rest / 50 - 1;
        }
        if (jaw.motion && movement !== 'bind_pose') writeJaw(active.face.meshes, active.face.value);
        url();
      };
      return button;
    }));
  }
  const face = { profile: { ...jaw, phase: 0, jitter: 0.45 }, meshes: [], value: jaw.rest / 50 - 1 };
  let skeleton;
  model.traverse((o) => {
    if (o.isSkinnedMesh) {
      skeleton = o.skeleton;
      if (o.name !== 'Cotton' && !o.geometry.userData.pieces && o.geometry.userData.part !== 'Eyes') face.meshes.push(o);
      o.frustumCulled = false;
      o.castShadow = o.receiveShadow = true;
    }
  });
  const anchors = {};
  for (const [key, position] of Object.entries({
    Head: [0, 1.61, 0.065], Spine2: [0, 1.308, 0], LeftHandMiddle1: [0.795, 1.405, 0],
  })) {
    const index = skeleton.bones.findIndex((b) => b.name.endsWith(key));
    anchors[key] = { index, point: new T.Vector3(...position).applyMatrix4(skeleton.boneInverses[index]) };
  }
  const clips = new Map([
    ['study_pose', studyPose(skeleton)], ['bind_pose', null], ...animations.map((c) => [c.name, c]),
  ]);
  // Give the distended abdomen extra clearance in the neutral study stance.
  const widePose = studyPose(skeleton, 1.02);
  return { model, skeleton, anchors, hollow, face, widePose, template: { clips, height: 1.739, key: 'hollow' } };
}
function frame() {
  orbit.enabled = !inCamera();
  orbit.enablePan = isProp;
  camera.fov = inCamera() ? 70 : 35;
  camera.updateProjectionMatrix();
  if (inCamera()) {
    camera.position.set(0, 0, 0);
    camera.quaternion.identity();
    return;
  }
  orbit.target.set(0, focus, 0);
  if (bodyStudy()) {
    const [, bone, distance, angle] = views[view];
    const width = bone ? 0.86 : movement === 'bind_pose' ? 1.02 : 0.57;
    const d = distance * Math.max(1, width / camera.aspect);
    orbit.minDistance = 0.16;
    orbit.maxDistance = Math.max(6, 2 * d);
    if (!bone && movement.startsWith('crawl')) {
      orbit.target.y = 0.4;
      camera.position.set(-0.68 * d, 0.9, 0.70 * d);
    } else {
      if (!bone) orbit.target.y -= 0.04;
      camera.position.set(d * Math.sin(angle), orbit.target.y + (bone ? 0 : 0.14), d * Math.cos(angle));
    }
    followBody();
    orbit.update();
    return;
  }
  const d = radius * Math.max(1, 1.05 / camera.aspect);
  camera.position.set(...(isProp ? [-d * 0.84, focus + d * 0.38, d * 0.45] : [d * 0.28, focus + 0.04, d]));
  orbit.minDistance = isProp ? 0.08 : d * 0.18;
  orbit.maxDistance = d * 2.6;
  orbit.update();
}
function resize() {
  const { clientWidth: w, clientHeight: h } = canvas;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  frame();
}
new ResizeObserver(resize).observe(canvas);
function animate() {
  mixer?.stopAllAction();
  mixer = null;
  if (isProp || !active) return;
  mixer = new T.AnimationMixer(active.model);
  const wide = active.hollow?.state().build === 'bloated' && movement === 'study_pose';
  const clip = wide ? active.widePose : active.template.clips.get(movement);
  if (clip) mixer.clipAction(clip).play();
  if (bodyStudy() && active.hollow) {
    active.face.action = clip ? mixer.clipAction(clip) : null;
    if (movement === 'bind_pose' || !jaw.motion) active.hollow.apply();
    else writeJaw(active.face.meshes, active.face.value);
    syncJawPanel();
  }
  mixer.update(0);
}
function url() {
  const state = isProp ? { prop: prop.id, hands: hands ? 'on' : 'off' } : { base, look, clip: movement };
  if (bodyStudy()) {
    state.view = view;
    state.panel = jawPanel ? 'motion' : 'looks';
    state.motion = jaw.motion ? 'on' : 'off';
    for (const key in jawControls) state[key] = jaw[key];
    const h = active?.hollow;
    if (h) Object.assign(state, h.state());
  }
  if (isProp) state.gloves = gloves.value;
  if (animated()) state.take = take.value;
  if (original()) state.rig = 'original';
  if (downloaded()) state.art = 'download';
  if (!isProp && base !== 'boss' && look !== 'original') {
    [, state.hat, state.bag] = preset().split('.');
  }
  history.replaceState(null, '', '?' + new URLSearchParams(state));
  const test = new URLSearchParams();
  if (isProp) {
    test.set('prop', prop.id);
    test.set('gloves', gloves.value);
    test.set('arsenal', original() ? 'mixed' : 'shared');
  } else {
    test.set('wardrobe', 'field');
    test.set('look', preset());
    if (base === 'boss') test.set('skip', 'boss');
    else {
      test.set('body', base);
      test.set('skip', 'generator');
    }
  }
  if (bodyStudy()) {
    test.delete('wardrobe');
    for (const key of ['outfit', 'top', 'cap', 'build', 'mouth', 'skin', 'eyes', 'injury', 'motion', ...Object.keys(jawControls)]) {
      if (state[key] != null) test.set(key, state[key]);
    }
  }
  el('play').hidden = bodyStudy() && !jaw.motion;
  el('play').href = '/?' + test;
  el('play').textContent = isProp ? 'Try in slot ' + prop.key.slice(5) + ' ↗' : 'Test this look ↗';
  if (bodyStudy()) el('play').textContent = 'Test in forest ↗';
  if (downloaded()) el('play').textContent = 'Try the custom model ↗';
  return state;
}
function menu() {
  const collection =
    base === 'boss'
      ? MUTATIONS
      : base === 'civilian'
        ? Object.fromEntries(Object.entries(OUTFITS).filter(([k]) => k !== 'original'))
        : { original: OUTFITS.original };
  if (!Object.hasOwn(collection, look)) look = base === 'boss' ? 'original' : base === 'civilian' ? 'trek' : 'original';
  el('cast').setAttribute('aria-pressed', String(!isProp));
  el('props').setAttribute('aria-pressed', String(isProp));
  el('hollowPanel').hidden = !bodyStudy();
  if (bodyStudy()) syncJawPanel();
  el('actorRow').hidden = el('export').hidden = isProp;
  el('layers').hidden = isProp || look === 'original' || base === 'boss';
  if (!el('layers').hidden) {
    const [, h, b] = preset().split('.');
    listOptions(el('hat'), Object.entries(HEADWEAR), h);
    listOptions(el('bag'), Object.entries(PACKS), b);
  }
  el('shuffle').hidden = !isProp && base !== 'civilian' && base !== 'boss';
  el('shuffle').textContent = isProp ? (hands ? 'Hide arms' : 'Show arms') : 'Shuffle look';
  el('preview').hidden = !isProp;
  el('glovesRow').hidden = authored() || !isProp || !!original() || isStudy() || downloaded();
  el('artRow').hidden = !artPair();
  el('studyOption').hidden = prop.id !== 'm4a1';
  if (isStudy() || downloaded()) el('shuffle').hidden = true;
  el('rigRow').hidden = !compare();
  if (original() || authored()) el('shuffle').hidden = true;
  for (const opt of take.querySelectorAll('[data-authored]')) opt.hidden = !authored();
  el('inspectOption').hidden = authored();
  el('timeline').hidden = !animated() || isStudy();
  el('pause').hidden = isProp && (!animated() || isStudy());
  el('pause').textContent = paused ? 'Resume' : 'Pause';
  el('spin').hidden = inCamera();
  el('reset').textContent = inCamera() && !isStudy() ? 'Replay' : 'Reset view';
  el('save').textContent = isProp ? 'Save setup' : 'Save look';
  el('category').textContent = isProp ? prop.group : bodies[base];
  document.querySelector('h1').textContent = isProp ? (original()?.name ?? prop.name) : collection[look].label;
  if (authored()) el('category').textContent = 'Cransh · 8 animations';
  if (downloaded()) {
    el('category').textContent = 'drcrazzie · CC BY 4.0 · Local preview';
    document.querySelector('h1').textContent = 'FN-M4A1 Carbine';
  }
  el('save').disabled = bodyStudy() && !active?.hollow;
  if (bodyStudy()) {
    outfitControls();
    document.querySelector('h1').textContent = 'Hollow';
    el('save').textContent = 'Save view';
    el('export').textContent = 'Download GLB';
    el('pause').hidden = movement === 'bind_pose' || (movement === 'study_pose' && !jaw.motion);
  } else el('export').textContent = 'Export GLB';
  const list = el('list'),
    sc = list.scrollTop;
  list.replaceChildren();
  let last = null;
  const entries = bodyStudy()
    ? Object.entries(views).map(([id, [name]]) => ({ id, name, group: 'Camera' }))
    : isProp
      ? viewerProps
      : Object.entries(collection).map(([id, info]) => ({
          id,
          name: info.label,
          group: base === 'boss' ? 'Growth' : 'Outfit',
        }));
  for (const [i, item] of entries.entries()) {
    const section = item.alternate ? 'Alternate models' : item.group;
    if (last !== section) {
      const tag = document.createElement('div');
      tag.className = 'tag';
      tag.textContent = section;
      list.append(tag);
      last = section;
    }
    const button = document.createElement('button');
    const index = document.createElement('span');
    index.textContent = isProp ? item.key.slice(5) : String(i + 1).padStart(2, '0');
    button.append(index, item.name);
    button.setAttribute('aria-pressed', String((bodyStudy() ? view : isProp ? prop.id : look) === item.id));
    button.onclick = () => {
      if (bodyStudy()) {
        view = item.id;
        menu();
        frame();
        url();
        return;
      }
      if (isProp) prop = item;
      else {
        look = item.id;
        hat = bag = null;
      }
      show();
    };
    list.append(button);
  }
  list.scrollTop = sc;
}
async function show() {
  if (isStudy() && prop.id !== 'm4a1') take.value = 'orbit';
  if (!authored() && take.selectedOptions[0]?.hasAttribute('data-authored')) take.value = 'reload';
  if (authored() && take.value === 'inspect') take.value = 'idle';
  const ticket = ++seq;
  wardrobeSelect.disabled = el('prevOutfit').disabled = el('nextOutfit').disabled = true;
  roarPreview = false;
  studioLighting(bodyStudy());
  player = null;
  menu();
  url();
  el('message').textContent = 'Loading…';
  try {
    el('export').disabled = true;
    if (isStudy() || downloaded() || (artPair() && !hands)) {
      const model = await studyModel(downloaded());
      if (ticket !== seq) return;
      mixer?.stopAllAction();
      stage.clear();
      active = mixer = null;
      const pivot = new T.Group();
      pivot.add(model);
      stage.position.set(0, 0, 0);
      stage.add(pivot);
      if (isStudy()) {
        pivot.position.set(0.103, -0.172, -0.59);
        pivot.rotation.set(0.1, 0.26, -0.06, 'YXZ');
      }
      focus = 0;
      radius = 0.89 * 1.52;
    } else if (isProp) {
      const source = authored() ? AK74M : original();
      if (source && !files.has(source.url)) files.set(source.url, loader.loadAsync('/' + source.url));
      const [model, rig] = source
        ? [await files.get(source.url)]
        : await Promise.all([load(prop.id), hands || animated() || prop.imported ? load(gloves.value) : null]);
      if (ticket !== seq) return;
      mixer?.stopAllAction();
      stage.clear();
      active = null;
      mixer = null;
      if (animated() || authored()) {
        const orbit = !inCamera();
        const action = take.value.replace('orbit-', '');
        const sampler = source
          ? originalPlayback(source, model, orbit && !orbitTake() ? 'idle' : action)
          : playback(prop, model, rig, action, hands);
        stage.position.set(0, 0, 0);
        stage.add(sampler.mount);
        sampler.sample(0);
        if (orbit) {
          stage.position.set(-0.11, 0.2, 0.56);
          focus = 0;
          radius = orbitTake() ? 0.94 : 1.6;
        }
        if (animated()) {
          player = sampler;
          seek(0);
        }
      } else {
        const box = prop.imported
            ? new T.Box3(new T.Vector3(-0.04, -0.16, -0.63), new T.Vector3(0.04, 0.12, 0.31))
            : new T.Box3().setFromObject(model),
          size = box.getSize(new T.Vector3());
        stage.position.copy(box.getCenter(new T.Vector3())).negate();
        stage.add(rig ? playback(prop, model, rig, 'orbit', hands).mount : model);
        radius = Math.max(hands ? 0.94 : 0.54, size.z * 1.52);
        focus = 0;
      }
    } else {
      let next;
      if (bodyStudy()) {
        next = await (study ??= loadBodyStudy());
      } else {
        const template =
          base === 'boss'
            ? await (specials ??= loadBossTemplate(SETTINGS))
            : (await (regular ??= loadZombieAssets({ ...SETTINGS, wardrobe: true }))).templates.get(base);
        if (!template) throw new Error('Body unavailable');
        if (!instances.has(template)) instances.set(template, { template, ...instantiate(template) });
        next = instances.get(template);
      }
      if (ticket !== seq) return;
      mixer?.stopAllAction();
      stage.clear();
      stage.position.set(0, 0, 0);
      active = next;
      if (bodyStudy()) {
        outfit = active.hollow.state().outfit;
        outfitControls();
        wardrobeSelect.disabled = el('prevOutfit').disabled = el('nextOutfit').disabled = false;
      }
      el('save').disabled = false;
      const t = active.template;
      if (!bodyStudy()) dress(active, preset());
      stage.add(active.model);
      if (!t.clips.has(movement)) movement = t.clips.has('idle') ? 'idle' : t.clips.keys().next().value;
      listOptions(
        el('clip'),
        [...t.clips.keys()].map((k) => [k, k.replaceAll('_', ' ')]),
        movement,
      );
      if (bodyStudy()) el('pause').hidden = movement === 'bind_pose' || (movement === 'study_pose' && !jaw.motion);
      focus = t.height * 0.49;
      radius = t.height * 2.22;
      el('export').disabled = false;
      animate();
    }
    frame();
    url();
    el('message').textContent = '';
    countTriangles();
  } catch (e) {
    el('message').textContent = e.message;
    console.error(e);
  }
}
listOptions(el('base'), Object.entries(bodies), base);
el('base').onchange = () => {
  base = el('base').value;
  if (bodyStudy()) movement = 'study_pose';
  show();
};
el('hat').onchange = () => {
  hat = el('hat').value;
  show();
};
el('bag').onchange = () => {
  bag = el('bag').value;
  show();
};
el('clip').onchange = () => {
  roarPreview = false;
  movement = el('clip').value;
  animate();
  if (bodyStudy()) {
    el('pause').hidden = movement === 'bind_pose' || (movement === 'study_pose' && !jaw.motion);
    frame();
  }
  url();
};
el('cast').onclick = () => {
  isProp = false;
  show();
};
el('props').onclick = () => {
  isProp = true;
  show();
};
el('pause').onclick = () => {
  paused = !paused;
  el('pause').textContent = paused ? 'Resume' : 'Pause';
};
el('spin').onclick = () => {
  orbit.autoRotate = !orbit.autoRotate;
  el('spin').setAttribute('aria-pressed', String(orbit.autoRotate));
};
el('reset').onclick = () => {
  if (!player || orbitTake()) return frame();
  paused = false;
  el('pause').textContent = 'Pause';
  seek(0);
};
el('shuffle').onclick = () => {
  if (isProp) hands = !hands;
  else {
    const keys = Object.keys(base === 'boss' ? MUTATIONS : OUTFITS).filter((k) => k !== look);
    const random = (choices) => choices[Math.floor(Math.random() * choices.length)];
    look = random(keys.filter((k) => k !== (base === 'boss' ? 'bramble' : 'original')));
    hat = random(Object.keys(HEADWEAR));
    bag = random(Object.keys(PACKS));
  }
  show();
};
function save(filename, data, type) {
  const a = document.createElement('a');
  a.download = filename;
  a.href = URL.createObjectURL(new Blob([data], { type }));
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 3000);
}
el('save').onclick = () => {
  const data = { ...url(), preview: location.href };
  if (bodyStudy()) {
    if (jaw.motion) data.play = el('play').href;
    save(active.hollow.filename() + '.json', JSON.stringify(data, null, 2), 'application/json');
    return;
  }
  data.play = el('play').href;
  save((isProp ? prop.id : base + '-' + preset()) + '.json', JSON.stringify(data, null, 2), 'application/json');
};
// Export a fresh bind-pose copy. Never serialize the live mixer pose, lighting,
// duplicate back-face draw, or other temporary Three.js objects.
el('export').onclick = async () => {
  if (isProp || !active) return;
  if (bodyStudy()) {
    save(active.hollow.filename() + '.glb', active.hollow.download(), 'model/gltf-binary');
    return;
  }
  const source = active.template,
    outfit = preset(),
    filename = base + '-' + outfit;
  el('export').disabled = true;
  el('message').textContent = 'Packing model and animations…';
  try {
    const { GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js');
    const copy = { template: source, ...instantiate(source) };
    dress(copy, outfit);
    copy.model.userData.zombieForest = {
      base: source.key,
      outfit,
      credits: 'Zombie Forest — see docs/ANIMATIONS.md and docs/CHARACTERS.md for base credits',
    };
    for (const m of copy.meshes)
      if (m.name.endsWith('_back')) {
        const front = copy.meshes.find((f) => f.name === m.name.slice(0, -5) && f.geometry === m.geometry);
        if (front) {
          front.material = front.material.clone();
          front.material.side = T.DoubleSide;
          m.removeFromParent();
        }
      }
    copy.model.updateMatrixWorld(true);
    const binary = await new GLTFExporter().parseAsync(copy.model, {
      binary: true,
      animations: [...source.clips.values()],
      onlyVisible: true,
    });
    save(filename + '.glb', binary, 'model/gltf-binary');
    el('message').textContent = '';
  } catch (e) {
    el('message').textContent = e.message;
    console.error(e);
  } finally {
    el('export').disabled = false;
  }
};
resize();
show();
let last = 0;
renderer.setAnimationLoop((ms) => {
  if (document.hidden) return;
  const dt = Math.min(0.05, (ms - last) / 1000);
  last = ms;
  if (!paused) mixer?.update(dt);
  if (!paused && bodyStudy() && active?.face && jaw.motion && movement !== 'bind_pose') {
    const face = active.face;
    jawClock += dt;
    advanceJaw(face, face.meshes, dt, jawClock, face.action, null, 0, CLIP_DEFAULTS[movement]?.hitTime);
    if (roarPreview && face.action?.time >= face.action.getClip().duration - 0.23) {
      roarPreview = false;
      movement = el('clip').value = 'idle';
      const idle = mixer.clipAction(active.template.clips.get('idle')).reset().play();
      face.action.setLoop(T.LoopOnce, 1);
      face.action.clampWhenFinished = true;
      face.action = idle.crossFadeFrom(face.action, 0.22, false);
      url();
    }
  }
  if (player && !paused) seek((playhead + dt) % (player.duration + 0.48));
  followBody();
  if (orbit.enabled) orbit.update(dt);
  renderer.render(scene, camera);
});

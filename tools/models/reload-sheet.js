// Contact sheets of a reload, sampled from the same code the game runs.
// ?prop=auto&take=reload|short&n=12&cols=4&from=0&to=9&view=eye|close|under|outer|right|top|behind&gloves=arms&w=480&h=300
import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { DEFS, AK47, actorFile } from '../../src/weapons/defs/index.js';
import { BLACKWOOD } from '../../src/weapons/defs/blackwood.js';
import { playback } from './playback.js';

const q = new URLSearchParams(location.search);
const num = (k, d) => Number(q.get(k) ?? d);
const n = num('n', 12), cols = num('cols', 4), w = num('w', 480), h = num('h', 300);
const id = q.get('prop') ?? 'auto';
const def = [...DEFS, ...BLACKWOOD, AK47].find((d) => d.id === id);
const canvas = document.createElement('canvas');
document.body.append(canvas);
const renderer = new T.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
renderer.setSize(w * cols, h * Math.ceil(n / cols));
renderer.toneMapping = T.ACESFilmicToneMapping;
renderer.setScissorTest(true);
renderer.autoClear = false;
const scene = new T.Scene();
scene.background = new T.Color(q.get('bg') ?? '#8b939c');
scene.environment = new T.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.8;
for (const [x, y, z, c, i] of [[3, 4, 5, 0xffe3bc, 2.4], [-4, 3, 2, 0xaedcff, 2.4]]) {
  const light = new T.DirectionalLight(c, i);
  light.position.set(x, y, z);
  scene.add(light);
}
const loader = new GLTFLoader();
const load = (url) => loader.loadAsync('/' + url);
const [gun, arms] = await Promise.all([load(def.url), load('models/blackwood/' + actorFile(q) + '.glb')]);
gun.scene.animations = gun.animations;
const player = playback(def, gun.scene, arms.scene, q.get('take') ?? 'reload', q.get('hands') !== 'off');
scene.add(player.mount);
window.actor = player.actor;
const camera = new T.PerspectiveCamera(70, w / h, 0.01, 10);
const view = q.get('view') ?? 'eye';
// Eye in the gun's own frame, looking at the busy hand's work area.
const eyes = { close: [-0.42, 0.3, 0.12], under: [-0.3, -0.42, 0.1], outer: [-0.55, 0.0, -0.2], right: [0.5, 0.12, -0.15], top: [0, 0.6, -0.05], behind: [-0.12, 0.2, 0.42] };
const look = (q.get('look') ?? '0,0,-0.12').split(',').map(Number);
const pose = player.actor.left.parent.parent;
let modelRoot = pose;
player.mount.traverse((o) => { if (o.name === 'Tip') modelRoot = o.parent; });

const label = (text, x, y) => {
  const e = document.createElement('div');
  e.textContent = text;
  e.style = `position:absolute;left:${x + 6}px;top:${y + 4}px;font:600 14px system-ui;color:#fff;text-shadow:0 0 3px #000`;
  document.body.append(e);
};
const from = num('from', 0);
window.sheet = (times) => {
  document.querySelectorAll('div').forEach((e) => e.remove());
  times.forEach((t, i) => {
    player.sample(t);
    scene.updateMatrixWorld(true);
    if (view === 'eye') {
      camera.fov = 70;
      camera.position.set(0, 0, 0);
      camera.quaternion.identity();
    } else {
      camera.fov = num('fov', 40);
      camera.position.set(...eyes[view]);
      modelRoot.localToWorld(camera.position);
      camera.up.set(0, 1, 0).transformDirection(modelRoot.matrixWorld);
      camera.lookAt(modelRoot.localToWorld(new T.Vector3(...look)));
    }
    // &crop=x,y,k magnifies part of the player's view (fractions of the frame).
    const crop = q.get('crop')?.split(',').map(Number);
    if (crop && view === 'eye') camera.setViewOffset(w * crop[2], h * crop[2], w * (crop[0] * crop[2] - 0.5), h * (crop[1] * crop[2] - 0.5), w, h);
    camera.updateProjectionMatrix();
    const x = (i % cols) * w, row = Math.floor(i / cols), y = (Math.ceil(n / cols) - 1 - row) * h;
    renderer.setViewport(x, y, w, h);
    renderer.setScissor(x, y, w, h);
    renderer.clear();
    renderer.render(scene, camera);
    label(id + ' ' + (holds ? holds[Math.round(t)] : t.toFixed(2)), x, row * h);
  });
};
// &grasp=mag,rack shows the solved holds on their own, one per cell.
const holds = q.get('grasp')?.split(',');
if (holds) {
  const { grasps } = await import('../../src/weapons/viewmodel/grasps.js');
  const { handles, loose } = await import('../../src/weapons/viewmodel/reloadParts.js');
  const { part } = await import('../../src/weapons/viewmodel/props.js');
  const still = playback(def, gun.scene, arms.scene, 'orbit', true);
  const body = pose.children.find((c) => c.getObjectByName('Tip')), grips = window.actor.left, right = window.actor.right;
  for (const k of 'LR') window.actor.scene.getObjectByName('Sleeve_' + k).scale.setScalar(0.01);
  scene.add(still.mount);
  const shell = q.get('set') ?? id, spare = part(shell === 'shell' ? 'shell' : loose[id]?.part ?? 'shell'), h = handles[id];
  pose.add(spare);
  if (h?.part) { const m = part(h.part); m.visible = true; m.position.set(...h.at); if (h.flip) m.scale.x = -1; pose.add(m); }
  player.sample = (i) => {
    const name = holds[Math.round(i)], g = grasps[actorFile(q)][shell][name], hand = window.actor;
    const apart = (loose[id] || shell === 'shell') && (name === 'mag' || name === 'pat');
    body.visible = !apart; spare.visible = apart;
    const side = name === 'bolt' ? 'R' : 'L', grip = side === 'L' ? grips : right;
    grips.visible = side === 'L'; right.visible = !apart;
    grip.position.set(...g[0]); grip.quaternion.set(...g[1]);
    hand.pose(side, g[2]);
  };
  player.duration = holds.length - 1;
}
window.player = player;
const to = Math.min(num('to', 99), player.duration);
const times = q.has('at') ? q.get('at').split(',').map(Number) : Array.from({ length: n }, (_, i) => from + ((to - from) * i) / Math.max(1, n - 1));
await renderer.compileAsync(scene, camera);
window.sheet(times);
document.title = 'ready ' + player.duration.toFixed(3);

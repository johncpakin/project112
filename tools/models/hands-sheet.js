// Contact sheets of the shared hands on a campaign gun, built exactly as the game builds them.
// ?gun=mp5&clip=reload_full&n=12&cols=4&view=eye|left|right|top|under&at=0.5,0.9   (side views follow the gun)
import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { BLACKWOOD } from '../../src/weapons/defs/blackwood.js';
import { animated } from '../../src/weapons/defs/animated.js';
import { actedRig } from '../../src/weapons/viewmodel/acted.js';

const q = new URLSearchParams(location.search), num = (k, d) => Number(q.get(k) ?? d);
const w = num('w', 480), h = num('h', 300), cols = num('cols', 4);
const def = animated(BLACKWOOD.find((d) => d.id === q.get('gun')));
const load = (u) => new GLTFLoader().loadAsync('/' + u);
const rig = actedRig(def, ...(await Promise.all([load(def.url), load('models/weapons/hands/hands.glb'), load(def.motion)])));
const clip = rig.animations.find((a) => a.name === (q.get('clip') ?? 'reload_full')) ?? rig.animations[0];
const at = q.get('at')?.split(',').map(Number), n = at?.length ?? num('n', 12), from = num('from', 0), to = Math.min(num('to', 99), clip.duration - 0.001);
const canvas = document.body.appendChild(document.createElement('canvas'));
const renderer = new T.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
renderer.setSize(w * cols, h * Math.ceil(n / cols));
renderer.toneMapping = T.ACESFilmicToneMapping;
renderer.setScissorTest(true);
const scene = new T.Scene();
scene.background = new T.Color('#8b939c');
scene.environment = new T.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
const sun = new T.DirectionalLight(0xffe3bc, 2);
sun.position.set(-3, 4, 5);
scene.add(sun);
rig.scene.rotation.y = Math.PI;
rig.scene.position.set(...(q.get('nudge')?.split(',').map(Number) ?? def.view.hipNudge));
rig.scene.traverse((o) => { o.frustumCulled = false; });
scene.add(rig.scene);
const mixer = new T.AnimationMixer(rig.scene);
mixer.clipAction(clip).play();
const camera = new T.PerspectiveCamera(70, w / h, 0.005, 20), gun = rig.scene.getObjectByName('Gun');
const views = { left: [-0.5, 0.05, -0.12], right: [0.5, 0.05, -0.12], top: [-0.01, 0.55, -0.12], under: [-0.15, -0.5, -0.12], front: [-0.3, 0.12, -0.6], back: [-0.25, 0.25, 0.3] };
const view = q.get('view') ?? 'eye', look = (q.get('look') ?? '0,0.02,-0.14').split(',').map(Number);
await renderer.compileAsync(scene, camera);
for (let i = 0; i < n; i++) {
  const t = at ? at[i] : from + ((to - from) * i) / Math.max(1, n - 1);
  mixer.setTime(t);
  scene.updateMatrixWorld(true);
  if (view === 'eye') {
    camera.position.set(0, 0, 0); camera.quaternion.identity(); camera.fov = num('fov', 70);
  } else {
    camera.fov = num('fov', 44);
    camera.position.copy(gun.localToWorld(new T.Vector3(...views[view])));
    camera.up.set(0, 1, view === 'top' || view === 'under' ? -1 : 0).transformDirection(gun.matrixWorld);
    camera.lookAt(gun.localToWorld(new T.Vector3(...look)));
  }
  camera.updateProjectionMatrix();
  const x = (i % cols) * w, row = Math.floor(i / cols), y = (Math.ceil(n / cols) - 1 - row) * h;
  renderer.setViewport(x, y, w, h); renderer.setScissor(x, y, w, h);
  renderer.render(scene, camera);
  const e = document.body.appendChild(document.createElement('div'));
  e.textContent = `${def.id} ${clip.name} ${t.toFixed(2)}`;
  e.style = `position:absolute;left:${x + 6}px;top:${row * h + 4}px;font:600 14px system-ui;color:#fff;text-shadow:0 0 3px #000`;
}
document.title = 'ready ' + clip.duration.toFixed(3);

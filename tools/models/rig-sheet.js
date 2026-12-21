// Contact sheets of an animator-made arms and gun pack, seen from the game's camera.
// ?gun=ak&clip=reload&n=12&cols=4&from=0&to=9&w=480&h=300   or   ?url=/x.glb&eye=x,y,z
import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { LEGACY } from '../../src/weapons/defs/blackwood.js';

const q = new URLSearchParams(location.search), num = (k, d) => Number(q.get(k) ?? d);
const n = num('n', 12), cols = num('cols', 4), w = num('w', 480), h = num('h', 300);
const def = LEGACY.find((d) => d.id === q.get('gun'));
const canvas = document.body.appendChild(document.createElement('canvas'));
const renderer = new T.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
renderer.setSize(w * cols, h * Math.ceil(n / cols));
renderer.toneMapping = T.ACESFilmicToneMapping;
renderer.setScissorTest(true);
const scene = new T.Scene();
scene.background = new T.Color('#8b939c');
scene.environment = new T.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
const sun = new T.DirectionalLight(0xffe3bc, 2.4);
sun.position.set(3, 4, 5);
scene.add(sun);
const gltf = await new GLTFLoader().loadAsync(q.get('url') ?? '/' + def.url);
gltf.scene.traverse((o) => { o.frustumCulled = false; });
const eye = q.get('eye')?.split(',').map(Number) ?? def.rig?.eye ?? [0, 0.2158, 0], nudge = def?.view.hipNudge ?? [0, 0, 0];
const base = new T.Group();
const k = num('scale', 1), yaw = num('yaw', 180) * Math.PI / 180;
base.rotation.y = yaw;
base.scale.setScalar(k);
base.position.set(...eye).multiplyScalar(-k).applyAxisAngle(new T.Vector3(0, 1, 0), yaw).add(new T.Vector3(...nudge));
const hide = new RegExp(q.get('hide') ?? '^$');
gltf.scene.traverse((o) => { if (o.isMesh && hide.test(o.name)) o.visible = false; });
base.add(gltf.scene);
scene.add(base);
const mixer = new T.AnimationMixer(gltf.scene);
const clip = gltf.animations.find((a) => a.name === q.get('clip')) ?? gltf.animations[0];
mixer.clipAction(clip).play();
const camera = new T.PerspectiveCamera(num('fov', 70), w / h, 0.005, 50);
const from = num('from', 0), to = Math.min(num('to', 99), clip.duration - 0.001);
await renderer.compileAsync(scene, camera);
for (let i = 0; i < n; i++) {
  const t = from + ((to - from) * i) / Math.max(1, n - 1);
  mixer.setTime(t);
  const x = (i % cols) * w, row = Math.floor(i / cols), y = (Math.ceil(n / cols) - 1 - row) * h;
  renderer.setViewport(x, y, w, h);
  renderer.setScissor(x, y, w, h);
  renderer.render(scene, camera);
  const e = document.body.appendChild(document.createElement('div'));
  e.textContent = clip.name + ' ' + t.toFixed(2);
  e.style = `position:absolute;left:${x + 6}px;top:${row * h + 4}px;font:600 14px system-ui;color:#fff;text-shadow:0 0 3px #000`;
}
document.title = 'ready ' + clip.duration.toFixed(3);

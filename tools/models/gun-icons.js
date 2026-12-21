// Inventory and HUD pictures of the animated packs: the gun alone, side on, muzzle to the left.
// PAGE=gun-icons node tools/models/shoot-sheets.mjs public/ui/items "sheet|"
import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { ANIMATED } from '../../src/weapons/defs/animated.js';

const W = 512, H = 220, S = 2;
const renderer = new T.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
renderer.setSize(W * S, H * S);
renderer.toneMapping = T.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.5;
renderer.localClippingEnabled = true;
const env = new T.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
window.files = {};
for (const [id, def] of Object.entries(ANIMATED)) {
  if (!def.url.includes('/packs/')) continue;
  const { scene: model, animations } = await new GLTFLoader().loadAsync('/' + def.url);
  const mixer = new T.AnimationMixer(model);
  mixer.clipAction(animations.find((a) => a.name === 'idle')).play();
  mixer.setTime(0);
  const scene = new T.Scene();
  scene.environment = env;
  scene.environmentIntensity = 1.3;
  scene.add(model);
  scene.updateMatrixWorld(true);
  const gun = model.getObjectByName(def.rig.gunBone), Q = gun.getWorldQuaternion(new T.Quaternion());
  const fwd = new T.Vector3(...def.rig.muzzleAxis).applyQuaternion(Q).normalize();
  const up = new T.Vector3(...def.view.sights.up).applyQuaternion(Q);
  up.addScaledVector(fwd, -up.dot(fwd)).normalize();
  const right = fwd.clone().cross(up);
  // Leave out the arms, and any spare magazine waiting far below or behind the gun.
  const eachVertex = (o, fn) => { const v = new T.Vector3(); for (let i = 0; i < o.geometry.attributes.position.count; i++) fn(o.getVertexPosition(i, v).applyMatrix4(o.matrixWorld), i); };
  const origin = gun.getWorldPosition(new T.Vector3()), box = new T.Box2(), p = new T.Vector2();
  model.traverse((o) => {
    if (!o.isMesh) return;
    if (/arms|armmesh|^mesh_Mat|glove|sleeve|^Hand_|^Mesh_|Mag2/i.test(o.name) || /Mag2/.test(o.parent?.name)) { o.visible = false; return; }
    o.frustumCulled = false;
    o.updateMatrixWorld();
    const far = new Set();
    eachVertex(o, (v, i) => {
      v.sub(origin);
      p.set(-v.dot(fwd), v.dot(up));
      if (Math.abs(v.dot(right)) > 0.055 || p.y < -0.26 || p.x > (id === 'ember' ? 0.3 : 0.62)) far.add(i); else box.expandByPoint(p);
    });
    const index = o.geometry.index.array, keep = [];
    for (let i = 0; i < index.length; i += 3) if (![0, 1, 2].some((c) => far.has(index[i + c]))) keep.push(index[i], index[i + 1], index[i + 2]);
    o.geometry.setIndex(keep);
  });
  for (const [dir, k] of [[[-0.5, 1, -1], 3.2], [[0.8, 0.2, -0.8], 1.6]]) {
    const light = new T.DirectionalLight(0xffffff, k);
    light.position.copy(fwd).multiplyScalar(-dir[0]).addScaledVector(up, dir[1]).addScaledVector(right, dir[2]);
    scene.add(light);
  }
  const size = box.getSize(new T.Vector2()), mid = box.getCenter(new T.Vector2());
  const half = Math.max(size.x / 2, (size.y / 2) * (W / H)) * 1.05;
  const camera = new T.OrthographicCamera(-half, half, (half * H) / W, (-half * H) / W, 0.01, 4);
  camera.position.copy(origin).addScaledVector(fwd, -mid.x).addScaledVector(up, mid.y).addScaledVector(right, -1.5);
  camera.up.copy(up);
  camera.lookAt(camera.position.clone().add(right));
  renderer.render(scene, camera);
  const c = document.body.appendChild(Object.assign(document.createElement('canvas'), { width: W, height: H })), g = c.getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.drawImage(renderer.domElement, 0, 0, W, H);
  const name = def.url.replace('models/', '').replaceAll('/', '-').replace('.glb', '');
  window.files[name + '.png'] = c.toDataURL();
  // Line version for the HUD: pale edges over a dark fill.
  const img = g.getImageData(0, 0, W, H), d = img.data, line = new ImageData(W, H);
  const lum = (x, y) => { const i = 4 * (Math.min(H - 1, Math.max(0, y)) * W + Math.min(W - 1, Math.max(0, x))); return [Math.sqrt((0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2]) / 255), d[i + 3] / 255]; };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let edge = 0, rim = 0, a = 0;
    for (const [dx, dy] of [[1, 0], [0, 1]]) {
      const m = lum(x - dx, y - dy), n = lum(x + dx, y + dy);
      edge += Math.abs(m[0] - n[0]) * Math.min(m[1], n[1]);
      rim = Math.max(rim, Math.abs(m[1] - n[1]));
    }
    a = lum(x, y)[1];
    const e = Math.max(rim, T.MathUtils.smoothstep(edge, 0.1, 0.3)), i = 4 * (y * W + x);
    line.data[i] = 18 + e * 200; line.data[i + 1] = 22 + e * 200; line.data[i + 2] = 26 + e * 200;
    line.data[i + 3] = 255 * Math.max(a * 0.86, e);
  }
  const l = document.body.appendChild(Object.assign(document.createElement('canvas'), { width: W, height: H }));
  l.getContext('2d').putImageData(line, 0, 0);
  window.files[name + '-line.png'] = l.toDataURL();
}
document.title = 'ready';

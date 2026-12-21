// Every walk of src/enemies/gaits.js side by side, moving on the spot.
// tools/models/gait-sheet.html?speed=1.4&view=front|side&run=1&mirror=1&t=3&play=1&body=hollow
import * as T from 'three';
import { createZombies } from '../../src/enemies/index.js';
import { GAITS, WALKS } from '../../src/enemies/gaits.js';

const q = new URLSearchParams(location.search), run = q.has('run'), columns = 7;
const speed = +(q.get('speed') ?? (run ? 4.2 : 1.4)), character = q.get('body') ?? 'ch10';
const renderer = new T.WebGLRenderer({ antialias: true });
renderer.setSize(1680, 1050);
document.body.append(renderer.domElement);
const scene = new T.Scene();
scene.background = new T.Color(0x23292f);
scene.add(new T.HemisphereLight(0xdfe8f2, 0x4a4238, 2.4));
const key = new T.DirectionalLight(0xfff0dc, 3.2);
key.position.set(3, 6, 5);
scene.add(key);
const camera = new T.OrthographicCamera(-7, 7, 4.375, -4.375, -50, 100);
const side = q.get('view') === 'side';
camera.position.set(side ? 20 : 9, 4, side ? 0 : 18);
camera.lookAt(0, 0, 0);
camera.updateMatrixWorld();

const far = { position: new T.Vector3(0, 0, 4000), on: () => () => {}, radius: 0.35, enabled: true };
const world = { size: 9000, colliders: [], getHeightAt: () => 0, spawn: { x: 0, z: 0 } };
const zombies = await createZombies({ scene, camera, world, player: far }, { loadBoss: false, prewarm: false });
Object.assign(zombies.settings, { pauseWhenUnlocked: false, maxAlive: 99, mixerFullRateDist: 1e5, mixerFarDist: 1e5 });
zombies.reseed(4);
const right = new T.Vector3().setFromMatrixColumn(camera.matrixWorld, 0), up = new T.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
const actors = [...GAITS, { name: 'before', bare: true }].map((g, i) => {
  // Lay the grid out on screen, then drop each cell onto the ground plane.
  const u = (i % columns - (columns - 1) / 2) * 1.96, v = 1.6 - Math.floor(i / columns) * 2.85;
  const at = right.clone().multiplyScalar(u).addScaledVector(up, v);
  const ray = camera.getWorldDirection(new T.Vector3());
  at.addScaledVector(ray, -at.y / ray.y);
  const z = zombies.spawn(at.x, at.z, { type: run ? 'runner' : 'shambler', character, personality: 'relentless', aggro: true, rise: false,
    force: true, scale: 1, heading: 0, walkId: g.bare ? -1 : i * 2 + (q.has('mirror') ? 1 : 0) + WALKS * 4 });
  z.root.position.y = 0;
  const label = document.createElement('span');
  const p = at.clone().project(camera);
  label.style.left = (p.x + 1) * 840 + 'px';
  label.style.top = (1 - p.y) * 525 + 12 + 'px';
  label.textContent = g.name;
  document.body.append(label);
  return { z, at };
});
function step(dt) {
  for (const { z } of actors) { z.speed = speed; z.beatT = Infinity; }
  zombies.update(dt, 0);
  for (const { z, at } of actors) { z.position.copy(at); z.stuckX = -99; z.root.rotation.y = 0; z.root.visible = true; }
}
for (let i = 0; i < +(q.get('t') ?? 3) * 60; i++) step(1 / 60);
renderer.render(scene, camera);
document.title = 'ready';
if (q.has('play')) renderer.setAnimationLoop(() => { step(1 / 60); renderer.render(scene, camera); });

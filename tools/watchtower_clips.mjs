// node tools/watchtower_clips.mjs [folder with the Mixamo FBXs]
// Bake the two connected takes onto the Ch10 bind pose shared by Hollow and civilian.
import './game_sim/shim.mjs';
import fs from 'node:fs';
import filePath from 'node:path';
import * as T from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const folder = process.argv[2] ?? 'assets/raw/zombie/climb';
const { scene } = await new GLTFLoader().loadAsync('http://local/models/zombie.glb');
const rotation = o => o.getWorldQuaternion(new T.Quaternion());
function bake(file, name, flip) {
  const buf = fs.readFileSync(filePath.join(folder, file + '.fbx'));
  const rig = new FBXLoader().parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), '');
  const clip = rig.animations[0], frames = Math.round(clip.duration * 30);
  const hips = rig.getObjectByName('mixamorig5Hips');
  const turn = new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), flip ? Math.PI : 0);
  const joints = [];
  scene.traverse(b => {
    if (!b.isBone) return;
    const src = rig.getObjectByName(b.name);
    if (src) joints.push({ b, src, offset: rotation(src).invert().multiply(rotation(b)), keys: [] });
  });
  const target = scene.getObjectByName(hips.name);
  const inverse = target.parent.matrixWorld.clone().invert();
  const mixer = new T.AnimationMixer(rig);
  mixer.clipAction(clip).setLoop(T.LoopOnce, 1).play().clampWhenFinished = true;
  const times = [], samples = [], head = [];
  for (let i = 0; i <= frames; i++) {
    const t = clip.duration * i / frames;
    times.push(t);
    mixer.setTime(t);
    const world = new Map();
    for (const j of joints) {
      const q = rotation(j.src).premultiply(turn).multiply(j.offset);
      world.set(j.b, q);
      const parent = world.get(j.b.parent) ?? rotation(j.b.parent);
      j.keys.push(...parent.clone().invert().multiply(q).normalize().toArray());
    }
    head.push(rig.getObjectByName('mixamorig5Head').getWorldPosition(new T.Vector3()).applyQuaternion(turn).multiplyScalar(0.01));
    samples.push(hips.getWorldPosition(new T.Vector3()).applyQuaternion(turn).multiplyScalar(0.01));
  }
  // The ladder take faces -Z and includes a metre of scene offset. Extract
  // linear ascent for that loop, and the full nonlinear path over the lip.
  const start = samples[0], end = samples.at(-1);
  // First-person motion uses the same take. Keep the small sideways sway
  // and the acceleration of each pull, removing endpoint drift at the seam.
  if (flip) {
    const cycle = head.map((p, i) => {
      const offset = p.clone().sub(head[0].clone().lerp(head.at(-1), i / frames));
      return offset.toArray().map(n => +n.toFixed(5));
    });
    fs.writeFileSync('src/player/ladderCycle.json', JSON.stringify(cycle));
  }
  const positions = [], path = [];
  samples.forEach((p, i) => {
    const root = flip ? start.clone().lerp(end, i / frames) : p;
    path.push(root.clone().sub(start).toArray());
    const local = p.clone().sub(root).add(new T.Vector3(flip ? 0.05 : 0, 1, 0));
    positions.push(...local.applyMatrix4(inverse).toArray());
  });
  const tracks = joints.map(j => new T.QuaternionKeyframeTrack(j.b.name + '.quaternion', times, j.keys).optimize());
  tracks.push(new T.VectorKeyframeTrack(target.name + '.position', times, positions));
  const data = new T.AnimationClip(name, clip.duration, tracks).toJSON();
  delete data.uuid;
  console.log(name, tracks.length, 'tracks, root travel', path.at(-1));
  return { clip: data, path };
}
const takes = [bake('Climbing Ladder', 'ladder', true), bake('Climbing To Top', 'mantle', false)];
fs.writeFileSync('public/models/watchtower-climb.json', JSON.stringify(takes, (_, n) =>
  typeof n === 'number' ? +n.toFixed(5) : n));

// Teammates share one mesh, material and texture. Each clone gets its own rig.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { warmInPlace } from '../game/gpuWarm.js';
import { createRemoteGear, loadSquadPistol } from './remoteGear.js';

let template;
function loadBody() {
  const file = `${import.meta.env?.BASE_URL ?? '/'}models/characters/city_soldier.glb`;
  return template ??= new GLTFLoader().loadAsync(file).then(({ scene }) => {
    const mesh = scene.getObjectByName('CitySoldier');
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.layers.enable(6); // camp floodlights
    mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.9, 0), 1.25);
    return scene;
  }).catch((error) => {
    console.warn('[squad] using placeholder body', error);
    template = null;
    return null;
  });
}

// Compile the actual teammate materials before a lobby can start. Both
// templates are shared by subsequent clones, including the pistol textures.
export async function warmSquad(ctx) {
  const [body, gun] = await Promise.all([loadBody(), loadSquadPistol(ctx)]);
  if (!body) return;
  const holder = new THREE.Group();
  holder.position.z = 50;
  holder.add(body);
  if (gun) holder.add(gun.scene);
  ctx.camera.add(holder);
  try { await warmInPlace(ctx.renderer, [holder], ctx.camera, ctx.scene); }
  finally { holder.removeFromParent(); holder.clear(); }
}

export function createRemoteBody(ctx) {
  const root = new THREE.Group();
  const pose = new THREE.Group();
  pose.rotation.set(0, Math.PI, 0, 'YXZ'); // model +Z to player -Z
  root.add(pose);
  const proxy = new THREE.Mesh(new THREE.CapsuleGeometry(0.27, 1.26, 4, 8),
    new THREE.MeshStandardMaterial({ color: 0x58645e }));
  proxy.position.y = 0.9;
  pose.add(proxy);
  let disposed = false, skeleton, bones, sides;
  const gear = createRemoteGear(ctx, root, pose);
  const gait = { slide: 0, speed: 0, run: 0, drop: 0, pitch: 0, ads: 0, low: 0, sway: 0 };
  let time = 0, phase = 0, fall = 0, air = 0, forward = 0, sideways = 0;
  function releaseProxy() {
    if (!proxy.parent) return;
    proxy.removeFromParent();
    proxy.geometry.dispose();
    proxy.material.dispose();
  }
  loadBody().then((scene) => {
    if (!scene || disposed) return;
    const body = clone(scene);
    skeleton = body.getObjectByName('CitySoldier').skeleton;
    bones = Object.fromEntries(skeleton.bones.map((bone) => [bone.name, bone]));
    sides = [limb(bones, 'Left'), limb(bones, 'Right')];
    pose.add(body);
    releaseProxy();
  });

  function update(dt, state = {}) {
    const hands = animate(dt, state);
    if (!bones) return;
    const bob = Math.sin(time * 2.4) * (1 - fall);
    const slide = gait.slide;
    const lean = 0.07 + 0.43 * gait.low + 0.2 * gait.run - 0.21 * fall - 0.78 * slide;
    const { drop, low, sway, pitch, run, speed } = gait;
    bones.Hips.position.set(-0.032 * sway, 1.17 - drop, -0.305 - 0.17 * low);
    bones.Spine.rotation.set(lean + 0.015 * bob - 0.28 * pitch,
      -0.13 * sway - 0.16 * sideways, 0.045 * sway + 0.1 * sideways);
    bones.Head.rotation.x = -lean * 0.85 - 0.7 * pitch;
    const amount = Math.min(1, speed / 2.4);
    for (const side of sides) {
      const wave = Math.cos(phase) * side.sign;
      const swing = Math.max(0, -Math.sin(phase) * side.sign);
      const stride = wave * amount * (0.33 + 0.1 * run - 0.12 * low);
      const x = side.sign * 0.05 - sideways * stride * 0.54 + 0.032 * sway;
      const y = -0.855 + drop + (0.16 + run * 0.18) * swing * swing * amount;
      const z = -0.07 + low * 0.17 + forward * stride;
      side.target.set(x, y, z);
      // Running Slide reference: lead heel forward, trailing knee tucked.
      // The soldier uses shorter limbs and keeps both hands on the live prop.
      if (slide > 0.001) {
        side.target.x += (0.07 * side.sign - x) * slide;
        side.target.y += (0.035 * side.sign - 0.855 + drop - y) * slide;
        side.target.z += ((side.sign > 0 ? 0.78 : 0.28) - z) * slide;
      }
      if (state.climbing && !state.stairs) side.target.set(x, -0.61 + 0.21 * wave, 0.13);
      if (state.dead) side.target.z -= 0.08 * fall;
      solve(side.leg, side.target, side.pole.set(side.sign * 0.14, 0, 1));
      side.leg.end.quaternion.copy(side.leg.absolute).invert();
      if (side.sign > 0) side.leg.end.rotateX(-slide * 0.88);

      const hand = side.target;
      if (hands) {
        hand.copy(side.sign > 0 ? hands.left.position : hands.right.position);
      } else if (state.climbing && !state.stairs) {
        hand.set(side.sign * 0.25, 1.72 - wave * 0.27, 0.35);
      } else if (state.mounted) {
        hand.set(side.sign * 0.14, 1.34, 0.4);
      } else {
        side.arm.upper.rotation.set(stride + 0.17 - lean, 0, -side.sign * (0.5 - 0.33 * fall));
        side.arm.lower.rotation.set(-0.52 - run * 0.74 - low * 0.7 + fall * 0.42, 0, -side.sign * 0.17);
        side.arm.end.quaternion.identity();
        continue;
      }
      // Transform the prop's contact markers into spine space. Offset from the
      // centre of each curled glove to its wrist before solving the two links.
      side.inv.copy(bones.Spine.quaternion).invert();
      hand.sub(bones.Hips.position).sub(bones.Spine.position).applyQuaternion(side.inv);
      hand.sub(side.arm.upper.position);
      side.palm.set(-side.sign * 0.42, 0.08, 0.9).applyQuaternion(side.inv);
      hand.addScaledVector(side.palm, -0.085);
      solve(side.arm, hand, side.pole.set(side.sign * 0.53, -1, -0.4));
      side.arm.end.quaternion.setFromUnitVectors(side.arm.restB, side.palm.normalize())
        .premultiply(side.arm.absolute.invert());
    }
  }

  function animate(dt, state) {
    const { dead, crouch, sprint, climbing } = state;
    const pace = dead ? 0 : Math.min(8, Math.abs(state.speed ?? 0));
    const damp = THREE.MathUtils.damp;
    time += dt;
    gait.speed = damp(gait.speed, pace, 14, dt);
    const moving = pace > 0.08;
    const direction = v => Number.isFinite(v) && moving ? THREE.MathUtils.clamp(v / pace, -1, 1) : 0;
    forward = damp(forward, direction(state.forward ?? pace), 14, dt);
    sideways = damp(sideways, direction(state.strafe), 14, dt);
    gait.slide = damp(gait.slide, state.slide && !dead ? 1 : 0, 14, dt);
    gait.low = damp(gait.low, crouch && !dead ? 1 : 0, 12, dt);
    gait.ads = damp(gait.ads, THREE.MathUtils.clamp(state.ads || 0, 0, 1), 18, dt);
    gait.run = damp(gait.run, sprint && moving ? 1 : 0, 9, dt);
    gait.pitch = damp(gait.pitch, dead ? 0 : THREE.MathUtils.clamp(state.pitch || 0, -1, 1), 18, dt);
    air = damp(air, state.grounded === false && !dead && !climbing ? 1 : 0, 10, dt);
    fall = damp(fall, dead ? 1 : 0, 7, dt);
    phase += dt * (climbing ? 6.5 : Math.min(12, 3 + gait.speed * 1.4) * (1 - air));
    const amount = Math.min(1, gait.speed / 2.4);
    gait.drop = 0.48 * gait.low + 0.19 * gait.slide + 0.11 * air + amount * (1 - gait.slide) * (0.013 + 0.063 * Math.cos(phase) ** 2);
    gait.sway = amount * Math.sin(phase) * (1 - gait.slide);
    pose.rotation.x = -fall * Math.PI / 2;
    pose.position.y = fall * 0.215;
    if (!bones) {
      proxy.scale.y = 1 - 0.35 * gait.low;
      proxy.position.y = 0.9 * proxy.scale.y;
    }
    return gear.update(dt, state, gait);
  }

  function dispose() {
    disposed = true;
    root.removeFromParent();
    releaseProxy();
    gear.dispose();
    skeleton?.dispose();
    pose.clear();
  }
  return { root, update, dispose, fire: gear.fire };
}

function limb(bones, side) {
  return {
    sign: side === 'Left' ? 1 : -1,
    arm: chain(bones[side + 'Arm'], bones[side + 'Forearm'], bones[side + 'Hand']),
    leg: chain(bones[side + 'Thigh'], bones[side + 'Shin'], bones[side + 'Foot']),
    target: new THREE.Vector3(), pole: new THREE.Vector3(), palm: new THREE.Vector3(),
    inv: new THREE.Quaternion(),
  };
}

function chain(upper, lower, end) {
  return {
    upper, lower, end, a: lower.position.length(), b: end.position.length(),
    restA: lower.position.clone().normalize(), restB: end.position.clone().normalize(),
    absolute: new THREE.Quaternion(),
  };
}

// Analytic two-bone IK, with a bend direction to keep elbows and knees from
// flipping when a target gets just outside the reach of a limb.
function solve(chain, target, pole) {
  const { upper, lower, restA, restB, a, b, absolute } = chain;
  const distance = THREE.MathUtils.clamp(target.length(), Math.abs(a - b) + 0.001, a + b - 0.001);
  target.normalize();
  const along = (a*a - b*b + distance*distance) / (2 * distance);
  const bend = Math.sqrt(Math.max(0, a*a - along*along));
  pole.projectOnPlane(target).normalize().multiplyScalar(bend).addScaledVector(target, along);
  target.multiplyScalar(distance).sub(pole).normalize();
  upper.quaternion.setFromUnitVectors(restA, pole.normalize());
  absolute.setFromUnitVectors(restB, target);
  lower.quaternion.copy(upper.quaternion).invert().multiply(absolute);
}

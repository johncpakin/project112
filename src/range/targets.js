// Pop-up and rail targets. They answer zombies.raycast while the range is open, so every shot goes
// through the same damage, falloff, pellet, penetration and hit-marker code as a zombie hit.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { layout, hitZone, createTargetState, moverX } from './rules.js';

const FACE = 0.0085, MARKS = 28;
const inverse = new THREE.Matrix4(), ray = new THREE.Ray(), m = new THREE.Matrix4(), q = new THREE.Quaternion();
const p = new THREE.Vector3(), n = new THREE.Vector3(), s = new THREE.Vector3(), Z = new THREE.Vector3(0, 0, 1);

function markGeometry() {
  const paint = (g, r, gg, b) => {
    const c = new Float32Array(g.attributes.position.count * 3);
    for (let i = 0; i < c.length; i += 3) c.set([r, gg, b], i);
    g.setAttribute('color', new THREE.BufferAttribute(c, 3));
    return g;
  };
  // A lead smear with bare steel around it.
  return mergeGeometries([paint(new THREE.CircleGeometry(0.0095, 8), 0.03, 0.03, 0.035),
    paint(new THREE.RingGeometry(0.0095, 0.019, 9), 0.42, 0.44, 0.46)]);
}

export function createTargets(ctx, stage) {
  const { live, root } = stage;
  const S = ctx.zombies.settings;
  const geometry = markGeometry();
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.4,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const list = [];

  function add(spec, height, parent) {
    const state = createTargetState({ headshot: S.headshotMultiplier, limb: S.limbMultiplier });
    const plate = live.Plate.clone();
    plate.name = 'Target ' + spec.id;
    plate.position.y = height;
    const marks = new THREE.InstancedMesh(geometry, material, MARKS);
    marks.count = 0;
    marks.frustumCulled = false;
    plate.add(marks);
    parent.add(plate);
    let cursor = 0;
    const target = {
      spec, plate, state, isRangeTarget: true,
      get health() { return state.health; },
      get maxHealth() { return state.maxHealth; },
      get isDead() { return state.isDead; },
      takeDamage: (amount, info) => state.hit(amount, info?.part),
      /** Called by src/weapons in place of the blood burst. hits holds every pellet that landed. */
      hitFx(def, hits) {
        n.set(0, 0, 1).transformDirection(plate.matrixWorld);
        hits.forEach((h, i) => {
          if (i < 3) effects.impact(def, h.point, n, h.dir, 'rock', { small: hits.length > 1, noDecal: true });
          target.mark(h.point);
        });
      },
      mark(point) {
        inverse.copy(plate.matrixWorld).invert();
        p.copy(point).applyMatrix4(inverse);
        p.z = FACE + 0.0012;
        q.setFromAxisAngle(Z, Math.random() * 6.28);
        marks.setMatrixAt(cursor, m.compose(p, q, s.setScalar(0.8 + Math.random() * 0.5)));
        marks.count = Math.max(marks.count, cursor + 1);
        cursor = (cursor + 1) % MARKS;
        marks.instanceMatrix.needsUpdate = true;
      },
      clear() { marks.count = cursor = 0; },
      reset() { state.reset(); target.clear(); plate.rotation.x = 0; },
    };
    list.push(target);
    return target;
  }
  const { effects } = ctx.weapons.services;

  for (const spec of layout.targets) {
    const holder = new THREE.Group();
    holder.position.set(spec.x, 0, -spec.d);
    root.add(holder);
    add(spec, layout.hinge, holder);
  }
  const movers = layout.movers.map(spec => {
    const cart = live.Trolley.clone();
    cart.position.set(0, 0, -spec.d);
    root.add(cart);
    add(spec, 0.44, cart);
    return { spec, cart };
  });

  let time = 0;
  /** Nearest plate on the ray within [near, far], in the shape zombies.raycast returns. */
  function raycast(raycaster) {
    let best = null, limit = raycaster.far ?? Infinity;
    const near = raycaster.near ?? 0;
    for (const target of list) {
      if (target.isDead) continue;
      ray.copy(raycaster.ray).applyMatrix4(inverse.copy(target.plate.matrixWorld).invert());
      if (ray.direction.z >= -1e-4) continue; // from behind or edge on
      const t = (FACE - ray.origin.z) / ray.direction.z;
      if (t < near || t >= limit) continue;
      const zone = hitZone(ray.origin.x + ray.direction.x * t, ray.origin.y + ray.direction.y * t);
      if (!zone) continue;
      limit = t;
      best = { zombie: target, ...zone, distance: t };
    }
    if (best) best.point = raycaster.ray.at(best.distance, new THREE.Vector3());
    return best;
  }

  function update(dt) {
    time += dt;
    for (const { spec, cart } of movers) {
      cart.position.x = moverX(spec, time);
    }
    for (const t of list) {
      if (t.state.update(dt)) t.clear();
      t.plate.rotation.x = -t.state.angle;
    }
    root.updateMatrixWorld();
  }

  return { list, raycast, update, reset() { time = 0; for (const t of list) t.reset(); update(0); } };
}

// Render the same prop and sample the same gesture tracks as the local view.
// The city soldier supplies the arms. Only contact points cross into body space.
import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { BLACKWOOD } from '../weapons/defs/blackwood.js';
import { AK47 } from '../weapons/defs/index.js';
import { MOUNTED_GUN } from '../weapons/mounted.js';
import { contacts } from '../weapons/viewmodel/blackwood.js';
import { performanceRig } from '../weapons/viewmodel/performance.js';
import { importedPerformance } from '../weapons/viewmodel/imported.js';
import { getTextures } from '../weapons/textures.js';

const catalog = new Map([...BLACKWOOD, AK47].map(d => [d.id, d]));
// The older first-person-only rigs need an equivalent standalone prop.
for (const [id, prop] of Object.entries({ ak74m: 'ak', shotgun: 'auto', smg: 'mp5', arc: 'ember', fn502: 'pistol' })) {
  catalog.set(id, catalog.get(prop));
}
const templates = new Map();
function load(def, services) {
  if (!templates.has(def.id)) {
    const source = services?.prop?.(def.id);
    const asset = source ? Promise.resolve({ scene: source }) :
      new GLTFLoader().loadAsync((import.meta.env?.BASE_URL ?? '/') + def.url);
    templates.set(def.id, asset.then(gltf => {
      const scene = clone(gltf.scene);
      scene.traverse(o => {
        if (!o.isMesh) return;
        // Only the local camera uses the depth and FOV shader patch.
        o.material = o.material.clone();
        o.material.fog = o.frustumCulled = o.receiveShadow = true;
        o.renderOrder = 0;
      });
      return { scene, animations: gltf.animations };
    }).catch(error => {
      templates.delete(def.id);
      console.warn('[squad] prop failed to load', def.id, error);
      return null;
    }));
  }
  return templates.get(def.id);
}

export function loadSquadPistol(ctx) {
  return load(catalog.get('pistol'), ctx.weapons.services);
}

const vector = p => p && Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z);
const pick = a => Array.isArray(a) ? a[Math.floor(Math.random() * a.length)] : a;

export function createRemoteGear(ctx, root, bodySpace) {
  const services = ctx?.weapons?.services;
  const mount = new T.Group(), gesture = new T.Group();
  mount.name = 'SquadGear';
  mount.visible = false;
  bodySpace.add(mount);
  mount.add(gesture);
  const left = new T.Object3D(), right = new T.Object3D();
  // The soldier's own arms only follow the two contact points. `base` stands in
  // for the player's eye, so magazines come from the same place on the belt.
  const actor = {
    left, right, rest: new T.Quaternion(),
    flex: Object.assign(() => {}, { arm() {} }), pose() {}, arm: { L: 0, R: 0 },
    base: new T.Matrix4().makeTranslation(0.13, -0.2, -0.39),
  };
  const clock = { speed: 0, ads: 0, sprint: 0, time: 0, reload: null };
  const cue = { t: 0, duration: 0, spec: null };
  const local = new T.Matrix4(), aim = new T.Vector3(), from = new T.Vector3(), end = new T.Vector3();
  const relative = new T.Vector3();
  let def, rig, anchor, disposed = false, since = 1;
  const flash = new T.Sprite(new T.SpriteMaterial({
    map: typeof window !== 'undefined' ? getTextures().flashStar : null,
    blending: T.AdditiveBlending, depthWrite: false, toneMapped: false,
  }));
  flash.name = 'SquadFlash';
  flash.visible = false;
  root.add(flash);

  function release() {
    rig?.dispose?.();
    gesture.traverse(o => o.skeleton?.dispose());
    gesture.clear();
    rig = null;
    mount.visible = false;
  }

  function equip(next) {
    release();
    def = next;
    clock.reload = null;
    if (!def) return;
    load(next, services).then(template => {
      if (!template || disposed || next !== def || rig) return;
      const model = clone(template.scene);
      anchor = contacts(model);
      gesture.position.setScalar(0);
      gesture.quaternion.identity();
      gesture.add(model);
      rig = def.imported
        ? importedPerformance({ ...template, scene: model }, gesture, actor, anchor)
        : performanceRig(def.id, model, gesture, actor, anchor);
    });
  }

  // Spatialize within the game's existing capped voice pool and master volume.
  function play(names, gain, range, group) {
    if (!names || !services?.audio || !ctx.camera) return;
    relative.copy(root.position).applyMatrix4(ctx.camera.matrixWorldInverse);
    const distance = relative.length();
    const volume = gain / (1 + (distance / range) ** 1.6);
    if (volume < 0.012) return;
    const pan = 0.85 * relative.x / Math.max(distance, 0.01);
    services.audio.play(pick(names), { pan, volume, group, groupMax: 3 });
  }

  function fire(event = {}) {
    const d = event.mounted ? MOUNTED_GUN : (catalog.get(event.weapon) ?? def);
    if (!d || disposed) return;
    const { sounds, fx } = d;
    const level = ctx?.weapons?.settings?.audio?.shot ?? 0.9;
    play(sounds.shot, level * 0.68 * (sounds.shotVolume ?? 1), 17, 'squad-shot');
    since = 0;
    if (mount.visible && !event.mounted) {
      from.copy(anchor.tip);
      gesture.localToWorld(from);
    } else if (vector(event.origin)) from.copy(event.origin);
    else root.localToWorld(from.set(0, 1.46, -0.9));
    if (vector(event.direction)) aim.copy(event.direction).normalize();
    else aim.set(0, 0, -1).applyQuaternion(root.quaternion);
    if (vector(event.end)) end.copy(event.end);
    else end.copy(from).addScaledVector(aim, 55);
    flash.visible = true;
    root.worldToLocal(flash.position.copy(from));
    flash.scale.setScalar(Math.max(0.34, fx.flashSize * 1.55));
    flash.material.rotation = Math.random() * Math.PI;
    flash.material.color.setRGB(...fx.flashColor).multiplyScalar(fx.flashIntensity);
    const effects = services?.effects;
    effects?.muzzleFlash(d, null, null, from, aim, { lightOnly: true });
    effects?.tracer(d, from, end);
    if (fx.smoke) effects?.smoke(from, aim, fx.smoke);
  }

  function update(dt, state, gait) {
    clock.time += dt;
    if (flash.visible) {
      flash.material.opacity = 1 - since / 0.085;
      if (flash.material.opacity <= 0) flash.visible = false;
    }
    since += dt;
    const next = catalog.get(state.weapon);
    if (next !== def) equip(next);
    mount.visible = !!rig && !state.dead && !state.mounted && !state.climbing;
    if (!mount.visible) return null;
    clock.speed = gait.speed;
    clock.sprint = gait.run;
    clock.ads = gait.ads;
    if (state.reloading) {
      const r = def.reload;
      const spec = r.empty ?? r.full ?? r.one[0];
      const prev = clock.reload ? cue.t : 0;
      cue.spec = spec;
      cue.duration = spec.duration;
      cue.t = Number.isFinite(state.reloadProgress)
        ? T.MathUtils.clamp(state.reloadProgress, 0, 1) * spec.duration
        : Math.min(spec.duration, prev + dt);
      for (const [at, name] of spec.events ?? []) {
        if (prev < at && at <= cue.t) play(def.sounds[name], 0.45, 6, 'squad-gesture');
      }
      clock.reload = cue;
    } else clock.reload = null;

    left.position.copy(anchor.left);
    right.position.copy(anchor.right);
    left.quaternion.identity();
    right.quaternion.identity();
    rig.perform(clock, since, dt);

    // Rotate the whole gesture around the shoulder line for pitch. The
    // first-person props face -Z, while the compact character faces +Z.
    const short = def.group === 'Sidearm';
    const { pitch, ads, drop, sway, run, low } = gait;
    const reach = short ? 0.45 : 0.265;
    mount.rotation.set(pitch - run * 0.45, Math.PI + run * 0.49 + sway * 0.05 + (short ? 0 : 0.095),
      -0.06 + 0.19 * run, 'YXZ');
    mount.position.set(0, -0.1 + 0.19 * ads - 0.05 * run, -reach).applyQuaternion(mount.quaternion);
    mount.position.x += short ? -0.09 + 0.055 * ads : -0.175;
    mount.position.y += 1.45 - drop - 0.04 * low;
    // Follow the hips and reclining shoulder through crouch and slide so
    // the wrist targets stay inside the arm span.
    mount.position.z += 0.06 * run - 0.035 * low - 0.15 * gait.slide;
    mount.updateMatrix();
    gesture.updateMatrix();
    local.multiplyMatrices(mount.matrix, gesture.matrix);
    left.position.applyMatrix4(local);
    right.position.applyMatrix4(local);
    return actor;
  }

  function dispose() {
    disposed = true;
    release();
    flash.material.dispose();
    flash.removeFromParent();
  }
  return { update, fire, dispose };
}

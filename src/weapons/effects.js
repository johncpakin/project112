// Weapon effects. Everything is pooled and allocated once:
//  - muzzle flash quads (view-model space, camera child) + a PointLight that lights the forest
//  - tracers (billboarded additive streaks), shell casings (simple physics on the heightmap)
//  - particle pools (dust / blood / smoke: normal blend + fog; sparks: additive)
//  - bullet-hole decals (instanced ring buffer)
import * as THREE from 'three';
import { getTextures } from './textures.js';
import { patchViewModelMaterial } from './viewmodel/common.js';

const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _s = new THREE.Vector3();
const Z = new THREE.Vector3(0, 0, 1);
const rand = (a, b) => a + Math.random() * (b - a);

// ------------------------------------------------------------------ particles
const PARTICLE_VERT = /* glsl */`
attribute vec3 aColor;
attribute float aAlpha;
attribute float aSize;
attribute float aRot;
uniform float uScale;
varying vec3 vColor;
varying float vAlpha;
varying float vRot;
#include <fog_pars_vertex>
void main() {
  vColor = aColor; vAlpha = aAlpha; vRot = aRot;
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = aSize * uScale / max(-mvPosition.z, 0.05);
  gl_Position = projectionMatrix * mvPosition;
  if (aAlpha <= 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  #include <fog_vertex>
}`;
const PARTICLE_FRAG = /* glsl */`
uniform sampler2D uMap;
varying vec3 vColor;
varying float vAlpha;
varying float vRot;
#include <fog_pars_fragment>
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float s = sin(vRot), co = cos(vRot);
  c = mat2(co, -s, s, co) * c;
  vec4 t = texture2D(uMap, c + 0.5);
  float a = t.a * vAlpha;
  if (a < 0.004) discard;
  gl_FragColor = vec4(vColor * t.rgb, a);
  #include <fog_fragment>
}`;

class ParticlePool {
  constructor(max, { texture, additive = false, fog = true, getHeightAt }) {
    this.max = max;
    this.cursor = 0;
    this.alive = 0;
    this.getHeightAt = getHeightAt;
    const g = new THREE.BufferGeometry();
    this.pos = new Float32Array(max * 3);
    this.col = new Float32Array(max * 3);
    this.alpha = new Float32Array(max);
    this.size = new Float32Array(max);
    this.rot = new Float32Array(max);
    const attr = (name, arr, n) => {
      const a = new THREE.BufferAttribute(arr, n);
      a.setUsage(THREE.DynamicDrawUsage);
      g.setAttribute(name, a);
      return a;
    };
    this.aPos = attr('position', this.pos, 3);
    this.aCol = attr('aColor', this.col, 3);
    this.aAlpha = attr('aAlpha', this.alpha, 1);
    this.aSize = attr('aSize', this.size, 1);
    this.aRot = attr('aRot', this.rot, 1);
    // CPU-only state
    this.vel = new Float32Array(max * 3);
    this.life = new Float32Array(max);
    this.maxLife = new Float32Array(max);
    this.size0 = new Float32Array(max);
    this.size1 = new Float32Array(max);
    this.alpha0 = new Float32Array(max);
    this.grav = new Float32Array(max);
    this.drag = new Float32Array(max);
    this.rotVel = new Float32Array(max);
    this.collide = new Uint8Array(max);
    this.fadeIn = new Float32Array(max);

    const uniforms = THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uMap: { value: null }, uScale: { value: 400 } }]);
    uniforms.uMap.value = texture;
    this.material = new THREE.ShaderMaterial({
      uniforms, vertexShader: PARTICLE_VERT, fragmentShader: PARTICLE_FRAG,
      transparent: true, depthWrite: false, fog,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.points = new THREE.Points(g, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
  }

  /** o: { life, size, grow, alpha, r,g,b, gravity, drag, spin, collide, fadeIn } */
  spawn(px, py, pz, vx, vy, vz, o) {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.max;
    const i3 = i * 3;
    if (this.life[i] <= 0) this.alive++;
    this.pos[i3] = px; this.pos[i3 + 1] = py; this.pos[i3 + 2] = pz;
    this.vel[i3] = vx; this.vel[i3 + 1] = vy; this.vel[i3 + 2] = vz;
    this.col[i3] = o.r; this.col[i3 + 1] = o.g; this.col[i3 + 2] = o.b;
    this.life[i] = this.maxLife[i] = o.life;
    this.size0[i] = o.size; this.size1[i] = o.size * (o.grow ?? 1);
    this.alpha0[i] = o.alpha ?? 1;
    this.grav[i] = o.gravity ?? 0;
    this.drag[i] = o.drag ?? 0;
    this.rot[i] = Math.random() * Math.PI * 2;
    this.rotVel[i] = (Math.random() - 0.5) * 2 * (o.spin ?? 0);
    this.collide[i] = o.collide ? 1 : 0;
    this.fadeIn[i] = o.fadeIn ?? 0;
    this.size[i] = o.size;
    this.alpha[i] = o.fadeIn ? 0 : this.alpha0[i];
  }

  update(dt) {
    if (this.alive <= 0) return;
    let alive = 0;
    for (let i = 0; i < this.max; i++) {
      if (this.life[i] <= 0) continue;
      this.life[i] -= dt;
      if (this.life[i] <= 0) { this.alpha[i] = 0; this.size[i] = 0; continue; }
      alive++;
      const i3 = i * 3;
      const k = Math.max(0, 1 - this.drag[i] * dt);
      this.vel[i3] *= k; this.vel[i3 + 1] = this.vel[i3 + 1] * k - this.grav[i] * dt; this.vel[i3 + 2] *= k;
      this.pos[i3] += this.vel[i3] * dt;
      this.pos[i3 + 1] += this.vel[i3 + 1] * dt;
      this.pos[i3 + 2] += this.vel[i3 + 2] * dt;
      if (this.collide[i] && this.getHeightAt) {
        const h = this.getHeightAt(this.pos[i3], this.pos[i3 + 2]) + 0.01;
        if (this.pos[i3 + 1] < h) {
          this.pos[i3 + 1] = h;
          this.vel[i3] = this.vel[i3 + 1] = this.vel[i3 + 2] = 0;
          this.grav[i] = 0;
        }
      }
      const t = 1 - this.life[i] / this.maxLife[i]; // 0 -> 1
      this.size[i] = this.size0[i] + (this.size1[i] - this.size0[i]) * (1 - (1 - t) * (1 - t));
      let a = this.alpha0[i] * (1 - t * t);
      if (this.fadeIn[i] > 0) a *= Math.min(1, t / this.fadeIn[i]);
      this.alpha[i] = a;
      this.rot[i] += this.rotVel[i] * dt;
    }
    this.alive = alive;
    this.aPos.needsUpdate = this.aCol.needsUpdate = this.aAlpha.needsUpdate = this.aSize.needsUpdate = this.aRot.needsUpdate = true;
  }
}

// ------------------------------------------------------------------ effects
export function createEffects(ctx, S) {
  const { scene, camera, renderer } = ctx;
  const tex = getTextures();
  const F = S.fx;
  const getHeightAt = (x, z) => ctx.world?.getHeightAt?.(x, z) ?? -1e9;

  const dust = new ParticlePool(F.particles, { texture: tex.puff, getHeightAt });
  const drops = new ParticlePool(Math.floor(F.particles / 2), { texture: tex.softDot, getHeightAt });
  const sparks = new ParticlePool(F.sparks, { texture: tex.softDot, additive: true, fog: false, getHeightAt });
  scene.add(dust.points, drops.points, sparks.points);

  // ---- muzzle flash (camera-space, view-model depth) ----
  const flashGroup = new THREE.Group();
  flashGroup.name = 'weaponFlash';
  camera.add(flashGroup);
  const mkFlashMat = () => patchViewModelMaterial(new THREE.MeshBasicMaterial({
    map: tex.flashStar, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
    toneMapped: false, side: THREE.DoubleSide,
  }), S.vm);
  const quad = new THREE.PlaneGeometry(1, 1);
  const flashStar = new THREE.Mesh(quad, mkFlashMat());
  const flashCore = new THREE.Mesh(quad, mkFlashMat());
  flashCore.material.map = tex.softDot;
  const flashSide = new THREE.Mesh(quad, mkFlashMat()); // elongated streak along the barrel
  for (const m of [flashStar, flashCore, flashSide]) { m.frustumCulled = false; m.renderOrder = 20; m.visible = false; flashGroup.add(m); }
  const flashState = { t: -1, dur: 0.05, intensity: 1, color: new THREE.Color(), core: new THREE.Color() };

  // ---- muzzle light (always in the scene so the light count never changes -> no recompile) ----
  const light = new THREE.PointLight(0xffa860, 0, 22, 2);
  light.name = 'muzzleLight';
  light.castShadow = false;
  scene.add(light);
  const lightState = { t: -1, dur: 0.07, peak: 0 };

  // ---- tracers ----
  const tracers = [];
  for (let i = 0; i < F.tracers; i++) {
    const mat = new THREE.MeshBasicMaterial({
      map: tex.tracer, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide, toneMapped: false, fog: false,
    });
    const mesh = new THREE.Mesh(quad, mat);
    mesh.matrixAutoUpdate = false;
    mesh.frustumCulled = false;
    mesh.visible = false;
    mesh.renderOrder = 6;
    scene.add(mesh);
    tracers.push({ mesh, from: new THREE.Vector3(), dir: new THREE.Vector3(), total: 0, head: 0, len: 6, speed: 300, width: 0.012, active: false });
  }
  let tracerCursor = 0;

  // ---- casings ----
  const casingGeo = new THREE.CylinderGeometry(1, 1, 1, 8, 1);
  casingGeo.rotateZ(Math.PI / 2); // lie along X
  const casingMats = new Map();
  const casings = [];
  for (let i = 0; i < F.casings; i++) {
    const mesh = new THREE.Mesh(casingGeo);
    mesh.visible = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    scene.add(mesh);
    casings.push({ mesh, vel: new THREE.Vector3(), spin: new THREE.Vector3(), life: 0, bounced: 0, scale: new THREE.Vector3(), resting: false });
  }
  let casingCursor = 0;
  let onTink = null;

  // ---- decals ----
  const decalMat = new THREE.MeshStandardMaterial({
    map: tex.decal, transparent: true, depthWrite: false, roughness: 1, metalness: 0,
    polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
  });
  const decals = new THREE.InstancedMesh(quad, decalMat, F.decals);
  decals.frustumCulled = false;
  decals.receiveShadow = true;
  decals.castShadow = false;
  decals.renderOrder = 2;
  _m.makeScale(0, 0, 0);
  for (let i = 0; i < F.decals; i++) decals.setMatrixAt(i, _m);
  decals.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  scene.add(decals);
  let decalCursor = 0;

  // ------------------------------------------------------------------ lighting estimate
  // Particles are unlit; scale their colour by a cheap estimate of the light at the point
  // (ambient + flashlight cone) so dust/blood don't glow in the dark.
  const flPos = new THREE.Vector3(), flDir = new THREE.Vector3();
  function lightAt(p, withFlash = true) {
    let l = 0.28;
    const fl = ctx.player?.flashlight;
    if (fl?.on && fl.light) {
      fl.light.getWorldPosition(flPos);
      fl.light.target.getWorldPosition(flDir).sub(flPos).normalize();
      _v3.copy(p).sub(flPos);
      const d = _v3.length();
      const cos = d > 1e-4 ? _v3.dot(flDir) / d : 1;
      const cone = THREE.MathUtils.smoothstep(cos, Math.cos(fl.light.angle), Math.cos(fl.light.angle * (1 - fl.light.penumbra)));
      l += cone * 1.4 / (1 + d * d * 0.012);
    }
    if (withFlash && lightState.t >= 0) l += 0.6;
    return Math.min(l, 1.6);
  }

  // ------------------------------------------------------------------ API
  /** muzzleCam: muzzle position in CAMERA space; fwdCam: barrel direction in camera space. */
  function muzzleFlash(def, muzzleCam, fwdCam, muzzleWorld, aimDir, opts = {}) {
    const fx = def.fx;
    if (opts.lightOnly) {
      lightState.t = 0;
      lightState.dur = fx.lightTime;
      lightState.peak = fx.lightIntensity * rand(0.85, 1.15);
      light.color.set(fx.lightColor);
      light.distance = fx.lightDistance;
      light.position.copy(muzzleWorld).addScaledVector(aimDir, F.lightForward);
      light.intensity = lightState.peak;
      return;
    }
    flashState.t = 0;
    flashState.dur = fx.flashTime;
    flashState.color.setRGB(...fx.flashColor).multiplyScalar(fx.flashIntensity);
    flashState.core.setRGB(...(fx.flashCore ?? [1, 0.9, 0.7])).multiplyScalar(fx.flashIntensity * 1.6);
    const size = fx.flashSize * rand(0.8, 1.25);
    flashStar.position.copy(muzzleCam).addScaledVector(fwdCam, size * 0.35);
    flashStar.rotation.set(0, 0, Math.random() * Math.PI * 2);
    flashStar.scale.setScalar(size);
    flashCore.position.copy(muzzleCam).addScaledVector(fwdCam, size * 0.1);
    flashCore.rotation.set(0, 0, Math.random() * Math.PI * 2);
    flashCore.scale.setScalar(size * 0.45);
    // side streak: a quad whose X axis runs along the barrel, facing the eye as much as possible
    _v.copy(fwdCam).normalize();
    _v2.copy(flashStar.position).negate().normalize();          // toward eye
    _v3.crossVectors(_v, _v2).normalize();                      // Y
    _v2.crossVectors(_v, _v3);                                  // Z
    _m.makeBasis(_v, _v3, _v2);
    flashSide.quaternion.setFromRotationMatrix(_m);
    flashSide.position.copy(muzzleCam).addScaledVector(fwdCam, size * 0.55);
    flashSide.scale.set(size * rand(1.2, 1.7), size * 0.35, 1);
    for (const m of [flashStar, flashCore, flashSide]) m.visible = true;
    applyFlash(1);

    lightState.t = 0;
    lightState.dur = fx.lightTime;
    lightState.peak = fx.lightIntensity * rand(0.85, 1.15);
    light.color.set(fx.lightColor);
    light.distance = fx.lightDistance;
    light.position.copy(muzzleWorld).addScaledVector(aimDir, F.lightForward);
    light.intensity = lightState.peak;
  }

  function applyFlash(k) {
    flashStar.material.color.copy(flashState.color).multiplyScalar(k);
    flashSide.material.color.copy(flashState.color).multiplyScalar(k * 0.8);
    flashCore.material.color.copy(flashState.core).multiplyScalar(k);
  }

  function tracer(def, from, to) {
    const fx = def.fx;
    const t = tracers[tracerCursor];
    tracerCursor = (tracerCursor + 1) % tracers.length;
    t.from.copy(from);
    t.dir.copy(to).sub(from);
    t.total = t.dir.length();
    if (t.total < 0.5) { t.active = false; t.mesh.visible = false; return; }
    t.dir.multiplyScalar(1 / t.total);
    t.head = 0;
    t.len = fx.tracerLength;
    t.speed = fx.tracerSpeed;
    t.width = fx.tracerWidth;
    t.mesh.material.color.setRGB(...fx.tracerColor).multiplyScalar(fx.tracerIntensity);
    t.active = true;
  }

  function casing(def, pos, vel) {
    const fx = def.fx;
    const c = casings[casingCursor];
    casingCursor = (casingCursor + 1) % casings.length;
    let mat = casingMats.get(fx.casingColor);
    if (!mat) {
      mat = new THREE.MeshStandardMaterial({ color: fx.casingColor, metalness: 0.6, roughness: 0.38 });
      casingMats.set(fx.casingColor, mat);
    }
    c.mesh.material = mat;
    c.mesh.position.copy(pos);
    c.mesh.rotation.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
    const [r, len] = fx.casingSize;
    c.scale.set(len, r, r);
    c.mesh.scale.copy(c.scale);
    c.vel.copy(vel);
    c.spin.set(rand(-25, 25), rand(-30, 30), rand(-25, 25));
    c.life = F.casingLife;
    c.bounced = 0;
    c.resting = false;
    c.mesh.visible = true;
  }

  /** surface: 'dirt' | 'wood' | 'rock'. dir = bullet direction. opts.small: shotgun pellet (fewer particles). */
  function impact(def, point, normal, dir, surface, opts = {}) {
    const L = lightAt(point);
    const small = !!opts.small;
    // reflected direction for debris
    _v.copy(dir).addScaledVector(normal, -2 * dir.dot(normal)).normalize();
    const px = point.x + normal.x * 0.03, py = point.y + normal.y * 0.03, pz = point.z + normal.z * 0.03;
    let base;
    if (surface === 'rock') base = [0.32, 0.32, 0.33];
    else if (surface === 'wood') base = [0.36, 0.27, 0.18];
    else base = [0.27, 0.21, 0.15];
    // dust puff
    const puffs = small ? 1 : surface === 'dirt' ? 5 : 3;
    for (let i = 0; i < puffs; i++) {
      const sp = rand(0.4, 1.4);
      dust.spawn(px, py, pz,
        (normal.x * 0.8 + _v.x * 0.4 + rand(-0.3, 0.3)) * sp, (normal.y * 0.8 + _v.y * 0.4 + rand(0, 0.35)) * sp, (normal.z * 0.8 + _v.z * 0.4 + rand(-0.3, 0.3)) * sp,
        { life: rand(0.7, 1.4), size: rand(0.08, 0.16), grow: rand(3, 5), alpha: 0.55, r: base[0] * L, g: base[1] * L, b: base[2] * L, gravity: 0.25, drag: 2.8, spin: 1.2, fadeIn: 0.08 });
    }
    // debris chips / clods
    const chips = small ? 3 : surface === 'wood' ? 9 : 6;
    const cb = surface === 'wood' ? [0.42, 0.3, 0.18] : surface === 'rock' ? [0.25, 0.25, 0.26] : [0.16, 0.12, 0.08];
    for (let i = 0; i < chips; i++) {
      const sp = rand(1.5, 4.5);
      drops.spawn(px, py, pz,
        (_v.x * 0.6 + normal.x * 0.6 + rand(-0.6, 0.6)) * sp, (_v.y * 0.6 + normal.y * 0.6 + rand(0, 0.8)) * sp, (_v.z * 0.6 + normal.z * 0.6 + rand(-0.6, 0.6)) * sp,
        { life: rand(0.5, 0.9), size: rand(0.015, 0.03), alpha: 1, r: cb[0] * L, g: cb[1] * L, b: cb[2] * L, gravity: 9.8, drag: 0.6, collide: true });
    }
    // sparks: rock always, plus energy weapons on everything
    const energy = def.kind === 'parts';
    const nSparks = (surface === 'rock' ? (small ? 2 : 7) : 0) + (energy ? 10 : 0);
    const sc = def.fx.impactSparkColor;
    for (let i = 0; i < nSparks; i++) {
      const sp = rand(2, 6);
      const k = rand(4, 10);
      sparks.spawn(px, py, pz,
        (_v.x + rand(-0.7, 0.7)) * sp, (_v.y + rand(-0.2, 0.9)) * sp, (_v.z + rand(-0.7, 0.7)) * sp,
        { life: rand(0.12, 0.32), size: rand(0.02, 0.035), alpha: 1, r: sc[0] * k, g: sc[1] * k, b: sc[2] * k, gravity: 9.8, drag: 1.5 });
    }
    if (energy) {
      const k = 6;
      sparks.spawn(px, py, pz, 0, 0, 0, { life: 0.12, size: 0.35, grow: 1.8, alpha: 1, r: sc[0] * k, g: sc[1] * k, b: sc[2] * k });
    }
    if (!opts.noDecal) decal(point, normal);
  }

  function decal(point, normal) {
    _q.setFromUnitVectors(Z, normal);
    _q.multiply(_q2.setFromAxisAngle(Z, Math.random() * Math.PI * 2));
    const s = rand(F.decalSize[0], F.decalSize[1]);
    _s.set(s, s, s);
    _v.copy(point).addScaledVector(normal, 0.004);
    _m.compose(_v, _q, _s);
    decals.setMatrixAt(decalCursor, _m);
    decalCursor = (decalCursor + 1) % F.decals;
    decals.instanceMatrix.needsUpdate = true;
  }

  /** Blood burst on a zombie hit. dir = bullet direction. */
  function blood(point, dir, { headshot = false, kill = false, scale = 1 } = {}) {
    const L = Math.max(0.55, lightAt(point));
    const n = Math.round((headshot ? 26 : 14) * scale);
    const k = (headshot ? 1.5 : 1) * Math.sqrt(scale);
    // mist: back toward the shooter and out the far side
    const mists = headshot ? 6 : 3;
    for (let i = 0; i < mists; i++) {
      const back = i % 2 === 0 ? -0.6 : 0.9;
      dust.spawn(point.x, point.y, point.z,
        dir.x * back + rand(-0.4, 0.4), dir.y * back + rand(-0.1, 0.5), dir.z * back + rand(-0.4, 0.4),
        { life: rand(0.35, 0.7), size: rand(0.12, 0.22) * k, grow: rand(2.5, 4), alpha: 0.75, r: 0.24 * L, g: 0.01 * L, b: 0.012 * L, gravity: 0.4, drag: 3.5, spin: 1.5 });
    }
    for (let i = 0; i < n; i++) {
      const sp = rand(1, 3.5) * k;
      const back = Math.random() < 0.3 ? -0.5 : 1;
      drops.spawn(point.x, point.y, point.z,
        (dir.x * back + rand(-0.6, 0.6)) * sp, (dir.y * back + rand(-0.1, 0.9)) * sp, (dir.z * back + rand(-0.6, 0.6)) * sp,
        { life: rand(0.5, 1.0), size: rand(0.02, 0.05) * k, alpha: 0.95, r: 0.28 * L, g: 0.0, b: 0.0, gravity: 9.8, drag: 0.8, collide: true });
    }
    if (kill || headshot) {
      dust.spawn(point.x, point.y, point.z, dir.x * 0.3, 0.2, dir.z * 0.3,
        { life: 0.9, size: 0.3 * k, grow: 3, alpha: 0.5, r: 0.22 * L, g: 0.01, b: 0.01, gravity: 0.3, drag: 3, spin: 0.8 });
    }
  }

  /** Faint muzzle smoke wisps; pos = apparent muzzle, dir = aim. Pushed out ahead of the eye. */
  function smoke(pos, dir, n) {
    const L = lightAt(pos, false) * 0.6;
    for (let i = 0; i < n; i++) {
      const sp = rand(0.6, 1.2);
      dust.spawn(pos.x + dir.x * 0.25, pos.y + dir.y * 0.25, pos.z + dir.z * 0.25,
        dir.x * sp + rand(-0.15, 0.15), dir.y * sp + rand(0.1, 0.3), dir.z * sp + rand(-0.15, 0.15),
        { life: rand(0.5, 0.8), size: rand(0.02, 0.035), grow: rand(2.5, 3.5), alpha: 0.09, r: 0.5 * L, g: 0.5 * L, b: 0.52 * L, gravity: -0.1, drag: 2.5, spin: 0.8, fadeIn: 0.15 });
    }
  }

  // ------------------------------------------------------------------ per frame
  const camPos = new THREE.Vector3();
  const size = new THREE.Vector2();
  function update(dt) {
    camera.getWorldPosition(camPos);

    // particle pixel scale
    renderer.getDrawingBufferSize(size);
    const scale = size.y * 0.5 * camera.projectionMatrix.elements[5];
    dust.material.uniforms.uScale.value = scale;
    drops.material.uniforms.uScale.value = scale;
    sparks.material.uniforms.uScale.value = scale;
    dust.update(dt); drops.update(dt); sparks.update(dt);

    // flash
    if (flashState.t >= 0) {
      flashState.t += dt;
      const k = 1 - flashState.t / flashState.dur;
      if (k <= 0) { flashState.t = -1; for (const m of [flashStar, flashCore, flashSide]) m.visible = false; }
      else applyFlash(k * k);
    }
    if (lightState.t >= 0) {
      lightState.t += dt;
      const k = 1 - lightState.t / lightState.dur;
      if (k <= 0) { lightState.t = -1; light.intensity = 0; } else light.intensity = lightState.peak * k * k;
    }

    // tracers
    for (const t of tracers) {
      if (!t.active) continue;
      t.head += t.speed * dt;
      const tail = Math.max(0, t.head - t.len);
      if (tail >= t.total) { t.active = false; t.mesh.visible = false; continue; }
      const head = Math.min(t.head, t.total);
      _v.copy(t.from).addScaledVector(t.dir, tail);        // A
      _v2.copy(t.from).addScaledVector(t.dir, head);       // B
      const len = head - tail;
      _v3.addVectors(_v, _v2).multiplyScalar(0.5);         // mid
      const dist = _v3.distanceTo(camPos);
      const toCam = _v.copy(camPos).sub(_v3).normalize();
      const y = _v2.crossVectors(t.dir, toCam).normalize();
      const z = toCam.crossVectors(t.dir, y);
      _m.makeBasis(t.dir, y, z);
      _m.scale(_s.set(Math.max(len, 0.01), t.width * (1 + dist * 0.03), 1));
      _m.setPosition(_v3);
      t.mesh.matrix.copy(_m);
      t.mesh.matrixWorldNeedsUpdate = true;
      t.mesh.visible = true;
    }

    // casings
    for (const c of casings) {
      if (c.life <= 0) continue;
      c.life -= dt;
      if (c.life <= 0) { c.mesh.visible = false; continue; }
      const p = c.mesh.position;
      if (!c.resting) {
        c.vel.y -= 9.8 * dt;
        p.addScaledVector(c.vel, dt);
        c.mesh.rotation.x += c.spin.x * dt; c.mesh.rotation.y += c.spin.y * dt; c.mesh.rotation.z += c.spin.z * dt;
        const h = getHeightAt(p.x, p.z) + c.scale.y;
        if (p.y < h) {
          p.y = h;
          if (c.vel.y < 0) {
            if (c.bounced === 0) onTink?.(p);
            c.bounced++;
            c.vel.y = -c.vel.y * 0.32;
            c.vel.x *= 0.5; c.vel.z *= 0.5;
            c.spin.multiplyScalar(0.5);
            if (Math.abs(c.vel.y) < 0.35 || c.bounced > 3) {
              c.resting = true;
              c.mesh.rotation.x = 0; c.mesh.rotation.z = 0; // lie flat
            }
          }
        }
      }
      if (c.life < 0.5) c.mesh.scale.copy(c.scale).multiplyScalar(c.life / 0.5);
    }
  }

  /**
   * GPU warm-up (src/game, while the overlay is up): put the muzzle-flash quads, a tracer and one casing per
   * casing colour (creating those materials now instead of on the first shot) under `holder` — a group the
   * caller keeps where everything clips — visible for the warm frames. Returns undo().
   */
  function warm(holder, casingColors = []) {
    for (const c of casingColors) {
      if (c == null || casingMats.has(c)) continue;
      casingMats.set(c, new THREE.MeshStandardMaterial({ color: c, metalness: 0.6, roughness: 0.38 }));
    }
    const moved = [];
    const park = (o) => {
      moved.push([o, o.parent, o.visible, o.position.clone(), o.material]);
      holder.add(o);
      o.position.set(0, 0, 0);
      o.visible = true;
    };
    for (const m of [flashStar, flashCore, flashSide]) park(m);
    if (tracers[0]) park(tracers[0].mesh);
    let i = 0;
    for (const mat of casingMats.values()) {
      const c = casings[i++];
      if (!c) break;
      park(c.mesh);
      c.mesh.material = mat;
    }
    return () => {
      for (const [o, parent, vis, pos, mat] of moved) {
        if (parent) parent.add(o); else o.removeFromParent();
        o.visible = vis; o.position.copy(pos); o.material = mat;
      }
    };
  }

  return {
    muzzleFlash, tracer, casing, impact, blood, smoke, update, lightAt, warm,
    set onTink(fn) { onTink = fn; },
    light, flashGroup,
    dispose() {
      scene.remove(dust.points, drops.points, sparks.points, light, decals);
      camera.remove(flashGroup);
      for (const t of tracers) scene.remove(t.mesh);
      for (const c of casings) scene.remove(c.mesh);
    },
  };
}

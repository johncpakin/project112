// The final-wave bosses: big zombies with their own state machine on top of the regular Zombie (pooling,
// animation, steering, death/corpse handling are inherited). Seven kinds share it, see ./bossKinds.js.
//
// States: intro (roars at the tree line) -> chase <-> swipe -> recover
//         chase -> windup (roar telegraph) -> charge -> [hit -> recover | crash -> stagger | miss -> recover]
//         health crosses 66 % / 33 % -> stagger (kneel, opening) -> slam (roar AoE + calls runners) -> chase
//         chase -> dive -> under -> surface -> recover (The Drowned) ; chase -> howl -> chase | stagger (The Houndmaster)
//         player dead -> gloat ; any -> dying -> dead -> sinking (inherited)
// Phases: 1 (>66 %) walk + swipe · 2 (66-33 %) + charges · 3 (<33 %) enrage: faster, shorter cooldowns, hotter eyes.
// Encounter hooks, passed to zombies.spawnBoss(): siegeOf(boss) -> { aimAt(pos), reach, takeHit(boss, how) } | null
// (a structure to attack instead of the players), summon(n, boss), place() (also used if it ever gets wedged), route.
// Tunables: SETTINGS.boss / TYPES.boss in ./config.js. Events (through the zombie system):
//   'bossPhase' { zombie, phase }   'bossCharge' { zombie, phase: 'windup'|'run'|'hit'|'crash'|'end' }
//   'bossSlam' { zombie, position, radius, hit }   'bossRoar' { zombie, kind, position }   'bossDeath' { zombie, position }
//   ('bossSpawn' is emitted by zombies.spawnBoss()). Regular 'hit' / 'death' / 'attack' events fire too.
import * as THREE from 'three';
import { Zombie } from './zombie.js';
import { TYPES } from './config.js';
import { BOSS_KINDS, bossConfig } from './bossKinds.js';

const rand = (a, b) => a + Math.random() * (b - a);
const randIn = (r) => (Array.isArray(r) ? rand(r[0], r[1]) : r);
const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const _pos = { x: 0, z: 0 };
const UNDERGROUND = new Set(['dive', 'under', 'surface']);
const ease = (x) => { const k = Math.max(0, Math.min(1, x)); return k * k * (3 - 2 * k); };

/** Missing optional clips -> substitutes (null = play nothing special, the event still fires). */
const CLIP_SUBS = {
  run: ['walk'],
  scream: ['idle', 'walk'],
  bite_2: ['idle', 'walk'],
  idle: ['walk'],
  death: ['dying'],
  dying: ['death'],
  original: ['idle', 'walk'],
};

let glowTex = null;
/** Soft radial dot (DataTexture: no canvas needed) for the eye-glow sprites. */
function glowTexture() {
  if (glowTex) return glowTex;
  const N = 32, d = new Uint8Array(N * N * 4);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const r = Math.hypot(x - N / 2 + 0.5, y - N / 2 + 0.5) / (N / 2);
    const a = Math.max(0, 1 - r) ** 2.2;
    d.set([255, 255, 255, Math.round(a * 255)], (y * N + x) * 4);
  }
  glowTex = new THREE.DataTexture(d, N, N);
  glowTex.needsUpdate = true;
  return glowTex;
}

/** Expanding ground ring for the slam (additive, no lights -> no shader recompiles). */
function createShockwave() {
  const geo = new THREE.RingGeometry(0.82, 1, 48, 1);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.MeshBasicMaterial({
    color: 0xff4a1a, transparent: true, opacity: 0, blending: THREE.AdditiveBlending,
    depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'boss_shockwave';
  mesh.frustumCulled = false;
  mesh.renderOrder = 2;
  mesh.visible = false;
  return { mesh, t: -1, radius: 5 };
}

export class Boss extends Zombie {
  constructor(sys, template) {
    super(sys, template);
    this.isBoss = true;
    this.root.name = 'zombie_boss';
    // own eye materials (phase colour changes must not touch other zombies)
    this.eyeMats = [];
    const clones = new Map();
    for (const m of this.meshes) {
      if (!m.userData.isEye) continue;
      if (!clones.has(m.material)) clones.set(m.material, m.material.clone());
      m.material = clones.get(m.material);
    }
    this.eyeMats = [...clones.values()];
    // own body materials too (enrage shifts the self-light colour)
    this.bodyMats = [];
    const bodies = new Map();
    for (const m of this.meshes) {
      if (m.userData.isEye || Array.isArray(m.material)) continue;
      if (!bodies.has(m.material)) bodies.set(m.material, m.material.clone());
      m.material = bodies.get(m.material);
    }
    this.bodyMats = [...bodies.values()].filter((m) => m.emissive);
    this.bodyEmissive0 = this.bodyMats.map((m) => m.emissive.clone());
    this.bodyRest = this.bodyMats.map((m) => ({ emissive: m.emissive.clone(), color: m.color.clone(), roughness: m.roughness, metalness: m.metalness }));
    // no eye meshes (real GLB): two additive glow sprites on the head bone
    this.eyeSprites = [];
    const spots = template.eyeSpots;
    if (!this.eyeMats.length && spots && this.bones.Head) {
      const mat = new THREE.SpriteMaterial({
        map: glowTexture(), color: 0xff3010, transparent: true, depthWrite: false,
        blending: THREE.AdditiveBlending, toneMapped: false,
      });
      for (const p of spots.spots) {
        const sp = new THREE.Sprite(mat);
        sp.position.copy(p);
        sp.scale.setScalar(spots.size);
        sp.renderOrder = 3;
        sp.name = 'boss_eye';
        this.bones.Head.add(sp);
        this.eyeSprites.push(sp);
      }
      this.eyeSpriteMat = mat;
    }
    this.wave = createShockwave();
  }

  get B() { return this.config ?? this.sys.settings.boss; }
  get phaseCfg() { return this.B.phases[Math.min(this.phase, this.B.phases.length) - 1]; }
  get source() { return this.template.source; }

  // ------------------------------------------------------------------ lifecycle
  reset(x, z, opts = {}) {
    this.kind = Object.hasOwn(BOSS_KINDS, opts.kind ?? '') ? opts.kind : 'bloodthirsty';
    const base = this.sys.settings.boss, K = BOSS_KINDS[this.kind];
    this.config = bossConfig(this.kind, base);
    this.displayName = K.name;
    this.hint = K.hint;
    const B = this.B;
    const size = (this.template.bossScale ?? 1.55) * B.height / base.height;
    // The first boss is tuned in TYPES.boss. The rest carry their own hp.
    const hp = this.kind === 'bloodthirsty' ? 1 : K.hp / TYPES.boss.hp;
    super.reset(x, z, { ...opts, type: 'boss', scale: opts.scale ?? size, rise: false, aggro: false, hpScale: (opts.hpScale ?? 1) * hp, speedScale: 1 });
    this.bodyRadius = B.radius ?? this.cfg.radius;
    this.radius = this.bodyRadius;   // absolute, not scaled
    this.siegeOf = opts.siegeOf ?? null;
    this.summon = opts.summon ?? null;
    this.place = opts.place ?? null;
    this.huntRoute = opts.route ?? null;
    this.siege = this.swipeAt = null;
    this.shrouded = false;
    this.diveCd = B.dive ? randIn(B.dive.every[0]) * 0.6 : Infinity;
    this.howlCd = B.howl ? randIn(B.howl.every[0]) * 0.6 : Infinity;
    this.burst = 0;                  // damage since the current howl / swing began
    this.wedged = { t: 0, x, z };
    this.mark = null;                // ground ring seen by everyone: { x, z, r, k, warn }
    this.riseIn = opts.intro === 'rise';
    this.applyLook();
    this.mass = B.mass;
    this.aggro = true;
    this.phase = 1;
    this.nextThreshold = 0;          // index into B.thresholds
    this.slamQueued = 0;
    this.afterStagger = null;
    this.swipeCd = 0.5;
    this.chargeCd = Infinity;        // phase 1: no charges
    this.slowT = 0;
    this.chargeHitDone = false;
    this.gloated = false;
    this.squeeze = { t: 0, level: 0, winT: 0, x, z };
    this.wave.t = -1;
    this.wave.mesh.visible = false;
    this.setEyes(1);
    if (opts.intro === false) this.enterChase(0.3);
    else this.startIntro();
    return this;
  }

  /** Tint, finish and self-light of this kind, from the template's own materials. */
  applyLook() {
    const L = this.kind === 'bloodthirsty' ? {} : BOSS_KINDS[this.kind].look ?? {};
    this.bodyMats.forEach((m, i) => {
      const rest = this.bodyRest[i];
      m.color.copy(rest.color);
      if (L.tint) { m.color.r *= L.tint[0]; m.color.g *= L.tint[1]; m.color.b *= L.tint[2]; }
      if (rest.roughness !== undefined) m.roughness = L.roughness ?? rest.roughness;
      if (rest.metalness !== undefined) m.metalness = L.metalness ?? rest.metalness;
      if (L.glow === undefined) this.bodyEmissive0[i].copy(rest.emissive);
      else this.bodyEmissive0[i].setHex(L.glow).multiplyScalar(L.glowLift);
    });
  }

  /** Short state line for the boss bar. */
  get note() {
    if (this.isDead) return '';
    if (UNDERGROUND.has(this.state)) return 'Submerged';
    if (this.state === 'howl') return 'Howling';
    if (this.shrouded) return this.B.shroud.note;
    if (this.armoured) return 'Armoured';
    if (this.state === 'stagger') return 'Staggered';
    return '';
  }
  get armoured() { return !!this.B.smallArms && this.phase === 1; }

  /** Kneel for `t` s (e.g. the lights came back on). Never interrupts a phase change or a dive. */
  stun(t) {
    if (this.isDead || UNDERGROUND.has(this.state) || this.state === 'slam' || this.state === 'intro' ||
        (this.state === 'stagger' && this.afterStagger === 'slam')) return false;
    this.endMove('interrupted');
    this.startStagger(t);
    return true;
  }
  endMove(result) {
    if (this.state === 'windup' || this.state === 'charge') this.sys.emit('bossCharge', { zombie: this, phase: 'end', result });
  }

  release() {
    this.siegeOf = this.summon = this.place = this.siege = this.swipeAt = null;
    this.wave.mesh.removeFromParent();
    this.wave.mesh.visible = false;
    this.wave.t = -1;
    super.release();
  }

  setEyes(phase, k = 1) {
    const E = this.B.eyes, L = this.B.look ?? {};
    const i = Math.min(phase, E.color.length) - 1;
    for (const m of this.eyeMats) {
      m.emissive?.setHex(E.color[i]);
      m.emissiveIntensity = E.intensity[i] * k;
    }
    if (this.eyeSpriteMat) this.eyeSpriteMat.color.setHex(E.color[i]).multiplyScalar(0.45 * E.intensity[i] * k);
    // enrage: the self-light turns blood red (GLB look) / gains a red cast (fallback)
    const enraged = phase >= this.B.phases.length;
    this.bodyMats.forEach((m, j) => {
      if (!enraged) m.emissive.copy(this.bodyEmissive0[j]).multiplyScalar(k);
      else m.emissive.setHex(L.enrageEmissive ?? 0xff2a10).multiplyScalar((m.emissiveMap || BOSS_KINDS[this.kind]?.look?.enrageLift ? (L.enrageLift ?? 0.3) : 0.06) * k);
    });
  }

  // ------------------------------------------------------------------ animation helpers
  clipName(name) {
    if (this.template.hasClip(name)) return name;
    for (const s of CLIP_SUBS[name] ?? []) if (this.template.hasClip(s)) return s;
    return this.template.clips.keys().next().value;
  }
  action(name) { return super.action(this.clipName(name)); }
  idleClip() { return 'idle'; }

  /** Natural ground speed (m/s at timeScale 1) of the clip actually used for `name`, at this size. */
  naturalSpeed(name) { return (this.clipMeta(this.clipName(name)).speed ?? 1) * this.scale; }

  playMove(name, speed, maxTs = 6, fade = 0.3) {
    const ts = THREE.MathUtils.clamp(Math.max(speed, 0.05) / this.naturalSpeed(name), 0.2, maxTs);
    this.play(name, { fade: this.currentName === name ? 0 : fade, timeScale: ts, randomStart: this.currentName !== name });
  }

  shake(kind) { this.sys.shake?.(this.B.shake[kind] ?? 0.4, this.root.position); }
  roar(kind) {
    this.sys.emit('bossRoar', { zombie: this, kind, position: this.root.position.clone() });
    this.shake(kind === 'intro' ? 'roar' : kind);
  }

  // ------------------------------------------------------------------ damage
  takeDamage(amount, hitInfo = {}) {
    if (this.isDead || !(amount > 0)) return 0;
    if (this.sys.multiplayer?.guest) return this.sys.multiplayer.reportHit(this, amount, hitInfo);
    const S = this.sys.settings, B = this.B;
    const part = hitInfo.part ?? 'body';
    const mult = part === 'head' ? B.headshotMultiplier : part === 'limb' ? S.limbMultiplier : 1;
    if (this.state === 'under') return 0;
    let taken = this.shrouded ? B.shroud.taken : 1;
    if (this.armoured && part !== 'head' && hitInfo.weapon !== 'mg') taken *= B.smallArms;
    if (this.state === 'stagger') taken *= B.staggerTaken ?? 1;
    const dmg = Math.min(amount * mult * taken, B.maxHitFraction * this.maxHealth);
    this.health -= dmg;
    this.lastHit = { ...hitInfo, part, amount: dmg };

    const d = hitInfo.direction;
    let fx = 0, fz = 1;
    if (d && Number.isFinite(d.x)) { fx = d.x; fz = d.z; }
    else { fx = this.root.position.x - this.player.position.x; fz = this.root.position.z - this.player.position.z; }
    const l = Math.hypot(fx, fz) || 1;
    this.flinchDirX = fx / l; this.flinchDirZ = fz / l;

    const killed = this.health <= 0;
    if (killed) this.health = 0;
    this.sys.emit('hit', { zombie: this, amount: dmg, part, limb: hitInfo.limb, point: hitInfo.point, killed, headshot: part === 'head', boss: true });
    if (killed) { this.die(hitInfo, part); return dmg; }

    // no hit-stagger / cripple; a token flinch for feedback, a real one for big hits
    const big = dmg >= B.flinchDamage;
    this.flinchT = 0;
    this.flinchAmp = big ? Math.min(1, 0.45 + dmg / (B.flinchDamage * 4)) : Math.min(0.16, dmg / 220);
    if (big && this.state === 'chase') this.slowT = B.flinchSlowTime;

    // phase thresholds (one at a time; a huge burst queues the next slam)
    const frac = this.health / this.maxHealth;
    while (this.nextThreshold < B.thresholds.length && frac < B.thresholds[this.nextThreshold]) {
      this.nextThreshold++;
      this.enterPhase(this.nextThreshold + 1);
    }
    // a burst during the howl / the swing at a structure breaks it off
    this.burst += dmg;
    const stop = this.state === 'howl' ? { damage: B.howl.breakDamage, stagger: B.howl.stagger }
      : this.state === 'swipe' && this.swipeAt && !this.hitDone ? B.windupBreak : null;
    if (stop && this.burst >= stop.damage) {
      this.sys.emit('bossInterrupted', { zombie: this, state: this.state });
      this.startStagger(stop.stagger);
    }
    return dmg;
  }

  enterPhase(phase) {
    this.phase = phase;
    this.setEyes(phase);
    this.sys.emit('bossPhase', { zombie: this, phase });
    if (this.state === 'stagger' && this.afterStagger === 'slam' || this.state === 'slam' || UNDERGROUND.has(this.state)) { this.slamQueued++; return; }
    this.beginThreshold();
  }

  beginThreshold() {
    this.endMove('interrupted');
    this.startStagger(this.B.threshold.stagger, 'slam');
  }

  die(hitInfo, part) {
    const B = this.B;
    this.wave.mesh.visible = false;
    this.wave.t = -1;
    this.mark = null;
    this.model.position.y = 0;
    super.die(hitInfo, part);
    const rate = B.death.rate;
    if (this.current) this.current.timeScale = rate;
    this.deathDur /= rate;
    this.timer = B.death.corpseTime;
    this.sys.emit('bossDeath', { zombie: this, position: this.root.position.clone() });
  }

  // ------------------------------------------------------------------ states
  startIntro() {
    this.setState('intro');
    this.curSpeed = 0;
    if (this.template.hasClip('scream')) this.play('scream', { fade: 0.2, loop: false, timeScale: 0.95, restart: true });
    else this.play('idle', { fade: 0.2 });
    this.roar('intro');
  }

  enterChase(fade = 0.3) {
    this.setState('chase');
    this.curSpeed = Math.max(this.curSpeed, this.phaseCfg.walkSpeed * 0.4);
    this.playMove('walk', Math.max(this.curSpeed, 0.6), 6, fade);
  }

  startSwipe() {
    const B = this.B, rate = this.phaseCfg.swipeRate;
    const meta = this.clipMeta(this.clipName('attack'));
    this.attackDef = {
      clip: 'attack',
      timeScale: rate * randIn(this.sys.settings.attackRateJitter.map((v) => 1 + (v - 1) * 0.4)),
      hitTime: meta.hitTime ?? 1.067,
      duration: meta.duration ?? this.action('attack').getClip().duration,
    };
    this.hitDone = false;
    this.swipeAt = this.siege;
    this.burst = 0;
    this.setState('swipe');
    this.curSpeed = 0;
    this.play('attack', { fade: 0.25, loop: false, timeScale: this.attackDef.timeScale, restart: true });
    this.sys.emit('attack', { zombie: this, phase: 'start', clip: 'attack', boss: true });
    this.swipeCd = randIn(this.phaseCfg.swipeCooldown) + B.swipe.recover;
  }

  startRecover(t) {
    this.setState('recover');
    this.timer = t;
    this.play('idle', { fade: 0.35 });
  }

  startStagger(t, after = null) {
    this.setState('stagger');
    this.timer = t;
    this.afterStagger = after;
    this.curSpeed = 0;
    this.play(this.B.staggerClip, { fade: 0.4, randomStart: false, timeScale: 0.8 });
  }

  startWindup() {
    const C = this.B.charge;
    this.setState('windup');
    this.curSpeed = 0;
    if (this.template.hasClip('scream')) this.play('scream', { fade: 0.2, loop: false, timeScale: C.windupRate, at: C.windupAt, restart: true });
    else this.play('idle', { fade: 0.2 });
    this.sys.emit('bossCharge', { zombie: this, phase: 'windup' });
    this.roar('charge');
  }

  startRun() {
    const C = this.B.charge, pos = this.root.position;
    const p = this.siege?.aimAt(pos) ?? this.player.position;
    this.chargeAt = this.siege;
    this.radius = this.bodyRadius; this.squeeze.t = 0; this.squeeze.level = 0; // full size for the crash test
    this.setState('charge');
    this.chargeTarget = { x: p.x, z: p.z };
    this.root.rotation.y = Math.atan2(p.x - pos.x, p.z - pos.z);
    this.chargeHitDone = false;
    this.curSpeed = C.speed * 0.4;
    this.playMove('run', C.speed, this.template.hasClip('run') ? 3 : 6);
    this.chargeCd = randIn(this.phaseCfg.chargeCooldown ?? [10, 14]);
    this.sys.emit('bossCharge', { zombie: this, phase: 'run' });
  }

  endCharge(kind) {
    const C = this.B.charge;
    if (kind === 'crash') {
      this.sys.emit('bossCharge', { zombie: this, phase: 'crash' });
      this.shake('crash');
      // jolt backwards from the impact
      this.flinchDirX = -Math.sin(this.root.rotation.y); this.flinchDirZ = -Math.cos(this.root.rotation.y);
      this.flinchT = 0; this.flinchAmp = 1.2;
      this.sys.emit('bossCharge', { zombie: this, phase: 'end', result: 'crash' });
      this.startStagger(C.crashStagger, null);
      return;
    }
    if (kind === 'hit') this.sys.emit('bossCharge', { zombie: this, phase: 'hit' });
    this.sys.emit('bossCharge', { zombie: this, phase: 'end', result: kind });
    this.startRecover(kind === 'hit' ? C.hitRecover : C.endRecover);
  }

  startSlam() {
    this.setState('slam');
    this.slamHit = false;
    this.addsDone = false;
    this.curSpeed = 0;
    if (this.template.hasClip('scream')) this.play('scream', { fade: 0.3, loop: false, timeScale: 1, restart: true });
    else this.play('idle', { fade: 0.3 });
    this.slamDur = this.template.hasClip('scream') ? (this.clipMeta(this.clipName('scream')).duration ?? 2.8) - 0.25 : 2.2;
    this.roar('slam');
  }

  doSlam() {
    const S = this.B.slam, pos = this.root.position;
    const hit = this.blast(S);
    // shockwave ring
    this.ripple(S.radius);
    this.shake('slam');
    this.sys.emit('bossSlam', { zombie: this, position: pos.clone(), radius: S.radius, hit, damage: hit ? S.damage : 0 });
  }

  /** Hurt and shove everyone standing within an eruption or slam. Returns whether it caught anybody. */
  blast({ radius, damage, knock }) {
    const pos = this.root.position, squad = this.sys.multiplayer;
    let hit = false;
    for (const pl of squad?.active ? [this.sys.player, ...squad.remotes.values()] : [this.player]) {
      const d = Math.hypot(pl.position.x - pos.x, pl.position.z - pos.z);
      if (pl.isDead || d > radius || Math.abs(pl.position.y - pos.y) >= 2.5) continue;
      hit = true;
      pl.takeDamage(damage, pos);
      if (pl === this.sys.player) this.sys.knockPlayer?.(pos.x, pos.z, { ...knock, speed: knock.speed * (1 - 0.5 * d / radius) });
    }
    return hit;
  }

  /** Ground ring where it is about to erupt. The host calls this directly, guests from the snapshot. */
  showMark(mark) {
    const { mesh } = this.wave;
    if (!mark) {
      if (this.marked && this.wave.t < 0) mesh.visible = false;
      this.marked = false;
      return;
    }
    if (!mesh.parent && this.root.parent) this.root.parent.add(mesh);
    this.marked = mesh.visible = true;
    mesh.position.set(mark.x, this.sys.heightAt(mark.x, mark.z) + 0.07, mark.z);
    mesh.scale.set(mark.r, 1, mark.r);
    mesh.material.opacity = 0.45 + 0.45 * Math.abs(Math.sin(mark.k * 11));
  }

  // ---- dive: sink, travel unseen, erupt where a player stood when the ring appeared
  startDive() {
    this.setState('dive');
    this.curSpeed = 0;
    this.diveCd = randIn(this.B.dive.every[Math.min(this.phase, this.B.dive.every.length) - 1]);
    this.play('idle', { fade: 0.25 });
    this.sys.emit('bossDive', { zombie: this, phase: 'sink' });
  }
  /** Closest open ground to the player, falling back to the hole it went down. */
  eruptionPoint() {
    const p = this.player.position, pos = this.root.position, half = this.sys.halfExtent() - 1;
    for (let i = 0; i < 40; i++) {
      const r = 0.18 * i, a = i * 2.4;
      const x = p.x + Math.sin(a) * r, z = p.z + Math.cos(a) * r;
      if (Math.max(Math.abs(x), Math.abs(z)) < half && !this.sys.grid.blocked(x, z, this.bodyRadius + 0.1)) return { x, z };
    }
    return { x: pos.x, z: pos.z };
  }
  updateDive(dt) {
    const D = this.B.dive, t = this.stateTime, depth = this.template.height * this.scale * 1.08;
    const pos = this.root.position;
    if (this.state === 'dive') {
      this.model.position.y = -depth * ease(t / D.sink);
      if (t >= D.sink) this.setState('under');
    } else if (this.state === 'under') {
      this.model.position.y = -depth;
      if (t >= D.under && !this.mark) {
        const at = this.eruptionPoint();
        pos.set(at.x, this.sys.heightAt(at.x, at.z), at.z);
        this.mark = { ...at, r: D.radius, k: 0 };
      }
      if (this.mark) this.mark.k = t - D.under;
      if (t >= D.under + D.warn) {
        this.mark = null;
        const p = this.player.position;
        this.root.rotation.y = Math.atan2(p.x - pos.x, p.z - pos.z);
        this.setState('surface');
        this.play(this.template.hasClip('scream') ? 'scream' : 'idle', { fade: 0.05, loop: false, restart: true });
        this.roar('slam');
        const hit = this.blast(D);
        this.ripple(D.radius);
        this.sys.emit('bossDive', { zombie: this, phase: 'erupt', hit });
      }
    } else {
      this.model.position.y = -depth * (1 - ease(t / D.rise));
      if (t >= D.rise) {
        this.model.position.y = 0;
        if (this.slamQueued > 0) { this.slamQueued--; this.beginThreshold(); }
        else this.startRecover(D.open);
      }
    }
    this.showMark(this.mark);
  }

  ripple(radius) {
    const w = this.wave, pos = this.root.position;
    this.showMark(null);
    w.radius = radius;
    w.t = 0;
    w.mesh.position.set(pos.x, pos.y + 0.06, pos.z);
    if (!w.mesh.parent && this.root.parent) this.root.parent.add(w.mesh);
    w.mesh.visible = true;
  }

  // ---- howl: calls a pack unless it is hurt enough before the end
  startHowl() {
    this.setState('howl');
    this.curSpeed = this.burst = 0;
    this.howlCd = randIn(this.B.howl.every[Math.min(this.phase, this.B.howl.every.length) - 1]);
    if (this.template.hasClip('scream')) this.play('scream', { fade: 0.2, loop: false, timeScale: 1.1, restart: true });
    else this.play('idle', { fade: 0.2 });
    this.roar('charge');
  }

  callAdds(range) {
    const n = Math.round(randIn(range));
    if (!(n > 0)) return;
    if (!this.summon) { this.sys.summonAdds?.(n, this); return; }
    let count = 0;
    for (let i = 0; i < n; i++) if (this.summon(this)) count++;
    this.sys.emit('bossAdds', { zombie: this, count });
  }

  /** Lost in a pocket of props: come up out of the ground at a spot the encounter knows is open. */
  updateWedged(dt, goal) {
    const w = this.wedged, pos = this.root.position;
    const moved = Math.hypot(pos.x - w.x, pos.z - w.z);
    if (this.state !== 'chase' || goal < this.B.swipe.startRange + 0.5 || moved > 2.5) { w.t = 0; w.x = pos.x; w.z = pos.z; return; }
    w.t += dt;
    if (w.t < 10) return;
    w.t = 0;
    const at = this.place?.();
    if (!at) return;
    pos.set(at.x, this.sys.heightAt(at.x, at.z), at.z);
    w.x = at.x; w.z = at.z;
    this.radius = this.bodyRadius;
    this.detour = this.waypoint = null;
    this.riseIn = true;
    this.startIntro();
  }

  updateShockwave(dt) {
    const w = this.wave;
    if (w.t < 0) return;
    w.t += dt;
    const k = w.t / 0.55;
    if (k >= 1) { w.t = -1; w.mesh.visible = false; return; }
    const r = 0.6 + (w.radius - 0.6) * (1 - (1 - k) * (1 - k));
    w.mesh.scale.set(r, 1, r);
    w.mesh.material.opacity = 0.9 * (1 - k) * (1 - k);
  }

  // ------------------------------------------------------------------ per frame
  update(dt, f) {
    this.updateShockwave(dt);
    if (this.isDead) {
      if (this.state === 'dying') this.setEyes(this.phase, Math.max(0.05, 1 - this.stateTime / Math.max(0.5, this.deathDur)));
      return super.update(dt, f);
    }
    this.stateTime += dt;
    const B = this.B;
    const player = this.player;
    const pos = this.root.position;
    // Boards and tower legs replace the player as the target. A swing or a charge keeps the one it began with.
    if (this.state === 'chase') this.siege = this.siegeOf?.(this) ?? null;
    const siege = this.state === 'swipe' ? this.swipeAt : this.state === 'charge' ? this.chargeAt : this.siege;
    const aim = siege ? siege.aimAt(pos) : player.position;
    const px = aim.x, pz = aim.z;
    const dx = px - pos.x, dz = pz - pos.z;
    const rise = siege ? 0 : Math.abs(player.position.y - pos.y);
    const near = B.swipe.startRange + (siege?.reach ?? 0);
    const dist = Math.hypot(dx, dz);
    const playerDead = f.playerDead || player.isDead;
    let moveSpeed = 0, turnRate = this.cfg.turnRate, faceOnly = false;

    if (this.swipeCd > 0) this.swipeCd -= dt;
    if (this.chargeCd > 0) this.chargeCd -= dt;
    if (this.diveCd > 0) this.diveCd -= dt;
    if (this.howlCd > 0) this.howlCd -= dt;
    if (this.slowT > 0) this.slowT -= dt;
    this.flinchT += dt;

    if (playerDead && this.state !== 'gloat' && this.state !== 'charge' && !UNDERGROUND.has(this.state)) { this.startGloat(); }

    switch (this.state) {
      case 'intro': {
        faceOnly = true;
        turnRate = 1.2;
        if (this.riseIn) {
          const k = ease(this.stateTime / 1.5);
          this.model.position.y = -this.template.height * this.scale * (1 - k);
          if (k >= 1) this.riseIn = false;
        }
        if (this.stateTime >= B.introTime) this.enterChase(0.4);
        break;
      }
      case 'gloat': {
        if (!playerDead) { this.enterChase(0.4); break; }
        if (!this.gloated && this.stateTime > 0.8) {
          this.gloated = true;
          if (this.template.hasClip('scream')) this.play('scream', { fade: 0.3, loop: false, restart: true });
          this.sys.emit('bossRoar', { zombie: this, kind: 'gloat', position: pos.clone() });
        } else if (this.gloated && this.stateTime > 0.8 + B.gloatTime && this.currentName !== 'idle') this.play('idle', { fade: 0.6 });
        break;
      }
      case 'chase': {
        const P = this.phaseCfg;
        if (P.chargeCooldown && !Number.isFinite(this.chargeCd)) this.chargeCd = randIn(P.firstCharge ?? P.chargeCooldown);
        const C = B.charge;
        if (this.diveCd <= 0) { this.startDive(); break; }
        if (this.howlCd <= 0) {
          if (this.sys.aliveCount() <= B.howl.maxAlive) { this.startHowl(); break; }
          this.howlCd = 2;
        }
        if (P.chargeCooldown && this.chargeCd <= 0 && (!siege || B.siegeCharge) && dist >= C.minDist && dist <= C.maxDist && rise < 3) {
          this.startWindup();
          break;
        }
        // the boss ignores the horde's attack de-sync gap (sys._lastAttackAt) on purpose
        if (dist <= near && this.swipeCd <= 0 && rise < 2.2) {
          this.startSwipe();
          break;
        }
        const hold = near * 0.8;
        // Someone right above or below is not in reach. Keep looking for the way up.
        if (dist <= hold && (rise < 2.2 || !this.huntRoute)) {
          faceOnly = true;
          if (this.currentName !== 'idle') this.play('idle', { fade: 0.3 });
        } else {
          moveSpeed = P.walkSpeed * (dist > B.catchUpDist ? B.catchUpMult : 1);
          moveSpeed *= THREE.MathUtils.clamp((dist - hold) / 1.5, 0.35, 1);
          if (this.shrouded) moveSpeed *= B.shroud.speed;
          if (this.slowT > 0) moveSpeed *= 0.35;
        }
        break;
      }
      case 'swipe': {
        const a = this.attackDef;
        const t = this.stateTime * a.timeScale;
        if (!this.hitDone) { faceOnly = true; turnRate *= 1.15; }
        if (!this.hitDone && t >= a.hitTime) {
          this.hitDone = true;
          const ang = Math.abs(wrapAngle(Math.atan2(dx, dz) - this.root.rotation.y));
          const W = B.swipe;
          const landed = !playerDead && dist <= W.reach + (siege?.reach ?? 0) && ang <= W.arc && rise < 2.2;
          if (landed && siege) siege.takeHit(this, 'swipe');
          else if (landed) {
            player.takeDamage(W.damage ?? this.damage, pos);
            if (this.player === this.sys.player) this.sys.knockPlayer?.(pos.x, pos.z, W.knock);
          }
          this.sys.emit('attack', { zombie: this, phase: landed ? 'hit' : 'miss', damage: landed ? W.damage : 0, clip: 'attack', boss: true, target: siege ? 'structure' : 'player' });
        }
        if (t >= a.duration - 0.2) this.startRecover(B.swipe.recover * (this.phase >= 3 ? 0.6 : 1));
        break;
      }
      case 'recover': {
        faceOnly = this.stateTime > 0.35;
        turnRate = 1.0;
        this.timer -= dt;
        if (this.timer <= 0) this.enterChase(0.35);
        break;
      }
      case 'stagger': {
        this.timer -= dt;
        if (this.timer <= 0) {
          if (this.afterStagger === 'slam') this.startSlam();
          else this.enterChase(0.45);
        }
        break;
      }
      case 'slam': {
        faceOnly = true;
        turnRate = 1.2;
        const S = B.slam;
        if (!this.slamHit && this.stateTime >= S.hitTime) { this.slamHit = true; this.doSlam(); }
        if (!this.addsDone && this.stateTime >= S.addsTime) {
          this.addsDone = true;
          this.callAdds(S.adds);
        }
        if (this.stateTime >= this.slamDur) {
          if (this.slamQueued > 0) { this.slamQueued--; this.beginThreshold(); }
          else {
            if (this.phaseCfg.chargeCooldown) this.chargeCd = randIn(this.phaseCfg.firstCharge ?? this.phaseCfg.chargeCooldown);
            this.enterChase(0.4);
          }
        }
        break;
      }
      case 'dive': case 'under': case 'surface': {
        this.updateDive(dt);
        return false;
      }
      case 'howl': {
        faceOnly = true;
        turnRate = 1;
        if (this.stateTime >= B.howl.time) { this.callAdds(B.howl.adds); this.startRecover(0.4); }
        break;
      }
      case 'windup': {
        faceOnly = true;
        turnRate = B.charge.aimTurnRate;
        if (this.stateTime >= B.charge.windupTime) this.startRun();
        break;
      }
      case 'charge': {
        this.updateCharge(dt, dist, dx, dz, playerDead);
        return false;
      }
      default: break;
    }

    this.updateSqueeze(dt, dist, aim, near);
    this.updateWedged(dt, dist);

    // ---- movement (steer handles avoidance + collisions with the big radius)
    if (this.state !== 'charge') {
      if (moveSpeed > 0) {
        this.steer(dt, px, pz, moveSpeed, turnRate);
        if (this.state === 'chase') this.playMove('walk', Math.max(this.curSpeed, moveSpeed * 0.6));
      } else {
        if (faceOnly && dist > 0.05) this.turnToward(Math.atan2(dx, dz), turnRate, dt);
        this.curSpeed *= Math.exp(-8 * dt);
        this.separateOnly(dt);
      }
    }
    return false;
  }

  /**
   * Stuck safety: chasing but barely moving (tent walls, dense trunks) -> temporarily shrink the
   * collision radius (two levels) so the regular steering / detours get it through; restore after.
   */
  updateSqueeze(dt, dist, goal, near) {
    const U = this.B.unstick, q = this.squeeze, pos = this.root.position;
    if (q.t > 0) {
      q.t -= dt;
      if (q.t <= 0) { this.radius = this.bodyRadius; q.level = 0; }
    }
    const trying = this.state === 'chase' && dist > near + 0.4;
    q.winT += dt;
    if (q.winT < U.window) return;
    // the boss's own approach toward where the player is now (kiting away / jittering in place don't count)
    const closed = Math.hypot(goal.x - q.x, goal.z - q.z) - dist;
    q.winT = 0; q.x = pos.x; q.z = pos.z;
    if (!trying || closed >= U.minProgress) return;
    q.level = Math.min(U.radii.length, q.level + 1);
    this.radius = U.radii[q.level - 1];
    q.t = U.time;
    this.detour = null;
    this.findDetour(goal.x, goal.z);
  }

  startGloat() {
    this.setState('gloat');
    this.gloated = false;
    this.curSpeed = 0;
    this.play('idle', { fade: 0.4 });
  }

  updateCharge(dt, dist, dx, dz, playerDead) {
    const C = this.B.charge, pos = this.root.position, pl = this.player;
    const t = this.stateTime;
    const v = C.speed * Math.min(1, 0.35 + t / C.accelTime);
    if (!playerDead) this.turnToward(Math.atan2(dx, dz), C.homing, dt);
    const h = this.root.rotation.y;
    const fx = Math.sin(h), fz = Math.cos(h);

    // contact with the player, who may be standing in the way of a run at a barricade
    const pr = pl.radius ?? 0.35;
    const ox = pl.position.x - pos.x, oz = pl.position.z - pos.z;
    if (!playerDead && !this.chargeHitDone && Math.hypot(ox, oz) <= this.radius + pr + C.hitPad && Math.abs(pl.position.y - pos.y) < 2.2) {
      const ang = Math.abs(wrapAngle(Math.atan2(ox, oz) - h));
      if (ang < 1.15) {
        this.chargeHitDone = true;
        pl.takeDamage(C.damage, pos);
        if (this.player === this.sys.player) this.sys.knockPlayer?.(pos.x, pos.z, C.knock, fx, fz);
        this.endCharge('hit');
        return;
      }
    }

    // move straight; a collider that eats most of the step = crash
    const step = v * dt;
    _pos.x = pos.x + fx * step;
    _pos.z = pos.z + fz * step;
    const hitCollider = this.sys.grid.resolve(_pos, this.radius, 3);
    const half = this.sys.halfExtent();
    const outX = Math.abs(_pos.x) > half, outZ = Math.abs(_pos.z) > half;
    _pos.x = THREE.MathUtils.clamp(_pos.x, -half, half);
    _pos.z = THREE.MathUtils.clamp(_pos.z, -half, half);
    const progress = step > 1e-5 ? ((_pos.x - pos.x) * fx + (_pos.z - pos.z) * fz) / step : 1;
    pos.x = _pos.x; pos.z = _pos.z;
    pos.y = this.sys.heightAt(pos.x, pos.z);
    this.curSpeed = v * Math.max(0, progress);
    this.current && (this.current.timeScale = THREE.MathUtils.clamp(v / this.naturalSpeed('run'), 0.3, this.template.hasClip('run') ? 3 : 6));
    if (((hitCollider || outX || outZ) && progress < C.crashProgress && t > 0.12)) {
      if (this.chargeAt && dist < this.radius + 1.9) this.chargeAt.takeHit(this, 'charge');
      this.endCharge('crash');
      return;
    }

    // ran past where the player stood, or out of steam
    const past = (pos.x - this.chargeTarget.x) * fx + (pos.z - this.chargeTarget.z) * fz;
    if (past > C.overshoot || t >= C.maxTime) this.endCharge('miss');
  }
}

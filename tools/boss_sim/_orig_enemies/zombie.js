// One zombie: animation state machine + steering + damage. Instances are pooled and reused
// via reset(). Shared systems (settings, world, player, collider grid, events) come in `sys`.
//
// States: rise -> idle <-> wander -> (aggro) scream -> chase <-> attack ; feed (player dead)
//         any -> dying -> dead (corpse) -> sinking -> pooled
import * as THREE from 'three';
import { TYPES } from './config.js';
import { instantiate, hipsOffset } from './assets.js';

const DEAD_STATES = new Set(['dying', 'dead', 'sinking', 'pooled']);
const UNAWARE = new Set(['idle', 'wander', 'rise']);

const rand = (a, b) => a + Math.random() * (b - a);
const randIn = (r) => (Array.isArray(r) ? rand(r[0], r[1]) : r);
const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const smooth01 = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));

function pickWeighted(list) {
  let total = 0;
  for (const it of list) total += it.weight ?? 1;
  let r = Math.random() * total;
  for (const it of list) { r -= it.weight ?? 1; if (r <= 0) return it; }
  return list[list.length - 1];
}

const _q = new THREE.Quaternion(), _pq = new THREE.Quaternion();
const _axis = new THREE.Vector3(), _ax2 = new THREE.Vector3();
const _p = new THREE.Vector3(), _s = new THREE.Vector3();
const _pos = { x: 0, z: 0 };

let nextId = 1;

export class Zombie {
  constructor(sys, template) {
    this.sys = sys;
    this.template = template;
    const inst = instantiate(template);
    this.model = inst.model;
    this.bones = inst.bones;
    this.meshes = inst.meshes;
    this.root = new THREE.Group();
    this.root.name = `zombie_${template.key}`;
    this.root.add(this.model);
    this.root.userData.zombie = this;
    this.object3d = this.root;
    this.position = this.root.position;
    this.mixer = new THREE.AnimationMixer(this.model);
    this.actions = new Map();
    this.current = null;
    this.state = 'pooled';
    this.id = nextId++;
  }

  // ------------------------------------------------------------------ public
  get isDead() { return DEAD_STATES.has(this.state); }
  get isAlive() { return !DEAD_STATES.has(this.state); }
  get character() { return this.template.key; }
  get heading() { return this.root.rotation.y; }

  /** (Re)initialise from the pool. opts: { type, rise, aggro, heading, scale, hpScale, speedScale, crawling } */
  reset(x, z, opts = {}) {
    const S = this.sys.settings;
    const type = TYPES[opts.type] ? opts.type : 'shambler';
    const cfg = TYPES[type];
    this.type = type;
    this.cfg = cfg;
    this.crawling = !!(opts.crawling ?? cfg.crawler);
    this.scale = opts.scale ?? randIn(S.spawnScale);
    this.maxHealth = Math.round(cfg.hp * (opts.hpScale ?? 1));
    this.health = this.maxHealth;
    this.damage = cfg.damage;
    this.speedScale = opts.speedScale ?? 1;
    this.speed = randIn(cfg.speed) * this.speedScale;
    this.radius = cfg.radius * this.scale;
    this.aggro = false;
    this.legDamage = 0;
    this.attackCooldown = 0;
    this.attackDef = null;
    this.hitDone = false;
    this.staggerT = 0;
    this.flinchT = 10; this.flinchAmp = 0;
    this.curSpeed = 0;
    this.sepX = 0; this.sepZ = 0;
    this.avoidSide = Math.random() < 0.5 ? -1 : 1;
    this.unstickT = 0;
    this.detour = null;
    this.stuckCount = 0;
    this.stuckT = 0; this.stuckX = x; this.stuckZ = z;
    this.perceptionT = Math.random() * S.perceptionInterval;
    this.home = { x, z };
    this.wanderTarget = { x, z };
    this.mixerAccum = 0;
    this.mixerEvery = 1;
    this.visible = true;
    this.lastHit = null;
    this.killedBy = null;
    this.deathClip = null;
    this.deathFrom = null;
    this.deathOffset = null;
    this.timer = 0;

    this.root.position.set(x, this.sys.heightAt(x, z), z);
    this.root.rotation.set(0, opts.heading ?? Math.random() * Math.PI * 2, 0);
    this.model.position.set(0, 0, 0);
    this.model.scale.setScalar(this.scale);
    this.root.visible = true;
    this.setShadows(true);

    this.mixer.stopAllAction();
    this.current = null;

    if (opts.rise) {
      this.setState('rise');
      this.play(opts.aggro ? (this.crawling ? 'crawl' : 'scream') : this.idleClip(), { fade: 0, timeScale: opts.aggro ? 1.15 : 1 });
      this.riseDepth = (this.crawling ? 0.7 : 1.9) * this.scale;
      this.model.position.y = -this.riseDepth;
    } else {
      this.setState('idle');
      this.timer = rand(0.3, 1.5);
      this.play(this.idleClip(), { fade: 0, randomStart: true });
    }
    if (opts.aggro) this.aggro = true;
    return this;
  }

  /** Apply damage. hitInfo: { part: 'head'|'body'|'limb', limb?: 'arm'|'leg', point?, direction? }. Returns damage dealt. */
  takeDamage(amount, hitInfo = {}) {
    if (this.isDead || !(amount > 0)) return 0;
    const S = this.sys.settings;
    const part = hitInfo.part ?? 'body';
    const mult = part === 'head' ? S.headshotMultiplier : part === 'limb' ? S.limbMultiplier : 1;
    const dmg = amount * mult;
    this.health -= dmg;
    this.lastHit = { ...hitInfo, part, amount: dmg };

    // flinch direction: bullet travel direction, else away from the player
    const d = hitInfo.direction;
    if (d && Number.isFinite(d.x)) _ax2.set(d.x, 0, d.z);
    else _ax2.set(this.root.position.x - this.sys.player.position.x, 0, this.root.position.z - this.sys.player.position.z);
    if (_ax2.lengthSq() < 1e-6) _ax2.set(0, 0, 1);
    _ax2.normalize();
    this.flinchDirX = _ax2.x; this.flinchDirZ = _ax2.z;

    const killed = this.health <= 0;
    if (killed) this.health = 0;
    this.sys.emit('hit', { zombie: this, amount: dmg, part, limb: hitInfo.limb, point: hitInfo.point, killed, headshot: part === 'head' });
    if (killed) {
      this.die(hitInfo, part);
    } else {
      this.staggerT = S.staggerTime;
      this.flinchT = 0;
      this.flinchAmp = Math.min(1.2, dmg / 35) * (part === 'head' ? 1.3 : 1);
      if (!this.aggro) this.becomeAggro(false);
      else if (this.state === 'scream' && dmg >= S.interruptDamage) this.enterChase(0.2);
      if (this.state === 'attack' && !this.hitDone && dmg >= S.interruptDamage) {
        this.attackCooldown = 0.35;
        this.enterChase(0.15);
      }
      if (part === 'limb' && hitInfo.limb === 'leg') {
        this.legDamage += dmg;
        if (!this.crawling && this.legDamage >= S.legCrippleFraction * this.maxHealth && Math.random() < S.legCrippleChance) {
          this.cripple();
        }
      }
    }
    return dmg;
  }

  /** Make this zombie hunt the player. `scream` = allowed to play the aggro roar first. */
  becomeAggro(scream = true) {
    if (this.aggro && !UNAWARE.has(this.state)) return;
    const wasAggro = this.aggro;
    this.aggro = true;
    if (this.state === 'rise') return; // finishes rising, then chases
    if (!wasAggro) this.sys.emit('aggro', { zombie: this });
    const S = this.sys.settings;
    const dist = this.distToPlayer();
    if (scream && !this.crawling && Math.random() < this.cfg.screamChance && dist > 5 &&
        this.sys.screaming < S.maxConcurrentScreams && this.template.hasClip('scream')) {
      this.setState('scream');
      this.sys.screaming++;
      this.screamTS = rand(1.05, 1.3);
      this.play('scream', { fade: 0.3, loop: false, timeScale: this.screamTS });
      this.sys.emit('scream', { zombie: this });
    } else {
      this.enterChase(0.3);
    }
  }

  /**
   * Unaware zombie: shamble toward (x, z) and loiter there (it becomes the new wander home).
   * Ignored once it has noticed the player. Returns true if it started walking.
   */
  walkTo(x, z) {
    if (this.aggro || !UNAWARE.has(this.state) || this.state === 'rise') return false;
    this.home = { x, z };
    this.wanderTarget = { x, z };
    this.setState('wander');
    this.curSpeed = this.cfg.wanderSpeed * 0.5;
    this.playLocomotion(false);
    return true;
  }

  /** Instantly kill (e.g. killAll); plays a death animation. */
  kill(hitInfo = {}) {
    if (this.isDead) return;
    this.health = 0;
    this.die(hitInfo, hitInfo.part ?? 'body');
  }

  // ------------------------------------------------------------------ animation
  idleClip() {
    const v = this.template.def.idleVariants;
    if (this.crawling) return 'crawl';
    return v.length > 1 && Math.random() < 0.35 ? v[1] : v[0];
  }

  action(name) {
    let a = this.actions.get(name);
    if (!a) {
      const clip = this.template.clips.get(name) ?? this.template.clips.get('idle');
      a = this.mixer.clipAction(clip);
      this.actions.set(name, a);
    }
    return a;
  }

  /** Cross-fade to a clip. opts: { fade, loop, timeScale, at, randomStart, restart } */
  play(name, { fade = 0.25, loop = true, timeScale = 1, at = 0, randomStart = false, restart = false } = {}) {
    const a = this.action(name);
    if (this.current === a && !restart) { a.timeScale = timeScale; return a; }
    const prev = this.current;
    a.reset();
    a.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
    a.clampWhenFinished = !loop;
    a.timeScale = timeScale;
    a.time = randomStart ? Math.random() * a.getClip().duration : at;
    a.setEffectiveWeight(1);
    a.play();
    if (prev && prev !== a) {
      if (fade > 0) a.crossFadeFrom(prev, fade, false);
      else prev.stop();
    }
    this.current = a;
    this.currentName = name;
    return a;
  }

  clipMeta(name) { return this.template.meta[name] ?? {}; }

  /** Locomotion clip + play-rate matched to the actual ground speed (no foot sliding). */
  playLocomotion(burst, fade = 0.35) {
    let name;
    if (this.crawling) name = burst && this.template.hasClip('crawl_run') ? 'crawl_run' : 'crawl';
    else name = this.state === 'wander' ? 'walk' : this.cfg.moveClip;
    const natural = (this.clipMeta(name).speed ?? 1) * this.scale;
    let ts = Math.max(this.curSpeed, 0.05) / natural;
    const k = this.sys.settings.animRateMatch;
    if (k !== 1) ts = Math.pow(ts, k);
    ts = THREE.MathUtils.clamp(ts, 0.2, 6);
    this.play(name, { fade: this.currentName === name ? 0 : fade, timeScale: ts, randomStart: this.currentName !== name });
  }

  setState(s) {
    if (this.state === 'scream' && s !== 'scream') this.sys.screaming = Math.max(0, this.sys.screaming - 1);
    this.state = s;
    this.stateTime = 0;
  }

  enterChase(fade = 0.3) {
    this.setState('chase');
    this.curSpeed = Math.max(this.curSpeed, this.speed * 0.5);
    this.playLocomotion(false, fade);
  }

  cripple() {
    this.crawling = true;
    const c = TYPES.crawler;
    this.speed = randIn(c.speed) * this.speedScale;
    this.sys.emit('cripple', { zombie: this });
    if (this.state !== 'rise' && this.state !== 'scream') {
      this.setState('chase');
      this.curSpeed = this.speed * 0.5;
      this.play('crawl', { fade: 0.45, timeScale: 1.5 });
    }
  }

  setShadows(on) {
    if (this.shadowOn === on) return;
    this.shadowOn = on;
    for (const m of this.meshes) if (!m.userData.isEye) m.castShadow = on;
  }

  // ------------------------------------------------------------------ death
  die(hitInfo, part) {
    const S = this.sys.settings;
    if (this.state === 'scream') this.sys.screaming = Math.max(0, this.sys.screaming - 1);
    this.killedBy = { ...hitInfo, part };
    const h = this.root.rotation.y;
    const fx = Math.sin(h), fz = Math.cos(h);
    const d = hitInfo.direction;
    // Shot from the front (bullet travels against our facing) -> fall backwards ('death').
    let clip;
    if (d && Number.isFinite(d.x) && Math.hypot(d.x, d.z) > 1e-3) clip = d.x * fx + d.z * fz < 0 ? 'death' : 'dying';
    else clip = Math.random() < 0.5 ? 'death' : 'dying';
    if (this.crawling) clip = 'dying';
    if (!this.template.hasClip(clip)) clip = this.template.hasClip('death') ? 'death' : 'idle';

    // Where will the hips end up? Avoid falling into a tree: try the other clip.
    const end = (c) => {
      const disp = this.clipMeta(c).rootDisplacement ?? [0, 0, 0];
      const s = this.scale, ox = disp[0] * s, oz = disp[2] * s;
      return { x: this.root.position.x + ox * Math.cos(h) + oz * Math.sin(h), z: this.root.position.z - ox * Math.sin(h) + oz * Math.cos(h) };
    };
    let e = end(clip);
    if (!this.crawling && this.sys.grid.blocked(e.x, e.z, 0.25)) {
      const other = clip === 'death' ? 'dying' : 'death';
      const e2 = end(other);
      if (this.template.hasClip(other) && !this.sys.grid.blocked(e2.x, e2.z, 0.25)) { clip = other; e = e2; }
    }

    this.setState('dying');
    this.deathClip = clip;
    this.deathY0 = this.root.position.y;
    this.deathY1 = (this.deathY0 + this.sys.heightAt(e.x, e.z)) / 2;
    const dur = this.clipMeta(clip).duration ?? this.action(clip).getClip().duration;
    this.deathDur = dur;

    if (this.crawling) {
      // Start the forward collapse late (already on the ground) and shift the model back so the
      // hips stay where the crawler was instead of sliding ~1 m forward during the cross-fade.
      const t0 = dur * 0.62;
      const off = hipsOffset(this.template, clip, t0);
      this.deathOffset = { x: -off.x * this.scale, z: -off.z * this.scale, fade: 0.4 };
      this.play(clip, { fade: 0.4, loop: false, at: t0 });
      this.deathDur = dur - t0;
    } else {
      this.deathOffset = null;
      this.play(clip, { fade: 0.2, loop: false });
    }
    this.timer = randIn(S.corpseTime);
    this.flinchT = 10;
    this.sys.emit('death', {
      zombie: this, position: this.root.position.clone(), part, headshot: part === 'head', clip,
    });
  }

  // ------------------------------------------------------------------ per frame
  distToPlayer() {
    const p = this.sys.player.position;
    return Math.hypot(p.x - this.root.position.x, p.z - this.root.position.z);
  }

  /**
   * f: { dt, playerDead, frame } — returns true if the zombie went back to the pool this frame.
   */
  update(dt, f) {
    this.stateTime += dt;
    const S = this.sys.settings;
    const player = this.sys.player;
    const pos = this.root.position;
    const px = player.position.x, pz = player.position.z;
    const dx = px - pos.x, dz = pz - pos.z;
    const dist = Math.hypot(dx, dz);
    let moveSpeed = 0, targetX = px, targetZ = pz, turnRate = this.cfg.turnRate, faceOnly = false, burst = false;

    if (this.staggerT > 0) this.staggerT -= dt;
    if (this.attackCooldown > 0) this.attackCooldown -= dt;
    this.flinchT += dt;

    switch (this.state) {
      case 'rise': {
        const k = smooth01(this.stateTime / S.riseTime);
        this.model.position.y = -this.riseDepth * (1 - k);
        if (k >= 1) {
          this.model.position.y = 0;
          if (this.aggro) this.enterChase(0.4);
          else { this.setState('idle'); this.timer = rand(0.5, 2); }
        }
        break;
      }
      case 'idle': {
        this.perceive(dt, dist, f);
        if (this.state !== 'idle') break;
        this.timer -= dt;
        if (this.timer <= 0) this.startWander();
        break;
      }
      case 'wander': {
        this.perceive(dt, dist, f);
        if (this.state !== 'wander') break;
        targetX = this.wanderTarget.x; targetZ = this.wanderTarget.z;
        const wd = Math.hypot(targetX - pos.x, targetZ - pos.z);
        moveSpeed = this.crawling ? Math.min(this.cfg.wanderSpeed, TYPES.crawler.wanderSpeed) : this.cfg.wanderSpeed;
        if (wd < 0.8 || this.stateTime > 25) {
          this.setState('idle');
          this.timer = rand(2, 6);
          this.play(this.idleClip(), { fade: 0.5 });
          moveSpeed = 0;
        }
        break;
      }
      case 'scream': {
        faceOnly = true;
        turnRate *= 1.2;
        const dur = (this.clipMeta('scream').duration ?? 2.8) / this.screamTS;
        if (this.stateTime >= dur - 0.25) this.enterChase(0.35);
        break;
      }
      case 'chase': {
        if (f.playerDead) {
          if (dist < this.cfg.attackRange) { this.startFeed(); break; }
        } else if (dist <= this.cfg.attackRange && this.attackCooldown <= 0 && Math.abs(player.position.y - pos.y) < S.attackHitHeight) {
          // De-sync the horde: if another zombie began an attack a moment ago, hold off briefly
          // so swings land one after another instead of in unison.
          const now = globalThis.__simT ?? performance.now() / 1000; // sim-time patch (test copy only)
          if (now - (this.sys._lastAttackAt ?? -1e9) < S.attackStaggerGap) {
            this.attackCooldown = randIn(S.attackStaggerDelay);
          } else {
            this.sys._lastAttackAt = now;
            this.startAttack(dist);
            break;
          }
        }
        const holdDist = this.cfg.attackRange * 0.85;
        if (dist <= holdDist) {
          faceOnly = true;
          if (!this.crawling && this.currentName !== 'idle') this.play('idle', { fade: 0.3 });
          else if (this.crawling && this.current) this.current.timeScale = 0.3; // don't scramble in place
        } else {
          burst = this.crawling && dist < TYPES.crawler.burstRange;
          moveSpeed = burst ? TYPES.crawler.burstSpeed * this.speedScale : this.speed;
          // ease in over the last metre so runners don't overshoot
          moveSpeed *= THREE.MathUtils.clamp((dist - holdDist) / 1.2, 0.35, 1);
        }
        break;
      }
      case 'attack': {
        const a = this.attackDef;
        const t = this.stateTime * a.timeScale;
        if (!this.hitDone) { faceOnly = true; turnRate *= 1.3; }
        if (!this.hitDone && t >= a.hitTime) {
          this.hitDone = true;
          const ang = Math.abs(wrapAngle(Math.atan2(dx, dz) - this.root.rotation.y));
          const landed = !f.playerDead && !player.isDead && dist <= S.attackHitRange * Math.max(1, this.scale) &&
            ang <= S.attackHitArc && Math.abs(player.position.y - pos.y) < S.attackHitHeight;
          const dmg = Math.round(this.damage * (a.damageScale ?? 1));
          if (landed) player.takeDamage(dmg, pos);
          this.sys.emit('attack', { zombie: this, phase: landed ? 'hit' : 'miss', damage: landed ? dmg : 0, clip: a.clip });
        }
        const done = t >= a.duration - 0.15;
        const bail = this.hitDone && t > a.hitTime + 0.45 && dist > this.cfg.attackRange + 0.9;
        if (done || bail) {
          this.attackCooldown = randIn(this.cfg.attackCooldown);
          this.enterChase(0.3);
        }
        break;
      }
      case 'feed': {
        if (!f.playerDead) { this.enterChase(0.4); break; }
        faceOnly = this.stateTime < 0.6;
        break;
      }
      case 'dying': {
        const k = smooth01(this.stateTime / Math.max(0.3, this.deathDur));
        pos.y = this.deathY0 + (this.deathY1 - this.deathY0) * k;
        if (this.deathOffset) {
          const o = this.deathOffset, kf = Math.min(1, this.stateTime / o.fade);
          this.model.position.x = o.x * kf;
          this.model.position.z = o.z * kf;
        }
        if (this.stateTime >= this.deathDur + 0.2) this.setState('dead');
        break;
      }
      case 'dead': {
        this.timer -= dt;
        if (this.timer <= 0) this.setState('sinking');
        break;
      }
      case 'sinking': {
        this.model.position.y = -S.sinkDepth * (this.stateTime / S.sinkTime);
        if (this.stateTime >= S.sinkTime) { this.release(); return true; }
        break;
      }
      default: break;
    }

    // ---- movement
    if (!this.isDead && this.state !== 'rise') {
      if (moveSpeed > 0) {
        if (this.staggerT > 0) moveSpeed *= S.staggerSlow + (1 - S.staggerSlow) * (1 - this.staggerT / S.staggerTime);
        this.steer(dt, targetX, targetZ, moveSpeed, turnRate);
      } else {
        if (faceOnly && dist > 0.05) this.turnToward(Math.atan2(dx, dz), turnRate, dt);
        this.curSpeed *= Math.exp(-8 * dt);
        this.separateOnly(dt);
      }
      if ((this.state === 'chase' && moveSpeed > 0) || this.state === 'wander') this.playLocomotion(burst);
    }
    return false;
  }

  perceive(dt, dist, f) {
    if (this.aggro) { this.becomeAggro(true); return; }
    this.perceptionT -= dt;
    if (this.perceptionT > 0) return;
    const S = this.sys.settings;
    this.perceptionT = S.perceptionInterval;
    if (f.playerDead) return;
    const p = this.sys.player;
    let r = S.aggroRadius;
    if (p.isSprinting) r *= S.sprintAggroScale;
    else if (p.isCrouching) r *= S.crouchAggroScale;
    if (dist < r || dist < 3) this.becomeAggro(true);
  }

  startWander() {
    const half = this.sys.halfExtent();
    for (let i = 0; i < 6; i++) {
      const a = Math.random() * Math.PI * 2, r = rand(3, 10);
      const x = THREE.MathUtils.clamp(this.home.x + Math.cos(a) * r, -half, half);
      const z = THREE.MathUtils.clamp(this.home.z + Math.sin(a) * r, -half, half);
      if (!this.sys.grid.blocked(x, z, this.radius + 0.2)) {
        this.wanderTarget.x = x; this.wanderTarget.z = z;
        this.setState('wander');
        this.curSpeed = this.cfg.wanderSpeed * 0.5;
        this.playLocomotion(false);
        return;
      }
    }
    this.timer = rand(1, 3);
  }

  startAttack(dist) {
    const opts = this.crawling ? TYPES.crawler.attacks : this.cfg.attacks;
    const usable = opts.filter((o) => this.template.hasClip(o.clip) && (o.maxDist === undefined || dist <= o.maxDist));
    const def = pickWeighted(usable.length ? usable : opts);
    const meta = this.clipMeta(def.clip);
    this.attackDef = {
      clip: def.clip,
      timeScale: (def.timeScale ?? 1) * randIn(this.sys.settings.attackRateJitter), // per-swing tempo variation
      damageScale: def.damageScale ?? 1,
      hitTime: meta.hitTime ?? 1,
      duration: meta.duration ?? this.action(def.clip).getClip().duration,
    };
    this.hitDone = false;
    this.setState('attack');
    this.curSpeed = 0;
    this.play(def.clip, { fade: 0.2, loop: false, timeScale: this.attackDef.timeScale, restart: true });
    this.sys.emit('attack', { zombie: this, phase: 'start', clip: def.clip });
  }

  startFeed() {
    this.setState('feed');
    const clip = this.template.hasClip('bite_2') ? 'bite_2' : 'idle';
    this.play(clip, { fade: 0.6, randomStart: true });
  }

  turnToward(target, rate, dt) {
    const h = this.root.rotation.y;
    const diff = wrapAngle(target - h);
    const step = rate * dt;
    this.root.rotation.y = wrapAngle(h + THREE.MathUtils.clamp(diff, -step, step));
    return diff;
  }

  /** Seek (tx, tz) with collider avoidance, separation, limited turn rate, collision and terrain. */
  steer(dt, tx, tz, speed, turnRate) {
    const S = this.sys.settings;
    const pos = this.root.position;
    const goalDist = Math.hypot(tx - pos.x, tz - pos.z);
    // local detour waypoint (set when wedged in a pocket of trunks/rocks)
    if (this.detour) {
      this.detour.t -= dt;
      const dd = Math.hypot(this.detour.x - pos.x, this.detour.z - pos.z);
      if (dd < 0.5 || this.detour.t <= 0 || goalDist < 3) this.detour = null;
      else { tx = this.detour.x; tz = this.detour.z; }
    }
    let dx = tx - pos.x, dz = tz - pos.z;
    const dist = Math.hypot(dx, dz) || 1e-6;
    dx /= dist; dz /= dist;
    const px = -dz, pz = dx; // left-perpendicular

    // look-ahead obstacle avoidance against static circles
    const look = Math.min(S.avoidLookAhead, dist);
    const list = this.sys.grid.query(pos.x + dx * look * 0.5, pos.z + dz * look * 0.5);
    let ax = 0, az = 0;
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      const cx = c.x - pos.x, cz = c.z - pos.z;
      const along = cx * dx + cz * dz;
      if (along < -c.radius || along > look + c.radius) continue;
      const lat = cx * px + cz * pz;
      const clear = c.radius + this.radius + S.avoidMargin;
      const alat = Math.abs(lat);
      if (alat >= clear) continue;
      const w = ((clear - alat) / clear) * (1.2 - Math.max(0, along) / (look + c.radius + 1e-3));
      const side = alat < 0.08 * clear ? this.avoidSide : (lat > 0 ? -1 : 1);
      ax += side * px * w * 2.2;
      az += side * pz * w * 2.2;
    }
    if (this.unstickT > 0) {
      this.unstickT -= dt;
      ax += this.avoidSide * px * 1.5;
      az += this.avoidSide * pz * 1.5;
    }

    const fx = dx + ax + this.sepX * S.separationWeight;
    const fz = dz + az + this.sepZ * S.separationWeight;
    const diff = this.turnToward(Math.atan2(fx, fz), turnRate, dt);
    const h = this.root.rotation.y;
    const k = THREE.MathUtils.clamp(Math.cos(diff), 0.2, 1); // slow down while turning hard
    const v = speed * k;

    const x0 = pos.x, z0 = pos.z;
    _pos.x = pos.x + Math.sin(h) * v * dt;
    _pos.z = pos.z + Math.cos(h) * v * dt;
    this.constrain(_pos);
    pos.x = _pos.x; pos.z = _pos.z;
    pos.y = this.sys.heightAt(pos.x, pos.z);

    const moved = Math.hypot(pos.x - x0, pos.z - z0);
    const actual = dt > 0 ? moved / dt : 0;
    this.curSpeed += (actual - this.curSpeed) * (1 - Math.exp(-10 * dt));

    // stuck detection -> flip the preferred avoidance side and sidestep for a bit
    this.stuckT += dt;
    if (this.stuckT >= S.stuckCheckInterval) {
      const prog = Math.hypot(pos.x - this.stuckX, pos.z - this.stuckZ);
      if (prog < 0.25 * speed * this.stuckT && goalDist > this.cfg.attackRange + 0.6) {
        this.stuckCount = (this.stuckCount ?? 0) + 1;
        if (this.stuckCount >= 2 && !this.detour) this.findDetour(tx, tz);
        else { this.avoidSide = -this.avoidSide; this.unstickT = 0.9; }
      } else {
        this.stuckCount = 0;
      }
      this.stuckT = 0; this.stuckX = pos.x; this.stuckZ = pos.z;
    }
  }

  /** Pick a reachable waypoint 2-4.5 m away, as close to the goal direction as possible. */
  findDetour(tx, tz) {
    const pos = this.root.position, grid = this.sys.grid, half = this.sys.halfExtent();
    const base = Math.atan2(tx - pos.x, tz - pos.z);
    const r = this.radius + 0.05;
    for (let k = 1; k <= 16; k++) {
      const a = base + (k % 2 ? 1 : -1) * this.avoidSide * Math.ceil(k / 2) * (Math.PI / 8);
      for (const d of [4.5, 3, 2]) {
        const x = pos.x + Math.sin(a) * d, z = pos.z + Math.cos(a) * d;
        if (Math.abs(x) > half || Math.abs(z) > half) continue;
        if (!grid.blocked(x, z, r) && grid.segmentClear(pos.x, pos.z, x, z, r)) {
          this.detour = { x, z, t: 3 };
          this.stuckCount = 0;
          return true;
        }
      }
    }
    this.avoidSide = -this.avoidSide;
    this.unstickT = 1.2;
    return false;
  }

  /** Non-moving zombies still get pushed by neighbours (no stacking). */
  separateOnly(dt) {
    if (Math.abs(this.sepX) + Math.abs(this.sepZ) < 1e-3) return;
    const pos = this.root.position;
    _pos.x = pos.x + this.sepX * dt * 0.8;
    _pos.z = pos.z + this.sepZ * dt * 0.8;
    this.constrain(_pos);
    pos.x = _pos.x; pos.z = _pos.z;
    pos.y = this.sys.heightAt(pos.x, pos.z);
  }

  /** Colliders, player body, world bounds. Mutates p {x,z}. */
  constrain(p) {
    this.sys.grid.resolve(p, this.radius);
    const pl = this.sys.player;
    if (!pl.isDead) {
      const min = this.radius + (pl.radius ?? 0.35) + 0.05;
      const ddx = p.x - pl.position.x, ddz = p.z - pl.position.z;
      const d2 = ddx * ddx + ddz * ddz;
      if (d2 < min * min) {
        const d = Math.sqrt(d2) || 1e-4;
        p.x = pl.position.x + (ddx / d) * min;
        p.z = pl.position.z + (ddz / d) * min;
      }
    }
    const half = this.sys.halfExtent();
    p.x = THREE.MathUtils.clamp(p.x, -half, half);
    p.z = THREE.MathUtils.clamp(p.z, -half, half);
  }

  /** Animation advance (possibly throttled) + procedural flinch on top of the sampled pose. */
  animate(dt, frame) {
    this.mixerAccum += dt;
    if (this.state === 'dead' || this.state === 'sinking') {
      // death clip is clamped on its last frame: pose is frozen, nothing to evaluate
      if (this.frozen) { this.mixerAccum = 0; return false; }
      this.frozen = true; // one last update to settle
    } else {
      this.frozen = false;
    }
    const every = this.flinchT < 0.6 ? 1 : this.mixerEvery;
    if (every > 1 && (frame + this.id) % every !== 0) return false;
    this.mixer.update(this.mixerAccum);
    this.mixerAccum = 0;
    if (this.flinchT < 0.6 && !this.isDead) this.applyFlinch();
    return true;
  }

  applyFlinch() {
    const t0 = 0.07, t = this.flinchT;
    const f = this.flinchAmp * (t / t0) * Math.exp(1 - t / t0);
    if (f < 0.003) return;
    // rotate the upper body "with" the bullet: axis = up x dir
    _axis.set(this.flinchDirZ, 0, -this.flinchDirX); // UP.cross(dir) for dir=(x,0,z)
    const base = this.sys.settings.flinchAngle * f;
    const chain = [['Spine1', 0.35], ['Spine2', 0.4], ['Neck', 0.35]];
    for (const [name, w] of chain) {
      const b = this.bones[name];
      if (!b || !b.parent) continue;
      b.parent.matrixWorld.decompose(_p, _pq, _s);
      _ax2.copy(_axis).applyQuaternion(_pq.invert());
      _q.setFromAxisAngle(_ax2, base * w);
      b.quaternion.premultiply(_q);
    }
  }

  release() {
    this.setState('pooled');
    this.mixer.stopAllAction();
    this.current = null;
    this.currentName = null;
    this.root.visible = false;
    this.root.removeFromParent();
    this.sys.emit('despawn', { zombie: this });
  }
}

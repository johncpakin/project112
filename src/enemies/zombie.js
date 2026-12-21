// One zombie: animation state machine + steering + damage. Instances are pooled and reused
// via reset(). Shared systems (settings, world, player, collider grid, events, clock) come in `sys`.
//
// States: rise | intro (transition) -> idle <-> wander -> (aggro) scream -> chase <-> attack ; feed (player dead)
//         chase -> pause (fidget) | stumble | scream (beat) -> chase      (approach beats, personality-driven)
//         any alive -> knockdown (fall) -> down (lying, still alive) -> getup (stand_up) -> chase
//         any -> dying -> dead (corpse) -> sinking -> pooled        dead/dying corpse -> revive() -> getup
// Per-zombie variety rolled at spawn: personality (config PERSONALITIES), gait/speeds, animRate, scale.
// Every random decision goes through rng() (./rng.js, seedable).
import * as THREE from 'three';
import { TYPES, PERSONALITIES } from './config.js';
import { instantiate, hipsAt } from './assets.js';
import { canStep } from './grid.js';
import { GaitLayer, profileOf, paceOf, limpOf } from './gaits.js';
import { rng, rand, randIn, pickWeighted, pickKey } from './rng.js';

const DEAD_STATES = new Set(['dying', 'dead', 'sinking', 'pooled']);
const UNAWARE = new Set(['idle', 'wander', 'rise', 'intro']);
const DOWN_STATES = new Set(['knockdown', 'down', 'getup']);
/** Missing optional clips -> substitutes (a skin without them still works). */
const CLIP_SUBS = {
  run: ['walk'], agonize: ['idle'], original: ['idle'], attack_2: ['attack'], scream: ['idle'],
  crawl_run: ['crawl'], bite_2: ['idle'], neck_bite: ['attack'],
};

const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const smooth01 = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
const clamp = THREE.MathUtils.clamp;

const _q = new THREE.Quaternion(), _pq = new THREE.Quaternion();
const _axis = new THREE.Vector3(), _ax2 = new THREE.Vector3();
const _p = new THREE.Vector3(), _s = new THREE.Vector3(), _hw = new THREE.Vector3();
const _pos = { x: 0, z: 0 };

let nextId = 1, nextSpawnId = 1;

/**
 * Fill the template's hips cache (assets.js hipsAt) for every (clip, time) the death / knockdown code
 * samples, at load time instead of on the first crawler death / rise in play.
 */
export function precomputeHips(template, settings) {
  const z = { template };
  const name = (c) => Zombie.prototype.clipName.call(z, c);
  const K = settings?.knockdown ?? {};
  const keys = [['stand_up', K.rise?.from ?? 0.42], ['crawl', 0], ['dying', 1.0]];
  // crawler death: the forward collapse starts at 62 % of the clip (see die())
  for (const c of ['dying', 'death', 'idle']) {
    const n = name(c);
    const D = template.meta?.[n]?.duration ?? template.clips.get(n)?.duration;
    if (D) keys.push([c, D * 0.62]);
  }
  for (const [c, t] of keys) hipsAt(template, name(c), t);
}

/** Skeleton.update that can be paused per skeleton (frozen corpses: no bone matrices / texture upload). */
function pausableSkeleton(skel) {
  if (skel._pausable) return;
  skel._pausable = true;
  skel.paused = false;
  const update = skel.update;
  skel.update = function () { if (!this.paused) update.call(this); };
}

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
    this.skeletons = [...new Set(this.meshes.filter((m) => m.isSkinnedMesh && m.skeleton).map((m) => m.skeleton))];
    for (const s of this.skeletons) pausableSkeleton(s);
    this.poseFrozen = false;
    this.actions = new Map();
    this.current = null;
    this.state = 'pooled';
    this._alive = false; this._down = false; // cached from the state (hot getters)
    this.id = nextId++;
  }

  // ------------------------------------------------------------------ public
  get player() { return this.targetPlayer ?? this.sys.player; }
  get isDead() { return !this._alive; }
  get isAlive() { return this._alive; }
  /** Knocked down / lying / getting up: alive, cannot attack, easy to mistake for dead. */
  get isDown() { return this._down; }
  get character() { return this.template.key; }
  get heading() { return this.root.rotation.y; }

  /**
   * (Re)initialise from the pool. opts: { type, rise, aggro, heading, scale, hpScale, speedScale, crawling,
   * personality, intro: 'transition' }
   */
  reset(x, z, opts = {}) {
    this.spawnId = nextSpawnId++; // unique even when a pooled body respawns between packets
    this.targetPlayer = null;
    this.gaits?.restore();
    this.walkId = opts.walkId ?? -1;       // which of the walks in gaits.js (-1: the bare clips)
    const S = this.sys.settings;
    const type = TYPES[opts.type] ? opts.type : 'shambler';
    const cfg = TYPES[type];
    this.idleVariants = opts.idleVariants ?? this.template.def.idleVariants;
    this.type = type;
    this.cfg = cfg;
    this.crawling = !!(opts.crawling ?? cfg.crawler);
    this.scale = opts.scale ?? randIn(S.spawnScale);
    this.animRate = randIn(S.animRateJitter ?? 1);
    this.maxHealth = Math.round(cfg.hp * (opts.hpScale ?? 1));
    this.health = this.maxHealth;
    this.damage = cfg.damage;
    this.huntTarget = this.huntRoute = null;
    this.floor = null;
    this.climb = null;
    this.waypoint = null;
    this.huntSpeed = this.huntDamage = 1;
    this.speedScale = opts.speedScale ?? 1;
    this.radius = cfg.radius * this.scale;
    this.aggro = false;
    this.isMenuZombie = !!opts.menuZombie;
    this.legDamage = 0;
    this.attackCooldown = 0;
    this.attackDef = null;
    this.comboNext = false;
    this.hitDone = false;
    this.staggerT = 0;
    this.flinchT = 10; this.flinchAmp = 0;
    this.curSpeed = 0;
    this.lift = 0;
    this.limp = this.limpWas = 1;
    this.sepX = 0; this.sepZ = 0;
    this.avoidSide = rng() < 0.5 ? -1 : 1;
    this.unstickT = 0;
    this.detour = null;
    this.stuckCount = 0;
    this.squeezeT = 0;
    this.path ??= { x: 0, z: 0, t: 0, valid: false, direct: false };
    this.path.t = 0; this.path.valid = false;
    this.stuckT = 0; this.stuckX = x; this.stuckZ = z;
    this.perceptionT = rng() * S.perceptionInterval;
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
    this.deathPrelude = 0;
    this.timer = 0;
    this.frozen = false;
    // behaviour variety
    this.rollPersonality(opts.personality ?? this.sys.forcedPersonality);
    this.feint = null;
    this.gaitT = 0;
    this.afterScream = null;
    this.screamReason = null;
    this.answered = false;
    this.didScreamBeat = false; this.didHesitate = false; this.didCloseDrop = false;
    // knockdown
    this.kdCooldown = 0;
    this.kdPending = null;
    this.kd = null;          // { reason, lie, playingDead, groundT }
    this.downCount = 0;
    this.introPhase = null;

    this.root.position.set(x, this.sys.heightAt(x, z), z);
    this.root.rotation.set(0, opts.heading ?? rng() * Math.PI * 2, 0);
    this.model.position.set(0, 0, 0);
    this.model.scale.setScalar(this.scale);
    this.root.visible = true;
    this.setShadows(true);

    this.mixer.stopAllAction();
    this.current = null;
    this.currentName = null;

    if (opts.intro === 'transition' && !this.crawling && !opts.rise && this.template.hasClip('transition')) {
      this.setState('intro');
      this.introPhase = 'hold';
      this.introTrigger = randIn(S.intro?.triggerDist ?? [9, 15]);
      this.play('transition', { fade: 0, loop: false, timeScale: 0 }); // frozen on frame 0: a person standing
    } else if (opts.rise) {
      this.setState('rise');
      this.play(opts.aggro ? (this.crawling ? 'crawl' : 'scream') : this.idleClip(), { fade: 0, timeScale: (opts.aggro ? 1.15 : 1) * this.animRate });
      this.riseDepth = (this.crawling ? 0.7 : 1.9) * this.scale;
      this.model.position.y = -this.riseDepth;
    } else {
      this.setState('idle');
      this.timer = rand(0.3, 1.5);
      this.play(this.idleClip(), { fade: 0, randomStart: true, timeScale: this.animRate });
    }
    if (opts.aggro) {
      this.aggro = true;
      if (this.state === 'intro') this.startTurn(1);
    }
    return this;
  }

  /** Personality + the speeds / distances it implies. Crawlers (and crippled walkers) use the crawler set. */
  rollPersonality(want) {
    const set = this.crawling ? TYPES.crawler.personalities : this.cfg.personalities;
    let name = want && PERSONALITIES[want] ? want : pickKey(set ?? { relentless: 1 }, 'relentless');
    if (this.crawling && want && !(want in (TYPES.crawler.personalities ?? {}))) name = pickKey(TYPES.crawler.personalities, 'relentless');
    const P = PERSONALITIES[name] ?? PERSONALITIES.relentless;
    this.personality = name;
    this.pers = P;
    const base = this.crawling ? TYPES.crawler : this.cfg;
    const chase = randIn(base.speed) * randIn(P.speedMul ?? 1) * this.speedScale;
    if (!this.crawling && base.moveClip === 'run') {
      this.runSpeed = chase;                                   // runners: their chase speed is the run
      this.walkSpeed = randIn(base.prowlSpeed ?? [1.3, 1.7]) * this.speedScale;
    } else {
      this.walkSpeed = chase;                                  // walkers / crawlers
      this.runSpeed = randIn(base.escalateSpeed ?? base.speed) * this.speedScale;
    }
    this.prowlSpeed = randIn(base.prowlSpeed ?? [1.3, 1.7]) * this.speedScale;
    this.baseGait = this.crawling ? 'crawl' : P.gait ?? (base.moveClip === 'run' ? 'run' : 'walk');
    this.setGait(this.baseGait);
    this.beatT = P.beatEvery ? randIn(P.beatEvery) * (0.4 + rng() * 0.8) : Infinity;
    const K = this.sys.settings.knockdown ?? {};
    this.screamAt = P.screamAt ? randIn(P.screamAt) : 0;
    this.hesitateAt = P.hesitateAt ? randIn(P.hesitateAt) : 0;
    this.closeDropAt = randIn(K.closeDropDist ?? [3.5, 6]);
  }

  /** gait: 'walk' | 'run' | 'prowl' (walk clip at prowl speed) | 'crawl'. Sets this.speed. */
  setGait(g) {
    if (this.crawling) g = 'crawl';
    this.gait = g;
    this.speed = g === 'run' ? this.runSpeed : g === 'prowl' ? this.prowlSpeed : this.walkSpeed;
  }

  /** Apply damage. hitInfo: { part: 'head'|'body'|'limb', limb?: 'arm'|'leg', point?, direction?, pellets? }. Returns damage dealt. */
  takeDamage(amount, hitInfo = {}) {
    if (this.isDead || !(amount > 0)) return 0;
    if (this.sys.multiplayer?.guest) return this.sys.multiplayer.reportHit(this, amount, hitInfo);
    const S = this.sys.settings;
    const part = hitInfo.part ?? 'body';
    const mult = part === 'head' ? S.headshotMultiplier : part === 'limb' ? S.limbMultiplier : 1;
    const down = this.isDown;
    const dmg = amount * mult * (down ? (S.knockdown?.downDamageMul ?? 1) : 1);
    this.health -= dmg;
    this.lastHit = { ...hitInfo, part, amount: dmg };

    // flinch direction: bullet travel direction, else away from the player
    const d = hitInfo.direction;
    if (d && Number.isFinite(d.x)) _ax2.set(d.x, 0, d.z);
    else _ax2.set(this.root.position.x - this.player.position.x, 0, this.root.position.z - this.player.position.z);
    if (_ax2.lengthSq() < 1e-6) _ax2.set(0, 0, 1);
    _ax2.normalize();
    this.flinchDirX = _ax2.x; this.flinchDirZ = _ax2.z;

    const killed = this.health <= 0;
    if (killed) this.health = 0;
    this.sys.emit('hit', { zombie: this, amount: dmg, part, limb: hitInfo.limb, point: hitInfo.point, killed, headshot: part === 'head', down });
    if (killed) {
      this.die(hitInfo, part);
      return dmg;
    }
    this.flinchT = 0;
    this.flinchAmp = Math.min(1.2, dmg / 35) * (part === 'head' ? 1.3 : 1) * (down ? (S.knockdown?.flinchWhileDown ?? 0.35) : 1);
    if (this.state === 'climb') return dmg; // keep the grip until a lethal hit
    if (part === 'limb' && hitInfo.limb === 'leg') this.legDamage += dmg;
    if (down) {
      // lying / rising: no stagger, no aggro change; a crippling leg hit makes it crawl off instead of standing
      if (!this.crawling && part === 'limb' && hitInfo.limb === 'leg' && this.legDamage >= S.legCrippleFraction * this.maxHealth && rng() < S.legCrippleChance) this.cripple();
      return dmg;
    }
    this.staggerT = S.staggerTime;
    if (this.state === 'intro') {
      if (!this.aggro) { this.aggro = true; this.sys.emit('aggro', { zombie: this }); }
      this.startTurn(1.6);
    }
    else if (!this.aggro) this.becomeAggro(false);
    else if (this.state === 'scream' && dmg >= S.interruptDamage) this.enterChase(0.2);
    else if (this.state === 'pause') this.enterChase(0.25);
    if (this.state === 'attack' && !this.hitDone && dmg >= S.interruptDamage) {
      this.attackCooldown = 0.35;
      this.enterChase(0.15);
    }
    if (part === 'limb' && hitInfo.limb === 'leg' && !this.crawling &&
        this.legDamage >= S.legCrippleFraction * this.maxHealth && rng() < S.legCrippleChance) {
      this.cripple();
    }
    // knockdown roll: deferred a moment so one shotgun blast / burst counts as one big hit
    if (!this.crawling && this.isAlive && !this.isDown) {
      const K = S.knockdown;
      if (K?.enabled) {
        const p = this.kdPending ?? (this.kdPending = { t: K.burstWindow ?? 0.08, dmg: 0, key: null, pellets: 0 });
        const key = part === 'limb' ? (hitInfo.limb === 'leg' ? 'leg' : 'arm') : part;
        p.dmg += dmg;
        p.pellets = Math.max(p.pellets, hitInfo.pellets ?? 1);
        if (!p.key || (K.partMul?.[key] ?? 1) > (K.partMul?.[p.key] ?? 1)) p.key = key; // the most "toppling" part
      }
    }
    return dmg;
  }

  // Encounter overrides are independent of gait, crippling and per-wave rolls.
  // A swing already in progress cannot transfer to a different victim.
  setHunt(target = null, speed = 1, damage = 1, route = null) {
    if (target !== this.huntTarget) {
      this.detour = this.feint = null;
      this.unstickT = this.stuckCount = 0;
      if (this.state === 'attack') this.enterChase(0.2);
    }
    this.huntRoute = route;
    this.waypoint = null;
    this.huntTarget = target;
    this.huntSpeed = speed;
    this.huntDamage = damage;
  }

  /** Make this zombie hunt the player. `scream` = allowed to play the aggro roar first. */
  becomeAggro(scream = true) {
    if (this.aggro && !UNAWARE.has(this.state)) return;
    const wasAggro = this.aggro;
    this.aggro = true;
    if (this.state === 'rise') return; // finishes rising, then chases
    if (this.state === 'intro') { if (!wasAggro) this.sys.emit('aggro', { zombie: this }); this.startTurn(1); return; }
    if (!wasAggro) this.sys.emit('aggro', { zombie: this });
    const dist = this.distToPlayer();
    const P = this.pers;
    let roar = scream && !this.crawling && rng() < this.cfg.screamChance;
    if (P.aggroScream === false) roar = scream && this.screamAt > 0 && dist < this.screamAt + 2; // already inside its roar distance
    else if (P.aggroScream === true) roar = scream && !this.crawling;
    if (roar && dist > 5 && this.tryScream('aggro', P.afterScream ?? (P.aggroScream === false ? 'run' : null))) {
      if (P.aggroScream === false) this.didScreamBeat = true;
      return;
    }
    this.enterChase(0.3);
  }

  /** Scream (if under the concurrency cap). after: null | 'run' | 'walk'. Returns true if it screams. */
  tryScream(reason, after = null) {
    const S = this.sys.settings;
    if (this.crawling || this.sys.screaming >= S.maxConcurrentScreams || !this.template.hasClip('scream')) {
      if (after) this.setGait(after);
      return false;
    }
    this.setState('scream');
    this.sys.screaming++;
    this.screamTS = rand(1.05, 1.3) * this.animRate;
    this.afterScream = after;
    this.screamReason = reason;
    this.curSpeed = 0;
    this.feint = null;
    this.play('scream', { fade: 0.3, loop: false, timeScale: this.screamTS });
    this.sys.emit('scream', { zombie: this, reason });
    if (reason !== 'chain') this.sys.screamChain?.(this);
    return true;
  }

  /**
   * Unaware zombie: shamble toward (x, z) and loiter there (it becomes the new wander home).
   * Ignored once it has noticed the player. Returns true if it started walking.
   */
  walkTo(x, z) {
    if (this.aggro || !UNAWARE.has(this.state) || this.state === 'rise' || this.state === 'intro') return false;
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

  /**
   * Bring a corpse back (mechanism for a future Reanimator / Rising Dead; unused by the game tonight).
   * Only 'dying' / 'dead' corpses of regular zombies. healthFrac of max health. Returns true if it rises.
   */
  revive({ healthFrac = 0.5, aggro = true } = {}) {
    if (this.isBoss || (this.state !== 'dead' && this.state !== 'dying') || !this.template.hasClip('stand_up')) return false;
    const K = this.sys.settings.knockdown;
    // face-down corpses ('dying') continue straight into stand_up; face-up ones ('death') have no matching
    // get-up clip yet (see the gap list), so they cross-fade over a longer time
    const lyingFaceDown = this.deathClip === 'dying';
    this.freezePose(false);
    this.health = Math.max(1, Math.round(this.maxHealth * healthFrac));
    this.killedBy = null;
    this.deathPrelude = 0;
    this.deathOffset = null;
    this.frozen = false;
    this.legDamage = 0;
    this.kdCooldown = 0;
    if (this.crawling && !this.cfg.crawler) { this.crawling = false; this.rollPersonality(); }
    this.aggro = aggro;
    this.climb = null;
    this.root.position.y = this.floor?.y ?? this.sys.heightAt(this.root.position.x, this.root.position.z);
    this.sys.emit('revive', { zombie: this });
    if (this.crawling) {             // crawler type: crawls off from where it lies
      this.setState('down');
      this.timer = 0.2;
      this.kd = { reason: 'revive', lie: 0.2, playingDead: false, groundT: 0 };
      return true;
    }
    this.alignRootToBody('stand_up', K.rise.from); // the root under the body, no pop
    this.startGetup(lyingFaceDown ? K.rise.fade : 0.7);
    return true;
  }

  // ------------------------------------------------------------------ animation
  idleClip() {
    const v = this.idleVariants ?? this.template.def.idleVariants;
    if (this.crawling) return 'crawl';
    return v.length > 1 && rng() < 0.35 ? v[1] : v[0];
  }

  /** Clip name actually used for `name` on this skin (substitutes for missing optional clips). */
  clipName(name) {
    if (this.template.hasClip(name)) return name;
    for (const s of CLIP_SUBS[name] ?? []) if (this.template.hasClip(s)) return s;
    return this.template.hasClip('idle') ? 'idle' : this.template.clips.keys().next().value;
  }

  action(name) {
    let a = this.actions.get(name);
    if (!a) {
      const clip = this.template.clips.get(this.clipName(name));
      a = this.mixer.clipAction(clip);
      this.actions.set(name, a);
    }
    return a;
  }

  /** Cross-fade to a clip. opts: { fade, loop, timeScale, at, randomStart, restart } */
  play(name, { fade = 0.25, loop = true, timeScale = 1, at = 0, randomStart = false, restart = false } = {}) {
    const a = this.action(name);
    if (this.current === a && !restart) { a.timeScale = timeScale; this.currentName = name; return a; }
    const prev = this.current;
    // actions that finished fading out stay "active" (disabled) in the mixer: stop them so the per-frame
    // action loop stays short (more clips per zombie than before)
    for (const x of this.actions.values()) if (x !== prev && x !== a && x.enabled === false && x.isScheduled()) x.stop();
    a.reset();
    a.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
    a.clampWhenFinished = !loop;
    a.timeScale = timeScale;
    a.time = randomStart ? rng() * a.getClip().duration : at;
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

  clipMeta(name) { return this.template.meta[this.clipName(name)] ?? {}; }

  /** Locomotion clip for the current gait (wander = walk). Some walks are the run clip, slowed to a lope. */
  gaitClip() {
    if (this.state === 'wander') return 'walk';
    return this.gait === 'run' || (this.walkId >= 0 && profileOf(this.walkId).clip === 'run') ? 'run' : 'walk';
  }

  /** Locomotion clip + play-rate matched to the actual ground speed (no foot sliding). */
  playLocomotion(burst, fade = 0.35) {
    let name;
    if (this.crawling) name = burst && this.template.hasClip('crawl_run') ? 'crawl_run' : 'crawl';
    else name = this.gaitClip();
    const pace = this.walkId >= 0 && !this.crawling ? paceOf(this.walkId, name) : 1;
    const natural = (this.clipMeta(name).speed ?? 1) * this.scale * pace;
    let ts = Math.max(this.curSpeed, 0.05) / natural;
    const k = this.sys.settings.animRateMatch;
    if (k !== 1) ts = Math.pow(ts, k);
    ts = clamp(ts, 0.2, 6);
    this.play(name, { fade: this.currentName === name ? 0 : fade, timeScale: ts, randomStart: this.currentName !== name });
  }

  setState(s) {
    if (this.poseFrozen) this.freezePose(false);
    if (this.state === 'scream' && s !== 'scream') this.sys.screaming = Math.max(0, this.sys.screaming - 1);
    this.state = s;
    this._alive = !DEAD_STATES.has(s);
    this._down = DOWN_STATES.has(s);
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
    this.walkSpeed = randIn(c.speed) * this.speedScale;
    this.setGait('crawl');
    this.beatT = Infinity;
    this.feint = null;
    this.sys.emit('cripple', { zombie: this });
    if (this.isDown) return; // crawls off once it would get up
    if (this.state !== 'rise' && this.state !== 'scream') {
      this.setState('chase');
      this.curSpeed = this.speed * 0.5;
      this.play('crawl', { fade: 0.45, timeScale: 1.5 });
    }
  }

  setShadows(on) {
    if (this.shadowOn === on) return;
    this.shadowOn = on;
    if (this.garment) this.garment.castShadow = on;
    for (const m of this.meshes) if (!m.userData.isEye && !m.userData.noShadow) m.castShadow = on;
  }

  /**
   * A settled corpse (state 'dead', death clip clamped on its last frame, already drawn once with that pose)
   * doesn't move: stop its per-frame matrix updates (whole bone hierarchy) and bone-matrix / bone-texture
   * uploads until it changes state (sinks, revives, is pooled). Looks identical.
   */
  freezePose(on) {
    if (this.poseFrozen === on) return;
    this.poseFrozen = on;
    if (on) {
      // bring matrices + bone matrices up to date once (the corpse may have been off-screen, i.e. not skinned, last frame)
      this.root.updateMatrixWorld(true);
      for (const s of this.skeletons) { s.paused = false; s.update(); }
    }
    // (r187: a parent's matrixWorldAutoUpdate doesn't stop its children; matrixAutoUpdate off everywhere does)
    this.root.traverse((o) => { o.matrixAutoUpdate = !on; });
    for (const s of this.skeletons) s.paused = on;
    if (!on) this.root.updateMatrixWorld(true);
  }

  /** Hips position in the root's local frame (metres, includes model offset/scale). */
  hipsLocal(out) {
    const H = this.bones.Hips;
    if (!H) return out.set(0, 0, 0);
    this.root.updateMatrixWorld(true);
    H.getWorldPosition(_hw).sub(this.root.position);
    const h = this.root.rotation.y, c = Math.cos(h), s = Math.sin(h);
    return out.set(_hw.x * c - _hw.z * s, _hw.y, _hw.x * s + _hw.z * c);
  }

  /** Model offset (root-local x/z) that puts `clip`@t's hips where the body's hips are now. */
  offsetToKeepHips(clip, t) {
    const cur = this.hipsLocal(_p);
    const h = hipsAt(this.template, this.clipName(clip), t);
    return { x: cur.x - h.x * this.scale, z: cur.z - h.z * this.scale };
  }

  /** Move the root (not the body) so `clip`@t starts with its hips where the body's hips are. */
  alignRootToBody(clip, t) {
    const o = this.offsetToKeepHips(clip, t);
    const h = this.root.rotation.y, c = Math.cos(h), s = Math.sin(h);
    const wx = o.x * c + o.z * s, wz = -o.x * s + o.z * c;
    _pos.x = this.root.position.x + wx; _pos.z = this.root.position.z + wz;
    if (this.floor) this.floor.constrain(_pos, this.radius);
    else this.sys.grid.resolve(_pos, this.radius);
    this.root.position.x = _pos.x; this.root.position.z = _pos.z;
    this.root.position.y = this.floor?.y ?? this.sys.heightAt(_pos.x, _pos.z);
    this.model.position.set(0, 0, 0);
  }

  // ------------------------------------------------------------------ knockdown
  /** Can it be knocked down right now? `force` ignores the cooldown (debug). */
  canKnockdown(force = false) {
    const K = this.sys.settings.knockdown;
    if (!K?.enabled || this.isBoss || this.crawling || !this.isAlive || this.isDown) return false;
    if (this.state === 'rise' || this.state === 'intro' || this.state === 'climb') return false;
    if (!force && this.kdCooldown > 0) return false;
    if (!this.template.hasClip(K.fall.clip) || !this.template.hasClip(K.rise.clip)) return false;
    // the forward collapse needs ~1.3 m of free ground ahead
    const h = this.root.rotation.y, d = 1.25 * this.scale;
    return !this.sys.grid.blocked(this.root.position.x + Math.sin(h) * d, this.root.position.z + Math.cos(h) * d, 0.25);
  }

  /** Drop to the ground (alive). reason: 'hit' | 'close' | 'debug'. opts: { playingDead, lie } */
  knockdown(reason = 'hit', opts = {}) {
    if (!this.canKnockdown(reason === 'debug')) return false;
    const S = this.sys.settings, K = S.knockdown;
    const lowHp = this.health / this.maxHealth < (K.playDead?.belowHealth ?? 0);
    const playingDead = opts.playingDead ?? (lowHp && rng() < Math.min(1, (K.playDead?.chance ?? 0) * (this.pers.playDeadMul ?? 1)));
    const lie = opts.lie ?? randIn(playingDead ? K.playDead.lieTime : K.lieTime);
    const rate = K.fall.rate * this.animRate;
    this.kdPending = null;
    this.attackDef = null;
    this.comboNext = false;
    this.feint = null;
    this.setState('knockdown');
    this.curSpeed = 0;
    this.kd = { reason, lie, playingDead, groundT: Math.max(0.2, (K.fall.groundAt - K.fall.from) / rate) };
    this.downCount++;
    this.play(K.fall.clip, { fade: 0.15, loop: false, at: K.fall.from, timeScale: rate, restart: true });
    this.sys.emit('knockdown', { zombie: this, reason, part: this.lastHit?.part ?? null, playingDead, lieTime: lie });
    return true;
  }

  startGetup(fade) {
    const K = this.sys.settings.knockdown;
    this.setState('getup');
    this.curSpeed = 0;
    this.play(K.rise.clip, { fade: fade ?? K.rise.fade, loop: false, at: K.rise.from, timeScale: K.rise.rate * this.animRate, restart: true });
    this.sys.emit('getup', { zombie: this, phase: 'start' });
  }

  finishGetup() {
    const K = this.sys.settings.knockdown;
    this.kdCooldown = randIn(K.cooldown);
    this.kd = null;
    this.sys.emit('getup', { zombie: this, phase: 'end' });
    if (this.crawling) {
      this.setState('chase');
      this.curSpeed = this.speed * 0.5;
      this.play('crawl', { fade: 0.45, timeScale: 1.5 });
      return;
    }
    if (!this.aggro) { this.aggro = true; this.sys.emit('aggro', { zombie: this }); }
    const A = K.afterRise ?? {};
    const dist = this.distToPlayer();
    if (dist > 5 && rng() < (A.scream ?? 0) && this.tryScream('getup', this.cfg.moveClip === 'run' ? null : (rng() < 0.6 ? 'run' : null))) return;
    if (this.cfg.moveClip !== 'run' && rng() < (A.run ?? 0)) this.setGait('run');
    this.enterChase(K.rise.outFade);
  }

  /** Crippled while down: crawl away from where the body lies (root moved under the hips, no pop). */
  crawlOutOfDown() {
    const o = this.offsetToKeepHips('crawl', 0);
    const h = this.root.rotation.y, c = Math.cos(h), s = Math.sin(h);
    _pos.x = this.root.position.x + o.x * c + o.z * s; _pos.z = this.root.position.z - o.x * s + o.z * c;
    if (this.floor) this.floor.constrain(_pos, this.radius);
    else this.sys.grid.resolve(_pos, this.radius);
    const mx = this.root.position.x - _pos.x, mz = this.root.position.z - _pos.z; // world shift undone by the model
    this.root.position.x = _pos.x; this.root.position.z = _pos.z;
    this.model.position.x = mx * c - mz * s; this.model.position.z = mx * s + mz * c;
    this.blendHome = 0.6; // s to ease the model offset back to 0
    this.kd = null;
    this.kdCooldown = randIn(this.sys.settings.knockdown.cooldown);
    this.sys.emit('getup', { zombie: this, phase: 'end', crawling: true });
    this.setState('chase');
    this.curSpeed = this.speed * 0.5;
    this.play('crawl', { fade: 0.6, timeScale: 1.2 });
  }

  // ------------------------------------------------------------------ death
  die(hitInfo, part) {
    const S = this.sys.settings;
    const prev = this.state; // (setState('dying') below releases a scream slot)
    // During the last part of the mantle the body is already over the deck.
    if (this.climb && this.position.y >= this.climb.floor.y - 0.1 &&
        (this.climb.access.kind === 'stairs' || Math.abs(this.position.z - this.climb.access.bottom.z) > 0.55)) {
      this.floor = this.climb.floor;
      this.climb = null;
    }
    this.killedBy = { ...hitInfo, part };
    this.kdPending = null;
    this.feint = null;
    this.deathPrelude = 0;
    const h = this.root.rotation.y;
    const fx = Math.sin(h), fz = Math.cos(h);
    const dur = (c) => this.clipMeta(c).duration ?? this.action(c).getClip().duration;
    const end = (c, ox0 = 0, oz0 = 0) => {
      const disp = this.clipMeta(c).rootDisplacement ?? [0, 0, 0];
      const s = this.scale, ox = disp[0] * s + ox0, oz = disp[2] * s + oz0;
      return { x: this.root.position.x + ox * Math.cos(h) + oz * Math.sin(h), z: this.root.position.z - ox * Math.sin(h) + oz * Math.cos(h) };
    };
    let clip = null, e = null;
    this.deathY0 = this.root.position.y;

    if (DOWN_STATES.has(prev) && this.template.hasClip('dying')) {
      // already on the ground (or getting up): collapse where it is, no fresh fall from standing
      const K = S.knockdown;
      clip = 'dying';
      const st = this.current?.time ?? 0;
      const rising = prev === 'getup';
      if (!rising || st < (K.collapseBefore ?? 1.5)) {
        if (rising) this.play('dying', { fade: 0.35, loop: false, at: K.fall.groundAt, timeScale: 1, restart: true });
        // knockdown / down: the fall clip keeps playing to its clamped end
        const a = this.current;
        this.deathOffset = null;
        this.deathDur = Math.max(0.35, (dur('dying') - (a?.time ?? 0)) / Math.max(0.2, a?.timeScale ?? 1));
      } else if (st < (this.clipMeta('stand_up').uprightTime ?? 2.6) - 0.35) {
        const t0 = 1.0; // kneeling part of the collapse, hips kept where they are
        const o = this.offsetToKeepHips('dying', t0);
        this.deathOffset = { x0: this.model.position.x, z0: this.model.position.z, x: o.x, z: o.z, fade: 0.3 };
        this.play('dying', { fade: 0.3, loop: false, at: t0, restart: true });
        this.deathDur = dur('dying') - t0;
      } else {
        clip = null; // basically upright again: a normal death
      }
      if (clip) {
        e = { x: this.root.position.x, z: this.root.position.z };
        this.timer = randIn(S.corpseTime);
      }
    }

    if (!clip) {
      // Shot from the front (bullet travels against our facing) -> fall backwards ('death').
      const d = hitInfo.direction;
      if (d && Number.isFinite(d.x) && Math.hypot(d.x, d.z) > 1e-3) clip = d.x * fx + d.z * fz < 0 ? 'death' : 'dying';
      else clip = rng() < 0.5 ? 'death' : 'dying';
      if (this.crawling) clip = 'dying';
      if (!this.template.hasClip(clip)) clip = this.template.hasClip('death') ? 'death' : 'idle';

      // Where will the hips end up? Avoid falling into a tree: try the other clip.
      e = end(clip);
      if (!this.crawling && this.sys.grid.blocked(e.x, e.z, 0.25)) {
        const other = clip === 'death' ? 'dying' : 'death';
        const e2 = end(other);
        if (this.template.hasClip(other) && !this.sys.grid.blocked(e2.x, e2.z, 0.25)) { clip = other; e = e2; }
      }
      const D = dur(clip);
      this.deathDur = D;
      const DV = S.deathVariety;
      if (this.crawling) {
        // Start the forward collapse late (already on the ground) and shift the model back so the
        // hips stay where the crawler was instead of sliding ~1 m forward during the cross-fade.
        const t0 = D * 0.62;
        const o = this.offsetToKeepHips(clip, t0);
        this.deathOffset = { x0: this.model.position.x, z0: this.model.position.z, x: o.x, z: o.z, fade: 0.4 };
        this.play(clip, { fade: 0.4, loop: false, at: t0 });
        this.deathDur = D - t0;
      } else if (DV && !this.isBoss && part !== 'head' && clip === 'dying' && this.template.hasClip('agonize') &&
                 this.distToPlayer() > DV.minDist && !DOWN_STATES.has(prev) && rng() < DV.agonizeChance) {
        // clutches its head for a moment, then collapses forwards
        this.deathOffset = null;
        this.deathPrelude = randIn(DV.agonizeTime);
        this.play('agonize', { fade: 0.2, loop: false, at: 0.8, timeScale: 1.2 * this.animRate, restart: true });
        this.deathDur = this.deathPrelude + D;
      } else {
        this.deathOffset = null;
        this.play(clip, { fade: 0.2, loop: false });
      }
      this.timer = randIn(S.corpseTime);
    }

    this.setState('dying');
    this.deathClip = clip;
    this.deathY1 = this.climb ? this.sys.heightAt(this.position.x, this.position.z)
      : this.floor?.y ?? (this.deathY0 + this.sys.heightAt(e.x, e.z)) / 2;
    this.flinchT = 10;
    this.sys.emit('death', {
      zombie: this, position: this.root.position.clone(), part, headshot: part === 'head', clip,
      wasDown: DOWN_STATES.has(prev), personality: this.personality,
    });
  }

  // ------------------------------------------------------------------ per frame
  distToPlayer() {
    const p = this.player.position;
    return Math.hypot(p.x - this.root.position.x, p.z - this.root.position.z);
  }

  /**
   * f: { dt, playerDead, frame } — returns true if the zombie went back to the pool this frame.
   */
  update(dt, f) {
    this.stateTime += dt;
    const S = this.sys.settings;
    const player = this.player;
    const pos = this.root.position;
    const target = !f.playerDead && this.huntTarget ? this.huntTarget : player;
    const aim = target === player ? player.position : target.aimAt(pos);
    const reach = target === player ? 0 : target.reach;
    const attackRange = target.access ? 0.45 : this.cfg.attackRange + reach;
    const px = aim.x, pz = aim.z;
    const dx = px - pos.x, dz = pz - pos.z;
    const dist = Math.hypot(dx, dz);
    // A defender across the loft edge or behind a wall may be close in XZ.
    // Keep pursuing along the route until an actual swing can reach them.
    const screened = target === player && this.huntRoute?.screened?.(pos, aim, dist);
    let moveSpeed = 0, targetX = px, targetZ = pz, turnRate = this.cfg.turnRate, faceOnly = false, burst = false;
    let still = false; // down states: no movement, no separation push, no turning

    if (this.staggerT > 0) this.staggerT -= dt;
    if (this.attackCooldown > 0) this.attackCooldown -= dt;
    if (this.kdCooldown > 0) this.kdCooldown -= dt;
    this.flinchT += dt;
    if (this.blendHome > 0) {
      const k = Math.min(1, dt / this.blendHome);
      this.blendHome -= dt;
      this.model.position.x *= 1 - k; this.model.position.z *= 1 - k;
      if (this.blendHome <= 0) { this.model.position.x = 0; this.model.position.z = 0; }
    }
    if (this.kdPending && this.isAlive) {
      this.kdPending.t -= dt;
      if (this.kdPending.t <= 0) this.rollKnockdown();
    }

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
      case 'intro': {
        if (this.introPhase === 'hold') {
          if (!f.playerDead && (this.aggro || dist < this.introTrigger)) this.startTurn(1);
          break;
        }
        faceOnly = this.stateTime > 0.15;
        turnRate *= 0.6;
        const turnEnd = this.clipMeta('transition').turnEnd ?? 0.77;
        if ((this.current?.time ?? 0) >= turnEnd + 0.25 || this.stateTime > 3) {
          this.introPhase = null;
          this.aggro = true;
          if (!(dist > 5 && rng() < (S.intro?.screamAfter ?? 0.5) && this.tryScream('intro', null))) this.enterChase(0.35);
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
          this.play(this.idleClip(), { fade: 0.5, timeScale: this.animRate });
          moveSpeed = 0;
        }
        break;
      }
      case 'scream': {
        faceOnly = true;
        turnRate *= 1.2;
        const dur = (this.clipMeta('scream').duration ?? 2.8) / this.screamTS;
        if (this.stateTime >= dur - 0.25) {
          if (this.afterScream) this.setGait(this.afterScream);
          this.afterScream = null;
          this.enterChase(0.35);
        }
        break;
      }
      case 'pause': {
        faceOnly = this.stateTime > 0.3;
        turnRate *= 0.5;
        this.timer -= dt;
        if (this.timer <= 0 || dist < (S.beats?.pauseBreakDist ?? 5) || f.playerDead) {
          if (this.pauseThen) { this.speed *= this.pauseThen; this.walkSpeed *= this.pauseThen; this.pauseThen = 0; }
          this.enterChase(0.35);
        }
        break;
      }
      case 'stumble': {
        const B = S.beats.stumble;
        moveSpeed = this.speed * (B.slow ?? 0.35);
        if (this.stateTime >= (B.time ?? 0.5)) this.enterChase(0.3);
        break;
      }
      case 'climb':
        this.advanceClimb(dt);
        return false;
      case 'chase': {
        if (target.access && dist <= 0.55) {
          if (this.crawling || this.type === 'crawler') {
            target.redirect(this);
            return false;
          }
          if (!target.occupied(this)) { this.beginClimb(target); return false; }
          this.play('idle', { fade: 0.2 });
          faceOnly = true;
          break;
        }
        if (f.playerDead) {
          if (dist < attackRange) { this.startFeed(); break; }
        } else if (!screened && dist <= attackRange && this.attackCooldown <= 0 && Math.abs(aim.y - pos.y) < S.attackHitHeight) {
          // De-sync the horde: if another zombie began an attack a moment ago, hold off briefly
          // so swings land one after another instead of in unison.
          if (!this.attackGapOk()) {
            this.attackCooldown = randIn(S.attackStaggerDelay);
          } else {
            this.startAttack(dist);
            break;
          }
        }
        if (!f.playerDead && this.approachBeat(dt, dist)) break;
        if (this.gaitT > 0) {
          this.gaitT -= dt;
          if (this.gaitT <= 0) this.setGait(this.baseGait);
        }
        const holdDist = attackRange * 0.85;
        if (!screened && dist <= holdDist) {
          faceOnly = true;
          this.feint = null;
          if (!this.crawling && this.currentName !== 'idle') this.play('idle', { fade: 0.3, timeScale: this.animRate });
          else if (this.crawling && this.current) this.current.timeScale = 0.3; // don't scramble in place
        } else {
          burst = this.crawling && dist < TYPES.crawler.burstRange;
          moveSpeed = burst ? TYPES.crawler.burstSpeed * this.speedScale : this.speed;
          if (this.feint) {
            const F = this.feint;
            F.t -= dt;
            if (F.t <= 0 || dist < 4) this.feint = null;
            else {
              targetX = px + (-dz / (dist || 1)) * F.side * F.dist;
              targetZ = pz + (dx / (dist || 1)) * F.side * F.dist;
              moveSpeed *= S.beats.feint.speedMul ?? 1.1;
              turnRate *= 1.6;
            }
          }
          // ease in over the last metre so runners don't overshoot
          moveSpeed *= clamp((dist - holdDist) / 1.2, 0.35, 1);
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
          const landed = !screened && !f.playerDead && !player.isDead && dist <= S.attackHitRange * Math.max(1, this.scale) + reach &&
            ang <= S.attackHitArc && Math.abs(aim.y - pos.y) < S.attackHitHeight;
          const dmg = Math.round(this.damage * (a.damageScale ?? 1)) * this.huntDamage;
          if (landed) target.takeDamage(dmg, pos);
          this.sys.emit('attack', { zombie: this, phase: landed ? 'hit' : 'miss', target: target === player ? 'player' : target.id, damage: landed ? dmg : 0, clip: a.clip, combo: a.combo });
        }
        const done = t >= a.duration - 0.15;
        const bail = this.hitDone && t > a.hitTime + 0.45 && dist > attackRange + 0.9;
        if (done || bail) {
          if (done && this.comboNext && !screened && !f.playerDead && dist <= attackRange && this.attackGapOk()) {
            this.comboNext = false;
            this.startAttack(dist, true);
            break;
          }
          this.comboNext = false;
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
      case 'knockdown': {
        still = true;
        if (this.stateTime >= this.kd.groundT) { this.setState('down'); this.timer = this.kd.lie; }
        break;
      }
      case 'down': {
        still = true;
        this.timer -= dt;
        if (this.timer <= 0) {
          if (this.crawling) this.crawlOutOfDown();
          else this.startGetup();
        }
        break;
      }
      case 'getup': {
        still = true;
        const up = this.clipMeta('stand_up').uprightTime ?? 2.63;
        if ((this.current?.time ?? up) >= up - 0.05 || this.stateTime > 6) this.finishGetup();
        break;
      }
      case 'dying': {
        if (this.deathPrelude > 0 && this.stateTime >= this.deathPrelude) {
          this.deathPrelude = 0;
          this.play(this.deathClip, { fade: 0.3, loop: false, restart: true });
        }
        const k = smooth01(this.stateTime / Math.max(0.3, this.deathDur));
        pos.y = this.climb ? Math.max(this.deathY1, this.deathY0 - 4.9 * this.stateTime ** 2)
          : this.deathY0 + (this.deathY1 - this.deathY0) * k;
        if (this.deathOffset) {
          const o = this.deathOffset, kf = Math.min(1, this.stateTime / o.fade);
          this.model.position.x = (o.x0 ?? 0) + (o.x - (o.x0 ?? 0)) * kf;
          this.model.position.z = (o.z0 ?? 0) + (o.z - (o.z0 ?? 0)) * kf;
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
    if (!this.isDead && this.state !== 'rise' && !still && !this.isDown) {
      if (moveSpeed > 0) {
        if (this.staggerT > 0) moveSpeed *= S.staggerSlow + (1 - S.staggerSlow) * (1 - this.staggerT / S.staggerTime);
        this.limp = this.walkId >= 0 && !this.crawling && !this.isBoss ? limpOf(this) : 1;
        moveSpeed *= this.limp;
        this.steer(dt, targetX, targetZ, moveSpeed * this.huntSpeed, turnRate);
      } else {
        if (faceOnly && dist > 0.05) this.turnToward(Math.atan2(dx, dz), turnRate, dt);
        this.curSpeed *= Math.exp(-8 * dt);
        if (this.state !== 'intro') this.separateOnly(dt);
      }
      if ((this.state === 'chase' && moveSpeed > 0) || this.state === 'wander') this.playLocomotion(burst);
    }
    return false;
  }

  beginClimb({ access, floor }) {
    this.kdPending = null;
    this.setHunt(null);
    this.setState('climb');
    const start = this.position.clone();
    if (access.kind === 'stairs') {
      const speed = this.type === 'runner' ? 2.65 : 2.12;
      this.climb = { access, floor, start, duration: access.length / speed };
      this.play('run', { fade: 0.22, timeScale: speed / ((this.clipMeta('run').speed ?? 3.17) * this.scale) });
      return;
    }
    const rate = this.type === 'runner' ? 1.85 : 1.45;
    const loop = this.clipMeta('ladder'), mantle = this.clipMeta('mantle');
    const rise = floor.y - access.bottom.y - mantle.path.at(-1)[1];
    const cycles = Math.round(rise / loop.path.at(-1)[1]);
    this.climb = { access, floor, rate, rise, loopTime: cycles * loop.duration, mantle, start };
    this.play('ladder', { fade: 0.22, timeScale: rate });
  }

  finishClimb(floor) {
    this.floor = floor;
    this.climb = null;
    this.setHunt(null, 1, 1, floor.route);
    this.enterChase(0.25);
  }

  advanceClimb(dt) {
    const { access, floor, rate, rise, loopTime, mantle, start, duration } = this.climb;
    if (access.kind === 'stairs') {
      const progress = Math.min(1, this.stateTime / duration);
      access.sample(progress, this.position).lerp(start, 1 - smooth01(this.stateTime / 0.25));
      access.sample(progress + 0.012, _p);
      this.turnToward(Math.atan2(_p.x - this.position.x, _p.z - this.position.z), 9, dt);
      if (progress >= 1) this.finishClimb(floor);
      return;
    }
    const ladder = access;
    const t = this.stateTime * rate;
    const p = this.position, side = ladder.side;
    this.turnToward(side > 0 ? Math.PI : 0, 12, dt);
    p.copy(start).lerp(ladder.bottom, smooth01(t / 0.38));
    p.z -= side * 0.12 * smooth01(t / 0.38);
    p.y += rise * Math.min(1, t / loopTime);
    if (t < loopTime) return;
    if (this.currentName !== 'mantle') this.play('mantle', { fade: 0.12, timeScale: rate, loop: false });
    // Follow the captured hands-over-lip movement with the root and hitboxes.
    const f = Math.min(1, (t - loopTime) / mantle.duration);
    const a = f * (mantle.path.length - 1), i = Math.floor(a);
    const lo = mantle.path[i], hi = mantle.path[Math.ceil(a)];
    const sample = k => THREE.MathUtils.lerp(lo[k], hi[k], a - i);
    p.x -= side * sample(0);
    p.y += sample(1);
    p.z -= side * sample(2);
    if (f >= 1) this.finishClimb(floor);
  }

  attackGapOk() {
    const now = this.sys.clock?.t ?? performance.now() / 1000;
    if (now - (this.sys._lastAttackAt ?? -1e9) < this.sys.settings.attackStaggerGap) return false;
    return true;
  }

  rollKnockdown() {
    const P = this.kdPending;
    this.kdPending = null;
    if (!P || !this.canKnockdown()) return false;
    const K = this.sys.settings.knockdown;
    let p = (this.cfg.knockdown ?? 0) * (this.pers.knockdownMul ?? 1) * (K.partMul?.[P.key] ?? 1);
    p *= clamp(P.dmg / (K.refDamage ?? 34), K.dmgFactor?.[0] ?? 0.5, K.dmgFactor?.[1] ?? 2);
    if (P.pellets > 1) p *= K.pelletMul ?? 1;
    if (this.gait === 'run' && this.curSpeed > 2.5) p *= K.sprintMul ?? 1;
    p = Math.min(p, K.maxChance ?? 0.8);
    if (rng() >= p) return false;
    return this.knockdown('hit');
  }

  /** Personality-driven approach beats (only at range). Returns true if the state changed. */
  approachBeat(dt, dist) {
    const S = this.sys.settings, B = S.beats, P = this.pers;
    // dropping by itself when it gets close ("you think they're down…")
    if (!this.didCloseDrop && dist < this.closeDropAt && !this.crawling) {
      this.didCloseDrop = true;
      if (rng() < (P.closeDrop ?? 0) && this.knockdown('close')) return true;
    }
    if (dist < (B?.minDist ?? 8)) return false;
    if (this.screamAt > 0 && !this.didScreamBeat && dist < this.screamAt) {
      this.didScreamBeat = true;
      if (this.tryScream('beat', P.afterScream ?? null)) return true;
    }
    if (this.hesitateAt > 0 && !this.didHesitate && dist < this.hesitateAt) {
      this.didHesitate = true;
      this.startPause(randIn(P.hesitateTime ?? [1.3, 2.6]), 'hesitate', P.commitMul ?? 1);
      return true;
    }
    if (this.beatT === Infinity) return false;
    this.beatT -= dt;
    if (this.beatT > 0) return false;
    this.beatT = randIn(P.beatEvery);
    const beats = (P.beats ?? []).filter((b) => this.beatUsable(b));
    if (!beats.length) return false;
    const b = pickWeighted(beats);
    return this.startBeat(b);
  }

  beatUsable(b) {
    if (b.kind === 'stumble') return !this.crawling;
    if (b.kind === 'prowl') return !this.crawling && this.gait === 'run' && this.gaitT <= 0;
    if (b.kind === 'feint') return !this.crawling && !this.feint;
    return true;
  }

  startBeat(b) {
    const S = this.sys.settings;
    switch (b.kind) {
      case 'pause': this.startPause(randIn(b.time ?? S.beats.pauseTime), 'pause'); return true;
      case 'stumble': this.startStumble(); return true;
      case 'feint': {
        const F = S.beats.feint;
        this.feint = { side: rng() < 0.5 ? -1 : 1, dist: randIn(F.dist), t: randIn(F.time) };
        this.sys.emit('beat', { zombie: this, kind: 'feint' });
        return false; // keeps chasing (with the side-step target)
      }
      case 'prowl': {
        this.setGait('prowl');
        this.gaitT = randIn(b.time ?? [2, 3.5]);
        this.sys.emit('beat', { zombie: this, kind: 'prowl', time: this.gaitT });
        return false;
      }
      default: return false;
    }
  }

  /** Stop and fidget (idle sway / agonize / twitchy idle) for `time` s. thenMul: speed multiplier after. */
  startPause(time, kind = 'pause', thenMul = 0) {
    const S = this.sys.settings;
    this.setState('pause');
    this.timer = time;
    this.pauseThen = thenMul && thenMul !== 1 ? thenMul : 0;
    this.feint = null;
    this.curSpeed = 0;
    const weights = {};
    for (const [c, w] of Object.entries(this.pers.fidgets ?? { idle: 1 })) if (this.template.hasClip(c) || c === 'idle') weights[c] = w;
    let clip = this.crawling ? 'crawl' : pickKey(weights, 'idle');
    if (clip === 'crawl') {
      this.play('crawl', { fade: 0.3, timeScale: 0.15 }); // lies twitching
    } else if (clip === 'agonize') {
      const wins = S.beats.agonizeWindows;
      const w = wins[Math.floor(rng() * wins.length)];
      this.play('agonize', { fade: 0.35, loop: false, at: rand(w[0], Math.max(w[0], w[1] - time)), timeScale: this.animRate, restart: true });
    } else {
      this.play(clip, { fade: 0.35, randomStart: true, timeScale: this.animRate });
    }
    this.sys.emit('beat', { zombie: this, kind, clip, time });
  }

  startStumble() {
    const B = this.sys.settings.beats.stumble;
    this.setState('stumble');
    this.feint = null;
    if (B.clip && this.template.hasClip(B.clip)) this.play(B.clip, { fade: 0.15, loop: false, at: B.from, timeScale: B.rate * this.animRate, restart: true });
    // lurch forwards (procedural flinch along the facing)
    this.flinchDirX = Math.sin(this.root.rotation.y); this.flinchDirZ = Math.cos(this.root.rotation.y);
    this.flinchT = 0; this.flinchAmp = 0.9;
    this.sys.emit('beat', { zombie: this, kind: 'stumble' });
  }

  /** Intro: the "person" turns (transition clip), then hunts. rate 1 = authored speed. */
  startTurn(rate = 1) {
    if (this.state !== 'intro') return;
    const r = (this.sys.settings.intro?.turnRate ?? 1) * rate * this.animRate;
    if (this.introPhase === 'hold') {
      this.introPhase = 'turn';
      this.stateTime = 0;
      if (this.current) this.current.timeScale = r;
      this.sys.emit('beat', { zombie: this, kind: 'transition' });
    } else if (this.current) this.current.timeScale = Math.max(this.current.timeScale, r);
  }

  perceive(dt, dist, f) {
    if (this.isMenuZombie) return;
    if (this.aggro) { this.becomeAggro(true); return; }
    this.perceptionT -= dt;
    if (this.perceptionT > 0) return;
    const S = this.sys.settings;
    this.perceptionT = S.perceptionInterval;
    if (f.playerDead) return;
    const p = this.player;
    let r = S.aggroRadius;
    if (p.isSprinting) r *= S.sprintAggroScale;
    else if (p.isCrouching) r *= S.crouchAggroScale;
    if (dist < r || dist < 3) this.becomeAggro(true);
  }

  startWander() {
    const half = this.sys.halfExtent();
    for (let i = 0; i < 6; i++) {
      const a = rng() * Math.PI * 2, r = rand(3, 10);
      const x = clamp(this.home.x + Math.cos(a) * r, -half, half);
      const z = clamp(this.home.z + Math.sin(a) * r, -half, half);
      if (!this.sys.grid.blocked(x, z, this.radius + 0.2) && this.sys.grid.segmentClear(this.position.x, this.position.z, x, z, this.radius)) {
        this.wanderTarget.x = x; this.wanderTarget.z = z;
        this.setState('wander');
        this.curSpeed = this.cfg.wanderSpeed * 0.5;
        this.playLocomotion(false);
        return;
      }
    }
    this.timer = rand(1, 3);
  }

  startAttack(dist, combo = false) {
    const opts = this.crawling ? TYPES.crawler.attacks : this.cfg.attacks;
    const usable = opts.filter((o) => this.template.hasClip(o.clip) && (o.maxDist === undefined || dist <= o.maxDist));
    const def = pickWeighted(usable.length ? usable : opts);
    const meta = this.clipMeta(def.clip);
    this.attackDef = {
      clip: def.clip,
      timeScale: (def.timeScale ?? 1) * randIn(this.sys.settings.attackRateJitter), // per-swing tempo variation
      damageScale: def.damageScale ?? 1,
      hitTime: meta.hitTime ?? 1,
      duration: meta.endTime ?? meta.duration ?? this.action(def.clip).getClip().duration,
      combo,
    };
    this.sys._lastAttackAt = this.sys.clock?.t ?? performance.now() / 1000;
    this.comboNext = !combo && !this.crawling && rng() < (this.cfg.comboChance ?? 0);
    this.hitDone = false;
    this.setState('attack');
    this.curSpeed = 0;
    this.play(def.clip, { fade: 0.2, loop: false, timeScale: this.attackDef.timeScale, restart: true });
    this.sys.emit('attack', { zombie: this, phase: 'start', clip: def.clip, combo });
  }

  startFeed() {
    this.setState('feed');
    const clip = this.template.hasClip('bite_2') ? 'bite_2' : 'idle';
    this.play(clip, { fade: 0.6, randomStart: true, timeScale: this.animRate });
  }

  turnToward(target, rate, dt) {
    const h = this.root.rotation.y;
    const diff = wrapAngle(target - h);
    const step = rate * dt;
    this.root.rotation.y = wrapAngle(h + clamp(diff, -step, step));
    return diff;
  }

  /** Seek (tx, tz) with collider avoidance, separation, limited turn rate, collision and terrain. */
  steer(dt, tx, tz, speed, turnRate) {
    const S = this.sys.settings;
    const pos = this.root.position;
    const goalDist = Math.hypot(tx - pos.x, tz - pos.z);
    // Camp routes already account for static obstacles. Recheck at 3 Hz,
    // tracking a moving target every frame on a clear stretch.
    let routed = false;
    // Hunting a player: the shared flow field (nav.js) leads around tents, fences and bunkers. The lodge
    // keeps its own route (windows, loft), and so do the boss's wide body and attackers of a machine.
    const hunting = this.state === 'chase' && !this.huntTarget && !this.floor && !this.feint && !this.isBoss;
    if (hunting && !this.huntRoute?.defender) routed = this.followPath(dt);
    if (routed) {
      if (!this.path.direct) { tx = this.path.x; tz = this.path.z; }
    } else if (this.huntRoute && !this.feint) {
      const w = this.waypoint ??= { t: 0 };
      w.t -= dt;
      if (w.t <= 0 || (!w.direct && Math.hypot(pos.x - w.x, pos.z - w.z) < 0.4)) {
        w.t = 0.33;
        w.valid = this.huntRoute(pos, tx, tz, this.radius, this.huntTarget?.access ? 0.45 : this.cfg.attackRange + (this.huntTarget?.reach ?? 0), w);
        w.direct = !w.valid || (w.x === tx && w.z === tz);
      }
      routed = w.valid;
      if (routed && !w.direct) { tx = w.x; tz = w.z; }
      // Outside the route's clearing, or cut off inside it.
      if (!routed && hunting && this.followPath(dt)) {
        routed = true;
        if (!this.path.direct) { tx = this.path.x; tz = this.path.z; }
      }
    }
    // local detour waypoint (set when wedged). A route only yields to one the stuck check asked for.
    if (routed && this.detour && !this.detour.wedged) this.detour = null;
    if (this.detour) {
      this.detour.t -= dt;
      const dd = Math.hypot(this.detour.x - pos.x, this.detour.z - pos.z);
      if (dd < 0.5 || this.detour.t <= 0 || (goalDist < 3 && !this.detour.wedged)) this.detour = null;
      else { tx = this.detour.x; tz = this.detour.z; }
    }
    let dx = tx - pos.x, dz = tz - pos.z;
    const dist = Math.hypot(dx, dz) || 1e-6;
    dx /= dist; dz /= dist;
    const px = -dz, pz = dx; // left-perpendicular

    // look-ahead obstacle avoidance against static circles
    const look = Math.min(S.avoidLookAhead, dist);
    const list = routed || this.floor ? null : this.sys.grid.query(pos.x + dx * look * 0.5, pos.z + dz * look * 0.5);
    let ax = 0, az = 0;
    for (let i = 0; list && i < list.length; i++) {
      const c = list[i];
      if (c.disabled || canStep(c)) continue;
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
    const k = clamp(Math.cos(diff), 0.2, 1); // slow down while turning hard
    // clambering over a rock or log costs some pace
    const v = speed * k * (1 - 0.45 * Math.min(1, this.lift / 0.5));

    const x0 = pos.x, z0 = pos.z;
    _pos.x = pos.x + Math.sin(h) * v * dt;
    _pos.z = pos.z + Math.cos(h) * v * dt;
    this.constrain(_pos);
    pos.x = _pos.x; pos.z = _pos.z;
    this.stand();

    const moved = Math.hypot(pos.x - x0, pos.z - z0);
    const actual = dt > 0 ? moved / dt : 0;
    // Smooth the even pace under a limp, so the clip rate surges with the body and not a beat later.
    const even = this.curSpeed / this.limpWas;
    this.curSpeed = (even + (actual / this.limp - even) * (1 - Math.exp(-10 * dt))) * this.limp;
    this.limpWas = this.limp;

    if (this.squeezeT > 0) this.squeezeT -= dt;
    // stuck detection -> flip the preferred avoidance side and sidestep for a bit. Routed bodies get it too:
    // a crowd or a rounding error at a corner can still pin one.
    this.stuckT += dt;
    if (this.stuckT >= S.stuckCheckInterval) {
      const prog = Math.hypot(pos.x - this.stuckX, pos.z - this.stuckZ);
      if (prog < 0.25 * speed * this.stuckT && goalDist > this.cfg.attackRange + 0.6) {
        this.stuckCount++;
        this.path.t = 0;
        if (this.stuckCount >= 4 && !this.isBoss) this.squeezeT = 1.5; // last resort: edge through, still walking
        if (this.stuckCount >= 2 && !this.detour) {
          if (this.findDetour(tx, tz)) this.detour.wedged = routed;
        } else { this.avoidSide = -this.avoidSide; this.unstickT = 0.9; }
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
          this.detour = { x, z, t: 3, wedged: false };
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
    this.stand();
  }

  /** Feet on the floor, the ground, or the low rock / log underfoot. */
  stand() {
    const pos = this.root.position;
    if (this.floor) { pos.y = this.floor.y; this.lift = 0; return; }
    const ground = this.sys.heightAt(pos.x, pos.z);
    pos.y = this.sys.grid.support(pos.x, pos.z, this.radius, ground);
    this.lift = pos.y - ground;
  }

  /** Next point along the shared flow field in this.path. Rechecked 4 times a second, or on arrival. */
  followPath(dt) {
    const w = this.path, pos = this.root.position;
    w.t -= dt;
    if (w.t <= 0 || (w.valid && !w.direct && Math.hypot(pos.x - w.x, pos.z - w.z) < 0.45)) {
      w.t = 0.22 + (this.id % 7) * 0.01; // spread the horde's checks over frames
      w.valid = this.sys.nav.toward(this.player, pos, this.radius, w);
    }
    return w.valid;
  }

  /** Colliders, player body, world bounds. Mutates p {x,z}. */
  constrain(p) {
    if (!this.floor) this.sys.grid.resolve(p, this.squeezeT > 0 ? this.radius * 0.5 : this.radius);
    const pl = this.player;
    if (!pl.isDead && Math.abs(pl.position.y - this.position.y) < 1.8) {
      const min = this.radius + (pl.radius ?? 0.35) + 0.05;
      const ddx = p.x - pl.position.x, ddz = p.z - pl.position.z;
      const d2 = ddx * ddx + ddz * ddz;
      if (d2 < min * min) {
        const d = Math.sqrt(d2) || 1e-4;
        p.x = pl.position.x + (ddx / d) * min;
        p.z = pl.position.z + (ddz / d) * min;
      }
    }
    if (this.floor) this.floor.constrain(p, this.radius);
    const half = this.sys.halfExtent();
    p.x = clamp(p.x, -half, half);
    p.z = clamp(p.z, -half, half);
  }

  /**
   * Centre of the body for broad-phase tests (raycast bound, frustum): the hips when lying / falling
   * (the body is up to ~2 m from the root then), else the usual point above the root. Writes `out`.
   */
  boundCenter(out) {
    const tp = this.template;
    if ((this.isDown || this.state === 'dying' || this.state === 'dead') && this.bones.Hips) {
      return this.bones.Hips.getWorldPosition(out);
    }
    out.copy(this.root.position);
    out.y += (tp.boundY ?? 0.9) * this.scale + this.model.position.y;
    return out;
  }

  /** Circle that other zombies keep out of while this one lies on the ground: { x, z, r } or null. */
  bodyCircle(out) {
    if (!this.isDown) return null;
    const h = this.root.rotation.y, d = 0.95 * this.scale;
    out.x = this.root.position.x + Math.sin(h) * d;
    out.z = this.root.position.z + Math.cos(h) * d;
    out.r = 0.8 * this.scale;
    return out;
  }

  /** Animation advance (possibly throttled) + procedural flinch on top of the sampled pose. */
  animate(dt, frame) {
    this.mixerAccum += dt;
    if (this.state === 'dead' || this.state === 'sinking') {
      // death clip is clamped on its last frame: pose is frozen, nothing to evaluate
      if (this.frozen) {
        this.mixerAccum = 0;
        // the settled pose has been drawn: a regular corpse lying still needs no more matrix / bone updates
        if (this.state === 'dead' && !this.isBoss && !this.poseFrozen) this.freezePose(true);
        return false;
      }
      this.frozen = true; // one last update to settle
    } else {
      this.frozen = false;
    }
    const every = this.flinchT < 0.6 ? 1 : this.mixerEvery;
    if (every > 1 && (frame + this.id) % every !== 0) return false;
    this.gaits?.restore();
    this.mixer.update(this.mixerAccum);
    this.mixerAccum = 0;
    if (this.walkId >= 0 && !this.crawling && this._alive) (this.gaits ??= new GaitLayer(this)).apply(this);
    if (this.state === 'rise' && !this.crawling) this.reachFromGround();
    if (this.flinchT < 0.6 && !this.isDead) this.applyFlinch();
    return true;
  }

  // Layer a two-handed reach onto the authored rise. Drive the blend from
  // depth so remote replicas use exactly the same pose as the host.
  reachFromGround() {
    const depth = clamp(-this.model.position.y / (1.9 * this.scale), 0, 1);
    const weight = smooth01(depth / 0.19);
    const h = this.heading, c = Math.cos(h), s = Math.sin(h);
    for (const side of [-1, 1]) {
      const prefix = side < 0 ? 'Right' : 'Left';
      for (let j = 0; j < 2; j++) {
        const bone = this.bones[prefix + (j ? 'ForeArm' : 'Arm')];
        const child = this.bones[prefix + (j ? 'Hand' : 'ForeArm')];
        if (!bone || !child || child.parent !== bone) continue;
        bone.parent.getWorldQuaternion(_pq).invert();
        _axis.copy(child.position).normalize().applyQuaternion(bone.quaternion);
        const spread = side * (j ? 0.08 : 0.48);
        _ax2.set(s + spread * c, 1.8 * depth + side * 0.12 + (j ? 0.42 : -0.18),
          c - spread * s).normalize().applyQuaternion(_pq);
        _q.setFromUnitVectors(_axis, _ax2).multiply(bone.quaternion);
        bone.quaternion.slerp(_q, weight);
      }
    }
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
    this.targetPlayer = null;
    this.gaits?.restore();
    this.setState('pooled'); // releases a scream slot if it was screaming
    this.mixer.stopAllAction();
    this.current = null;
    this.currentName = null;
    this.kd = null;
    this.kdPending = null;
    this.feint = null;
    this.deathOffset = null;
    this.deathPrelude = 0;
    this.blendHome = 0;
    this.model.position.set(0, 0, 0);
    this.root.visible = false;
    this.root.removeFromParent();
    this.sys.emit('despawn', { zombie: this });
  }
}

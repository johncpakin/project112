import * as THREE from 'three';
import { createTowerRadar } from '../../ui/towerRadar.js';
import ladderCycle from '../../player/ladderCycle.json' with { type: 'json' };
import { createZombieColliderGrid } from '../../enemies/grid.js';
import { createCampRoutes, openGround } from './approach.js';
import { createBossWave, openSpot } from './bossWave.js';

const smooth = t => THREE.MathUtils.smoothstep(t, 0, 1);

export function createWatchtowerEncounter(svc) {
  const { zombies, player, interact, ctx, hud } = svc;
  const camp = svc.camp(), tower = camp.features.tower;
  const cfg = svc.settings.watchtower;
  const { floor, ladders, stairs, supports, buildPoint } = tower;
  // Route around the posts and stair opening independently of ground obstacles.
  const grid = createZombieColliderGrid(() => floor.posts);
  floor.route = createCampRoutes({ ...camp, radius: floor.edge }, {
    isBlocked: (x, z, r) => floor.outside(x, z, r) || grid.blocked(x, z, r),
    pathClear(ax, az, bx, bz, r) {
      if (!grid.segmentClear(ax, az, bx, bz, r)) return false;
      const n = Math.ceil(Math.hypot(bx - ax, bz - az) / 0.15);
      for (let i = 1; i <= n; i++) {
        if (floor.outside(ax + (bx - ax) * i / n, az + (bz - az) * i / n, r)) return false;
      }
      return true;
    },
  }, 0.375);
  const radar = createTowerRadar(ctx.hud, camp, player, zombies);
  const ascents = [...ladders, stairs];
  const initial = { integrity: 100, repaired: false, time: 0, next: 0, climbers: 0, breakers: 0, leg: -1, legHits: 0 };
  const st = { state: 'idle', ...initial };
  const active = () => svc.isActive(enc);
  const guest = () => !!ctx.multiplayer?.guest;
  const here = () => active() || (guest() && ctx.multiplayer.currentCamp === enc);
  const waves = () => active() && st.state === 'waves' && (!player.isDead || ctx.multiplayer?.active);
  const onDeck = p => Math.abs(p.y - floor.y) < 1.7;
  const inReach = (p, goal, range) => Math.abs(p.y - goal.y) < 1.7 && Math.hypot(p.x - goal.x, p.z - goal.z) <= range;
  const request = kind => ctx.multiplayer.requestCamp('watchtower', { kind, wave: zombies.waveNumber });
  const offs = [];
  let route, ascent, start, stairYaw, climbTime = 0;
  // Short, damped wood knocks share the game's volume and pause policy.
  function knock(hz, duration, volume) {
    const audio = ctx.weapons?.services?.audio, ac = audio?.ctx;
    if (!ac || !audio.master) return;
    const t = ac.currentTime;
    for (const ratio of [1, 2.71, 4.25]) {
      const osc = ac.createOscillator(), amp = ac.createGain();
      const end = t + duration / Math.sqrt(ratio);
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(hz * ratio, t);
      osc.frequency.exponentialRampToValueAtTime(hz * ratio * 0.57, end);
      amp.gain.setValueAtTime(volume / ratio, t);
      amp.gain.exponentialRampToValueAtTime(0.0001, end);
      osc.connect(amp).connect(audio.master);
      osc.start(t); osc.stop(end);
    }
  }
  const approach = ascents.map(access => ({
    id: access.kind, access, floor, reach: 0, aimAt: () => access.bottom,
    redirect: z => z.setHunt(nearest(targets, z.position), 1, 1, route),
    // Leave room for a runner to catch a slower climber without overtaking.
    occupied: waiter => zombies.list.some(z => z.isAlive && z.climb?.access === access &&
      z.position.y < access.bottom.y + (waiter.type === 'runner' && z.type !== 'runner' ? 6.4 : 2.2)),
  }));
  const targets = supports.map((p, i) => ({
    id: 'support', reach: 0, aimAt: () => p, index: i,
    takeDamage: () => damageSupport(i, cfg.hitCost),
  }));
  function damageSupport(i, cost) {
    const p = supports[i];
    if (!waves() || !st.integrity) return;
    const before = st.integrity;
    st.integrity = Math.max(0, st.integrity - cost);
    tower.setIntegrity(st.integrity / 100);
    zombies.shake(0.22, p);
    knock(108, 0.27, 0.25);
    svc.emit('towerHit', { support: i, integrity: st.integrity });
    if (before === 100) hud()?.toast?.('They’re hitting the supports');
    if (st.integrity <= 30 && before > 30) hud()?.toast?.('Tower close to collapse');
  }
  // The Feller chops one leg, then walks to the next. Anyone on the ground beside it comes first.
  const legs = supports.map((p, i) => ({
    reach: 0.4, aimAt: () => p,
    takeHit() {
      damageSupport(i, cfg.bossHitCost);
      if (++st.legHits < cfg.bossHitsPerLeg) return;
      st.legHits = 0;
      st.leg = (i + 1) % supports.length;
    },
  }));
  const boss = createBossWave(svc, {
    kind: 'feller', wave: () => cfg.waves.length, intro: 'rise', route: () => route,
    spot: () => openSpot(svc, { min: 10, max: Math.min(18, camp.radius - 2), clear: 6 }),
    summon: () => spawnInSector(Math.random() * Math.PI * 2, { type: 'runner', add: true, force: true }),
    siegeOf(b) {
      const p = b.player;
      if (!waves() || !st.integrity) return null;
      if (!p.isDead && Math.abs(p.position.y - b.position.y) < 1.7 && p.position.distanceTo(b.position) < 6) return null;
      if (st.leg < 0) st.leg = targets.indexOf(nearest(targets, b.position));
      return legs[st.leg];
    },
  });
  const nearest = (list, p) => list.reduce((a, b) =>
    a.aimAt().distanceToSquared(p) < b.aimAt().distanceToSquared(p) ? a : b);
  // Crawlers always go to a foot. Send every fifth upright attacker to
  // the frame as well, routing the others between the three ways up.
  function nextTarget(crawler) {
    if (crawler || st.next % 5 === 3) return targets[st.breakers % targets.length];
    return approach[st.climbers % approach.length];
  }
  function assign(z) {
    const crawler = z.type === 'crawler' || z.crawling;
    let target = nextTarget(crawler);
    if (!crawler) st.next++;
    if (target.access) {
      st.climbers++;
      if (target.access.kind === 'ladder' && !(z.template.hasClip('ladder') && z.template.hasClip('mantle'))) {
        target = approach.find(a => a.access === stairs);
      }
    } else {
      st.breakers++;
      target = nearest(targets, z.position);
    }
    z.setHunt(target, 1, 1, route);
  }
  function spawnInSector(angle, opts) {
    const n = st.breakers + st.climbers;
    const dest = nextTarget(opts.type === 'crawler').aimAt();
    const c = camp.position, bearing = Math.atan2(dest.x - c.x, dest.z - c.z);
    for (let k = 0; k < 24; k++) {
      const a = k < 16 ? bearing + 0.48 * Math.sin(angle + k * 2.4) : angle + k;
      const r = (opts.type === 'crawler' ? 10 : 13) + (k + n) % 5;
      const x = c.x + Math.sin(a) * r, z = c.z + Math.cos(a) * r;
      if (!openGround(zombies, x, z, 0.75) || zombies.list.some(b => b.isAlive && Math.hypot(b.position.x - x, b.position.z - z) < 1.3)) continue;
      return zombies.spawn(x, z, { ...opts, rise: true, aggro: true });
    }
    return null;
  }
  offs.push(zombies.on('spawn', ({ zombie }) => {
    if (waves() && !zombie.isBoss) assign(zombie);
  }));
  offs.push(zombies.on('cripple', ({ zombie }) => {
    if (waves() && zombie.huntTarget?.access) zombie.huntTarget.redirect(zombie);
  }));
  offs.push(zombies.on('wave', e => {
    if (!waves()) return;
    st.repaired = false;
    hud()?.callout?.(`Wave ${e.number} of ${e.total}`, 'Red marks the base attackers · Gold marks climbers', 2800);
    svc.emit('wave', e);
  }));
  offs.push(zombies.on('waveCleared', e => {
    if (!waves()) return;
    svc.emit('waveCleared', e);
    if (!e.last) {
      st.integrity = Math.min(100, st.integrity + cfg.repair);
      tower.setIntegrity(st.integrity / 100);
      hud()?.callout?.(`Wave ${e.number} cleared`, 'Supports reinforced · supplies restocked', 2500);
    }
  }));
  offs.push(zombies.on('wavesComplete', () => {
    if (!waves() || !st.integrity) return;
    radar?.hide();
    st.state = 'cleared';
    boss.finish(() => svc.cleared());
  }));

  const canRepair = () => here() && st.state === 'waves' && st.integrity > 0 && st.integrity < 100 && !st.repaired;
  offs.push(interact.add({
    id: 'repairTower', position: tower.repairPoint, range: 1.65, hold: cfg.repairTime, priority: 1,
    visible: () => canRepair() && onDeck(player.position),
    label: () => 'Repair tower · once per wave',
    onUse() {
      if (guest()) return request('repair');
      repair();
    },
  }));
  function repair() {
    if (!canRepair()) return;
    const gain = Math.min(cfg.fieldRepair, 100 - st.integrity);
    st.repaired = true;
    st.integrity += gain;
    tower.setIntegrity(st.integrity / 100);
    knock(225, 0.28, 0.2);
    hud()?.toast?.(`Tower repaired · +${gain}%`);
  }
  function build() {
    if (st.state !== 'build') return;
    tower.build(1);
    st.state = 'ready';
    svc.setObjective('Climb the watchtower', 'Use the stairs or press E at a ladder');
    hud()?.toast?.('Watchtower built');
  }
  offs.push(interact.add({
    id: 'buildTower', position: buildPoint, range: 2.3, hold: cfg.buildTime,
    visible: () => here() && st.state === 'build',
    label: () => 'Build watchtower',
    onHoldStart() { st.knocks = -1; },
    onProgress(f) {
      tower.build(f);
      if (Math.floor(f * 10) !== st.knocks) {
        st.knocks = Math.floor(f * 10);
        knock(st.knocks % 2 ? 190 : 240, 0.16, 0.12);
      }
    },
    onHoldCancel: () => { if (st.state === 'build') tower.build(0); },
    onUse() { if (guest()) request('build'); else build(); },
  }));
  const canClimb = () => here() && !ascent && !player.isDead && !onDeck(player.position) &&
    (st.state === 'ready' || st.state === 'waves');
  for (const access of ascents) offs.push(interact.add({
    id: 'climbTower', position: access.bottom, range: access === stairs ? 1.4 : 2.55, priority: 2,
    visible: canClimb,
    label: () => access === stairs ? 'Take stairs' : 'Climb ladder',
    onUse() { beginClimb(access); },
  }));
  function beginClimb(access) {
    if (!canClimb()) return;
    ascent = access;
    // In a squad several people can ascend independently, before or during waves.
    if (!ctx.multiplayer?.active) st.state = 'climbing';
    climbTime = 0;
    st.rung = -1;
    start = player.position.clone();
    player.setSurface(null, true);
    stairYaw = Math.PI;
    if (access === stairs) player.setLook(stairYaw, 0.25);
    else player.setLook(access.side > 0 ? 0 : Math.PI, 0.55);
    ctx.weapons?.setHolstered(true);
  }
  function cancelClimb() {
    if (!ascent) return;
    ascent = null;
    player.setSurface(null);
    ctx.weapons?.setHolstered(false);
  }
  function travel(dt) {
    if (canClimb() && player.enabled && player.velocity.z > 0.4 &&
        inReach(player.position, stairs.bottom, 1.05)) beginClimb(stairs);
    if (ascent) climb(dt);
  }

  const ahead = new THREE.Vector3();
  function climb(dt) {
    climbTime += dt;
    const onSteps = ascent === stairs;
    const f = Math.min(1, climbTime / (onSteps ? cfg.stairTime : cfg.climbTime));
    const p = player.position;
    const grip = smooth(climbTime / 0.45);
    if (onSteps) {
      const t = Math.max(0, (climbTime - 0.45) / (cfg.stairTime - 0.45));
      stairs.sample(t, p).lerp(start, 1 - grip);
      // Follow the switchbacks while preserving the player's mouse input.
      if (grip === 1 && t < 0.99) {
        stairs.sample(t + 0.022, ahead);
        const yaw = Math.atan2(p.x - ahead.x, p.z - ahead.z);
        const delta = yaw - stairYaw;
        player.setLook(player.yaw + Math.atan2(Math.sin(delta), Math.cos(delta)));
        stairYaw = yaw;
      }
    } else {
      const up = THREE.MathUtils.clamp((climbTime - 0.45) / (cfg.climbTime - 1.1), 0, 1);
      const phase = up * Math.round(tower.height / (tower.rungSpacing * 2));
      const frame = (phase % 1) * (ladderCycle.length - 1);
      const lo = ladderCycle[Math.floor(frame)], hi = ladderCycle[Math.ceil(frame)];
      const offset = axis => THREE.MathUtils.lerp(lo[axis], hi[axis], frame % 1);
      p.lerpVectors(start, ascent.bottom, grip);
      p.x -= ascent.side * offset(0) * 0.6;
      p.y += tower.height * up + offset(1);
      p.z -= ascent.side * offset(2);
      p.z += (ascent.top.z - ascent.bottom.z) * smooth((climbTime - cfg.climbTime + 0.65) / 0.65);
    }
    const progress = THREE.MathUtils.clamp((p.y - camp.position.y) / tower.height, 0, 1);
    const rung = Math.floor(progress * (onSteps ? 48 : 35));
    if (st.rung !== rung) { st.rung = rung; knock(rung % 2 ? 280 : 325, 0.09, 0.08); }
    hud()?.setObjective?.('Climbing', `Level ${Math.min(tower.stories, Math.floor(progress * tower.stories) + 1)} of ${tower.stories}`);
    if (f < 1) return;
    p.copy(ascent.top);
    player.setSurface(floor);
    player.setLook(onSteps ? 2.35 : ascent.side > 0 ? 0 : Math.PI, -0.35);
    ctx.weapons?.setHolstered(false);
    ascent = null;
    if (guest()) { if (st.state === 'ready') request('arrived'); }
    else startWaves();
  }

  function startWaves() {
    if (!['ready', 'climbing'].includes(st.state)) return;
    st.state = 'waves';
    route = createCampRoutes(camp, zombies);
    for (const z of zombies.list) if (z.isAlive && !z.isBoss) assign(z);
    zombies.startWaves({ ...cfg, maxWaves: cfg.waves.length, spawnInSector, sectors: 5, quiet: true,
      startWave: st.startWave, boss: boss.options(st.bossNow) });
  }

  function collapse(dt) {
    if (st.state !== 'collapse') {
      radar?.hide();
      st.state = 'collapse';
      st.time = 0;
      // Losing the tower to the boss also restarts at the boss.
      boss.st.retry = zombies.waveNumber === cfg.waves.length;
      st.lostWave = boss.st.retry ? cfg.waves.length : 1;
      zombies.resetAll();
      knock(80, 1.1, 0.4);
      cancelClimb();
      if (!ctx.multiplayer?.active || onDeck(player.position)) player.setSurface(null, true);
      hud()?.callout?.('Tower collapsing', 'The supports gave way', 2600);
      svc.setObjective('Watchtower lost');
    }
    st.time += dt;
    const f = Math.min(1, st.time / Math.sqrt(2 * tower.height / 9.81));
    tower.collapse(f);
    if (!ctx.multiplayer?.active || player.position.y > camp.position.y + 0.2) player.position.y = floor.y - tower.height * f * f;
    if (f >= 1) {
      player.setSurface(null);
      if (ctx.multiplayer?.active) {
        zombies.stop();
        enc.start({ startWave: st.lostWave });
        tower.setIntegrity(1);
      } else player.takeDamage(player.maxHealth);
    }
  }
  const pins = [];
  const workPin = { key: 'tower', pos: new THREE.Vector3(), color: '#ffc26f', hideWithin: 1.5 };
  const repairPin = { key: 'repair', pos: tower.repairPoint.clone(), label: 'Repair', color: '#88e7c2', keepName: true };
  repairPin.pos.y += 1.1;
  const threats = new WeakMap();
  function track(z, last) {
    let pin = threats.get(z);
    if (!pin) {
      pin = { key: 'enemy-' + z.id, pos: new THREE.Vector3(), threat: true };
      threats.set(z, pin);
    }
    // Track the moving body, even when obscured by the deck or in a crawl pose.
    const spine = z.bones?.Spine2 ?? z.bones?.Hips;
    if (spine) spine.getWorldPosition(pin.pos);
    else pin.pos.copy(z.position);
    pin.distance = player.position.distanceTo(pin.pos);
    pin.keepName = last;
    pin.label = last ? (z.crawling ? 'Last crawler' : 'Last zombie') : '';
    pin.color = z.climb ? '#ffce73' : '#ff725b';
    pins.push(pin);
  }
  function markers() {
    pins.length = 0;
    if (st.state === 'build' || st.state === 'ready') {
      const build = st.state === 'build';
      const access = nearest(approach, player.position).access;
      const point = build ? buildPoint : access.bottom;
      workPin.label = build ? 'Timber' : access === stairs ? 'Stairs' : 'Ladder';
      workPin.pos.copy(point).y += 1.4;
      pins.push(workPin);
    } else if (st.state === 'waves') {
      const threat = boss.marker();
      if (threat) pins.push(threat);
      const last = zombies.wavePhase === 'active' && !zombies.waveRemaining && zombies.aliveCount === 1;
      for (const z of zombies.list) {
        if (z.isAlive && !z.isBoss && (last || z.climb || z.huntTarget?.id === 'support')) track(z, last);
      }
      if (canRepair() && st.integrity <= 70 && player.position.distanceTo(tower.repairPoint) > 1.65) pins.push(repairPin);
    }
    return pins;
  }
  function stop() {
    radar?.hide();
    if (st.state === 'idle') return;
    cancelClimb();
    boss.reset();
    if (st.state === 'waves') zombies.stop();
    player.setSurface(null);
    tower.build(0);
    tower.setIntegrity(1);
    st.state = 'idle';
  }
  const enc = {
    id: 'watchtower', tagline: 'Build the lookout · Hold the high ground', st, markers,
    get climbing() { return !!ascent; },
    get takingStairs() { return !!ascent && ascent === stairs; },
    snapshot() { return { state: st.state, integrity: st.integrity, repaired: st.repaired }; },
    remoteAction(id, { kind, wave }, remote) {
      if (!active()) return;
      const p = remote.position;
      if (kind === 'build' && inReach(p, buildPoint, 2.6)) build();
      if (kind === 'arrived' && ascents.some(a => inReach(p, a.top, 2))) startWaves();
      if (kind === 'repair' && wave === zombies.waveNumber && inReach(p, tower.repairPoint, 2)) repair();
    },
    receive(data) {
      if (!data) { stop(); return; }
      if (!['build','ready','waves','collapse','cleared'].includes(data.state) || !Number.isFinite(data.integrity)) return;
      if (st.state !== data.state) {
        const built = data.state === 'ready' || data.state === 'waves';
        if (!built) {
          cancelClimb();
          player.setSurface(null);
          radar?.hide();
          if (onDeck(player.position)) player.teleport(buildPoint.x, buildPoint.z);
        }
        tower.build(built ? 1 : 0);
      }
      if (st.integrity !== data.integrity) tower.setIntegrity(data.integrity / 100);
      st.state = data.state; st.integrity = data.integrity; st.repaired = !!data.repaired;
    },
    guestUpdate(dt) {
      if (player.isDead) return;
      travel(dt);
      if (st.state === 'waves') radar?.update(dt, st.integrity);
      if (player.position.distanceTo(camp.position) < 40) hud()?.setWaypoints?.(markers());
    },
    tick: dt => boss.tick(dt),
    start({ startWave = 1, bossNow = false } = {}) {
      tower.build(0);
      Object.assign(st, initial, { state: 'build', startWave, bossNow });
      for (const z of [...zombies.list]) if (z.position.distanceTo(camp.position) > camp.radius) zombies.despawn(z);
      svc.setObjective('Build the watchtower', 'Hold E at the timber stacks');
    },
    update(dt) {
      if (player.isDead && !ctx.multiplayer?.active) return;
      if (!player.isDead) travel(dt);
      if (!st.integrity) { collapse(dt); return; }
      if (!waves()) return;
      radar?.update(dt, st.integrity);
      const n = zombies.waveNumber, total = cfg.waves.length;
      const line = zombies.wavePhase === 'active'
        ? `Wave ${n} of ${total} · ${zombies.waveRemaining + zombies.aliveCount} remaining`
        : `Wave ${n + 1} of ${total} in ${Math.ceil(zombies.waveTimer)} s`;
      const fight = boss.objective();
      svc.setObjective(`Tower integrity · ${st.integrity}%`, fight ? `${fight[0]} · ${fight[1]}` : line);
    },
    skipWave: () => waves() && zombies.skipWave(),
    onCleared() {
      radar?.hide();
      if (ascent) {
        cancelClimb();
        player.teleport(stairs.bottom.x, stairs.bottom.z);
      }
      st.state = 'cleared';
    },
    onDeath() {
      if (st.state !== 'collapse') boss.onDeath();
      radar?.hide();
      cancelClimb();
    },
    onRespawn() {
      const startWave = boss.retryWave();
      stop();
      enc.start({ startWave });
      if (startWave > 1) hud()?.toast?.('Final wave restarts once the tower is up');
    },
    restartAtBoss() {
      stop();
      enc.start({ startWave: cfg.waves.length, bossNow: true });
      build();
      player.position.copy(stairs.top);
      player.setSurface(floor);
      startWaves();
      return true;
    },
    stop,
    dispose() { stop(); boss.dispose(); radar?.dispose(); for (const off of offs) off(); },
  };
  return enc;
}

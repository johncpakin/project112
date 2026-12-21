import { Vector3 } from 'three';
import { createRemoteBody } from '../player/remoteBody.js';
import { createWaypoint } from '../ui/waypoint.js';
import { captureEnemy, createHorde, validNumber } from './horde.js';

const POSE_MS = 1000 / 30;
const round = n => Math.round(n * 1000) / 1000;

export function createMultiplayer(ctx) {
  const { player, game, hud_api: hud, zombies, session } = ctx;
  const remotes = new Map();
  const horde = createHorde(ctx);
  const currentCamp = () => game.phase === 'camp'
    ? (guest ? game.encounters.get(campaign?.destinations[0]) : game.encounter) : null;
  const validPoint = p => p && [p.x, p.y, p.z].every(validNumber);
  const validWeapon = id => typeof id === 'string' && /^[a-z0-9_-]{1,48}$/i.test(id);
  const generator = ctx.world.campById('generator')?.features.generator;
  let active = false, guest = false, campaign = null;
  let nextPose = 0, nextWorld = 0, supplies = 0, lastWorld = 0;
  const resupply = () => { if (active && !guest) supplies++; };
  game.on('waveCleared', resupply);
  game.on('campReached', resupply);
  zombies.on('bossSpawn', resupply);

  // Keep distinct positions on the trail, including when a slot is vacant.
  function spawnGuest(host = remotes.get(1)?.pose ?? player.spawnPoint) {
    const side = [0, 0, 0.9, -1, 0][session.state.id];
    const forward = session.state.id === 4 ? 5 : 3;
    const c = Math.cos(host.yaw), s = Math.sin(host.yaw);
    player.teleport(host.x + c * side - s * forward, host.z - s * side - c * forward, host.yaw);
    player.setLook(Math.atan2(player.position.x - host.x, player.position.z - host.z));
  }

  player.on('respawn', () => {
    if (!active) return;
    // Rejoin a living teammate on clear ground. Don't teleport into a tent,
    // onto a ladder, or into another player. All-down uses the checkpoint.
    const allies = [...remotes.values()].filter(r => !r.isDead && !r.pose.climbing);
    const ally = allies.find(r => Math.abs(r.position.y - ctx.world.getHeightAt(r.position.x, r.position.z)) < 1.5);
    const anchor = ally?.pose ?? (guest ? campaign?.checkpoint : player.respawnPoint);
    if (!anchor) return;
    for (let i = 0; i < 16; i++) {
      const a = anchor.yaw + session.state.id * 1.57 + i * 2.4;
      const x = anchor.x + Math.sin(a) * 2, z = anchor.z + Math.cos(a) * 2;
      if (zombies.isBlocked(x, z, 0.65) || allies.some(r => Math.hypot(x - r.position.x, z - r.position.z) < 1)) continue;
      player.teleport(x, z, anchor.yaw);
      return;
    }
    player.teleport(anchor.x, anchor.z, anchor.yaw);
  });

  function begin() {
    active = true;
    guest = session.state.id !== 1;
    nextPose = nextWorld = supplies = 0;
    lastWorld = performance.now();
    // Local testing has unlimited retries. Solo restores its lives on restart.
    hud.setLives(3, Infinity);
    if (guest) {
      zombies.resetAll();
      spawnGuest();
    }
    update(0);
  }

  function removeRemote(id) {
    const remote = remotes.get(id);
    remote.body.dispose();
    remote.tag.dispose();
    remotes.delete(id);
  }

  function end() {
    if (guest) {
      // The guest HUD was displaying the host's objective. Restore the local
      // one even if the next solo restart begins with the same trail.
      currentCamp()?.receive?.(null);
      campaign = null;
      hud.setObjective(game.objective.text, game.objective.sub);
    }
    active = guest = false;
    hud.setSquad([]);
    for (const id of remotes.keys()) removeRemote(id);
    horde.clear();
    hud.setWaypoints([]);
  }

  session.subscribe(state => {
    if (!active || state.phase !== 'playing') return;
    for (const [id, remote] of remotes) {
      if (!state.players.some(p => p.id === id)) {
        hud.toast(remote.name + ' left the expedition');
        removeRemote(id);
      }
    }
  });

  function receivePose(id, pose) {
    if (![pose.x, pose.y, pose.z, pose.yaw, pose.pitch, pose.hp, pose.speed, pose.forward,
          pose.strafe, pose.ads, pose.reloadProgress].every(validNumber) || !validWeapon(pose.weapon)) return;
    const bound = ctx.world.size / 2 + 1;
    if (Math.max(Math.abs(pose.x), Math.abs(pose.z)) > bound || Math.abs(pose.y) > 500) return;
    let remote = remotes.get(id);
    if (!remote) {
      const member = session.state.players.find(p => p.id === id);
      if (!member) return;
      const body = createRemoteBody(ctx);
      body.root.name = member.name;
      body.root.position.copy(pose);
      body.root.rotation.y = pose.yaw;
      ctx.scene.add(body.root);
      const tag = createWaypoint(ctx.hud, ctx.camera, {
        inset: { left: 76, right: 76, top: 78, bottom: 105 },
      });
      remote = {
        name: member.name, body, tag, samples: [], anchor: new Vector3(), position: new Vector3(), radius: player.radius,
        takeDamage(amount, from) { session.send('damage', { id, amount, x: from.x, z: from.z }); },
      };
      remotes.set(id, remote);
    }
    const now = performance.now();
    const samples = remote.samples;
    if (remote.position.distanceToSquared(pose) > 16 || now - samples.at(-1)?.at > 250) samples.length = 0;
    samples.push({ at: now, pose });
    if (samples.length > 6) samples.shift();
    remote.pose = pose;
    remote.position.copy(pose);
    remote.isDead = pose.hp <= 0;
    remote.isSliding = !!pose.slide;
    remote.isCrouching = !!pose.crouch;
    remote.isSprinting = !!pose.sprint;
  }

  function nearestPlayer(position) {
    let nearest = player, best = player.isDead ? Infinity : player.position.distanceToSquared(position);
    for (const remote of remotes.values()) {
      if (remote.isDead) continue;
      const d = remote.position.distanceToSquared(position);
      if (d < best) { best = d; nearest = remote; }
    }
    return nearest;
  }

  function sendWorld() {
    const encounter = currentCamp();
    session.send('world', {
      exit: game.gate?.snapshot(),
      enemies: zombies.list.map(captureEnemy), visits: game.visitedStops, leader: game.expedition?.leader, returns: game.returns,
      phase: game.phase, objective: game.objective, cleared: game.cleared, destinations: game.destinations,
      wave: zombies.waveNumber, wavePhase: zombies.wavePhase, remaining: zombies.waveRemaining,
      power: generator?.running, detail: encounter?.snapshot?.(), supplies,
      checkpoint: player.respawnPoint, timer: round(zombies.waveTimer),
    });
  }

  function receiveWorld({ exit, enemies, visits, leader, returns, phase, objective, cleared, destinations, wave, wavePhase, remaining, power, detail, supplies, checkpoint, timer }) {
    if (typeof phase !== 'string' || typeof objective?.text !== 'string' || typeof objective.sub !== 'string' ||
        !Array.isArray(cleared) || !Array.isArray(destinations) || destinations.length > 7 ||
        !Number.isInteger(wave) || typeof wavePhase !== 'string' || !Number.isInteger(remaining)) return;
    lastWorld = performance.now();
    horde.receive(enemies);
    if (campaign?.supplies !== supplies) ctx.ammoBoxes.restock();
    if (typeof power === 'boolean') generator?.setRunning(power);
    const previous = currentCamp();
    const regroup = returns > (campaign?.returns ?? 0);
    if (Array.isArray(visits)) game.expedition?.sync(visits);
    if (typeof leader === 'string') game.expedition?.announce(leader);
    const safe = checkpoint && [checkpoint.x, checkpoint.z, checkpoint.yaw].every(validNumber) ? checkpoint : null;
    campaign = { phase, objective, cleared, destinations, returns, wave, wavePhase, remaining, supplies, checkpoint: safe, timer };
    const encounter = currentCamp();
    if (previous && previous !== encounter) {
      if (previous.id === 'watchtower' && phase === 'cleared') previous.onCleared();
      else previous.receive?.(null);
    }
    game.gate?.receive(exit);
    // A snapshot may skip the short interval between unlocking and returning.
    for (const id of cleared) ctx.inventory?.recoverKey(id);
    if (phase === 'cleared' && previous) {
      ctx.weapons.addAmmo(previous.id === 'survivor' ? game.settings.camp.ammoOnClear : game.settings.campaign.ammoOnClear);
      hud.callout('Camp secured', game.campaign.camp(previous.id)?.name, 3500);
    }
    if (regroup) {
      game.encounters.get('watchtower')?.receive(null);
      game.gate?.flash();
      spawnGuest(player.spawnPoint);
    }
    // Trail distance and the next post depend on this player's position.
    if (phase === 'trail') return;
    hud.setObjective(objective.text, objective.sub);
    if (encounter && detail) encounter.receive?.(detail);
    if (!exit) hud.setWaypoints((phase === 'choose' ? [] : destinations).map(id => game.campaign.camp(id)).filter(Boolean).map(c => ({
      key: c.id, label: c.name, pos: { x: c.position.x, y: c.position.y + 2, z: c.position.z },
      hideWithin: c.radius, color: game.settings.waypoint.color,
    })));
  }

  // Local testing trusts the guest's hit detection. Only the host modifies HP.
  function reportHit(z, amount, { direction, part, limb, weapon }) {
    session.send('hit', { id: horde.idOf(z), amount, part, limb, direction, weapon: weapon === 'mg' ? weapon : undefined });
    return amount;
  }

  function applyHit(id, hit) {
    const remote = remotes.get(id);
    if (!remote || remote.isDead) return;
    if (validNumber(hit.noise)) return zombies.alert(remote.position, Math.min(150, Math.max(0, hit.noise)));
    if (!['head', 'body', 'limb'].includes(hit.part) || !validNumber(hit.amount) || hit.amount <= 0) return;
    const target = zombies.list.find(z => z.spawnId === hit.id && z.isAlive);
    if (!target) return;
    const d = hit.direction;
    const direction = d && [d.x, d.y, d.z].every(validNumber) ? new Vector3().copy(d).normalize() : undefined;
    target.takeDamage(Math.min(1000, hit.amount), { part: hit.part, limb: hit.limb, direction, source: 'player', weapon: hit.weapon === 'mg' ? 'mg' : undefined });
  }

  // Each guest handles its own input/hold. The host checks camp, range,
  // and state before changing shared equipment or starting a wave.
  function requestCamp(camp, action) {
    if (!guest || (camp !== 'trail' && camp !== 'exit' && currentCamp()?.id !== camp) || player.isDead) return;
    sendPose(); // include the end of script-driven travel before the request
    session.send('camp', { camp, action });
  }

  function broadcastShot({ weapon, mounted = false, origin, direction, end, lamps }) {
    if (active) session.send('shot', { weapon, mounted, origin, direction, end, lamps });
  }
  ctx.weapons.on('fire', broadcastShot);

  session.onMessage((type, data, id) => {
    if (!active) return;
    const remote = remotes.get(id);
    if (type === 'pose') receivePose(id, data);
    else if (type === 'camp' && !guest && remote && data.camp === 'trail') {
      game.expedition?.radio(data.action?.stop, remote);
    } else if (type === 'camp' && !guest && remote && data.camp === 'exit') {
      if (game.phase === 'cleared') game.gate?.act(data.action, remote);
      nextWorld = 0;
    } else if (type === 'camp' && !guest && remote && !remote.isDead && currentCamp()?.id === data.camp &&
             data.action && typeof data.action === 'object') {
      currentCamp()?.remoteAction?.(id, data.action, remote);
      nextWorld = 0;
    } else if (type === 'shot' && remote && validWeapon(data.weapon)) {
      // Shots are reliable events, unlike the droppable pose snapshots.
      if (Array.isArray(data.lamps)) for (const key of data.lamps) ctx.world.lamps.get(key)?.setLit(false);
      const point = p => validPoint(p) ? new Vector3().copy(p) : undefined;
      remote.body.fire({ weapon: data.weapon, mounted: !!data.mounted,
        origin: point(data.origin), direction: point(data.direction), end: point(data.end) });
    } else if (type === 'world' && guest && id === 1) receiveWorld(data);
    else if (type === 'hit' && !guest) applyHit(id, data);
    else if (type === 'damage' && guest && id === 1 && data.id === session.state.id &&
        [data.amount, data.x, data.z].every(validNumber)) player.takeDamage(data.amount, data);
  });

  function sendPose() {
    const p = player.position, v = player.velocity, item = ctx.weapons.current;
    const s = Math.sin(player.yaw), c = Math.cos(player.yaw);
    const camp = currentCamp();
    session.send('pose', {
      returns: guest ? campaign?.returns ?? 0 : game.returns,
      x: round(p.x), y: round(p.y), z: round(p.z), yaw: round(player.yaw % (2 * Math.PI)),
      pitch: round(player.pitch), speed: round(Math.hypot(v.x, v.z)), hp: Math.ceil(player.health),
      forward: round(-v.x * s - v.z * c), strafe: round(v.x * c - v.z * s),
      sprint: player.isSprinting, slide: player.isSliding, crouch: player.isCrouching, grounded: player.isGrounded,
      weapon: item.id, ads: round(item.ads), reloading: item.reloading, reloadProgress: round(item.reloadProgress ?? 0),
      mounted: !!camp?.mg?.mounted, climbing: !!camp?.climbing, stairs: !!camp?.takingStairs,
    });
  }

  function update(dt) {
    if (!active) return;
    const now = performance.now();
    if (now >= nextPose) {
      sendPose();
      hud.setSquad(Array.from(remotes.values(), r => ({
        name: r.name, isDead: r.isDead, healthFrac: r.pose.hp / player.maxHealth,
        distanceM: player.position.distanceTo(r.position),
      })));
      // Preserve the fractional frame remainder, but never burst after a stall.
      nextPose = nextPose + POSE_MS > now ? nextPose + POSE_MS : now + POSE_MS;
    }
    if (!guest && now >= nextWorld) {
      sendWorld();
      nextWorld = now + 80;
    }
    if (guest && now - lastWorld > 3000) {
      hud.toast('Waiting for host · keep the host window visible');
      lastWorld = now;
    }
    // Draw between two timestamped samples so a 30 Hz sender moves
    // smoothly even on a high refresh rate display. AI uses the latest pose.
    const at = now - 55;
    for (const remote of remotes.values()) {
      const { samples, body, tag, anchor, name, isDead } = remote;
      while (samples.length > 1 && samples[1].at <= at) samples.shift();
      const [a, b = a] = samples;
      const k = Math.max(0, Math.min(1, (at - a.at) / Math.max(1, b.at - a.at)));
      const pose = b.pose, yaw = pose.yaw - a.pose.yaw;
      body.root.position.lerpVectors(a.pose, pose, k);
      body.root.rotation.y = a.pose.yaw + Math.atan2(Math.sin(yaw), Math.cos(yaw)) * k;
      body.update(dt, pose.stairs
        ? { ...pose, dead: isDead, forward: 3, speed: 3, strafe: 0 }
        : { ...pose, dead: isDead });
      anchor.copy(body.root.position);
      anchor.y += isDead ? 0.65 : pose.crouch ? 1.5 : 2;
      tag.set(anchor, { label: isDead ? name + ' · Down' : name, color: isDead ? '#ff8167' : '#84e7d0' });
      tag.update(dt);
    }
  }

  return {
    begin, end, update, remotes, nearestPlayer, reportHit, requestCamp, broadcastShot,
    get currentCamp() { return currentCamp(); },
    get livingCount() {
      let count = player.isDead ? 0 : 1;
      for (const remote of remotes.values()) if (!remote.isDead) count++;
      return count;
    },
    updateReplicas: horde.update,
    reportNoise: noise => session.send('hit', { noise }),
    get active() { return active; }, get guest() { return guest; }, get campaign() { return campaign; },
  };
}

import { Vector3 } from 'three';

const duration = 1.65;
const range = 3.6;

// The host alone commits a return. Opening the doors and travelling are
// separate actions, even when two players arrive together.
export function createReturnGate(ctx, interact, regroup) {
  const { player, world, hud_api: hud } = ctx;
  const exits = world.landmarks?.exits;
  if (!exits?.size) return null;
  let id = null, gate = null, progress = 0, opening = false;
  const guest = () => ctx.multiplayer?.guest;
  const local = new Vector3();
  const pin = { key: 'return', label: 'Return bunker', color: '#9bf9cf', pos: new Vector3(), keepName: true, hideWithin: 2.8 };
  const onTower = () => id === 'watchtower' && player.position.y > world.campById(id).features.tower.floor.y - 2;
  const near = p => gate && Math.abs(p.y - gate.position.y) < 2.3 &&
    Math.hypot(p.x - gate.position.x, p.z - gate.position.z) <= range + 0.15 &&
    local.subVectors(p, gate.aim).dot(gate.normal) > 0;

  function reset() {
    if (gate) hud.setWaypoints([]);
    gate?.set(false, 0);
    gate = id = null;
    opening = false;
    progress = 0;
  }

  function unlock(campId) {
    reset();
    gate = exits.get(campId);
    if (!gate) return false;
    id = campId;
    ctx.inventory?.recoverKey(campId);
    gate.set(true, 0);
    pin.pos.copy(gate.aim);
    return true;
  }

  function startOpening() {
    opening = true;
    const audio = ctx.weapons?.services?.audio;
    const ac = audio?.ctx;
    const volume = Math.max(0, 1 - player.position.distanceTo(gate.aim) / 28);
    if (!ac || !audio.master || !volume) return;
    // Hydraulic motor, then a short resonant clunk when the leaves seat.
    for (const [offset, length, from, to] of [[0, duration, 78, 45], [duration, 0.25, 160, 36]]) {
      const t = ac.currentTime + offset;
      const motor = ac.createOscillator(), gain = ac.createGain();
      motor.type = 'triangle';
      motor.frequency.setValueAtTime(from, t);
      motor.frequency.exponentialRampToValueAtTime(to, t + length);
      gain.gain.setValueAtTime(0, t);
      gain.gain.linearRampToValueAtTime(0.22 * volume, t + 0.04);
      gain.gain.linearRampToValueAtTime(0, t + length);
      motor.connect(gain).connect(audio.master);
      motor.start(t); motor.stop(t + length);
    }
  }

  function act(action, actor) {
    if (guest() || actor.isDead || !gate || id !== action?.id || !near(actor.position)) return;
    if (action.kind === 'open' && !opening) {
      startOpening();
      return;
    }
    if (action.kind !== 'return' || progress < 1) return;
    reset();
    flash();
    regroup();
  }

  function flash() {
    ctx.canvas?.animate?.([{ filter: 'brightness(5) saturate(0)' }, { filter: 'none' }],
      { duration: 490, easing: 'ease-out' });
  }

  function use() {
    if (!gate || player.isDead || !near(player.position) || (opening && progress < 1)) return;
    const action = { id, kind: opening ? 'return' : 'open' };
    if (guest()) ctx.multiplayer.requestCamp('exit', action);
    else act(action, player);
  }

  const off = interact.add({
    id: 'bunker', priority: 5, range, position: () => gate?.position,
    visible: () => !!near(player.position),
    label: () => !opening ? 'Open bunker' : progress < 1 ? 'Opening…' :
      ctx.multiplayer?.active ? 'Return squad · or click the light' : 'Return to clearing · or click the light',
    enabled: () => !opening || progress >= 1,
    onUse: use,
  });
  const descend = interact.add({
    id: 'descend', priority: 5, range: 1, position: player.position,
    visible: onTower, label: () => 'Descend to the bunker trail',
    onUse() {
      const base = world.campById(id).features.tower.stairs.bottom;
      player.setSurface(null);
      player.teleport(base.x, base.z, Math.atan2(base.x - pin.pos.x, base.z - pin.pos.z));
    },
  });

  // Pointer lock aims through screen centre. Capture only clicks that
  // actually hit the doorway, before the ordinary gameplay mouse handler.
  function mouse(e) {
    if (e.button !== 0 || !player.enabled || player.isDead || !near(player.position) ||
        ctx.trailMap?.open || ctx.inventory?.open) return;
    const ray = player.getAimRay();
    const dot = ray.direction.dot(gate.normal);
    if (dot >= -0.05) return;
    const distance = local.subVectors(gate.aim, ray.origin).dot(gate.normal) / dot;
    if (distance < 0) return;
    ray.at(distance, local).sub(gate.aim);
    if (Math.abs(local.y) > 1.96 || Math.hypot(local.x, local.z) > 2.05) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    use();
  }
  if (typeof document !== 'undefined') document.addEventListener?.('mousedown', mouse, true);

  function update(dt) {
    if (!gate) return;
    if (opening && progress < 1) {
      progress = Math.min(guest() ? 0.99 : 1, progress + dt / duration);
      gate.set(true, progress);
    }
    hud.setWaypoints(player.isDead || onTower() || near(player.position) ? [] : [pin]);
  }

  function receive(data) {
    if (!data || !exits.has(data.id)) { reset(); return; }
    if (id !== data.id) unlock(data.id);
    if (data.opening && Number.isFinite(data.progress)) {
      if (!opening) startOpening();
      // Never let a late snapshot wind the animation back. Wait for
      // confirmation of fully open before allowing a guest return.
      progress = Math.max(progress, Math.min(1, data.progress));
      gate.set(true, progress);
    }
  }

  return {
    unlock, update, receive, act, reset, flash,
    get id() { return id; },
    get progress() { return progress; },
    snapshot: () => gate && { id, opening, progress },
    dispose() {
      off(); descend(); reset();
      if (typeof document !== 'undefined') document.removeEventListener?.('mousedown', mouse, true);
    },
  };
}

(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  for (let i = 0; i < 60 && !window.game?.game; i++) await sleep(500);
  const g = window.game, Z = g.zombies, G = g.game, P = g.player;
  document.getElementById('overlay').classList.add('hidden');
  Z.settings.pauseWhenUnlocked = false; G.settings.pauseWhenUnlocked = false;
  const c = G.camp.position;
  const W = window.__scn ?? {};
  G.debug.teleportNearCamp(); await sleep(300);
  if (W.here) P.teleport(P.position.x, P.position.z, P.yaw + (W.yawAdd ?? 0), W.pitch ?? 0.08);
  else P.teleport(c.x + (W.px ?? 0), c.z + (W.pz ?? 3), W.yaw ?? 0, W.pitch ?? 0.08);
  await sleep(300);
  const yaw = P.yaw, fx = -Math.sin(yaw), fz = -Math.cos(yaw), rx = Math.cos(yaw), rz = -Math.sin(yaw);
  const d = W.dist ?? 8;
  const b = Z.debug.spawnBoss({ x: P.position.x + fx * d, z: P.position.z + fz * d });
  b.root.rotation.y = Math.atan2(P.position.x - b.position.x, P.position.z - b.position.z);
  let sh = null;
  if (W.shambler !== false) {
    sh = Z.spawn(b.position.x + rx * 2.0, b.position.z + rz * 2.0, { type: 'shambler', character: 'deadman', aggro: true, force: true, scale: 1 });
  }
  if (W.setup) await eval(W.setup);
  await sleep(W.wait ?? 600);
  if (!W.live) { Z.settings.pauseWhenUnlocked = true; G.settings.pauseWhenUnlocked = true; }
  return { model: Z.bossInfo().model, state: b.state, hp: Math.round(b.health), phase: b.phase, bar: G.debug.bossBar?.state, obj: G.objective };
})()

(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  for (let i = 0; i < 60 && !window.game?.game; i++) await sleep(500);
  const g = window.game, Z = g.zombies, G = g.game, P = g.player;
  document.getElementById('overlay').classList.add('hidden');
  Z.settings.pauseWhenUnlocked = false; G.settings.pauseWhenUnlocked = false;
  G.debug.jumpToBoss();
  for (let i = 0; i < 60 && !Z.boss; i++) await sleep(100);
  const b = Z.boss;
  const yaw = P.yaw, fx = -Math.sin(yaw), fz = -Math.cos(yaw);
  const x = P.position.x + fx * 7, z = P.position.z + fz * 7;
  b.position.set(x, g.world.getHeightAt(x, z), z);
  b.root.rotation.y = Math.atan2(P.position.x - x, P.position.z - z);
  P.teleport(P.position.x, P.position.z, yaw, 0.0);
  await sleep(700);
  for (const zb of Z.list) if (zb.isAlive && !zb.isBoss) Z.despawn(zb);
  b.health = 30; b.takeDamage(34, { part: 'head', direction: { x: fx, y: 0, z: fz } });
  await sleep(+(window.__after ?? 3600));
  Z.settings.pauseWhenUnlocked = true; G.settings.pauseWhenUnlocked = true;
  return { state: b.state, obj: G.objective, phase: G.phase, bar: G.debug.bossBar.state.dead, bp: [b.position.x - P.position.x, b.position.z - P.position.z].map((v) => v.toFixed(1)), fwd: [fx, fz].map((v) => v.toFixed(2)), vis: b.root.visible, inScene: !!b.root.parent };
})()

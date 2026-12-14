(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  for (let i = 0; i < 60 && !window.game?.game; i++) await sleep(500);
  const g = window.game, Z = g.zombies, G = g.game, P = g.player;
  document.getElementById('overlay').classList.add('hidden');
  Z.settings.pauseWhenUnlocked = false; G.settings.pauseWhenUnlocked = false;
  G.settings.camp.boss.triggerTime = 3;
  G.debug.teleportNearCamp(); await sleep(200);
  const c = G.camp.position;
  P.teleport(c.x + 1.5, c.z + 3, P.yaw, 0.05);
  G.debug.enterCamp({ startWave: 5, firstDelay: 0.5 });
  let inc = false; Z.on('bossIncoming', () => { inc = true; });
  for (let i = 0; i < 100 && !inc; i++) await sleep(100);
  await sleep(+(window.__after ?? 1200));
  Z.settings.pauseWhenUnlocked = true; G.settings.pauseWhenUnlocked = true;
  return { inc, wave: Z.waveNumber, obj: G.objective, boss: !!Z.boss };
})()

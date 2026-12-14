(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  for (let i = 0; i < 60 && !window.game?.game; i++) await sleep(500);
  const g = window.game, Z = g.zombies, G = g.game, P = g.player;
  document.getElementById('overlay').classList.add('hidden');
  Z.settings.pauseWhenUnlocked = false; G.settings.pauseWhenUnlocked = false;
  for (let i = 0; i < 80 && !Z.boss; i++) await sleep(100);
  const b = Z.boss;
  if (b) P.teleport(P.position.x, P.position.z, Math.atan2(-(b.position.x - P.position.x), -(b.position.z - P.position.z)), 0.06);
  await sleep(600);
  Z.settings.pauseWhenUnlocked = true; G.settings.pauseWhenUnlocked = true;
  return { phase: G.phase, wave: Z.waveNumber, boss: b ? { state: b.state, d: Math.hypot(b.position.x - P.position.x, b.position.z - P.position.z).toFixed(1) } : null, obj: G.objective, info: Z.bossInfo().model };
})()

(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  for (let i = 0; i < 60 && !window.game?.game; i++) await sleep(500);
  const g = window.game, Z = g.zombies, G = g.game, P = g.player;
  document.getElementById('overlay').classList.add('hidden');
  Z.settings.pauseWhenUnlocked = false; G.settings.pauseWhenUnlocked = false;
  G.debug.jumpToBoss();
  await sleep(2600);
  const b = Z.boss;
  if (!b) return 'no boss ' + JSON.stringify(Z.stats());
  // a regular zombie beside it for scale
  const sh = Z.spawn(b.position.x + 2.2, b.position.z + 0.5, { type: 'shambler', character: 'deadman', aggro: true, force: true });
  const look = () => P.teleport(P.position.x, P.position.z, Math.atan2(-(b.position.x - P.position.x), -(b.position.z - P.position.z)), 0.05);
  look();
  await sleep(+(window.__wait ?? 4500));
  look();
  const d = Math.hypot(b.position.x - P.position.x, b.position.z - P.position.z);
  Z.settings.pauseWhenUnlocked = true; G.settings.pauseWhenUnlocked = true; // freeze for the shot
  return { info: Z.bossInfo(), dist: d.toFixed(1), state: b.state, shambler: !!sh, obj: G.objective };
})()

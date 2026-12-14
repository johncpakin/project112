(async () => {
  b.swipeCd = 99;
  b.health = b.maxHealth * 0.4; b.nextThreshold = 1; b.phase = 2; b.chargeCd = 99;
  b.takeDamage(300, { part: 'body' });
  await sleep(4300); // kneel + slam roar
  b.chargeCd = 99; b.swipeCd = 99;
  P.teleport(P.position.x, P.position.z, Math.atan2(-(b.position.x - P.position.x), -(b.position.z - P.position.z)), 0.22);
  await sleep(500);
})()

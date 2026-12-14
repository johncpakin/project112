(async () => {
  b.swipeCd = 99;
  for (let i = 0; i < 8; i++) { b.takeDamage(150, { part: 'body' }); await sleep(90); }
  b.health = b.maxHealth * 0.67; b.takeDamage(60, { part: 'head' });
  await sleep(900);
})()

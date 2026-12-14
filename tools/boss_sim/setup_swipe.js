(async () => {
  for (let i = 0; i < 12; i++) { b.takeDamage(34, { part: 'body' }); await sleep(60); }
  for (let i = 0; i < 400; i++) {
    if (b.state === 'swipe' && b.stateTime * b.attackDef.timeScale >= b.attackDef.hitTime - 0.12) break;
    await sleep(16);
  }
  b.takeDamage(51, { part: 'head' });
  await sleep(120);
})()

import { boot } from './harness.mjs';
const H = await boot({ bossFile: 'real', game: false, trees: true });
const P = H.player; P.god = true;
let ok = 0, n = 0; const res = [];
for (let a = 0; a < Math.PI * 2; a += Math.PI / 6) {
  H.zombies.despawnAll();
  P.teleport(2.5, -2.5, 0);
  const b = H.zombies.spawnBoss({ anchor: { x: 0, z: 0 }, angle: a, ringMin: 30, ringMax: 37 });
  b.swipeCd = 0;
  let t = 0; const reached = H.step(40, 1 / 30, () => { t += 1 / 30; P.teleport(2.5, -2.5, 0); return b.state === 'swipe'; });
  n++; if (reached) ok++;
  res.push(`${(a * 57.3).toFixed(0)}°:${reached ? t.toFixed(0) + 's' : 'STUCK@' + Math.hypot(b.position.x - 2.5, b.position.z + 2.5).toFixed(1) + 'm'}`);
}
console.log(`reached the player from ${ok}/${n} bearings  ${res.join('  ')}`);
process.exit(0);

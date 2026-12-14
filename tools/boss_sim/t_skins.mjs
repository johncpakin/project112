// Manifest-driven skins: a new non-boss character section in zombie.anims.json (here a fake 'girl' that
// reuses the deadman GLB) becomes an eligible skin without code changes; the boss never does.
import { boot, check, summary, ROOT } from './harness.mjs';
import fs from 'fs';
const man = JSON.parse(fs.readFileSync(`${ROOT}/public/models/zombie.anims.json`));
man.characters.girl = { ...man.characters.deadman, file: 'models/characters/girl_test.glb' };
const H = await boot({ bossFile: 'missing', game: false, files: {
  '/models/zombie.anims.json': Buffer.from(JSON.stringify(man)),
  '/models/characters/girl_test.glb': fs.readFileSync(`${ROOT}/public/models/zombie_deadman.glb`),
} });
const { zombies } = H;
zombies.reseed(47);
const deadman = zombies.spawn(0, 40, { character: 'deadman' });
const eyes = deadman.meshes.find(m => m.userData.isEye);
const body = deadman.meshes.find(m => !m.userData.isEye);
check('Deadman batches all five pieces into one body and two glowing eyes',
  deadman.meshes.length === 2 && eyes?.geometry.index.count === 1920 * 3 && body?.geometry.index.count === 24315 * 3 &&
  !eyes.castShadow && body.castShadow && eyes.skeleton === body.skeleton && eyes.material.emissiveIntensity > 0);
zombies.despawn(deadman);
const chars = zombies.stats().characters;
check('manifest character picked up as a skin', chars.includes('girl') && !chars.includes('boss'), chars.join(','));
const n = 3000, c = {};
for (let i = 0; i < n; i++) { const z = zombies.spawn(0, 40, { force: true }); c[z.character] = (c[z.character] ?? 0) + 1; zombies.despawn(z); }
const W = Object.fromEntries(chars.map(k => [k, zombies.settings.skins.defaultWeight]));
Object.assign(W, { deadman: 0.7, ch10: 0.3 });
const tot = Object.values(W).reduce((a, b) => a + b, 0);
check('skin weights respected (config + default for manifest skins)', Object.keys(W).every((k) => Math.abs(c[k] / n - W[k] / tot) < 0.03), JSON.stringify(c));
zombies.settings.skins.weights = { girl: 0 };
let g = 0; for (let i = 0; i < 500; i++) { const z = zombies.spawn(0, 40, { force: true }); if (z.character === 'girl') g++; zombies.despawn(z); }
check('settings.skins.weights override (0 = never)', g === 0);
const z = zombies.spawn(0, 40, { force: true, character: 'girl', type: 'shambler', aggro: true });
H.step(3);
check('a manifest skin animates and chases', z.isAlive && z.template.clips.has('stand_up') && ['chase', 'scream', 'pause'].includes(z.state), z.state);
summary();

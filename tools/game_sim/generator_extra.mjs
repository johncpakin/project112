// Generator extras: deterministic failure schedule (settings.generator.deterministic) and the optional fuel twist.
import { boot, check, summary } from './harness.mjs';
const ENEMIES = process.env.ENEMIES ?? 'src';
async function genRun(settings, seed) {
  const H = await boot({ game: 'src', enemies: ENEMIES, seed, skip: 'generator', settings });
  const { game, player, step } = H;
  player.god = true;
  const c = game.campaign.camp('generator');
  player.position.set(c.position.x, 0, c.position.z); step(0.3);
  return { H, game, player, step, enc: game.debug.encounter('generator'), G: c.features.generator };
}
// deterministic: same schedule for two different global seeds
const sched = [];
for (const seed of [1, 2]) {
  const R = await genRun({ generator: { deterministic: true, seed: 77 } }, seed);
  R.enc.startGenerator('debug');
  R.step(400, 1 / 30, () => { if (R.H.zombies.wavePhase === 'active') R.game.debug.skipWave(); return R.H.zombies.waveNumber >= 5; });
  sched.push(R.enc.st.log.filter((l) => l.ev === 'schedule').map((l) => l.times.join('/')).join(' | '));
}
check('deterministic: identical failure schedule across runs', sched[0] === sched[1] && sched[0].length > 0, sched[0]);
// fuel twist
const R = await genRun({ generator: { fuel: { enabled: true, cans: 3, startCans: 1 } } }, 9);
const { enc, game, player, step, G } = R;
check('fuel: 3 jerry cans placed', enc.st.canItems.length === 3);
check('fuel: starting the generator uses the starting can', enc.startGenerator('start') && enc.st.cans === 0 && G.running);
step(10, 1 / 30, () => R.H.zombies.wavePhase === 'active');
enc.fail('debug');
const gp = G.interactPoint ?? G.position;
player.position.set(gp.x + 0.8, 0, gp.z); step(0.1);
check('fuel: no can -> restart prompt asks for fuel, not usable', /fuel/i.test(game.interact.focus?.label() ?? '') && !game.interact.focus.enabled(), game.interact.focus?.label());
game.interact.debug.press(); step(3.2); game.interact.debug.release();
check('fuel: holding E without a can does nothing', enc.st.dark && !G.running);
const can = enc.st.canItems.length && game.interact; // pick one up
const cans = [...Array(3).keys()];
let picked = false;
for (const i of cans) {
  // walk the ring until a can prompt shows
  const c = game.campaign.camp('generator'); const R2 = (c.radius ?? 12) * 0.75; const a = (i / 3) * Math.PI * 2 + 0.7;
  player.position.set(c.position.x + Math.sin(a) * R2, 0, c.position.z + Math.cos(a) * R2); step(0.1);
  if (game.interact.focus?.label() === 'Pick up jerry can') { game.interact.debug.press(); step(0.05); game.interact.debug.release(); picked = true; break; }
}
check('fuel: pick up a jerry can', picked && enc.st.cans === 1);
R.H.zombies.killAll(); // clear the close attackers so a hit does not interrupt this fuel test
player.position.set(gp.x + 0.8, 0, gp.z); step(0.1);
game.interact.debug.press(); step(3.0); game.interact.debug.release();
check('fuel: restart consumes the can', !enc.st.dark && G.running && enc.st.cans === 0);
summary();

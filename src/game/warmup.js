// Boot GPU warm-up driver: while the "Click to play" overlay is up, the weapons and the zombie characters
// upload their textures, compile their shaders and draw once out of sight (see ./gpuWarm.js and the
// prewarm() of src/weapons / src/enemies), one gun / character per frame so the page stays responsive.
// The overlay message shows the progress and the first click-to-play waits for it (player.holdStart), so
// none of that work lands in play as a freeze. Returns a promise (ctx.ready / game.ready) that resolves
// when everything is warm — headless tests await it instead of clicking.
import { warmSquad } from '../player/remoteBody.js';
import { nextFrame, warmInPlace } from './gpuWarm.js';

export function runWarmup(ctx) {
  const { overlayMsg, player } = ctx;
  if (!ctx.renderer || typeof requestAnimationFrame === 'undefined') return Promise.resolve({ ms: 0 });
  const t0 = performance.now();
  const show = (text) => { if (overlayMsg && !player?.isDead) overlayMsg.textContent = text; };
  const steps = [
    ['Loading weapons', (cb) => ctx.weapons?.prewarm?.(cb)],
    ['Loading squad', () => warmSquad(ctx)],
    ['Loading zombies', (cb) => ctx.zombies?.prewarm?.(cb)],
    // ammo crates at the camps (off-screen at boot: first drawn when the camp comes into view)
    ['Loading camp supplies', () => warmInPlace(ctx.renderer, (ctx.ammoBoxes?.boxes ?? []).map((b) => b.group), ctx.camera, ctx.scene)],
  ];
  const ready = (async () => {
    await nextFrame(); // src/main.js has written 'Click to play' by now: show the progress instead
    for (const [label, run] of steps) {
      show(`${label}…`);
      await run((done, total) => show(`${label} ${Math.min(done + 1, total)}/${total}…`));
    }
  })()
    .catch((e) => console.warn('[game] warm-up failed (content compiles on first sight instead)', e))
    .then(() => {
      show('Click to play');
      const ms = Math.round(performance.now() - t0);
      return { ms };
    });
  player?.holdStart?.(ready);
  return ready;
}

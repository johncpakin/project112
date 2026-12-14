# Shooting performance — second opinion brief

Same game and rules as `docs/PERF_REVIEW_BRIEF.md` (read its "Rules" and "How to measure" sections; your
earlier report is `docs/PERF_REVIEW_ANTIGRAVITY.md`). **Do not modify any existing file.** Write findings to
`docs/PERF_SHOOTING_ANTIGRAVITY.md`. Use port 5210 for your own server, not 5173.

## The owner's observation (real Chrome, 144 Hz, 2560×1216, high preset, pacing Auto)

"Moving and doing nothing I'm at 99% frames on time, always. The moment I start shooting or zombies are on
screen it drops: I shoot, it goes to 97; I shoot a bunch, it's down to 80, 66, 57% on time. It's literally just
shooting, I think." He asks whether it is the arm/gun models.

## What was already found and fixed (verify it)

Every bullet traced a ray against `world.raycastTargets` with three's Raycaster: 49 terrain tiles (320k
triangles, no BVH) + 545 InstancedMeshes (5,414 instances) + 96 meshes. Measured per ray: terrain 1.4 ms,
instanced 0.2 ms, others ~0. `shoot()` cost 2.1 ms (pistol), 1.9 ms (AK, SMG), 9.3 ms (shotgun, 8 pellets) of
main-thread time. Fix in `src/weapons/index.js` `traceWorld`: the terrain is intersected as a heightfield
(march + bisect on `world.getHeightAt`), props still as meshes with `far` clamped to the ground hit. 300
random rays agree exactly with the old method; per ray 0.79 → 0.10 ms; `shoot()` now 0.5 / 0.4 / 0.9 ms.

## What I want from you

1. Is that the whole story? 2 ms on ~10 frames a second does not obviously explain 40% of frames missing at
   144 Hz. Measure what a shot costs on the GPU and compositor side, per gun, in the real render path:
   the muzzle-flash light (`src/weapons/effects.js`: how many pixels now take the lit path because of the
   light-gate patch in `src/world/lightGate.js` when the flash light switches on; does it cast a shadow; does
   switching it on/off change shader defines or trigger a program switch), bloom on the flash, tracers,
   casings, impact puffs/decals, blood particles, the view-model's fire animation (skinned mesh update), the
   hit marker and weapon panel DOM animations, recoil camera movement invalidating anything (shadow maps are
   camera-following: `src/world/lighting.js` — does camera kick force extra work), audio node creation per
   shot (`src/weapons/audio.js`, `src/audio/engine.js`: Web Audio node churn, HRTF panners, decode on first
   play), garbage per shot, and the zombie side of a hit (`src/enemies/zombie.js`: hit reaction, knockdown,
   blood, voices on 'hit').
2. Sustained fire: AK and SMG full-auto for 5 s, shotgun rapid fire, the mounted gun at 850 rpm into a
   36-zombie flood (`?skip=military`, `game.debug.mount()`), with zombies being hit. Frame-time distribution
   at a real 144 Hz cadence if you can produce one (a visible Chrome window on this machine's 144 Hz display,
   driven over the DevTools protocol, is far more honest than headless; say which you used), plus a Chrome
   trace (`gpu,viz,cc,devtools.timeline,v8`) of a 3 s burst: where do the long frames come from?
3. The frame pacer (`src/core/pacer.js`, mode Auto) and the monitor's "frames on time" (`src/ui/perfMonitor.js`):
   is the pacer itself making shooting look worse (e.g. flapping between every-refresh and half-rate when a
   burst pushes misses over its 20% threshold, or its probe-up every 30-60 s)? Is "on time" being computed
   sensibly while the divisor changes? Propose a better policy if so.
4. The arms/gun models: confirm or refute that they matter (triangles, skinning, the view-model's separate
   projection and fill light in `src/weapons/viewmodel/common.js`, texture sizes).
5. A ranked list of fixes with expected effect, split into no-visual-change and trade-offs, with file and
   line. The monitor now has a session recorder (F4 → `perf-logs/*.json`: per-frame times, per-system CPU,
   draw calls, triangles, events such as fire/hit/z:death) — say what else it should capture to diagnose
   this from the owner's real sessions.

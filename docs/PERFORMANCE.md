# Zombie Forest performance

Open **Tab → Frame pacing** during play. The setting is saved in this browser. The original lighting, fog, flashlight and quality preset are unchanged.

- **Auto** starts at native resolution, renders every refresh and can settle at half refresh on fast displays after sustained misses. It tries full speed again after at least five seconds of recovery.
- **High FPS** renders every refresh at 80% of the preset's width and height. This reduces the number of scene pixels by about 36%. Distant detail can look softer. The HUD stays at native resolution. On fast frames the moon and floodlight update their shadow maps on different frames, each once every three frames. The flashlight still tracks every frame.
- **Every refresh** keeps the full preset resolution and shadow update rate. Use it to benchmark the renderer without the automatic cap.
- **Half** and **Third** target every second or third refresh. A missed browser callback now counts toward the interval.

A paused window with “Click to play” visible draws the background at up to 24 FPS. The counter labels this as menu time. Playing, opening the settings panel or recording with F4 removes that limit.

## December 12, 2026 measurements

Average rendered FPS in an isolated Chrome profile on the M4 Max, 144 Hz, High preset, 2560 × 1216 CSS pixels, device pixel ratio 1, with the saved look. Each sample used 4.5 seconds after setup, discarding the first 15 intervals. The first two columns use Every refresh. High FPS renders at 2048 × 972 in that window.

| Scene | Before this pass | Updated native | High FPS |
| --- | ---: | ---: | ---: |
| Spawn, clear | 108.1 | 116.9 | 143.9 |
| Survivor Camp, boss among 16 enemies | 91.3 | 92.8 | 125.2 |
| Checkpoint Echo, 36 enemies | 95.5 | 99.3 | 129.0 |

The combat scenes used fixed enemy formations and continuous fire. Each build produced 46 shots at Survivor Camp and 64 at Checkpoint Echo. The latter averaged 1,010, 929 and 705 draw calls respectively. These are short, scripted samples. Repeat runs vary with browser and GPU load. The results do not establish sustained 144 FPS during combat or explain all stalls in the original browser profile.

## What changed

- Color-only SMAA retains High quality and skips one full-screen depth copy per frame. Lighting skips disabled sources and direct contributions facing away from a surface. Offscreen grass blades skip texture and wind calculations.
- The Deadman model uses two draws per main pass, down from five. The body and eyes keep separate materials. No triangles or enemy types were removed.
- Auto requires two consecutive bad windows before dropping to half speed. The monitor grades each interval against the deadline in effect when it began. Returning to play clears the menu history.

## Checking a run

**F2** cycles the performance panel. **F4** starts and stops a recording. The Vite development server saves these under `perf-logs/`. Run `node tools/perflog.mjs perf-logs/<filename>.json` to see frame times, pacing changes, scene load and events. Compare the same route, view, display and pacing mode. A frame on time at a 72 FPS target has a different budget from one on time at 144 FPS.

For regression checks run `node --test tools/pacer.test.mjs tools/postfx.test.mjs`, `node tools/boss_sim/t_skins.mjs` and `node tools/game_sim/campaign_sim.mjs`. The earlier investigations are in [the rendering review](PERF_REVIEW_ANTIGRAVITY.md) and [the shooting review](PERF_SHOOTING_ANTIGRAVITY.md).

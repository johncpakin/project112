# Weapon audio: sources and licences

Everything here is built by `node tools/audio_build_weapons.mjs`, which is deterministic (seeded RNG).
Format: **MP3, 192 kb/s CBR, stereo, 48 kHz**. MP3 decodes everywhere, including all Safari versions. Chrome and Firefox
honour the LAME gapless header, so there is no encoder-delay gap. Shots peak at about −1 dBFS and
are loudness-matched within each round-robin set. Leading silence is under 0.3 ms.
Raw sources are in `assets/raw/audio/` (new) and `assets/raw/weapons/audio/` (earlier downloads).
Every source is **CC0**, so no attribution is required. A courtesy line is still nice:
"Gun sounds: The Free Firearm Sound Library, zer0_sol, pauliuw, SpringySpringo, BMacZero (OpenGameArt, CC0)".

**New guns (FN 502, SMG, AK-74M, Benelli M4, bolt rifle) — outdoor tails.** Owner feedback on the first set: a baked
tail "sounds more like a room than a forest". These use no early reflections at all: the near recording is gated
after 60-150 ms (so the range's own reflections are cut), a synthesized body/sustain is added, then the tail is the
dry shot convolved with a sparse outdoor impulse response: 2-4 separated, low-passed slap-backs off tree lines
(first at 110-170 ms) plus a darkening, slowly modulated "rolling" decay. Full-auto guns ship the dry shot and the
tail as separate files (`*_shot_N` 0.14-0.31 s, `*_tail_N`, the tail starts with ~0.12 s of silence on purpose) and
the runtime plays a tail at most every 0.28-0.3 s with per-weapon voice caps, so 10-14 rounds/s stay articulate.
No shell-casing sounds.

**Mounted machine gun (`mg_*`).** Same recipe, tighter: 850 rpm leaves 70.6 ms per shot, so the dry shot is 14 dB down
by 70 ms. Its density comes from saturating the whole mix (crack + body) instead of from the limiter, with a clean
crack added on top afterwards. Meant to be played like the SMG / AK: shots round-robin, one tail every 4th shot.

| File | Content | Sources used | Licence |
|---|---|---|---|
| `p9_shot_1..5.mp3` | 9 mm pistol (XD), 5 round-robin variants, 1.45 s each | **Crack:** The Free Firearm Sound Library: Walther PPQ near `X_39P.wav` (3 shots) and Carl Gustav M45 9 mm near `G_31P.wav` (2 shots). **Tail:** PPQ mid `X_31P.wav` and M45 mid `G_20P.wav`. **Action:** zer0_sol reload (slide slam at 1.18 s). **Synthesized:** sub sweep, noise thump, forest impulse response | CC0 |
| `arc_shot_1..5.mp3` | Arc Pistol, 5 variants, 2.2 s each | **Body:** library 1911 .45 near `A_42P.wav` and Benelli Nova 12 ga near `O_21P.wav`, both low-passed. **Boom:** Nova mid `O_17P.wav` below 260 Hz. **Tail:** 1911 mid `A_34P.wav` and Nova mid `O_17P.wav`. **Synthesized:** charged thump, snap, zap, crackle, whoosh, forest impulse response | CC0 |
| `ak_shot_1..4.mp3`, `ak_tail_1..2.mp3` | AK-74M: dry shot (heavy, sharp crack) + outdoor tail | **Crack/body:** library AK-47 near `C_28P.wav` (3 shots) and `C_29P.wav` (first shot of a burst); **crack layer** above 2 kHz from AR-15 near `D_32P.wav` (5.45 is snappier than 7.62x39). **Synthesized:** sub sweep 105->45 Hz, noise thump, sustain shaper, outdoor IR | CC0 |
| `smg_shot_1..4.mp3`, `smg_tail_1..2.mp3` | SMG (9 mm): short tight shot + light tail | Library Carl Gustav M45 near `G_31P.wav` (3 single shots) + PPSh near `P_30P.wav` (1); synthesized thump, outdoor IR | CC0 |
| `sg_shot_1..4.mp3` | Benelli M4: big 12 ga boom with low end, tail baked in | Library Winchester Model 12 near `K_22P.wav` (2), Mossberg near `N_30P.wav`, Benelli Nova near `O_21P.wav`; sub sweep 78->32 Hz + low noise thump, outdoor IR | CC0 |
| `sn_shot_1..4.mp3` | Bolt rifle (the loudest): huge crack + long rolling echo, 3.6 s | Library Tikka T3 .30-06 near `W_29P.wav` (2), Springfield 1917 near `B_24P.wav` (2); Mosin-Nagant near `M_21P.wav` crack layer above 1.5 kHz; sub sweep 88->30 Hz, outdoor IR with 4 echoes up to 1.15 s | CC0 |
| `fn_shot_1..4.mp3` | FN 502 (.22 LR): light snappy pop, short small tail | Library Ruger Mark III near `R_35P.wav` (2) and Ruger Single Six near `S_14P.wav` (2) | CC0 |
| `mg_shot_1..4.mp3`, `mg_tail_1..2.mp3` | Mounted belt-fed .30-cal machine gun (850 rpm): short dry shot (0.16 s, 99 % of its energy inside 70 ms; big low thump + hard crack, heavier and lower than the AK) + outdoor tail (slaps at 0.15 / 0.31 / 0.6 s + rolling decay, 2.7 s) | The library has no machine gun. **Crack/body:** Mosin-Nagant 7.62x54R near `M_21P.wav` (all 4 shots: 1.03, 5.02, 9.16, 14.14 s), pitched x0.9. **Low blast** below 420 Hz: Tikka T3 .30-06 near `W_29P.wav` (0.58, 5.67 s) and Springfield 1917 .30-06 near `B_24P.wav` (1.31, 6.73 s). **Clean crack** above 1.8 kHz: Norinco SKS near `U_14P.wav` (3.58, 6.76, 10.21, 13.29 s). **Synthesized:** sub sweep 98->50 Hz, noise thump, sustain shaper, whole-mix saturation, outdoor IR | CC0 |
| `ak_mag_out/in`, `ak_bolt_back/fwd` | AK foley (pitched x0.82-0.86, heavier) | SpringySpringo "Gun reload sounds" `assaultriflereload1.wav` (airsoft AR reload: mag out 0.18-0.52 s, mag in 1.0 s, charging handle 1.17 / 1.25 s) + BMacZero `clipload1.wav` click on the mag-in. https://opengameart.org/content/gun-reload-sounds , https://opengameart.org/content/gun-reload-sound-effects | CC0 |
| `smg_mag_out/in`, `smg_bolt_back/fwd` | SMG foley | SpringySpringo `gunreload1.wav` + `assaultriflereload1.wav`, BMacZero `clipload2.wav` | CC0 |
| `sg_shell_1..3`, `sg_bolt_fwd`, `sg_bolt_lock` | Shell pushed into the tube, bolt release slam, bolt locking back | zer0_sol "Shotgun Reload Sound effects" (`4 Shell Reload.mp3` groups, `Shell in Chamber.mp3`, `Rack.mp3`). https://opengameart.org/content/shotgun-reload-sound-effects | CC0 |
| `sn_bolt_open`, `sn_bolt_close`, `sn_mag_out/in` | Bolt open / close (+ lock click), mag | SpringySpringo `shotguncock.wav` halves pitched x0.8 + BMacZero `clipload2.wav` / `singlebullet1.wav` clicks; zer0_sol handgun reload for the mag | CC0 |
| `fn_mag_out/in`, `fn_slide_back`, `fn_slide` | FN 502 foley (pitched up x1.1, lighter) | zer0_sol handgun reload, SpringySpringo `gunreload1.wav` | CC0 |
| `mg_belt_in.mp3` | Belt laid into the feed tray (link ticks) + top cover slammed shut, 0.62 s, pitched down x0.6-0.78 | zer0_sol `4 Shell Reload.mp3` (0.05-0.30 s), BMacZero `singlebullet1.wav` + `clipload1.wav` (link ticks); cover slam: SpringySpringo `shotguncock.wav` (0.03-0.20 s, x0.6) + zer0_sol `Shell in Chamber.mp3` (1.03-1.26 s, x0.7); synthesized low thud | CC0 |
| `mg_charge.mp3` | Heavy charging handle: pull to the rear stop + release slam, 0.56 s, pitched down x0.66-0.72 | SpringySpringo `assaultriflereload1.wav` (charging handle 1.17-1.27 s and 1.25-1.50 s, x0.66) + `shotguncock.wav` (0.20-0.36 s), zer0_sol `Rack.mp3` (0.58-0.70 s); synthesized low thud | CC0 |
| `mg_steam.mp3` | Overheat: steam burst off the barrel + hot-metal ticks, 2.5 s, decaying | Fully synthesized: band-passed noise (hiss with a slow sputter, rising gush, sparse sizzle) + 5 inharmonic pings. No samples | CC0 (own work) |
| `p9_dry.mp3` | Firing-pin click plus trigger-reset tick | "Gun Reload Lock or Click Sound" by pauliuw (click transient). https://opengameart.org/content/gun-reload-lock-or-click-sound. Plus a synthesized metallic ring | CC0 |
| `arc_dry.mp3` | Heavier click plus a dying-energy fizzle | Same click, plus synthesized zap and crackle | CC0 |
| `reload_mag_out.mp3`, `reload_mag_in.mp3`, `reload_slide.mp3` | Reload foley, re-cut from the stereo original: high-passed, brightened, levelled about 8–10 LU under the shots | "Handgun Reload Sound Effect" by zer0_sol. https://opengameart.org/content/handgun-reload-sound-effect | CC0 |

Library page: https://opengameart.org/content/the-free-firearm-sound-library (Prepared SFX Library, CC0).

`_preview/` holds audition renders only. The game never loads them, and you can delete them before shipping.
- `<id>_5shots_chain.mp3` (fn502, shotgun, sniper, pistol, arc) and **`ak_burst1s_chain.mp3`, `smg_burst1s_chain.mp3`**
  (1 s of full-auto, 10 / 14 rounds): rendered through the real runtime chain with the runtime's voice caps and tail
  throttling (`node tools/audio_browser_test.mjs`). No sample over 0 dBFS anywhere; bursts peak at -2.9 / -2.6 dBFS.
- `<id>_5shots_raw.mp3` for the new guns: the baked files summed offline (no chain).
- `mg_burst20_raw.mp3`: the mounted MG, 20 shots at 850 rpm with a tail every 4th shot, summed offline (no chain).
  `mg_burst35_chainsim.mp3`: 2.5 s of sustained fire (35 shots, tail every 0.25 s, shotVolume 1.6, tailVolume 1) through
  `tools/audio_chain_sim.mjs`, a node-only model of the runtime chain (it reproduces the real-chain AK / SMG bursts to
  within 0.1 dB of peak and loudness). Peak -2.7 dBFS, no sample over 0 dBFS, momentary loudness -9.3 LUFS (AK burst -10.2).
- `pistol_5shots_chain.mp3`, `arc_5shots_chain.mp3`: 5 rapid shots at each gun's rpm, rendered by headless
  Chrome through the real runtime chain (`tools/audio_browser_test.mjs`).
- `p9_5shots_raw.mp3`, `arc_5shots_raw.mp3`: the same 5 shots summed offline without the chain.
- `ab_old9mm_new9mm_newArc.mp3`: the old 9 mm at 0 s, the new 9 mm at 2 s and the new Arc at 4 s, all at their in-game gains.

## Removed
`pistol_shot_1..3`, `pistol_shot_distant`, `dry_fire` (LFA "equipment clicks III") and `reload_full`.
The first five were replaced. `reload_full` was not referenced by any code, and the original clipped.

## Not used
- `assets/raw/weapons/audio/raassh_gunshots/`: "Gunshot Sounds" (OpenGameArt) is listed as CC0, but its bundled
  `creativecommons.txt` says CC-BY 3.0, so the licence is ambiguous. Left out.
- No shell-casing sound. It is disabled on purpose (`S.fx.casingTink = false`).

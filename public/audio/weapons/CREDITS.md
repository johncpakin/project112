# Weapon audio: sources and licences

Build the current set with `node tools/audio_build_weapons.mjs` using the local source library and FFmpeg.
Use `ZF_AUDIO_OUT` to choose a separate output directory. The seeded builds produce stereo MP3s at 48 kHz and 192 kb/s.
Variants within each set are matched over a 150 ms window. The Trail Pistol now uses the five library variants.
Raw sources are in `assets/raw/audio/` (new) and `assets/raw/weapons/audio/` (earlier downloads).
The following credits cover the **CC0** sources used in the current set.
"Gun sounds: The Free Firearm Sound Library, zer0_sol, pauliuw, SpringySpringo, BMacZero (OpenGameArt, CC0)".

Each trigger event plays one close shot, including on the mounted gun and on teammates.
The source recording fades before its large reflections. The low-frequency layer and weapon action
decay independently. There are no generated echo repeats or extra reverb tracks. The mounted gun
uses a shorter envelope to leave room between rounds at 850 rpm.

| File | Content | Sources used | Licence |
|---|---|---|---|
| `p9_shot_1..5.mp3` | Trail Pistol, 5 variants | **Crack:** The Free Firearm Sound Library: Walther PPQ near `X_39P.wav` (3 shots) and Carl Gustav M45 9 mm near `G_31P.wav` (2 shots). **Action:** zer0_sol reload (slide slam at 1.18 s). **Synthesized:** sub sweep, noise thump | CC0 |
| `arc_shot_1..5.mp3` | Ember and Arc Pistol, 5 variants | **Body:** library 1911 .45 near `A_42P.wav` and Benelli Nova 12 ga near `O_21P.wav`, both low-passed. **Boom:** Nova mid `O_17P.wav` below 260 Hz. **Synthesized:** charged thump, snap, zap, crackle, whoosh | CC0 |
| `ak_shot_1..4.mp3` | AK, Garand and AK-74M | **Crack/body:** library AK-47 near `C_28P.wav` (3 shots) and `C_29P.wav` (first shot of a burst); **crack layer** above 2 kHz from AR-15 near `D_32P.wav` (5.45 is snappier than 7.62x39). **Synthesized:** sub sweep 105->45 Hz, noise thump, sustain shaper | CC0 |
| `m4_shot_1..2.mp3` | M4A1, two close variants | The Free Firearm Sound Library, AR-15 near `D_32P.wav` (0.704 and 5.647 s), low thump and sweep | CC0 |
| `smg_shot_1..4.mp3` | SMG (9 mm): short close shot | Library Carl Gustav M45 near `G_31P.wav` (3 single shots) + PPSh near `P_30P.wav` (1); synthesized thump | CC0 |
| `sg_shot_1..4.mp3` | Shotguns, 12 ga | Library Winchester Model 12 near `K_22P.wav` (2), Mossberg near `N_30P.wav`, Benelli Nova near `O_21P.wav`; sub sweep 78->32 Hz + low noise thump | CC0 |
| `sn_shot_1..4.mp3` | Watchtower and bolt rifle | Library Tikka T3 .30-06 near `W_29P.wav` (2), Springfield 1917 near `B_24P.wav` (2); Mosin-Nagant near `M_21P.wav` crack layer above 1.5 kHz; sub sweep 88->30 Hz | CC0 |
| `fn_shot_1..4.mp3` | FN 502 (.22 LR): light snappy pop | Library Ruger Mark III near `R_35P.wav` (2) and Ruger Single Six near `S_14P.wav` (2) | CC0 |
| `mg_shot_1..4.mp3` | Mounted belt-fed .30-cal machine gun (850 rpm): short dry shot (0.16 s, 99 % of its energy inside 70 ms; big low thump + hard crack, heavier and lower than the AK) | The library has no machine gun. **Crack/body:** Mosin-Nagant 7.62x54R near `M_21P.wav` (all 4 shots: 1.03, 5.02, 9.16, 14.14 s), pitched x0.9. **Low blast** below 420 Hz: Tikka T3 .30-06 near `W_29P.wav` (0.58, 5.67 s) and Springfield 1917 .30-06 near `B_24P.wav` (1.31, 6.73 s). **Clean crack** above 1.8 kHz: Norinco SKS near `U_14P.wav` (3.58, 6.76, 10.21, 13.29 s). **Synthesized:** sub sweep 98->50 Hz, noise thump, sustain shaper, whole-mix saturation | CC0 |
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

`_preview/` contains historical and generated audition renders, including earlier echo treatments.
The game never loads them. Run `node tools/audio_browser_test.mjs --out <directory>` to generate
fresh single shots, rapid sequences and one-second bursts through the browser mixer. The test
checks live campaign switching and playback, decodes the legacy FN 502 and mounted gun files
and checks the rendered mixes for late sound and clipping.

## Removed
`pistol_shot_1..3`, `pistol_shot_distant`, `dry_fire` (LFA "equipment clicks III") and `reload_full`.
The first five were replaced. `reload_full` was not referenced by any code, and the original clipped.

## Not used
- `assets/raw/weapons/audio/raassh_gunshots/`: "Gunshot Sounds" (OpenGameArt) is listed as CC0, but its bundled
  `creativecommons.txt` says CC-BY 3.0, so the licence is ambiguous. Left out.
- No shell-casing sound. It is disabled on purpose (`S.fx.casingTink = false`).

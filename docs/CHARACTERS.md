# Characters (downloaded models → game files)

Lane D intake, 2026-12-12. Machine-readable index: `public/models/characters/characters.json`
(`[{ id, file, role, name, author, source, licence, commercialOk, height, sizeBytes, clips:[{name,duration,loop}], hitbox, notes }]`;
`file` is relative to `public/`, like the manifest). Regenerate it with `python3 -I tools/char_index.py` (clip lists are
read from the GLBs; the hand-written fields for the specials live in `tools/char_index_specials.json`).
Regular skins also have a full section in `public/models/zombie.anims.json` (same shape as `deadman`).

Conventions of every output: glTF 2.0 binary, Y up, metres, feet at y = 0, faces +Z, plain GLB (no Draco /
meshopt / KTX2), WebP textures ≤ 1024², metallic 0, roughness ≈ 0.9, clips sampled at 30 fps with every joint
keyed. Scale or move the root scene, never the bones.

## Verdicts

| Character | File | Role | Verdict | Licence | Commercial use |
|---|---|---|---|---|---|
| Zombie girl | `models/zombie_girl.glb` | skin | **usable now** — already a random skin in the game | CC-BY 4.0 | yes (credit) |
| Possessed undead | `models/zombie_possessed.glb` | skin | **usable now** — already a random skin in the game | CC-BY 4.0 | yes (credit) |
| Hooded horror woman | `models/characters/hooded_woman.glb` | apparition | needs engine work (apparition behaviour) | CC-BY 4.0 | yes (credit) |
| Zombie soldier mutation | `models/characters/soldier_mutation.glb` | encounter | needs engine work (encounter scripting) | **CC-BY-NC 4.0** | **NO** |
| Humanity Reconstructed (MIR4) | — | (boss) | **held, not processed** | listed CC-BY, but game-extracted | no |

Credits the game must show (CC-BY): "Zombie Girl" by Decentralized; "Possessed Undead" by giantSwing;
"Terrifying Hooded Horror Woman" by PurplePoint; "Zombie Soldier Mutation" by LostBoyz2078 (non-commercial) —
all from Sketchfab.

---

## Zombie girl → `public/models/zombie_girl.glb` (manifest `characters.girl`)

**What it is.** A young zombie woman: long blonde hair (alpha-cut hair cards), torn bloody white blouse, dark
trousers, bare feet, grey-green rotten face with an open bloody mouth. From the owner's list ("Zombie woman").
Role: a third regular skin, so hordes are not all men.

**Source.** `assets/raw/characters/zombie_girl/zombie_girl_kurniawan_walk_in_circle.glb`, "Zombie Girl Kurniawan —
walk in circle" by **Decentralized** (Sketchfab), **CC-BY 4.0** — commercial use OK with credit.

| | |
|---|---|
| Stats | 7,448 triangles, 1 mesh, 3 materials (`girl_body` opaque, `girl_cutout` MASK for hair cards / lashes, `girl_eyes` MASK), 64 joints (65 Mixamo bones incl. LeftEye/RightEye + `rootJoint`), 1 skin, ≤ 4 weights, 0 unweighted vertices; 3 × 1024² WebP (2 base colour atlases + normal); 3.85 MB |
| Height | **1.68 m** (scaled ×0.482 from 3.48 native units; a smaller woman next to the 1.77-1.80 m men). Hip-height ratio to Ch10 0.846 |
| Rig | Standard Mixamo skeleton; names were Sketchfab-mangled (`mixamorig:Hips.1_0`) and are cleaned to `mixamorig:Hips` (three.js: `mixamorigHips`). No hair or cloth bones: hair cards are weighted to Head/Neck/Spine2, so hair moves rigidly with the head |
| Clips | the common 16 (`idle walk run attack scream bite bite_2 neck_bite crawl crawl_run death dying agonize attack_2 stand_up transition`), timing as ch10; speeds: walk 0.296, run 2.679, crawl 0.378, crawl_run 1.954 m/s; attack reach 0.68 m, attack_2 0.49 m. Full table in the manifest |
| Own clip | **dropped.** It is a normal, non-zombie human walk travelling a 9.7 m circle in 12.5 s. Made in place it loops badly (best loop 1.8 s, 43° seam), and the engine treats any clip named `original` as an *idle* variant (`regularCharacters` → `idleVariants: ['idle','original']`), so a walk under that name would step in place during pauses. `--original inplace --original-name walk_human` re-adds it if a "survivor walking" intro is ever wanted |

**Quality: good.** Pose sheets match Ch10 frame for frame; hands, face, hair and shirt deform cleanly in every
clip (no tearing, no candy-wrapping, feet on the ground). Visible flaws: hair is rigid (no hair bones) — it swings with
the head as one piece; the right-hand rest pose differs from Ch10 by 38° (corrected; the hands look right in the
sheets); her dark trousers and grey skin read dark at night, like Ch10.

**Engine.** Nothing needed — verified in the game (port 5205, headless): of 120 natural shambler spawns 26 were
`girl` (deadman 65, ch10 29; expected share 0.35/1.35 = 26 %); she spawns, walks, screams, attacks, is knocked
down (`knockdown → down → getup → chase → attack`) and dies. Hitboxes: the standard proxy table follows her
bones; engine head sphere r = 0.091 m (0.56 × Head→HeadTop_End 0.163, clamped), centre 5.6 cm from the centroid
of her head-weighted vertices (mesh r80 0.084 m): rays at her face → `head`, 10 cm above her hair → miss,
chest → `body`, knee → `limb/leg`, chest while lying → `body`.
Optional tweaks (not made, `src/enemies` is frozen):
- **Eye glow**: manifest skins get `eyeGlow: false`, and the deadman eye heuristic needs separate small eye
  meshes. Her eyes are their own material `girl_eyes`. To light them: in `regularCharacters()` (assets.js) set
  `eyeGlow: !!sec.eyeGlow` and in `prepareTemplate` also accept `o.material?.name` matching `/_eyes$/` (as the
  boss path does with `/eye/i`); then add `"eyeGlow": true` to her manifest section.
- Torso proxies are the standard 0.17/0.18 m (she measures 0.13 m) — slightly generous on her slimmer body;
  harmless. If wanted: `template.proxyRadii = { torso: 0.14 }` for `girl`.
- Walk play-rate: her natural walk speed is lower (0.296 vs 0.33 m/s), so chasing shamblers animate ~10 % faster.

Previews: `assets/raw/characters/zombie_girl/preview/` (`01_idle_walk_run_attacks.png`, `02_ground_clips.png`,
`03_quarter_back.png`, `04_face_hair.png`, `05_ingame_crowd.jpg`, `06_ingame_getup_attack_and_death.jpg`,
`07_ingame_down_dying.jpg`).

Re-run: see `tools/README.md` "New characters" (`tools/char_mixamo.py --key girl ...`, ~10 s).

---

## Possessed undead → `public/models/zombie_possessed.glb` (manifest `characters.possessed`)

**What it is.** A gaunt, skinless humanoid: dark red-brown flesh with glowing-red vein texture, bald skull-like
head with a lipless fanged grin, long torso and arms. From the owner's list ("Possessed undead"). Retargets
cleanly, so it is delivered as a **fourth regular skin**.

**Source.** `assets/raw/characters/possessed_undead/possessed_undead.glb`, "Possessed Undead" by **giantSwing**
(Sketchfab), **CC-BY 4.0** — commercial use OK with credit.

| | |
|---|---|
| Stats | 7,675 triangles, 1 mesh, 1 material (opaque; base colour + normal 1024² WebP; the roughness map is replaced by a constant 0.9), 51 joints, ≤ 4 weights, 0 unweighted vertices, 2.87 MB |
| Height | **1.85 m** (tall and gaunt). Hip-height ratio 0.711 — he really has a long torso and short legs |
| Rig | Its own 54-joint rig (`Spine1-3, Neck, Head, Shoulder/Arm1/Arm2/Wrist.L/R`, 3-joint fingers, 2-joint thumbs, `Leg1/Leg2/Foot1/Foot2`, plus 4 IK helpers) renamed onto Mixamo names by `tools/char_possessed_bonemap.json` (`Spine1→Hips`, `Spine2→Spine1`, `Spine3→Spine2`, `Arm1→Arm`, `Arm2→ForeArm`, `Wrist→Hand`, `Leg1→UpLeg`, `Leg2→Leg`, `Foot1→Foot`, `Foot2→ToeBase`, fingers 1-3, thumb 1-2); the IK helpers `FootIK/PoleTarget.L/R` (unweighted) are deleted; a `HeadTop_End` leaf is added at the top of the skull. Its weights are kept as authored. The source armature carried a **non-uniform scale** (1.21, 1, 1.30 × 1.265) which is baked into the rest pose and mesh first (`--apply-armature-scale`) |
| Clips | the common 16 + `original`. Speeds: walk 0.249, run 2.252, crawl 0.318, crawl_run 1.643 m/s; attack reach 0.57 m, attack_2 0.41 m |
| `original` | his own "Take 01", 6.97 s loop (seam 5.2°): hunched standing idle — twitches, head jerks, arm flexes, knees bend. In place. The engine automatically uses it as a second idle (`idleVariants: ['idle','original']`) |

**Quality: good.** Matches Ch10 poses; no tearing. Flaws: the shoulders/upper arms bulge a little in the big
swings (`attack`, `attack_2` wind-up) — the source weights are soft there; in `walk` the long neck + hunched
shoulders swallow the head when seen from behind; the arms needed a 43° A-pose → T-pose correction (fine in
the sheets, but extreme overhead poses are where to look first if something seems off). Being red and glossy-textured he reads well under the flashlight.

**Engine.** Nothing needed — verified in game: with 4 skins, 120 spawns gave deadman 54 / possessed 24 / girl 22 /
ch10 20; knockdown → get-up → chase and death work; rays: face → `head`, 10 cm over the skull → miss, chest →
`body`, knee → `limb/leg`. Engine head sphere r = 0.144 m (0.56 × 0.257 Head→HeadTop_End; mesh r80 0.128 m),
centre 7 cm above the head-vertex centroid (it includes the jaw). Torso measures 0.155 m (standard proxies
0.17/0.18). As with the girl, his slower natural walk (0.249 m/s) makes chasing shamblers animate ~30 % faster
than deadman; consider a per-skin walk play-rate cap.

Previews: `assets/raw/characters/possessed_undead/preview/` (`01..05` pose sheets incl. `05_original_clip.png`,
`06_ingame_crowd_4_skins.jpg`, `07_ingame_close.jpg`, `08_ingame_getup_and_death.jpg`).

Re-run: `tools/README.md` "New characters" (`tools/char_mixamo.py --key possessed --bonemap ... --apply-armature-scale`).

---

## Hooded horror woman → `public/models/characters/hooded_woman.glb`

**What it is.** A tall, thin woman in a long black hooded gown, grey corpse-like hands with long fingers, a
pale screaming face half hidden by the hood. Owner: *"The hooded one, I figure, would be a good one of the
demonic possessed ones. Maybe that would be out in the forest and warp around."* Role: special **apparition**
(not a regular skin).

**Source.** `assets/raw/characters/hooded_horror_woman/terrifying_hooded_horror_woman.glb`, "Terrifying Hooded
Horror Woman" by **PurplePoint** (Sketchfab), **CC-BY 4.0** — commercial use OK with credit.

| | |
|---|---|
| Stats | **19,990 triangles** (meshoptimizer `simplify` 0.5 from 39,986 — Blender Decimate was tried and rejected: blotchy facets on the hood; the meshopt result is visually identical in the face/hood close-ups), 1 mesh, 1 opaque material (base colour 1024² WebP, metallic 0, roughness 0.88; the texture has no cut-out alpha), 23 bones, ≤ 4 weights, **1.35 MB** |
| Height | **1.75 m** to the top of the hood (scaled ×1.03 from the source's 1.70 m) |
| Rig | The source's 25 joints minus 2 unweighted helpers (`rootJoint`, `headfront`), renamed to Mixamo-style names: `Hips, Spine, Spine1, Spine2, Neck, Head, HeadTop_End, Left/RightShoulder, Arm, ForeArm, Hand, Left/RightUpLeg, Leg, Foot, ToeBase`. **The brief said "no arm bones" — it does have them** (shoulder/arm/forearm/hand, weighted; no fingers). The Mixamo zombie set was still not forced onto her: the long gown is skinned to the legs and would tear in crawls / deaths, and her role is not a walker |

| Clip | Length | Loop | What it shows |
|---|---|---|---|
| `run` | 0.467 s | yes | her own "RunFast": a frantic, bent-forward sprint, arms flailing, gown whipping. Made in place (no root travel in the source, so the hips drift was already 0) and re-grounded. **Natural speed ≈ 6.9 m/s — an estimate** from the stride (toe separation 1.61 m per half cycle); a plausible "rushing at you" speed for a warp-in charge. Seam 0° |
| `idle` | 4.0 s | yes | standing still, slow breathing, slight sway, head cocked under the hood, one small neck twitch (procedural) |
| `stare` | 2.0 s | no — **ends held** | head straightens and lifts to look dead ahead (toward the camera axis), slight cock, a faint tremble; clamp the last frame (procedural) |
| `glide` | 2.0 s | yes | legs trailing, toes pointed down, hips lifted 5 cm with a slow hover bob, ~20° forward lean, arms trailing — a floating approach; the engine moves the root (procedural) |
| `lunge` | 1.1 s | no | draws back, snaps forward 0.3 m with both arms reaching and the head jerking, brief hold, settles back to the idle start pose (root returns). Hit at **0.467 s**, right hand 1.06 m ahead of the hips (procedural) |

**Quality: good.** The face/hood survive the simplification; the authored clips are small and eerie and read well in
the sheets. Flaws: `run` is very fast and short (0.47 s) — at full speed the gown crumples into sharp folds
(visible in `01_run.png` side views); `glide` pose floats slightly with the hem off the ground by design; the
material is near-black (like the source) and will need a light (flashlight / a subtle emissive) to be seen at
night; no fingers (hands are one piece).

**Engine needs (not built — `src/enemies` is frozen).** An "apparition" behaviour: spawn at the edge of the
flashlight / between trees, play `idle` → `stare` (held) while the player looks; when looked away / after a timer,
**warp** (fade out, reposition closer or behind, fade in — `glide` for short visible approaches at ~1-2 m/s),
end in `lunge` (damage at 0.467 s if within ~1.2 m) or vanish. `run` for a sudden charge (play at timeScale
0.5-0.7 ≈ 3.5-4.8 m/s). Hitboxes (estimates, not verified in game): head bone `Head`, sphere r ≈ 0.12 m at
Head + 0.42 × (HeadTop_End − Head) (rest centre ≈ [-0.03, 1.63, 0.02]); torso capsule r ≈ 0.16 m Hips → Neck;
standard arm capsules; no leg proxies — a "skirt" capsule r ≈ 0.24 m from the hips to the floor instead.

Previews: `assets/raw/characters/hooded_horror_woman/preview/` (`00_rest.png`, `01_run.png`,
`02_idle_stare.png`, `03_glide_lunge.png`, `04_face_closeup.png`, `05_neck_check_solid.png`).

Re-run (~20 s, needs `npx` for the meshopt simplify):
```sh
/Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup --python tools/char_hooded.py -- \
  --src assets/raw/characters/hooded_horror_woman/terrifying_hooded_horror_woman.glb \
  --out public/models/characters/hooded_woman.glb      # --height 1.75 --simplify 0.5 --stats file.json
```

---

## Zombie soldier mutation → `public/models/characters/soldier_mutation.glb`

> **LICENCE: CC-BY-NC 4.0 — NON-COMMERCIAL. Must not ship in any commercial build of the game.** Fine for a
> private prototype; replace before release. Also note: the source contains mesh-group nodes named
> `0000_EDF_zombie_SK_143` … `0006_EDF_zombie_SK_155`, which hint the mesh may originate from another product
> ("EDF"); check provenance before relying on it.

**What it is.** A bald soldier in grey fatigues and black armour plates (skull decals on the chest plate and thigh
pouch), with a bloodied eye — and eight dark-red, suckered worms/tentacles bursting out of his shoulders, back,
chest and legs. Owner: *"a zombie soldier mutation GLB that has a zombie with worms coming out of him … They
animate for a second, wobble around, and he looks like he turns and then essentially turns into a zombie. That'd
be a cool guy to come up on at some sort of campsite."* and *"you find a random guy and you try and save him, but
then he turns into this guy, and you have to kill him. He's like a mini boss."* Role: special **encounter**.

**Source.** `assets/raw/characters/zombie_soldier_mutation/zombie_solider_mutation.glb`, "Zombie Soldier
Mutation" by **LostBoyz2078** (Sketchfab), **CC-BY-NC 4.0**.

| | |
|---|---|
| Stats | 21,417 triangles (not reduced — 7 primitives, worms are thin and would break), 7 materials, 124 joints (body `b_*`, 8 tentacle chains × 6, face bones), ≤ 4 weights, **4.61 MB**, 14 WebP textures (≤ 1024²; face 512²) |
| Materials | `Mat.6` fatigues (opaque), `Mat.5` armour/webbing + small emissive orange lamp (BLEND → **OPAQUE**: texture alpha is solid), `Mat.3` face skin + eyes (opaque), `Mat.2` teeth/mouth (opaque), `material` worm skin (opaque), `Mat.1` wound decals + red worm strands (BLEND → **MASK**), `Mat.4` skull decal (BLEND → **MASK**). Metallic 0, roughness 0.9 |
| Height | **1.80 m** to the top of the head (the tentacles reach 2.09 m). Hip height 0.97 m (ratio to Ch10 0.92) |
| Rig | Sketchfab suffixes stripped (`b_Hips_9` → `b_Hips`; `b_Head`, `b_Neck`, `b_Spine`, `b_Spine2`, `b_LeftArm`, `b_LeftLegUpper`, `b_LeftAnkle`, …; tentacles `Tentacle1_1..6` … `Tentacle8_*`). Wrapper transforms baked (no node scale) |

**Clip analysis (his own 6 s clip).** It is **one continuous, nearly looping performance with the worms already
out the whole time** (frame 0 ≈ frame 6; seam 15° on the body): 0-3 s he doubles over, clutches his chest and
convulses, worms thrashing; 3-6 s he straightens, throws his arms wide and head back while the worms writhe, then
returns to the start stance. Root motion ≈ 0 (2 cm). There is **no "human before" phase** in the source — so the
"turning" was authored on top: the tentacle chains are collapsed to scale 0.02 inside his body and then erupt.

| Clip | Length | Loop | What it shows |
|---|---|---|---|
| `survivor_idle` | 0.967 s | yes | **worms hidden** — a wounded soldier standing (source 0-0.5 s ping-ponged). Spawn state for "a guy at the campsite" |
| `mutate` | 6.0 s | no | the turn: still human, worms **erupt between 0.5 and 1.5 s** (authored scale-up), then the full convulse + burst performance |
| `convulse` | 3.0 s | no | source 0-3 s: doubling over, clutching, worms thrashing |
| `burst` | 3.0 s | no | source 3-6 s: arms flung wide, head back, worms writhing |
| `mutate_full` | 6.0 s | no (loops with a 15° seam) | the untouched source clip — usable as a "turned" writhing idle |
| `idle` `walk` `run` `attack` `attack_2` `scream` `death` `dying` | 4.1 / 4.03 / 0.8 / 2.5 / 4.63 / 2.8 / 2.8 / 3.3 s | idle/walk/run loop | Mixamo zombie set retargeted onto the `b_*` body; tentacles keep writhing (his own clip layered on, cycled). walk **0.321 m/s**, run **2.911 m/s** (in place); attack hit **1.067 s**, reach 0.90 m; attack_2 hit **1.467 s**, reach 0.70 m; death root [-0.14, -0.72, -0.97], dying [-0.17, -0.79, +1.16] |

**Retarget verdict: clean enough for a mini-boss (quality: ok).** Locomotion, attacks and both deaths read correctly
and nothing tears. Flaws: in `walk` the drooping Mixamo head sinks between the big shoulder plates (from the front the
face disappears into the armour); the finger rest pose is curled 90-136° away from Ch10's (corrected, but fists look
a bit stiff); in `dying`/`death` the worms poke through the ground on the last frames; armour plates ride up on the
overhead `attack_2`. Not added: `crawl`, `crawl_run`, `stand_up`, `bite*`, `agonize`, `transition` (not needed for
his role; add rows to `MIX_CLIPS` in `tools/char_soldier.py` to include them).

**Engine needs (not built).** An encounter script: place him at a campsite in `survivor_idle` (maybe with a
"help me" voice from the Creature Lab); on approach (~4-6 m) or on a timer play `mutate` (6 s, invulnerable or
damage-reduced while it plays), optional `scream`, then fight as a mini-boss with `walk`/`run`/`attack`/
`attack_2` and `death`/`dying`. Because the bones are `b_*`, the zombie hit code needs a bone alias table for him
(e.g. `{ b_Hips: 'Hips', b_Spine2: 'Spine2', b_Neck: 'Neck', b_Head: 'Head', b_LeftArm: 'LeftArm',
b_LeftForeArm: 'LeftForeArm', b_LeftHand: 'LeftHand', b_LeftLegUpper: 'LeftUpLeg', b_LeftLeg: 'LeftLeg',
b_LeftAnkle: 'LeftFoot', …right side… }` — `instantiate()` already supports `template.boneAlias`). Hitboxes
(measured from the rest mesh): head `b_Head` sphere **r 0.122 m**, centre [0.037, 0.092, 0] in the head bone's
local frame; torso capsule **r 0.212 m** `b_Hips` → `b_Neck` (bulky armour); tentacles cosmetic (no proxies).

Previews: `assets/raw/characters/zombie_soldier_mutation/preview/` (`00_rest.png`, `01_clip_0-3s.png`,
`02_clip_3-6s.png`, `03_segments.png`, `04_retarget_locomotion.png`, `05_retarget_attack_death.png`,
`06_retarget_closeup_solid.png`, `07_face_reveal.png`).

Re-run (~1 min):
```sh
/Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup --python tools/char_soldier.py -- \
  --src assets/raw/characters/zombie_soldier_mutation/zombie_solider_mutation.glb \
  --pack assets/raw/zombie/scary-zombie-pack --set2 assets/raw/zombie/mixamo-set2 \
  --out public/models/characters/soldier_mutation.glb \
  --segments convulse:0:3:0,burst:3:6:0 --reveal 0.5:1.5 --retarget all --tentacle-loop 0:6
```

---

## Humanity Reconstructed (MIR4) — held, not processed

`assets/raw/characters/humanity_reconstructed/humanity_reconstructed_mir4.glb` was **not opened or converted**.
It is listed on Sketchfab as CC-BY 4.0 by "Doctor A.", but its names (`Mon_BlackDragon31_*`, "MIR4") show it was
extracted from the commercial game MIR4, so the uploader cannot grant that licence. It must not go into the game.

The owner's design it inspired — **"the Reanimator"** boss: walks slowly, has a huge amount of health and its own
attacks, and mostly works through others — it raises zombies the player has already killed. The engine already
has the mechanism (`zombies.reviveNear(position, radius, n)` / `zombie.revive()`, unused). It needs an original or
properly licensed model.

Wishlist for that model (CC0 / CC-BY, rigged or rig-able humanoid):
- a tall (2.3-3 m), slow, imposing humanoid — priest / shaman / necromancer / plague-doctor silhouette, robes or
  a long coat, maybe a staff or a ribcage lantern; something that reads as "commander", not brute;
- bipedal with normal arms and legs so the Mixamo clip set can be retargeted (`char_mixamo.py` route) or a clean
  mesh for Mixamo's auto-rigger; under ~30k triangles, 1-2 materials, ≤ 2k textures;
- ideally a few extra clips: a "raise" / summoning gesture (arms up, 2-3 s), a slow walk, a staff slam;
  Mixamo has "Spell Casting", "Standing 2H Magic Attack", "Mutant Roaring" that would suit it;
- search terms: "necromancer", "lich", "cultist", "plague doctor", "undead priest" on Sketchfab (filter
  Downloadable + CC-BY), Poly Pizza, Quaternius (CC0 monster packs).

---

## Camp bosses

Every camp ends in a boss on its last wave. All seven share the state machine in `src/enemies/boss.js`. Names, sizes,
health and movesets are in `src/enemies/bossKinds.js`. Only models already in the game are used, scaled up and tinted.
The director brings the boss in once 40% of the wave is dead or after 22 s (25 s at Survivor Camp). When it dies, the
rest of the wave collapses. A solo death during the boss restarts that wave with a fresh boss.

| Camp | Boss | Health · height | What to do |
| --- | --- | --- | --- |
| Survivor Camp | [The Bloodthirsty](screenshots/boss-survivor.jpg) | 3500 · 2.9 m | Sidestep the charge and back out of the slam. |
| Generator | [The Blackout](screenshots/boss-generator.jpg) | 3000 · 2.6 m | It kills the power on arrival and at each phase. In the dark it takes 40% damage and walks 25% faster. Restarting the generator makes it kneel for 3.5 s. |
| Checkpoint Echo | [Ironhide](screenshots/boss-military.jpg) | 6500 · 3.3 m | Until phase 2 its plates let through 35% of small-arms body damage. The mounted gun and headshots do full damage. Its hits throw a gunner off the seat. |
| Lakeside | [The Drowned](screenshots/boss-lakeside.jpg) | 2900 · 2.7 m | It sinks, can't be hurt below ground, and erupts inside a [3 m ring](screenshots/boss-lakeside-ring.jpg) shown 1.15 s ahead. |
| Bridge | [The Toll Taker](screenshots/boss-bridge.jpg) | 3300 · 2.7 m | It charges from the start. One charge clears a whole barricade lane. Any crash makes it kneel for 2.8 s and take 160% damage. |
| Hunting Lodge | [The Houndmaster](screenshots/boss-lodge.jpg) | 2800 · 2.35 m | Tears off three boards per swing and fits the windows and stairs. Deal 220 damage during a howl to cancel its pack. |
| Fire Watchtower | [The Feller](screenshots/boss-watchtower.jpg) | 3600 · 3.6 m | Chops the supports, 9% integrity a swing, three swings per leg. Deal 200 damage before a swing lands to stop it. |

In co-op the host runs the fight. Guests receive the kind, state line and eruption ring in the enemy snapshot
(`src/net/horde.js`). To try one, enter a camp and press B, or start with `?skip=<camp>`.
`node tools/game_sim/bosses.mjs [camp]` plays every camp to its boss, a death and retry, and the clear.
`node tools/boss_check.mjs <url> [camp ...]` does the same in the real game with a running Vite server.

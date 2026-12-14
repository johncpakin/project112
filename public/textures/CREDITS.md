# Texture credits

All textures below are from [Poly Haven](https://polyhaven.com) and are licensed **CC0 1.0**
(public domain, no attribution required — credited here anyway). Downloaded via the Poly Haven
public API (`https://api.polyhaven.com/files/<asset_id>`), JPG maps, unmodified unless noted.

| File(s) | Asset | Source | Licence |
|---|---|---|---|
| `ground/forest_leaves_04_{diff,nor_gl,arm}_2k.jpg` | Forest Leaves 04 | https://polyhaven.com/a/forest_leaves_04 | CC0 |
| `ground/forrest_ground_01_{diff,nor_gl,arm}_1k.jpg` | Forrest Ground 01 | https://polyhaven.com/a/forrest_ground_01 | CC0 |
| `ground/dirt_{diff,nor_gl,arm}_1k.jpg` | Dirt (trail + camp packed earth) | https://polyhaven.com/a/dirt | CC0 |
| `bark/pine_bark_{diff,nor_gl,arm}_1k.jpg` | Pine Bark | https://polyhaven.com/a/pine_bark | CC0 |
| `rock/mossy_rock_{diff,nor_gl,arm}_1k.jpg` | Mossy Rock | https://polyhaven.com/a/mossy_rock | CC0 |
| `foliage/fir_twig_1k.png` | Fir Tree 01 — twig atlas (`fir_tree_01_twig_diff_1k.jpg` + `fir_tree_01_twig_alpha_1k.jpg`) | https://polyhaven.com/a/fir_tree_01 | CC0 |
| `foliage/fern_02_1k.png` | Fern 02 — frond atlas (`fern_02_diff_1k.jpg` + `fern_02_alpha_1k.jpg`) | https://polyhaven.com/a/fern_02 | CC0 |

Modifications: the two `foliage/*.png` files were made by merging each asset's diffuse JPG with
its alpha JPG into one RGBA PNG (`ffmpeg ... alphamerge`). No geometry from Poly Haven is used —
trees, rocks, logs, stumps, ferns and grass are generated procedurally in `src/world/`.

`arm` = packed AO (R) / Roughness (G) / Metalness (B).

## Camp textures (`camp/`, added for camps 2 + 3)

Downloaded from the Poly Haven public API at 1k, then downscaled to 512 px JPEG (quality 82) with
`sips` — night-time props don't need more. Raw 1k downloads are kept in `assets/raw/textures_c1/`.
All **CC0 1.0**.

| File(s) | Asset | Used for | Source | Licence |
|---|---|---|---|---|
| `camp/hessian_230_{diff,nor_gl,arm}_512.jpg` | Hessian 230 | sandbags (Checkpoint Echo) | https://polyhaven.com/a/hessian_230 | CC0 |
| `camp/rough_linen_{diff,nor_gl,arm}_512.jpg` | Rough Linen | tent canvas / tarp (normal + roughness only; colour is tinted olive) | https://polyhaven.com/a/rough_linen | CC0 |
| `camp/green_metal_rust_{diff,nor_gl,arm}_512.jpg` | Green Metal Rust | ammo crates, truck, jeep, olive steel | https://polyhaven.com/a/green_metal_rust | CC0 |
| `camp/dirty_concrete_{diff,nor_gl,arm}_512.jpg` | Dirty Concrete | jersey barriers, floodlight ballast blocks | https://polyhaven.com/a/dirty_concrete | CC0 |
| `camp/rusty_painted_metal_{diff,nor_gl,arm}_512.jpg` | Rusty Painted Metal | diesel generator housing, fuel drums, jerry cans | https://polyhaven.com/a/rusty_painted_metal | CC0 |

Total added: 15 files, 1.1 MB.

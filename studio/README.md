# Creature Lab

A local browser studio for designing zombie and creature voices for Zombie Forest. You record or import a
raw take, run it through several parallel layers (each with its own effect chain), mix and master it,
and export finished, game-ready files straight into the game's `public/audio/zombies/` folder.
A **creature** is a saved voice profile (layers, effects, macros, master) that any take can be run through.

Zero dependencies, works offline, Chrome is the target browser. Needs Node 24.

## Start it

```sh
npm run studio          # from the game repo: starts the server and opens the browser
# or
cd studio && npm start  # then open http://localhost:4748
```

`PORT=5000 npm start` picks another port. `npm test` (inside `studio/`) runs every test in `test/`.
mp3 and ogg exports use `ffmpeg` if it is on your PATH (`brew install ffmpeg`); without it those
exports fall back to WAV and the studio tells you so.

## Workflow

1. **Pick or duplicate a creature** in the library on the left (or start one from a preset).
2. **Record or import takes**: your own voice, an animal recording, foley (celery crunch, wet cloth…).
   No mic? The built-in demo takes work too.
3. **Shape it**: add layers, build each layer's effect chain, use the macros (size, humanity,
   aggression, demonic, decay…) for broad strokes, then set the master.
4. **Export variations** into the game: name them by category (`attack_01`, `attack_02`, `idle_01`…).
   Each export updates the game's manifest automatically.

## Where files land

| What | Where |
| --- | --- |
| Creature profiles | `studio/creatures/<id>.json` |
| Raw takes | `studio/takes/<creatureId>/*.wav` |
| Exported sounds | `public/audio/zombies/<creatureId>/<category>_NN.(wav\|mp3\|ogg)` |
| Manifest | `public/audio/zombies/manifest.json` |
| Deleted anything | `studio/.trash/<timestamp>-<name>` |

Nothing is ever hard-deleted: deleting a creature, take or export (or overwriting an export) moves the
old file into `studio/.trash/`. That folder is safe to empty or delete whenever you like.

## Manifest format

Rebuilt from what is on disk after every export or delete. The category is the file name up to its
last `_NN`.

```json
{
  "version": 1,
  "creatures": {
    "shambler-01": {
      "name": "Shambler",
      "gameType": "shambler",
      "sounds": {
        "attack": ["attack_01.wav", "attack_02.mp3"],
        "idle": ["idle_01.ogg"]
      }
    }
  }
}
```

## Using the sounds in the game

A sketch of how game code could load the manifest and pick a random sound for a zombie type and
category (Vite serves `public/` at the site root):

```js
let manifest = null;
export async function loadZombieSounds() {
  manifest = await fetch('audio/zombies/manifest.json').then((r) => r.json());
}

// e.g. randomZombieSound('runner', 'attack') -> 'audio/zombies/runner-02/attack_03.mp3'
export function randomZombieSound(gameType, category) {
  const pool = [];
  for (const [id, c] of Object.entries(manifest?.creatures ?? {})) {
    if (c.gameType !== gameType) continue;
    for (const file of c.sounds[category] ?? []) pool.push(`audio/zombies/${id}/${file}`);
  }
  return pool.length ? pool[Math.floor(Math.random() * pool.length)] : null;
}

// with three.js positional audio:
// new THREE.AudioLoader().load(randomZombieSound('shambler', 'idle'), (buf) => { sound.setBuffer(buf); sound.play(); });
```

## Server API

All routes are on `http://localhost:4748` (bound to 127.0.0.1 only). Ids and file names are limited to
`a-z 0-9 _ -`; writes from non-localhost origins are refused; request bodies are capped at 200 MB.

```
GET    /api/info                                   { gameTypes, exportDir, ffmpeg }
GET    /api/creatures                              [doc, …]
PUT    /api/creatures/:id                          save doc
DELETE /api/creatures/:id                          doc + takes to .trash
POST   /api/creatures/:id/duplicate?to=&name=      copy doc + takes
POST   /api/takes/:creatureId?name=                body WAV → { file }
GET    /takes/:creatureId/:file
DELETE /api/takes/:creatureId/:file
GET    /api/exports/:creatureId                    [{ file, category, size, mtime }]
POST   /api/exports/:creatureId?name=&format=wav|mp3|ogg   body WAV → { file, fallback? }
DELETE /api/exports/:creatureId/:file
GET    /exports/:creatureId/:file
```

Test/dev overrides: `STUDIO_DATA_DIR` (where `creatures/`, `takes/`, `.trash/` live),
`STUDIO_EXPORT_DIR` (export root), `FFMPEG` (path to ffmpeg, or `none`).

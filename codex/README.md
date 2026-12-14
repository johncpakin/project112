# The Zombie Forest Codex

A local web app and database for everything in Zombie Forest: every idea (with the owner's own words), what is
already in the game (real numbers read from the game files), what is being built, the roadmap, decisions, open
questions, assets and their licences, the map, a 3D bestiary and armoury, and the Creature Lab voices.

Zero npm dependencies (Node 24 built-ins: `node:http`, `node:sqlite`, `node:fs`), plain ES modules in the
browser, no build step, works offline. Same philosophy as the Creature Lab in `studio/`.

## Start it

```sh
npm run codex                 # from the game folder: starts the server and opens http://localhost:4750
# or
cd codex && npm start         # then open http://localhost:4750
PORT=4751 npm run codex       # another port
```

The server binds to 127.0.0.1 only. If the database is missing it rebuilds itself from `data/export.json`, and
if that is missing too it runs the seed. `cd codex && npm test` runs the tests.

Keys: **⌘K** or **/** searches everything · **N** jumps to the capture box · **⌘Enter** saves the editor.

## The pages

| Page | What it is |
|---|---|
| Overview | Counts by kind and status, **Codex vs the game** (the drift check, below), what is playable, what is in progress, open questions, recent changes |
| Board | Every entry by status (idea → planned → in progress → playable → done, plus parked). Drag cards between columns |
| Roadmap | Done stages and lanes, what is being worked on **now** (horizon id `tonight`, kept for old exports), and a **proposed** near / next / later order for the backlog (marked "proposal", with the reasoning). Drag to re-plan |
| Map | Seven routes, fourteen small camps and two crossings. The `world` map uses game coordinates. The `spider` diagram spaces routes evenly. Drag nodes to adjust either view independently, connect places or add entries to new maps. |
| Bestiary | Zombies, bosses and character models with a 3D viewer (orbit, clip dropdown, speed), numbers, behaviour, voice coverage. Character models are split into **in the game** (the four live random skins + the boss), **prepared special models** (game-ready files the game does not use yet: the hooded apparition, the soldier mutation) and other downloads |
| Armoury | Weapons with live stats from `src/weapons/defs/`, the gun rig in 3D, and every sound file playable |
| Creature voices | Live view of the Creature Lab: creatures, their exported sounds (playable), what each enemy has and still needs, how sounds reach the game, the preset art |
| Assets & credits | Every model/sound/texture with licence, author, source. Non-commercial and unclear ones are listed first and tinted |
| A gallery per kind | Cards with filters (status, tag, text) and sorting; "New …" button |
| Entry page | Summary, the owner's words, notes (markdown), typed details, links, attached assets, map placement, image, 3D model, live numbers from the game files, voice coverage. Status/priority change in place; Edit for everything else |

**Adding things:** the capture box at the top of every page saves an idea with just a title (Enter), or
Shift+Enter / "Notes…" for kind, status, notes and tags. Every entry can be edited, re-kinded, linked,
given an image (stored in `data/media/`) and deleted.

## Files

```
codex/
  server.js          HTTP server + JSON API (read-only mounts listed below)
  seed.js            seed / import CLI (see below)
  lib/store.js       the data layer: SQLite schema, CRUD, links, assets, maps, change log, export/import, seed rules
  lib/game.js        live read-only views of the game: enemy/weapon/game configs, anims manifest, tuning,
                     Creature Lab creatures/presets/exports, src/audio voice config, studio ping
  shared/kinds.js    THE SCHEMA: kinds and their typed fields, statuses, priorities, relations (used by server + browser)
  seed/ideas.js      the owner's idea dump of 2026-12-12, one entry per idea, his words in `reaction`
  seed/existing.js   what exists today, pulled from the real game files at seed time
  seed/plan.js       roadmap (stages, lanes, proposed order), decisions, open questions, performance entries
  seed/maps.js       map layouts (world + spider) and which Creature Lab art goes with which creature
  seed/revisions.js  one-off seed revisions for links / map positions between entries that already exist
  lib/drift.js       the drift check (seed dry run + coverage + export parity); `seed.js --check`, GET /api/drift
  public/            the web app (index.html, style.css, app/*.js, app/views/*.js, app/viewer.js)
  data/codex.db      the database (git-ignored; rebuilt from export.json)
  data/export.json   the whole database as readable JSON, rewritten after every change (private)
  data/media/        uploaded images (private)
  data/sketch.json   optional private credit and stable IDs for the original map
  test/              node:test suites (store + seed, server + path safety)
```

Read-only mounts served by the server: `/game/` = the game's `public/`, `/lab/presets/` = `studio/public/img/presets`,
`/lab/creatures/` = `studio/creatures/*.json`, `/vendor/three/` = three.js from the repo's `node_modules` (for the
3D viewer, offline). Nothing outside `codex/data/` is ever written.

## The database

SQLite (`node:sqlite`). Tables:

- `entries` — `slug` (unique id in URLs), `kind`, `title`, `summary`, `body` (markdown), `status`, `priority` (0–3),
  `tags` (JSON list), `fields` (JSON: the kind's typed fields), `source` (where the idea came from), `reaction`
  (the owner's own words), `image`, `sort`, `seed_hash`, `created_at`, `updated_at`
- `links` — `from` → `to` with a relation: uses, part-of, variant-of, blocks, spawns, located-at, leads-to, voices,
  model-for, animates, answers, inspired-by, replaces, related (+ a note)
- `assets` — path, type, title, licence, author, source URL, `commercial_ok` (yes / no / unknown), notes;
  `entry_assets` attaches them to entries
- `map_nodes` — (map, entry, x, y); a map is just a name, an entry can sit on several maps
- `changes` — the change log; `seed_tombstones` — seeded entries you deleted (so the seed never brings them back)

### Add a kind or a field

Edit `shared/kinds.js` and reload the page. Fields live in the `fields` JSON column, so **no migration is needed**.
Field types: `text`, `longtext` (markdown), `number`, `bool`, `select` (with `options`), `list`, `ref` (another
entry's slug), `kv` (key → value table, e.g. stats), `url`, `path` (a file in the game's `public/`; a `.glb` path
in a `model` field turns on the 3D viewer). New statuses or relations go in the same file.

## Seed, export, import

```sh
node codex/seed.js                     # add / refresh seeded entries — safe to re-run any time
node codex/seed.js --routes-only       # update both maps and their entries, keeping unrelated data intact
node codex/seed.js --import            # rebuild the database from codex/data/export.json
node codex/seed.js --import other.json # … from another export
node codex/seed.js --check             # drift check: writes nothing, exit code 1 if the Codex is behind the game
node codex/seed.js --reset --yes       # throw the database away and seed from scratch (not needed for updates)
```

Re-running the seed never overwrites your work:
- an entry you edited in the Codex is left alone (its content no longer matches what the seed wrote);
- an entry you deleted stays deleted (tombstone);
- an untouched seeded entry is refreshed — e.g. new numbers after someone changes `src/enemies/config.js`;
- links, map positions and asset attachments are only added together with a newly created entry;
- **revisions** (`seed/revisions.js`) cover links and map moves between entries that already exist. Each runs once per
  database and is recorded in the change log (so it survives export / import); it never re-adds a link removed in
  the Codex and only moves a map node that still sits exactly where an earlier seed put it.

### Project patch notes

[CHANGELOG.md](../CHANGELOG.md) records project changes. The Codex **Change log** page records database edits. A future nightly review can use the two together.

1. Run `node tools/patch-notes.mjs` from the game folder to read the notes as JSON. Each heading supplies a stable `id`. Compare IDs with the last successful review, including earlier dates to catch late additions. Skip entries with `codex` set to `none`.
2. Read the referenced files and compare the current game to each suggested Codex entry. Run `node codex/seed.js --check` for a read-only drift report. It checks seeded data and coverage. It cannot verify every hand-written description.
3. Review the relevant seed text, assets and links. Preserve owner edits, deleted entries and custom map positions. Use the normal seed workflow below for approved updates. Avoid resets and imports during routine sync.
4. Recheck drift and run `npm test --prefix codex`. Report unrelated drift or conflicts separately. Record only successfully reconciled IDs in private state under `codex/data/`, so retries can revisit unresolved entries without duplicating work.

These commands do not schedule a job. Keep exports, private source notes and sync state off the public remote.

### Keeping the Codex in step with the game

The seed reads the game files (enemy / game / weapon configs, the animation manifest, `public/models/characters/
characters.json`, `src/world/routes.js`, `MOUNTED_GUN`, the Creature Lab), so when other sessions
change the game, `node codex/seed.js` refreshes every entry you have not edited. To see whether that is needed:

```sh
node codex/seed.js --check     # or look at "Codex vs the game" on the Overview page (GET /api/drift)
```

It runs the seed on an in-memory copy and reports what it would create or refresh, unapplied revisions, things in
the game with **no entry at all** (manifest characters, prepared special models, Creature Lab creatures, weapon
defs, camps, trails), and whether `data/export.json` matches the database. Two notes never fail the check because
they need a person, not a re-seed: entries you edited while the game moved on, and seeded entries whose source file
is gone. Hand-written facts (status of built work, owner approval, remaining polish) live in `seed/*.js`; update them
there when a lane lands, with the evidence (doc or file) in the text — never mark work done ahead of it.

`data/export.json` is rewritten after every change: entries sorted by slug with a fixed key order, so comparisons between private backups
show exactly what changed. The export button in the sidebar downloads the same thing; "database backup"
downloads the SQLite file.

Back up `data/export.json`, `data/media/` and any local `data/sketch.json` privately. The public repository excludes the local `data/` folder. To restore: `node codex/seed.js --import` (or just delete
`data/codex.db` and start the server).

## Creature Lab integration

The Codex reads the studio's files live (never copies, never writes): `studio/creatures/*.json`, the preset list
in `studio/public/dsp/presets.js` and its art, `public/audio/zombies/manifest.json` and the exported files, and the
game's voice config in `src/audio/config.js`. It pings `127.0.0.1:4748/api/info` to show whether the studio is
running, and shows `npm run studio` if not — it never starts the studio. "Open in Creature Lab" opens
`http://localhost:4748`; the studio has no URL parameter for selecting a creature yet, so pick it in its library.

How a creature's sounds reach a zombie (from `src/audio/zombieVoices.js`): per zombie at spawn, first match wins —
`mapping.byCharacter` → `mapping.byType` → every creature whose `gameType` equals the zombie's type → `mapping.fallback`
(borrowed, re-pitched) → procedural placeholders → silence. Categories fall back through the alias list in
`src/audio/config.js`, and a category answers to its first word (`roar_big_01` plays for `roar`).

## API (all JSON, 127.0.0.1 only; writes from non-localhost origins are refused)

```
GET    /api/entries?kind=&status=&tag=&q=     list            POST /api/entries            create
GET    /api/entries/:slug                     full entry      PATCH /api/entries/:slug     update   DELETE …  delete
POST   /api/links {from,to,relation,note}                     DELETE /api/links/:id
GET    /api/assets   POST /api/assets   PATCH /api/assets/:id   DELETE /api/assets/:id
POST   /api/entries/:slug/assets {asset_id|path, role}        DELETE /api/entries/:slug/assets/:assetId
GET    /api/maps   GET /api/maps/:map   PUT /api/maps/:map/nodes/:slug {x,y}   DELETE /api/maps/:map/nodes/:slug
POST   /api/media?entry=:slug   (raw PNG/JPEG/WebP/GIF body)  -> { path }, sets the entry image
GET    /api/stats  /api/changes?limit=  /api/tags  /api/export  /api/backup
GET    /api/game/live   (enemy/weapon/game/look configs, anims)   GET /api/game/files   GET /api/lab
```

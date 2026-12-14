// Seed part 2: what exists in the game today, read from the real files at seed time (so a re-seed picks up
// changes other sessions make to the configs). Hand-written text here only covers what the files cannot say.
import * as G from '../lib/game.js';

const GAME = 'game files';
const BRIEF = 'overnight brief, 2026-12-12';
const fmt = (n) => (typeof n === 'number' ? String(Math.round(n * 1000) / 1000) : String(n));
const range = (v) => (Array.isArray(v) ? `${fmt(v[0])}–${fmt(v[1])}` : fmt(v));

// manifest character key -> Codex slug (Lane D's skins keep the slugs they were filed under as downloads)
const CHAR_SLUG = { girl: 'char-zombie-girl', possessed: 'char-possessed-undead' };

// regular zombie types: things the config cannot tell us
const TYPE_TEXT = {
  shambler: { title: 'Shambler', summary: 'The standard slow walker. Most of every wave.', tier: 'common', counter: 'Headshots (×3). Leg damage can drop it to a crawl.' },
  runner: { title: 'Runner', summary: 'Fast sprinter that arrives from wave 3. Low health, high pressure.', tier: 'common', counter: 'Track it early; it covers 40 m in ~10 s.' },
  crawler: { title: 'Crawler', summary: 'Low, scrambling crawler that lunges when close. Arrives from wave 2.', tier: 'common', counter: 'Aim low. It bursts to 2.3 m/s inside 7 m.' },
};

export async function existingEntries(P) {
  const entries = []; const assets = []; const warnings = [];
  const add = (e) => entries.push({ source: GAME, ...e });

  const en = await G.readEnemies(P);
  const ga = await G.readGame(P);
  const we = await G.readWeapons(P);
  const lo = await G.readLook(P);
  const anims = G.readAnims(P);
  const charIndex = G.readCharacterIndex(P);
  const layout = G.readWorldLayout(P);
  for (const r of [en, ga, we, lo, layout]) if (r.error) warnings.push(r.error);

  // ---------- zombie types + boss ----------
  const types = en.types || {};
  const chars = en.characters || {};
  // Regular skins, as src/enemies picks them: CHARACTERS (with weight > 0, not lazy) plus every other non-boss
  // character in the animation manifest at SETTINGS.skins.weights[k] ?? SETTINGS.skins.defaultWeight.
  const skinCfg = en.settings?.skins || {};
  const skinWeights = {};
  for (const [k, c] of Object.entries(chars)) if (!c.lazy && c.weight > 0) skinWeights[k] = skinCfg.weights?.[k] ?? c.weight;
  for (const k of Object.keys(anims?.characters || {})) {
    if (k in skinWeights || chars[k]?.lazy || k === 'boss' || chars[k]?.weight === 0) continue;
    skinWeights[k] = skinCfg.weights?.[k] ?? skinCfg.defaultWeight ?? 0.35;
  }
  const skinTotal = Object.values(skinWeights).reduce((a, b) => a + b, 0) || 1;
  const skinShare = (k) => `${Math.round((100 * (skinWeights[k] || 0)) / skinTotal)} %`;
  const regularModel = Object.entries(skinWeights).sort((a, b) => b[1] - a[1]).map(([k, w]) => [k, { weight: w, file: anims?.characters?.[k]?.file || chars[k]?.file || '' }]);
  const charSlug = (k) => CHAR_SLUG[k] || `char-${k}`;
  for (const [id, t] of Object.entries(types)) {
    if (t.boss) continue;
    const tx = TYPE_TEXT[id] || { title: id[0].toUpperCase() + id.slice(1), summary: `Enemy type "${id}" from src/enemies/config.js.`, tier: 'common' };
    const clips = [t.moveClip, t.burstClip, ...(t.attacks || []).map((a) => a.clip)].filter(Boolean);
    add({
      slug: `zombie-${id}`, kind: 'zombie', title: tx.title, status: 'playable', priority: 2, tags: ['in-game', 'enemy-type'], summary: tx.summary,
      fields: {
        game_type: id, tier: tx.tier, counter: tx.counter || '',
        model: regularModel[0] ? `models/${regularModel[0][1].file.replace(/^models\//, '')}` : '',
        anims: [...new Set(clips)],
        behaviour: [
          `Chases at ${range(t.speed)} m/s using the \`${t.moveClip}\` clip${t.burstClip ? `, bursting to ${t.burstSpeed} m/s (\`${t.burstClip}\`) inside ${t.burstRange} m` : ''}.`,
          `Attacks: ${(t.attacks || []).map((a) => `\`${a.clip}\` (${Math.round(a.weight * 100)} %, ×${a.damageScale} damage)`).join(', ')}.`,
          t.screamChance ? `Screams on first sighting ${Math.round(t.screamChance * 100)} % of the time.` : 'Never screams.',
          t.crawler ? 'Moves on all fours.' : '',
        ].filter(Boolean).join(' '),
        stats: {
          'health (hp)': t.hp, damage: t.damage, 'speed (m/s)': range(t.speed), 'wander speed': t.wanderSpeed, 'attack range (m)': t.attackRange,
          'attack cooldown (s)': range(t.attackCooldown), 'turn rate (rad/s)': t.turnRate, 'scream chance': t.screamChance,
        },
      },
      body: `Numbers from \`src/enemies/config.js\` (TYPES.${id}) at seed time. The entry page also shows the **live** values from the file.

Skins it can spawn as (random per zombie, share of spawns): ${regularModel.map(([k]) => `**${k}** (${skinShare(k)})`).join(', ')}.${t.personalities ? `

Personalities rolled at spawn (\`TYPES.${id}.personalities\`): ${Object.entries(t.personalities).map(([p, w]) => `${p} ${Math.round(w * 100)} %`).join(', ')}. Knock-down chance per hit burst: ${t.knockdown ?? 0} (before the hit-part / damage multipliers). Details: \`docs/ANIMATIONS.md\` "How the game uses the clips".` : ''}`,
      links: [...regularModel.map(([k]) => ['uses', charSlug(k)])],
    });
  }
  const bossT = types.boss; const bs = en.settings?.boss; const gb = ga.game?.camp?.boss;
  if (bossT) {
    add({
      slug: 'boss-bloodthirsty', kind: 'boss', title: gb?.name || 'The Bloodthirsty', status: 'playable', priority: 3, tags: ['in-game', 'camp-1', 'boss'],
      summary: `Camp 1's wave-${gb?.wave ?? 5} boss: a 2.9 m brute with a claw swipe, charges from phase 2, a ground slam that calls runners, and three phases.`,
      fields: {
        game_type: 'boss', arena: 'Camp 1 (Survivor camp), wave 5', model: 'models/zombie_boss.glb',
        abilities: [
          `Claw swipe (${bs?.swipe?.damage ?? '?'} damage, reach ${bs?.swipe?.reach ?? '?'} m, knock-back)`,
          `Charge (${bs?.charge?.speed ?? '?'} m/s, ${bs?.charge?.damage ?? '?'} damage) from phase 2; crashing into a tree or tent stuns it ${bs?.charge?.crashStagger ?? '?'} s`,
          `Ground slam at the 66 % / 33 % thresholds (${bs?.slam?.damage ?? '?'} damage, radius ${bs?.slam?.radius ?? '?'} m) that calls ${range(bs?.slam?.adds)} runners`,
          'Enrage in phase 3: faster, blood-red glow',
          `Roars at the tree line for ${bs?.introTime ?? '?'} s before walking in`,
        ],
        phases: (bs?.phases || []).map((p, i) => `Phase ${i + 1}: walk ${p.walkSpeed} m/s, swipe every ${range(p.swipeCooldown)} s${p.chargeCooldown ? `, charge every ${range(p.chargeCooldown)} s` : ', no charge'}`).join('\n'),
        stats: {
          'health (hp)': bossT.hp, 'height (m)': bs?.height, 'swipe damage': bs?.swipe?.damage, 'charge damage': bs?.charge?.damage,
          'slam damage': bs?.slam?.damage, 'headshot ×': bs?.headshotMultiplier, 'max share of hp per hit': bs?.maxHitFraction, 'phase thresholds': (bs?.thresholds || []).join(' / '),
        },
      },
      body: `Numbers from \`src/enemies/config.js\` (TYPES.boss, SETTINGS.boss) and \`src/game/config.js\` (GAME.camp.boss) at seed time.

It arrives once ${Math.round((gb?.triggerKillFrac ?? 0.4) * 100)} % of wave ${gb?.wave ?? 5}'s regulars are dead or ${gb?.triggerTime ?? 25} s in, from the side opposite the trail entrance. The camp ammo boxes restock once when it appears.`,
      links: [['located-at', 'camp-survivor'], ['uses', 'char-boss']],
    });
  }

  // ---------- characters ----------
  // Every character in the animation manifest is a regular skin (or the boss). Lane D's skins keep the Codex
  // slugs they were filed under as downloads (CHAR_SLUG), so their links and history carry over.
  const CHAR_TEXT = {
    ch10: { title: 'Ch10 (Mixamo zombie)', author: 'Mixamo (Adobe)', licence: 'Mixamo terms (royalty-free, incl. commercial, inside a project)', ok: true, url: 'https://www.mixamo.com', raw: 'assets/raw/zombie/scary-zombie-pack/Ch10_nonPBR.fbx', use: 'Second body type for variety. Near-black skin reads poorly at night.' },
    deadman: { title: 'Deadman (Sketchfab "Zombie")', author: 'David Glynch', licence: 'SKETCHFAB Standard (not CC — check terms)', ok: null, url: 'https://sketchfab.com/3d-models/zombie-6ff73b06cf63405d9557720c78cf5e0c', raw: 'assets/raw/zombie/sketchfab/zombie.glb', use: 'The default zombie look: emaciated, gory, reads well in moonlight.' },
    boss: { title: 'Bloodthirsty Zombie Monster', author: 'ItsKrish7', licence: 'CC-BY-4.0', ok: true, url: 'https://sketchfab.com/3d-models/bloodthirsty-zombie-monster-313d82df029e49afb6d4ebc6ac00bc16', raw: 'assets/raw/zombie/boss/bloodthirsty_zombie_monster.glb', use: 'The Bloodthirsty, Camp 1 boss. Static scan, rigged here with the Mixamo skeleton.' },
    girl: { title: 'Zombie woman ("Zombie Girl Kurniawan")', author: 'Decentralized', licence: 'CC-BY-4.0', ok: true, url: 'https://sketchfab.com/3d-models/zombie-girl-kurniawan-walk-in-circle-bde425f5764a440bbb344f9a96e033d6', raw: 'assets/raw/characters/zombie_girl/zombie_girl_kurniawan_walk_in_circle.glb', use: 'Third regular skin (Lane D), so hordes are not all men. 1.68 m; all 16 common clips.', source: BRIEF,
      polish: ['Hair is rigid (no hair bones).', 'Eyes are their own material (`girl_eyes`) but do not glow yet — needs a small `src/enemies/assets.js` change (docs/CHARACTERS.md).', 'Her natural walk is slower, so chasing shamblers animate ~10 % fast; a per-skin walk play-rate cap would fix it.', 'Dark trousers + grey skin read dark at night, like Ch10.'] },
    possessed: { title: 'Possessed undead', author: 'giantSwing', licence: 'CC-BY-4.0', ok: true, url: 'https://sketchfab.com/3d-models/possessed-undead-7394bdf26d664810b42b83153411cf74', raw: 'assets/raw/characters/possessed_undead/possessed_undead.glb', use: 'Fourth regular skin (Lane D): gaunt, skinless, glowing red veins. 1.85 m; all 16 common clips plus his own twitchy idle (`original`).', source: BRIEF,
      polish: ['Shoulders / upper arms bulge a little in the big swings.', 'In `walk` the long neck and hunched shoulders swallow the head seen from behind.', 'Slower natural walk: chasing shamblers animate ~30 % fast (per-skin play-rate cap).'] },
  };
  for (const [key, c] of Object.entries(anims?.characters || {})) {
    const t = CHAR_TEXT[key] || { title: key, licence: '', ok: null, use: '' };
    const slug = charSlug(key);
    const skin = key in skinWeights;
    add({
      slug, kind: 'character', title: t.title, status: 'playable', priority: 2, ...(t.source ? { source: t.source } : {}),
      tags: ['in-game', 'zombie-model', ...(skin ? ['skin'] : []), ...(t.ok === null ? ['licence-check'] : [])],
      summary: skin ? `${t.use} Live random skin: ${skinShare(key)} of regular spawns.` : t.use,
      fields: {
        model: c.file, role: key === 'boss' ? 'boss' : 'skin', ...(skin ? { spawn_share: `${skinShare(key)} (weight ${skinWeights[key]})` } : {}),
        raw: t.raw, author: t.author, licence: t.licence, commercial_ok: t.ok, source_url: t.url,
        stats: { 'height (m)': c.height, triangles: c.triangleCount, joints: c.boneCount, clips: (c.clips || []).length },
        clips: (c.clips || []).map((x) => x.name), intended_use: t.use,
      },
      body: `From \`public/models/zombie.anims.json\` (characters.${key}). Details: \`docs/ANIMATIONS.md\`${t.source ? ' and `docs/CHARACTERS.md`' : ''}.${skin ? ` Every regular zombie type can spawn with this skin (weights: \`CHARACTERS\` / \`SETTINGS.skins\` in \`src/enemies/config.js\`).` : ''}${t.ok === null ? '\n\n**Licence check:** the raw file embeds "SKETCHFAB Standard", which is not CC0 / CC-BY (the project rule). It is the default zombie look, so confirm the terms before any release.' : ''}${t.polish ? `\n\n**Remaining polish** (from the intake report):\n${t.polish.map((x) => `- ${x}`).join('\n')}` : ''}`,
      links: t.source ? [['related', 'skins-randomisation']] : undefined,
    });
    assets.push({ path: `public/${c.file}`, type: 'model', title: t.title, licence: t.licence, author: t.author, source_url: t.url, commercial_ok: t.ok, notes: t.use, entry: slug });
  }
  // Special models (Lane D): game-ready files in public/models/characters/ that the game does not use yet.
  const SPECIAL = {
    hooded_woman: { slug: 'char-hooded-horror', title: 'Terrifying hooded horror woman', raw: 'assets/raw/characters/hooded_horror_woman/terrifying_hooded_horror_woman.glb', url: 'https://sketchfab.com/3d-models/terrifying-hooded-horror-woman-f59d17be392f4494a5b85d927df48ffd',
      use: 'The warping forest demon (owner\'s idea). Prepared as an apparition: idle, stare (held), glide, lunge and her own frantic run.',
      engine: 'An "apparition" behaviour in `src/enemies`: appear at the edge of the flashlight, idle → stare while watched, warp closer when looked away (fade out / in, `glide` for short approaches), end in `lunge` (hit at 0.467 s) or vanish; `run` for a sudden charge. Hitbox estimates are in docs/CHARACTERS.md.',
      polish: ['Near-black material: needs the flashlight or a subtle emissive to be seen at night.', 'At full speed `run` crumples the gown into sharp folds.', 'No fingers (hands are one piece).'],
      links: [['model-for', 'zombie-hooded-demon']] },
    soldier_mutation: { slug: 'char-soldier-mutation', title: 'Zombie soldier mutation', raw: 'assets/raw/characters/zombie_soldier_mutation/zombie_solider_mutation.glb', url: 'https://sketchfab.com/3d-models/zombie-solider-mutation-130fb9117ba647359cc6309a12fb32ee',
      use: 'A soldier with worms coming out of him who turns into a zombie — an encounter / mini-boss at a campsite. Prepared with survivor_idle (worms hidden), mutate (the turn) and a retargeted zombie set.',
      engine: 'An encounter script: place him at a campsite in `survivor_idle`, play `mutate` (6 s) on approach or a timer, then fight him as a mini-boss with walk / run / attack / attack_2 / death. Needs a bone alias table for his `b_*` bones (`template.boneAlias` already exists).',
      polish: ['In `walk` the head sinks between the shoulder plates.', 'Worms poke through the ground on the last death frames.', 'Provenance: mesh-group names hint at another product ("EDF") — check before relying on it.'],
      links: [['model-for', 'enc-soldier-mutation']] },
  };
  for (const c of charIndex) {
    const t = SPECIAL[c.id];
    if (!t || c.role === 'skin') continue;
    const nc = c.commercialOk === false;
    add({
      slug: t.slug, kind: 'character', title: t.title, status: 'planned', priority: 2, source: BRIEF,
      tags: ['special-model', 'prepared', 'not-in-game-yet', c.role, ...(nc ? ['non-commercial'] : [])],
      summary: `Game-ready file (\`${c.file}\`, ${c.role}); the game does not use it yet. ${t.use}`,
      fields: {
        model: c.file, role: c.role, raw: t.raw, author: c.author, licence: c.licence, commercial_ok: c.commercialOk, source_url: t.url,
        stats: { 'height (m)': c.height, 'file size (MB)': Math.round((c.sizeBytes / 1048576) * 100) / 100, clips: (c.clips || []).length },
        clips: (c.clips || []).map((x) => x.name), intended_use: t.use,
      },
      body: `Converted by Lane D into \`public/${c.file}\` (index: \`public/models/characters/characters.json\`, report: \`docs/CHARACTERS.md\`). Open it in the 3D viewer above.

**What the game still needs:** ${t.engine}

**Remaining polish:**
${t.polish.map((x) => `- ${x}`).join('\n')}${nc ? '\n\n**Non-commercial licence (CC-BY-NC).** Fine for a free prototype; must be replaced before any commercial build.' : ''}`,
      links: t.links,
    });
    assets.push({ path: `public/${c.file}`, type: 'model', title: t.title, licence: c.licence, author: c.author, source_url: t.url, commercial_ok: c.commercialOk, notes: `Prepared ${c.role}; not used by the game yet.`, entry: t.slug });
    assets.push({ path: t.raw, type: 'model (raw)', title: t.title, licence: c.licence, author: c.author, source_url: t.url, commercial_ok: c.commercialOk, notes: t.use, entry: t.slug });
  }
  // raw downloads (girl / possessed raw files keep their asset records)
  assets.push(
    { path: CHAR_TEXT.girl.raw, type: 'model (raw)', title: CHAR_TEXT.girl.title, licence: 'CC-BY-4.0', author: 'Decentralized', source_url: CHAR_TEXT.girl.url, commercial_ok: true, notes: 'Converted to public/models/zombie_girl.glb.', entry: 'char-zombie-girl' },
    { path: CHAR_TEXT.possessed.raw, type: 'model (raw)', title: CHAR_TEXT.possessed.title, licence: 'CC-BY-4.0', author: 'giantSwing', source_url: CHAR_TEXT.possessed.url, commercial_ok: true, notes: 'Converted to public/models/zombie_possessed.glb.', entry: 'char-possessed-undead' },
  );
  {
    const raw = 'assets/raw/characters/humanity_reconstructed/humanity_reconstructed_mir4.glb'; const url = 'https://sketchfab.com/3d-models/humanity-reconstructed-mir4-372b74b55c384aa682552ab556ace091';
    const licence = 'Listed CC-BY-4.0, but appears extracted from the commercial game MIR4'; const title = 'Humanity Reconstructed (Mir4) — ON HOLD';
    const use = 'Design reference only for The Reanimator boss. Not to be put in the game.';
    add({
      slug: 'char-humanity-reconstructed', kind: 'character', title, status: 'parked', priority: 0, source: BRIEF,
      tags: ['downloaded', 'not-in-game', 'non-commercial', 'hold'], summary: use,
      fields: { raw, author: 'Doctor A. (uploader)', licence, commercial_ok: false, source_url: url, stats: { triangles: '13k', joints: '39 incl. wings', clips: '14 (4 attacks, 3 intros, run, 6 skills)' }, intended_use: use, hold: true, role: 'reference' },
      body: 'Raw download; Lane D did **not** open or convert it. **HOLD:** the clip and node names (`Mon_BlackDragon31_*`, "MIR4") indicate it was extracted from the commercial game MIR4. Do not put it in the game; The Reanimator needs an original or properly licensed model (wishlist in `docs/CHARACTERS.md`).',
      links: [['inspired-by', 'boss-reanimator']],
    });
    assets.push({ path: raw, type: 'model (raw)', title, licence, author: 'Doctor A. (uploader)', source_url: url, commercial_ok: false, notes: 'HOLD — appears ripped from MIR4. Not for the game.', entry: 'char-humanity-reconstructed' });
  }
  add({
    slug: 'char-fp-arms', kind: 'character', title: 'Original first-person arms ("FP Arms", bumstrum)', status: 'parked', priority: 2, source: GAME,
    tags: ['legacy', 'player', 'non-commercial', 'licence-check'],
    summary: 'The original combined rigs are available for comparison with ?arsenal=legacy or ?arsenal=mixed. Slot 4 also offers the Cransh rig.',
    fields: {
      author: 'bumstrum', licence: 'CC BY-NC 4.0 (likely — 14,852-tri mesh matches bumstrum\'s NC "FP Arms")', commercial_ok: false,
      source_url: 'https://sketchfab.com/3d-models/fp-arms-8416c380544949bb9b224278819cbe6b', stats: { triangles: 14852 },
      intended_use: 'Local testing and reference. See docs/WEAPONS.md for the original credits.',
    },
    body: 'The active player rig is documented in the shared first-person arms entry.',
    links: [['part-of', 'weapon-pistol'], ['part-of', 'weapon-fn502'], ['part-of', 'weapon-smg'], ['part-of', 'weapon-ak'], ['part-of', 'weapon-sniper']],
  });

  // ---------- animation clips ----------
  const clipChars = {};
  for (const [key, c] of Object.entries(anims?.characters || {})) for (const clip of c.clips || []) (clipChars[clip.name] ||= { clip, chars: [] }).chars.push(key);
  const CLIP_USE = {
    idle: 'Unaware / waiting.', walk: 'Wander and slow chase (shambler).', run: 'Fast chase (runner); boss charge.', attack: 'Melee swipe (all types, boss swipe).',
    scream: 'Aggro roar on first sighting; boss roar, charge wind-up and slam.', bite: 'Ground-level bite / feeding set piece.', bite_2: 'Kneeling feed loop; crawler bite; boss stagger kneel.',
    neck_bite: 'Grab-and-bite attack.', crawl: 'Crawler, or a walker whose legs are crippled.', crawl_run: 'Crawler lunge burst.', death: 'Death A — falls backwards.', dying: 'Death B — collapses forwards.',
    original: "Own twitchy idle (deadman, possessed): a second idle variant.",
    agonize: 'Agony / clutching-the-head fidget; long-range "clutch, then collapse" deaths (from Mixamo set 2).',
    attack_2: 'Overhead smash, the second melee attack (from Mixamo set 2).',
    stand_up: 'Getting back up after a knock-down (from Mixamo set 2).',
    transition: 'Human → zombie turn: trail intro for a few shamblers, the survivor who turns (from Mixamo set 2).',
  };
  const SET2 = new Set(['agonize', 'attack_2', 'stand_up', 'transition']);
  for (const [name, { clip, chars: cs }] of Object.entries(clipChars)) {
    add({
      slug: `anim-${name.replace(/_/g, '-')}`, kind: 'animation', title: name, status: 'playable', tags: ['in-game', 'zombie-clip'],
      summary: CLIP_USE[name] || clip.notes || '',
      fields: { clip: name, duration: clip.duration, loop: !!clip.loop, in_place: !!clip.inPlace, characters: cs, use: clip.notes || CLIP_USE[name] || '', hit_time: clip.hitTime, source: SET2.has(name) ? 'Mixamo set 2 (assets/raw/zombie/mixamo-set2/)' : name === 'original' ? 'the character\'s own clip' : 'Mixamo "Scary Zombie Pack"' },
      body: 'From `public/models/zombie.anims.json`. Play it in the Bestiary viewer (pick the clip in the dropdown).',
    });
  }
  // Mixamo set 2: Lane A's verdict per file (docs/ANIMATIONS.md "Mixamo set 2: four new clips, four duplicates")
  for (const [f, into, dup] of [
    ['Zombie Agonizing', 'agonize'], ['Zombie Attack', 'attack', true], ['Zombie Attack (1)', 'attack_2'], ['Zombie Dying', 'dying', true],
    ['Zombie Running', 'run', true], ['Zombie Scream', 'scream', true], ['Zombie Stand Up', 'stand_up'], ['Zombie Transition', 'transition'],
  ]) {
    const id = f.toLowerCase().replace(/^zombie /, '').replace(/[()]/g, '').trim().replace(/\s+/g, '-');
    const target = `anim-${into.replace(/_/g, '-')}`;
    const live = !!clipChars[into];
    add({
      slug: `anim-set2-${id}`, kind: 'animation', title: `${f} (new Mixamo)`, status: 'done', tags: ['mixamo-set2', 'lane-a', dup ? 'duplicate' : 'converted'], source: BRIEF,
      summary: dup ? `Checked: a duplicate of the pack's \`${into}\` — nothing new to add.` : `Converted: in the game as \`${into}\`${live ? '' : ' (not found in the manifest right now — check)'}.`,
      fields: { source: `assets/raw/zombie/mixamo-set2/${f}.fbx`, use: dup ? `Duplicate of \`${into}\` (joints within ~2 cm frame by frame).` : CLIP_USE[into] },
      body: `Mixamo download (with skin, ~110 MB). Lane A compared it frame by frame against the existing pack (\`docs/ANIMATIONS.md\`): ${dup ? `**duplicate of \`${into}\`**, so it was not added again.` : `**new**, added to every zombie GLB as \`${into}\`.`}`,
      links: live ? [[dup ? 'related' : 'replaces', target, dup ? 'same motion' : 'converted into this clip']] : undefined,
    });
  }
  // the gap list (docs/ANIMATIONS.md "Gaps — animations worth downloading"), most valuable first
  for (const [n, slug, title, why, search, link] of [
    [1, 'getup-back', 'Get up from lying on the back', 'Unlocks backward knock-downs (a zombie shot from the front can land on its back) and fixes revive() of face-up corpses.', 'Getting Up / Stand Up (starts face-up)', 'behaviour-knockdown'],
    [2, 'hit-reaction', 'Standing hit reactions / flinches', 'Hits are a procedural spine bend today and the stumble borrows the start of `dying`; front / left / right flinches would sell every non-knockdown hit.', 'Zombie Reaction Hit, Hit Reaction, Big Hit To Head', 'behaviour-variety'],
    [3, 'knockdown-fall', 'Fast knock-down falls ending prone', 'The only knock-down fall is the knees-first `dying` (1.4 s); a shove-to-the-ground would make big hits and shotgun blasts violent.', 'Falling Back Death, Stumble Fall, Knocked Down', 'behaviour-knockdown'],
    [4, 'idle-variants', 'More zombie idle variants', 'Only `idle` and the `original` idles exist; pauses repeat.', 'Zombie Idle, Zombie Neck Twitch, Zombie Look Around', 'behaviour-variety'],
    [5, 'turn-in-place', 'Turn in place (90° / 180°)', 'Zombies rotate on the spot by sliding today.', 'Zombie Turn, Left Turn 90', 'behaviour-variety'],
    [6, 'crawl-stand', 'Crawl to stand / stand to crawl', 'Crippled zombies cross-fade between standing and crawling; would also let crawlers get up.', 'Crawl To Stand, Stand To Crawl', 'zombie-crawler'],
    [7, 'barricade', 'Banging / clawing at a barricade or door', 'Needed for the bridge camp and the hunting lodge.', 'Zombie Punching, Zombie Attack Door, Pounding', 'camp-bridge'],
    [8, 'climb', 'Climbing', 'For the fire-watchtower idea (zombies climbing the legs).', 'Climbing Ladder, Climbing Up Wall', 'camp-watchtower'],
    [9, 'rise', 'Rise from the ground / out of water', 'Spawns that rise just slide up out of the terrain today; also fits the lakeside camp.', 'Zombie Rising, Getting Up From Ground, Emerge', 'camp-lakeside'],
    [10, 'feeding', 'Feeding loop, standing over a body', '`bite_2` (kneeling) is the only feeding clip.', 'Zombie Eating, Zombie Feeding', 'zombie-sleeper'],
  ]) {
    add({
      slug: `anim-gap-${slug}`, kind: 'animation', title: `Wanted: ${title}`, status: 'idea', priority: n <= 3 ? 2 : 1, tags: ['gap-list', 'to-download'], source: 'docs/ANIMATIONS.md (Lane A gap list)',
      summary: why,
      fields: { use: why, source: `Mixamo search: ${search}. Download FBX Binary, 30 fps, without skin, into assets/raw/zombie/mixamo-set3/.` },
      body: `Gap #${n} on Lane A's list of animations worth downloading (most valuable first). Owner action: grab it from Mixamo with the Ch10 zombie (or "Y Bot") selected; the converter (\`tools/convert_zombie.py\`) adds it to every zombie GLB.`,
      links: [['related', link], ['part-of', 'animation-gap-list']],
    });
  }

  // ---------- weapons + their sound sets ----------
  // Keep original asset links and sound records intact. The new models
  // share families and sounds, but have separate playable entries.
  for (const w of [...(we.legacy || []), ...(we.weapons || [])]) {
    const active = w.kind === 'shared';
    const files = [...new Set(Object.values(w.sounds || {}).flatMap((v) => (Array.isArray(v) ? v : typeof v === 'string' ? [v] : [])))];
    const mode = w.fireMode || (w.semiAuto ? 'semi' : 'semi');
    add({
      slug: active ? `weapon-shared-${w.id}` : `weapon-${w.id}`, kind: 'weapon', title: w.name,
      status: active ? 'playable' : 'parked', priority: 2, tags: active ? ['in-game', 'shared-arms'] : ['legacy'],
      summary: `${(w.hud?.sub || mode).replace(/·/g, '—')} — ${w.damage}${w.pellets ? ` × ${w.pellets} pellets` : ''} damage, ${w.magSize}-round ${w.reload?.type === 'shell' ? 'tube' : 'mag'}.`,
      fields: {
        ...(active ? { weapon_id: w.id, slot: w.key.replace('Digit', '') } : {}),
        fire_mode: mode, model: w.url,
        stats: {
          damage: w.pellets ? `${w.damage} × ${w.pellets}` : w.damage, rpm: w.rpm, magazine: w.magSize, 'reserve (start / max)': `${w.reserveStart} / ${w.reserveMax}`,
          'range (m)': w.range, falloff: w.falloff ? `${w.falloff.start}–${w.falloff.end} m → ×${w.falloff.min}` : 'none',
          ...(w.penetration ? { penetration: `${w.penetration} zombies` } : {}), ...(w.headshotKills ? { headshot: 'always kills' } : {}),
          ...(w.noiseScale ? { 'noise ×': w.noiseScale } : {}),
        },
        sounds: files,
        unlock: active ? 'Available from the start for the nine-slot playtest.' : w.id === 'ak' ? 'Press 4 again in slot 4 or use ?prop=ak74m. Also available in mixed and legacy modes.' : ['pistol', 'smg', 'shotgun', 'sniper'].includes(w.id) ? 'Available with ?arsenal=mixed or ?arsenal=legacy.' : 'Available with ?arsenal=legacy only.',
      },
      body: active ? 'Uses the shared player rig. See `docs/blackwood/README.md` for the editable scenes.'
        : `Original model from \`src/weapons/defs/${w.file}\`. Credits are in \`docs/WEAPONS.md\`.`,
      links: [['uses', `sounds-${w.family ?? w.id}`], ['related', active ? 'system-blackwood-armory' : 'q-weapon-unlocks']],
    });
    if (active) continue;
    add({
      slug: `sounds-${w.id}`, kind: 'sound', title: `${w.name} sounds`, status: 'done', tags: ['in-game', 'weapon-audio', 'cc0'],
      summary: `${files.length} files: shots${w.sounds?.tail ? ', outdoor tails' : ''}, dry fire and reload foley.`,
      fields: { folder: 'audio/weapons/', files: files.map((f) => `${f}.mp3`), licence: 'CC0', credit: 'Gun sounds: The Free Firearm Sound Library, zer0_sol, pauliuw, SpringySpringo, BMacZero (OpenGameArt, CC0). Pistol shot: owner-supplied recording.' },
      body: 'Built by `tools/audio_build_weapons.mjs`; sources per file in `public/audio/weapons/CREDITS.md`. Play them in the Armoury.',
    });
  }
  {
    const mg = G.readMountedGun(P) || {};
    const mgFiles = G.listGameFiles(P, 'audio/weapons', /^mg_.*\.(mp3|wav|ogg)$/i).map((f) => f.path.split('/').pop());
    add({
      slug: 'weapon-mounted-mg', kind: 'weapon', title: 'Mounted machine gun', status: 'playable', priority: 3, tags: ['in-game', 'lane-c2', 'mounted-gun'], source: 'game files (src/weapons/mounted.js)',
      summary: `Checkpoint Echo's emplacement gun: ${mg.rpm ?? '?'} rpm in a restricted arc, overheats, ${mg.beltSize ?? '?'}-round belts from finite crates.`,
      fields: {
        fire_mode: 'mounted', unlock: 'Fixed in the Military Camp (Checkpoint Echo); E to mount / dismount.',
        stats: {
          rpm: mg.rpm, 'damage (body)': mg.damage, 'head ×': mg.headMultiplier, 'range (m)': mg.range, penetration: mg.penetration != null ? `${mg.penetration} extra zombie` : undefined,
          'belt (rounds)': mg.beltSize, 'belt load (s, hold E)': mg.loadTime, 'heat per shot': mg.heatPerShot, 'overheat lock (s)': mg.lockTime,
        },
        sounds: mgFiles,
      },
      body: `Numbers from \`MOUNTED_GUN\` in \`src/weapons/mounted.js\` at seed time (read as text). Built by Lane C2 against the world contract \`features.gun\` (yaw / pitch pivots, muzzle, eye).

How it plays: restricted yaw / pitch arc with soft stops, barrel kick + camera shake, tracers every ${mg.tracerEvery ?? '?'} rounds, ~85 rounds of sustained fire to lock up. The gun starts with one belt; each nearby crate holds one more (dismount, carry a belt back, hold E to load). Taking a beating from behind knocks you off the gun. Panel: \`src/ui/mountedPanel.js\`.

Sounds (\`mg_*\`, CC0, built for 850 rpm): see \`public/audio/weapons/CREDITS.md\`.`,
      links: [['located-at', 'camp-military']],
    });
  }
  add({
    slug: 'weapon-fn509', kind: 'weapon', title: 'FN509 (inspected, not converted)', status: 'parked', priority: 0, tags: ['non-commercial', 'not-in-game'],
    summary: 'Red-dot FN509 with a weapon light. CC-BY-NC, one merged mesh, 66 MB of textures — not worth converting.',
    fields: { credit: '"FN509 Pistol" by Lokeig — CC-BY-NC-4.0 (non-commercial)', model: '' },
    body: 'See `docs/WEAPONS.md` §5. Verdict: not worth converting unless a red-dot FN is specifically wanted, and the licence is NC anyway.',
  });

  // ---------- camp 1 ----------
  const camp = ga.game?.camp;
  if (camp) {
    const rows = (camp.waves || []).map((w, i) => {
      const c = w.count || {};
      return `| ${i + 1} | ${c.shambler ?? 0} | ${c.crawler ?? 0} | ${c.runner ?? 0} | ${range(w.interval)} s | ${w.hpScale ?? 1} | ${w.speedScale ?? 1} | ${i + 1 === camp.boss?.wave ? `**${camp.boss.name}**` : ''} |`;
    });
    add({
      slug: 'camp-survivor', kind: 'camp', title: 'Camp 1 — Survivor camp', status: 'done', priority: 3, tags: ['in-game', 'camp-1', 'owner-approved'], source: GAME,
      summary: `Three furnished tents around a campfire at the end of the first trail. ${camp.maxWaves} waves, ${camp.boss?.name || 'the boss'} on wave ${camp.boss?.wave}.`,
      fields: {
        world_id: 'survivor', waves: camp.maxWaves, boss: 'boss-bloodthirsty',
        setting: 'The clearing at the end of route A has an A-frame tent and two green wall tents facing a stone-ring campfire, crates, chests, a work table. Ammo boxes restock.',
        twist: 'None — the standard five-wave survival, with the boss on wave 5.',
        enemies: 'Shamblers, crawlers from wave 2, runners from wave 3.',
        features: ['camp.glb (3 tents + props)', 'campfire.glb', 'ammo boxes', '3 entrances: trail 1 in, exits to the Generator Camp (east) and Checkpoint Echo (north)'],
      },
      body: `Flow: trail (seeded zombies) → entering the camp starts the waves → boss on wave ${camp.boss?.wave} → "Camp secured". Waves from \`src/game/config.js\` (GAME.camp) at seed time:

| Wave | Shamblers | Crawlers | Runners | Spawn interval | HP × | Speed × | Boss |
|---|---|---|---|---|---|---|---|
${rows.join('\n')}

Breather ${camp.breather} s between waves; spawn ring ${camp.ringMin}–${camp.ringMax} m; live cap ${camp.maxAlive}. Death in the camp respawns at a checkpoint and restarts wave 1 (dying in the boss wave restarts only wave 5).

Owner-approved ("camp 1 flow" is on the brief's must-keep-working list). Route A passes Ranger Post and Ash Hollow on its way to Survivor Camp. A junction at Ranger Post leads to Fuse Yard on route B.`,
      links: [['spawns', 'zombie-shambler'], ['spawns', 'zombie-crawler'], ['spawns', 'zombie-runner']],
    });
  }
  add({
    slug: 'place-spawn', kind: 'place', title: 'Spawn clearing', status: 'done', priority: 2, tags: ['in-game'], source: GAME,
    summary: 'The starting point for seven winding routes. Each trail passes two smaller camps before its destination.',
    fields: { node_type: 'spawn', notes: 'The clearing is at the origin. Choose routes A through G from here.' },
  });
  // camps 2 + 3 trails (Lane C1): ids from WORLD_LAYOUT in src/world/network.js, lengths from docs/CAMP_SITES.md
  // Preserve the earlier fork and its notes as a historical record.
  for (const [slug, gameId, title, from, to, len, notes] of [
    ['trail-camp1-generator', 'survivor-generator', 'Camp 1 → Generator Camp', 'camp-survivor', 'camp-generator', 133, 'One branch of the fork leaving Camp 1 through its east gap; arrives at the Generator Camp from the south-west. A lantern-lit trailhead and a signpost ("BLACKWOOD GENERATOR CAMP") mark the start.'],
    ['trail-camp1-military', 'survivor-military', 'Camp 1 → Military Camp', 'camp-survivor', 'camp-military', 172, 'The other branch, leaving Camp 1 through its north gap toward Checkpoint Echo (signpost "CHECKPOINT ECHO").'],
    ['trail-generator-military', 'generator-military', 'Generator Camp ↔ Military Camp', 'camp-generator', 'camp-military', 155, 'The connector: walkable both ways (bidirectional), with a trailhead and signpost at each end, so after picking a route the player can still reach the other camp.'],
  ]) {
    add({
      slug, kind: 'trail', title, status: 'parked', priority: 2, tags: ['legacy', 'lane-c1'], source: BRIEF,
      summary: 'Earlier fork layout. The current map has seven routes from the central clearing.',
      fields: { maps: ['legacy'], game_id: gameId, from, to, length_m: len, risk: 'unknown', bidirectional: gameId === 'generator-military', notes },
      body: 'This trail belongs to the original three-camp layout in `docs/CAMP_SITES.md`.',
    });
  }

  // ---------- look tuning ----------
  const tv = lo.tuning?.values || {}; const td = lo.tuning?.defaults || {};
  add({
    slug: 'system-look-tuning', kind: 'system', title: 'Look tuning (owner-dialled values)', status: 'in-progress', priority: 2, tags: ['look', 'lighting', 'tuning'],
    summary: 'The values the owner dialled in with the in-game tuning panel (Tab). Not locked in yet — the code defaults are unchanged.',
    fields: { area: 'Look / lighting', values: Object.fromEntries(Object.keys(tv).map((k) => [k, `${tv[k]}  (default ${td[k] ?? '—'})`])) },
    body: `From \`tuning.json\`. The game's defaults stay in \`src/world/settings.js\` (LOOK) and the flashlight settings until the owner locks a look in.

Owner's values vs defaults — the big moves: exposure ${td.exposure} → ${tv.exposure}, moon ${td.moon} → ${tv.moon}, fog ${td.fog} → ${tv.fog}, flashlight brightness ${td.flBright} → ${tv.flBright} and range ${td.flRange} → ${tv.flRange} m.`,
  });

  // ---------- other world/game assets ----------
  assets.push(
    { path: 'public/models/camp/camp.glb', type: 'model', title: 'Camp Props (arranged camp)', licence: 'CC-BY-4.0', author: 'A9908244', source_url: 'https://sketchfab.com/3d-models/camp-props-dfdaa75f24cb4d1eb1916834c0477af1', commercial_ok: true, notes: 'Decimated, re-arranged, re-textured. Credit required.', entry: 'camp-survivor' },
    { path: 'public/models/camp/campfire.glb', type: 'model', title: 'Camp Fire', licence: 'CC-BY-4.0', author: 'madking', source_url: 'https://sketchfab.com/3d-models/camp-fire-ebb469d5ea764316b3f443e22efa94c0', commercial_ok: true, notes: 'Credit required.', entry: 'camp-survivor' },
    { path: 'public/models/weapons/fps_pistol.glb', type: 'model', title: 'FPS pistol animations (XD + arms)', licence: 'CC-BY-4.0 (Cransh); arms CC BY-NC (bumstrum)', author: 'Cransh / bumstrum / raimeiyonke', source_url: 'https://sketchfab.com/3d-models/fps-pistol-animations-0d7a343dcb6f401197a73c91aee93f6d', commercial_ok: false, notes: 'Arms are likely non-commercial — see docs/WEAPONS.md §1.', entry: 'weapon-pistol' },
    { path: 'public/models/blackwood/fingerless.glb', type: 'model', title: 'Fingerless gloves', licence: 'CC-BY-4.0', author: 'Exactly', source_url: 'https://sketchfab.com/3d-models/first-person-arm-hand-fingerless-gloves-1db487dc4cda4c2e93e79e7989eb587d', commercial_ok: true, notes: 'Fitted and skinned in Blender. 2K WebP.', entry: 'system-blackwood-armory' },
    { path: 'public/models/blackwood/ak47.glb', type: 'model', title: 'AK47 · alternate art', licence: 'CC-BY-4.0', author: 'wburton', source_url: 'https://sketchfab.com/3d-models/ak47-831519a097d84e079fd8bc4b15e5b57d', commercial_ok: true, notes: 'Aligned for shared hands. Artist animation and 2K WebP.', entry: 'system-blackwood-armory' },
    { path: 'public/models/weapons/ak74m.glb', type: 'model', title: 'FPS AK-74m animations', licence: 'CC-BY-4.0 (Cransh); arms CC BY-NC (bumstrum)', author: 'Cransh / bumstrum', source_url: 'https://sketchfab.com/3d-models/fps-ak-74m-animations-94be8385c402474cacd39bc096c6ca14', commercial_ok: false, notes: 'Same NC arms.', entry: 'weapon-ak' },
    { path: 'public/models/weapons/smg.glb', type: 'model', title: 'SMG FPS Animations', licence: 'CC-BY-4.0 (Cransh); arms CC BY-NC (bumstrum)', author: 'Cransh / bumstrum', source_url: 'https://sketchfab.com/3d-models/smg-fps-animations-ca37ea9148dc4fcc9cc632175d311b23', commercial_ok: false, notes: 'Same NC arms.', entry: 'weapon-smg' },
    { path: 'public/models/weapons/sniper.glb', type: 'model', title: 'FPS animations sniper rifle', licence: 'CC-BY-4.0 (Cransh); arms CC BY-NC (bumstrum)', author: 'Cransh / bumstrum', source_url: 'https://sketchfab.com/3d-models/fps-animations-sniper-rifle-c15ae8393d824f5b929e3f69691cdd31', commercial_ok: false, notes: 'Same NC arms.', entry: 'weapon-sniper' },
    { path: 'public/models/weapons/fn502.glb', type: 'model', title: 'FPS animations FN 502 Tactical', licence: 'CC-BY-4.0 (Cransh); arms CC BY-NC (bumstrum)', author: 'Cransh / bumstrum', source_url: 'https://sketchfab.com/3d-models/fps-animations-fn-502-tactical-dad2ee1250054a63adaa81918887c0fe', commercial_ok: false, notes: 'Same NC arms.', entry: 'weapon-fn502' },
    { path: 'public/models/weapons/benelli_m4.glb', type: 'model', title: 'FPS Benelli M4 Animations', licence: 'CC-BY-4.0', author: 'Cransh', source_url: 'https://sketchfab.com/3d-models/fps-benelli-m4-animations-225a62190f6043ca975eaa2798ab7e2c', commercial_ok: true, notes: 'Different arms (sleeve + glove), not the NC bumstrum mesh. Credit required.', entry: 'weapon-shotgun' },
    { path: 'public/models/weapons/scifi_pistol.glb', type: 'model', title: 'Sci-Fi Pistol', licence: 'CC-BY-4.0', author: 'Milin Andrei', source_url: 'https://sketchfab.com/3d-models/sci-fi-pistol-fab28aeb14894752b49149ef00926aff', commercial_ok: true, notes: 'Credit required.', entry: 'weapon-arc' },
    { path: 'public/models/weapons/pistol.glb', type: 'model', title: '9mm Pistol (gun only)', licence: 'CC-BY-4.0', author: 'TORI106', source_url: 'https://sketchfab.com/3d-models/9mm-pistol-43bc09f5aace4346a8a2b6e1580fc03f', commercial_ok: true, notes: 'Gun-only fallback / world pickup.' },
    { path: 'public/models/weapons/pistol_fallback.glb', type: 'model', title: 'Pistol (1911-style)', licence: 'CC0', author: 'loafbrr_1 (OpenGameArt)', source_url: 'https://opengameart.org/content/pistol-5', commercial_ok: true, notes: 'Licence-free fallback.' },
    { path: 'assets/raw/weapons/fn509', type: 'model (raw)', title: 'FN509 Pistol', licence: 'CC-BY-NC-4.0', author: 'Lokeig', source_url: 'https://sketchfab.com/3d-models/fn509-pistol-fe77cf93173e42bf932d96d91ad1b3a6', commercial_ok: false, notes: 'Inspected, not converted. Non-commercial.', entry: 'weapon-fn509' },
    { path: 'public/audio/weapons/', type: 'audio', title: 'Weapon sounds (all)', licence: 'CC0', author: 'The Free Firearm Sound Library, zer0_sol, pauliuw, SpringySpringo, BMacZero', source_url: 'https://opengameart.org/content/the-free-firearm-sound-library', commercial_ok: true, notes: 'Pistol shot p9_owner_shot is the owner\'s own recording. See public/audio/weapons/CREDITS.md.' },
    { path: 'public/audio/zombies/', type: 'audio', title: 'Zombie voices (Creature Lab exports)', licence: 'Own work', author: 'Owner (Creature Lab)', source_url: '', commercial_ok: true, notes: 'Recorded and processed in the Creature Lab.' },
    { path: 'public/textures/camp/', type: 'texture', title: 'Camp textures for camps 2 + 3 (Poly Haven)', licence: 'CC0', author: 'Poly Haven', source_url: 'https://polyhaven.com', commercial_ok: true, notes: 'hessian_230 (sandbags), rough_linen (tents), green_metal_rust (crates, truck), dirty_concrete (barriers, ballast), rusty_painted_metal (generator, drums). 512 px JPEG. See public/textures/CREDITS.md.', entry: 'camp-generator' },
    { path: 'public/textures/', type: 'texture', title: 'Ground, bark, rock, fir twig, fern textures (Poly Haven)', licence: 'CC0', author: 'Poly Haven', source_url: 'https://polyhaven.com', commercial_ok: true, notes: 'forest_leaves_04, forrest_ground_01, dirt, pine_bark, mossy_rock, fir_tree_01 twig, fern_02. See public/textures/CREDITS.md.' },
    { path: 'assets/raw/zombie/mixamo-set2/', type: 'animation (raw)', title: 'Mixamo zombie set 2 (8 FBX)', licence: 'Mixamo terms', author: 'Mixamo (Adobe)', source_url: 'https://www.mixamo.com', commercial_ok: true, notes: 'Agonizing, Attack ×2, Dying, Running, Scream, Stand Up, Transition.' },
    { path: 'assets/raw/zombie/scary-zombie-pack/', type: 'animation (raw)', title: 'Mixamo "Scary Zombie Pack" (Ch10 + 12 clips)', licence: 'Mixamo terms', author: 'Mixamo (Adobe)', source_url: 'https://www.mixamo.com', commercial_ok: true, notes: 'Source of every current zombie clip.' },
    { path: 'assets/raw/weapons/audio/raassh_gunshots/', type: 'audio (raw)', title: '"Gunshot Sounds" (raassh) — not used', licence: 'Ambiguous: listed CC0, bundled text says CC-BY 3.0', author: 'raassh (OpenGameArt)', source_url: '', commercial_ok: null, notes: 'Left out because the licence is ambiguous.' },
  );
  // the fp arms mesh as an asset record
  assets.push({ path: 'public/models/weapons/ (arms mesh in 5 rigs)', type: 'model', title: 'FP Arms (bumstrum) — player arms', licence: 'CC BY-NC 4.0 (likely)', author: 'bumstrum', source_url: 'https://sketchfab.com/3d-models/fp-arms-8416c380544949bb9b224278819cbe6b', commercial_ok: false, notes: 'Owner\'s call: use for now, replace later.', entry: 'char-fp-arms' });

  return { entries, assets, warnings };
}

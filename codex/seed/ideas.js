import { sketch } from './sketch.js';

// Seed part 1: the owner's idea dump of 2026-12-12 (docs/OVERNIGHT.md), one entry per idea.
// `reaction` holds the owner's own words about the idea. `source` says where the idea came from:
//   OWNER  = his own idea;  GPT = the campsite list he said he pasted from ChatGPT;
//   PASTED = the other lists that read like the same paste (he did not say so for these; my inference).
// Anything starting "Codex note:" is commentary added while filing, not the owner's words.

export const OWNER = 'owner, 2026-12-12';
export const GPT = 'ChatGPT list via owner, 2026-12-12';
export const PASTED = 'pasted list via owner, 2026-12-12 (probably ChatGPT)';

const VERBATIM_BEHAVIOUR = {
  'zombie-screamer': 'Screamer calls additional zombies.', 'zombie-bloater': 'Bloater explodes when killed.',
  'zombie-stalker': 'Stalker follows you from a distance until you turn away.', 'zombie-sleeper': 'Sleeper appears dead until approached.',
  'zombie-berserker': 'Berserker becomes faster when damaged.', 'zombie-mimic': 'Mimic makes human cries for help.',
  'zombie-reanimator': 'Reanimator revives nearby dead zombies.', 'zombie-carrier': 'Carrier spawns crawlers when killed.',
  'zombie-swarm': 'Swarm: extremely weak but swarms in large groups.',
};
const VERBATIM_UPGRADE = {
  'upgrade-blood-rush': 'Blood Rush: kills increase movement speed for 3 seconds.',
  'upgrade-quick-hands': 'Quick Hands: 20% faster reload speed.',
  'upgrade-dead-eye': 'Dead Eye: 50% increased headshot damage.',
};
const mapQuote = sketch.author
  ? `That was something that ${sketch.author} had talked about very early on, and we have drawn a map.`
  : 'We have drawn a map.';
const q = (s) => s.split('\n').map((l) => `> ${l}`).join('\n');

export const IDEAS = [
  // ───────────────────────── zombie behaviour (Lane A tonight) ─────────────────────────
  {
    slug: 'behaviour-chaining', kind: 'system', title: 'Chained, randomised zombie behaviour', status: 'playable', priority: 3,
    tags: ['ai', 'animation', 'lane-a', 'in-game'], source: OWNER,
    summary: 'Chain the Mixamo clips and randomise them per zombie: some walk slowly, stop, scream, then run at you.',
    reaction: 'I want to start chaining some of these and randomizing them between the zombies. That way, it starts to seem a little more natural, having some be slowly walking and then stopping and screaming, and then running at you.',
    fields: { area: 'Enemy AI / animation' },
    body: `${q('I downloaded a bunch of new files. They\'re all FBXs and stuff from Mixamo. They\'re all animations from: zombie idle, zombie attack, zombie dying, zombie turning transition (from human transition to zombie), some zombie running, zombie scream.\nI want to start chaining some of these and randomizing them between the zombies. That way, it starts to seem a little more natural, having some be slowly walking and then stopping and screaming, and then running at you.')}

**Built overnight (Lane A, \`src/enemies\`):** every zombie rolls a **personality** at spawn — relentless, lurcher (slow walk, pauses, stumbles), screamer (walks, stops at 14–24 m, screams, then runs), sprinter, hesitater, feigner (drops easily, plays dead), prowler and creeper — plus a skin, a ±6 % scale and a ±7 % play-rate. A scream can set off up to 2 zombies within 12 m. Pauses and screams only happen beyond 8 m, so nothing freezes in melee range. Tunables: \`PERSONALITIES\` / \`TYPES[type].personalities\` / \`SETTINGS.beats\` in \`src/enemies/config.js\`; write-up in \`docs/ANIMATIONS.md\` "How the game uses the clips".

**Remaining polish (Lane A's own list):** the stumble beat borrows the start of \`dying\` (reads more like reeling back than tripping); shamblers' walk plays up to ~4.5× at higher wave speeds (frantic legs); \`transition\` only reads at close range. Owner review of the feel is still to come.`,
    links: [['related', 'behaviour-knockdown'], ['related', 'behaviour-variety'], ['uses', 'anim-scream'], ['uses', 'anim-agonize']],
  },
  {
    slug: 'behaviour-knockdown', kind: 'system', title: 'Knock-down and get back up', status: 'playable', priority: 3,
    tags: ['ai', 'animation', 'lane-a', 'in-game'], source: OWNER,
    summary: 'When close, or after one shot, a zombie sometimes falls, stays down 1–1.5 s, then gets back up and comes at you.',
    reaction: "You might think they're down, but they're not dead yet, and they'll stay down for maybe 1 or 1.5 seconds.",
    fields: {
      area: 'Enemy AI / animation',
      values: {
        'stay down (s)': '1 – 1.5 (owner\'s number; low health: 45 % chance to play dead 2–4 s)', trigger: 'close range, or after being shot once (random)',
        'chance per hit burst': 'shambler 0.22, runner 0.16, crawler 0 × hit part × damage', 'pistol body hit (measured)': '~21 % (leg ~29 %, arm ~7 %, shotgun blast ~46 %)',
        'cooldown after getting up (s)': '6 – 11', 'debug key': 'G knocks down the nearest zombie',
      },
    },
    body: `${q("Once they get close, or if you shoot them once, maybe randomly, sometimes they'll fall down, but then they'll get back up and they'll come back at you. You might think they're down, but they're not dead yet, and they'll stay down for maybe 1 or 1.5 seconds.")}

**Built overnight (Lane A):** a non-lethal hit burst rolls a knock-down; the fall is \`dying\` from 0.25 s, it lies still 1.0–1.5 s, then \`stand_up\` (new Mixamo clip), sometimes straight into a roar (22 %) or a run (30 %). While down it is alive, cannot attack and takes 1.3× damage. Some zombies also drop by themselves when they get close (personality \`closeDrop\`). Tunables: \`SETTINGS.knockdown\` in \`src/enemies/config.js\`.

**Remaining polish:** every knock-down falls forwards (no backward fall clip yet — gap list #1 and #3); revive of a face-up corpse flips during the cross-fade.`,
    links: [['uses', 'anim-set2-stand-up'], ['uses', 'anim-stand-up'], ['related', 'q-knockdown-tuning']],
  },
  {
    slug: 'behaviour-variety', kind: 'system', title: 'Mix up the interactions (no more sterile loop)', status: 'playable', priority: 2,
    tags: ['ai', 'animation', 'lane-a', 'in-game'], source: OWNER,
    summary: 'Replace "walk, get shot, one attack, fall down" with randomised, chained variations.',
    reaction: 'Create some of this fun randomization of these interactions, as opposed to the sterile one: walk, get shot, one attack, falling down.',
    fields: { area: 'Enemy AI / animation' },
    body: `${q("Create some of this fun randomization of these interactions, as opposed to the sterile one: walk, get shot, one attack, falling down. Let's mix up some of these and chain some of them together. I think coming up with an understanding of which ones we have and any gaps in animations that I can get for you (that'd be a small handful of them) would be good.")}

**Built overnight (Lane A):** attacks now mix \`attack\` / \`attack_2\` (overhead smash) / \`neck_bite\`, and 15 % of attacks chain into a second one (damage per second unchanged on average — measured). Deaths pick \`death\` / \`dying\` by hit direction, and 18 % of long-range non-headshot kills clutch their head (\`agonize\`) first. 12 % of unaware trail shamblers stand like a person until you get close, then turn (\`transition\`).

The gaps that would add the most variety next are on the gap list (hit reactions, idle variants, turn in place).`,
    links: [['uses', 'anim-attack-2'], ['uses', 'anim-transition']],
  },
  {
    slug: 'animation-gap-list', kind: 'roadmap', title: 'Animation inventory + gap list', status: 'done', priority: 2,
    tags: ['animation', 'lane-a'], source: OWNER,
    summary: 'Which zombie clips we have, and the small handful of missing ones the owner can download from Mixamo.',
    reaction: "Any gaps in animations that I can get for you (that'd be a small handful of them) would be good.",
    fields: { horizon: 'done', lane: 'A · Zombie behaviour', order: 2 },
    body: 'Lane A wrote the inventory (16 clips on every character; Mixamo set 2 gave four new clips — `agonize`, `attack_2`, `stand_up`, `transition` — and four duplicates) and the gap list into `docs/ANIMATIONS.md`. The ten gaps are filed as `animation` entries with status *idea* ("Wanted: …", tag `gap-list`), most valuable first. **Owner action:** download them from Mixamo into `assets/raw/zombie/mixamo-set3/`.',
  },
  {
    slug: 'skins-randomisation', kind: 'system', title: 'Randomised zombie skins that do different things', status: 'playable', priority: 1,
    tags: ['characters', 'variety', 'in-game'], source: OWNER,
    summary: 'Random skins are live (four regular skins). Skins that DO different things are still to come.',
    reaction: 'Then we can start to randomize some of the models later, with different skins of zombies to do different things and stuff.',
    fields: { area: 'Characters / variety', notes: 'Codex note: every regular zombie picks one of four skins at spawn — deadman (weight 0.7), ch10 (0.3), and Lane D\'s zombie woman and possessed undead (0.35 each, SETTINGS.skins.defaultWeight), i.e. about 41 / 18 / 21 / 21 % of spawns. A skin does not change behaviour yet; tying special behaviour to a skin is the open half (see the "skins" question). The hooded woman and the soldier mutation were prepared as SPECIAL models (apparition / encounter), not random skins.' },
    links: [['related', 'char-zombie-girl'], ['related', 'char-possessed-undead']],
  },

  // ───────────────────────── campsites ─────────────────────────
  {
    slug: 'camp-abandoned-campgrounds', kind: 'camp', title: 'Abandoned campgrounds — standard five-wave survival', status: 'idea', priority: 1,
    tags: ['campsite'], source: GPT,
    summary: 'The baseline camp: an abandoned campground, five waves of survival.',
    reaction: '"Some things I\'ll paste over from ChatGPT, which I don\'t really want to hardcode in here, but these are fun ways to make it different."',
    fields: { waves: 5, twist: 'None: the standard five-wave survival.' },
    body: `${q('Abandoned campgrounds. Standard five-way survival.')}

Codex note: the transcript says "five-way"; read as **five-wave**. This is essentially what Camp 1 (the Survivor camp) already is.`,
    links: [['variant-of', 'camp-survivor']],
  },
  {
    slug: 'camp-logging', kind: 'camp', title: 'Logging camp', status: 'idea', priority: 1, tags: ['campsite'], source: GPT,
    summary: 'Activating the machinery attracts zombies.',
    fields: { twist: 'Machinery you switch on draws the horde to you.', assets_needed: ['log piles', 'sawmill / log loader machinery', 'logging truck'] },
    body: q('A logging camp activates machinery that attracts zombies.'),
  },
  {
    slug: 'camp-watchtower', kind: 'camp', title: 'Fire Watchtower', status: 'playable', priority: 1, tags: ['campsite', 'elevated'], source: GPT,
    summary: 'Defend from an elevated position; zombies try to crawl up the tower\'s legs and you shoot them off.',
    reaction: "I think it would be kind of cool to have one where we're up on a tower and we have to shoot the zombies trying to crawl up the legs of the tower and stuff. We can get to that later. Obviously, just noting things down.",
    fields: { world_id: 'watchtower', waves: 4, twist: 'Build the lookout and defend its supports. Climbers can reach the upper floor.' },
    body: `${q('A fire watchtower defends from elevated positions.')}

The owner's version:
${q("I think it would be kind of cool to have one where we're up on a tower and we have to shoot the zombies trying to crawl up the legs of the tower and stuff. We can get to that later.")}

Follow route G through Signal Post and Firebreak. The lookout encounter is in \`src/game/camps/watchtower.js\`.`,
  },
  {
    slug: 'camp-generator', kind: 'camp', title: 'Blackwood Generator Camp', status: 'playable', priority: 3,
    tags: ['campsite', 'in-game', 'lane-c1', 'lane-c2', 'lights'], source: GPT,
    summary: 'Defend the generator through five waves. When the lights go out, the entire horde turns on you.',
    reaction: 'I think that would be good, really good.',
    fields: {
      world_id: 'generator', waves: 5,
      setting: 'A clearing with a diesel generator, floodlights on poles, string lights, a few tents/shelters, fuel drums, cable runs.',
      twist: 'With power on, half the zombies chase you and half attack the generator. Ten hits knock it offline. Outages also happen from wave two. Hold E to restore power and split the horde again.',
      features: ['diesel generator with status lamp (features.generator: setRunning(bool))', '2 lattice light masts + 3 work-light poles = 14 flood lamps', 'ring of 165 string-light bulbs', '2 green wall tents (camp 1\'s)', 'fuel drums, jerry cans', 'workbench, timber and crate stacks as cover', 'cable runs', 'glow dome visible from ~60 m'],
      enemies: 'Shamblers and crawlers, with runners from wave two. All new arrivals rise inside the perimeter. While the lights are out, everyone hunts you with 50% more speed and damage.',
      assets_needed: ['a boss or finale (none yet)'],
    },
    body: `${q('Woodland camp: generator powers lights but randomly shuts off. I think that would be good, really good.')}

**Tonight (brief):** a clearing with a diesel generator, floodlights on poles, string lights, a few tents/shelters, fuel drums, cable runs. While the generator runs the camp is well lit. During the waves it randomly dies: every powered light cuts out, it is suddenly dark, and the player has to get to the generator and hold **E** for a few seconds to restart it while zombies keep coming. Five waves. Zombies favour the dark side.

World contract: \`features.generator = { position, object3d, running, setRunning(bool) }\`, \`features.lights = [{ position, light }]\`. C1 builds the site, C2 the blackout mechanic.

**Playable at Blackwood** (\`?skip=generator\`). Route B reaches the camp after Relay Shack and Fuse Yard. Hold **E** for 3 seconds to start the generator. Zombies rise 8–15 m from the camp centre, at least 5 m from you. The five waves have **10, 14, 18, 20 and 24** zombies before reinforcements. A marker points to the last zombie. Enemies left outside the perimeter on arrival do not count.

**Guard both lights.** While powered, attackers split between you and the generator. Each generator hit costs 10% integrity. Ten hits cut the power. Integrity refills between powered waves and on restart. From wave two, scheduled outages can also follow a two-second warning, no earlier than 12 seconds into a wave. During a blackout, 2–3 reinforcements can rise and all zombies pursue you with **50% more speed and damage**. Hold **E** for 2.75 seconds to restart. A hit interrupts the attempt.

The encounter lives in \`src/game/camps/generator.js\`, local routing in \`src/game/camps/approach.js\` and balance settings in \`GENERATOR\` in \`src/game/config.js\`.

**Remaining / ideas kept:** no boss or finale yet; the optional fuel twist (each restart costs a jerry can) exists but is switched off (\`GENERATOR.fuel.enabled\`); timing still needs the owner's play-test.`,
    links: [['related', 'mod-blackout'], ['part-of', 'lane-c1']],
  },
  {
    slug: 'camp-military', kind: 'camp', title: 'Checkpoint Echo', status: 'playable', priority: 3,
    tags: ['campsite', 'in-game', 'lane-c1', 'lane-c2', 'mounted-gun'], source: GPT,
    summary: 'Hold the field against four waves of runners. The squad shares a single seat and supply crates.',
    reaction: "I think it would be cool to have a mounted gun and have a ton of zombies flood in. That way, you're mowing them down. Would be kind of fun.",
    fields: {
      world_id: 'military', waves: 4,
      setting: 'Sandbag emplacement with a mounted machine gun covering a wide killing field, military tents, crates, a wrecked truck or two, razor wire, a watch post.',
      twist: 'The field is the only arrival zone. A marker tracks the last runner in each wave.',
      enemies: 'Solo waves have 52, 76, 92 and 128 runners. In multiplayer they have 78, 114, 138 and 192.',
      features: ['sandbag emplacement', 'open field', 'four supply crates', 'tents', 'wrecked trucks'],
      assets_needed: ['a boss or finale (MILITARY.bossHook is empty)'],
    },
    body: `${q("More change on some of these different campsites: Fire watchtower, abandoned military camp, mounted guns, limited ammunition. I think it would be cool to have a mounted gun and have a ton of zombies flood in. That way, you're mowing them down. Would be kind of fun.")}

Route C passes Roadblock and Motor Pool. Checkpoint Echo admits up to 36 active runners at once. Incoming runners use a clear lane through the trees and fallen logs, then navigate around the checkpoint barriers.

See \`src/game/camps/military.js\` and \`src/game/camps/field.js\`.`,
    links: [['uses', 'weapon-mounted-mg'], ['related', 'zombie-swarm'], ['part-of', 'lane-c1']],
  },
  {
    slug: 'camp-lakeside', kind: 'camp', title: 'Lakeside Camp', status: 'playable', priority: 1, tags: ['campsite', 'water'], source: GPT,
    summary: 'Zombies come out of the water.', reaction: 'Zombies coming from water would be kind of creepy.',
    fields: { world_id: 'lakeside', waves: 3, twist: 'Zombies emerge from the lake.', enemies: 'Waves of 8, 12 and 16 attackers.' },
    body: `${q('Lakeside camp: zombies coming from water would be kind of creepy.')}\n\nRoute D reaches the lake after Creel Station and Reed Blind. Enemies rise along the shoreline.`,
    links: [['related', 'mod-from-below']],
  },
  {
    slug: 'camp-research-facility', kind: 'camp', title: 'Research facility', status: 'parked', priority: 0, tags: ['campsite', 'buildings'], source: GPT,
    summary: 'A facility site — later: needs a lot of building/facility models.',
    reaction: "We get to that point. That's more building and facility stuff we have to get a lot of models for.",
    fields: { assets_needed: ['facility buildings', 'interiors', 'lab props'] },
    body: q("Research facility: we get to that point. That's more building and facility stuff we have to get a lot of models for."),
  },
  {
    slug: 'camp-bridge', kind: 'camp', title: 'Bridge Camp', status: 'playable', priority: 2, tags: ['campsite', 'barricades'], source: GPT,
    summary: 'Stop zombies breaking through the barricades.', reaction: 'That one would be cool.',
    fields: { world_id: 'bridge', waves: 3, twist: 'Barricades break after two hits.', enemies: 'Waves of 8, 12 and 16 attackers.' },
    body: q('Bridge camp: prevent zombies from breaking through barricades. That one would be cool.'),
    links: [['related', 'camp-hunting-lodge']],
  },
  {
    slug: 'camp-hunting-lodge', kind: 'camp', title: 'Hunting Lodge', status: 'playable', priority: 1, tags: ['campsite', 'barricades', 'buildings'], source: GPT,
    summary: 'Zombies break in through windows and doors.',
    fields: { world_id: 'lodge', waves: 3, twist: 'Barricades on the door and two windows can take three hits.', enemies: 'Waves of 8, 12 and 16 attackers.' },
    body: q('Hunting lodge: zombies break through windows and doors.'),
  },
  {
    slug: 'camp-infested', kind: 'camp', title: 'Infested campsite', status: 'idea', priority: 1, tags: ['campsite', 'nests'], source: GPT,
    summary: 'Destroy the nests and survive the waves.',
    fields: { twist: 'Nests to destroy while waves keep coming.', assets_needed: ['nest models (organic growth)'] },
    body: q('Infested campsite: destroy nests and survive waves.'),
  },

  // ───────────────────────── environmental traps ─────────────────────────
  ...[
    ['trap-exploding-barrels', 'Exploding barrels', 'Shoot a barrel to blow up the zombies around it.', 'Shoot it', 'Explosion: damage and knock-down in a radius.'],
    ['trap-falling-logs', 'Falling logs', 'Drop a log pile or a leaning tree onto zombies.', 'Shoot the support / rope', 'Crushes zombies in its path.'],
    ['trap-electric-fence', 'Electrical fences', 'Electrified fencing that kills or stuns zombies that touch it.', 'Power it (maybe off the generator)', 'Damage / stun on contact.'],
    ['trap-suspended-objects', 'Suspended objects you shoot down', 'Things hanging overhead the player can shoot to drop.', 'Shoot the rope / chain', 'Drops onto the zombies below.'],
  ].map(([slug, title, summary, trigger, effect]) => ({
    slug, kind: 'trap', title, status: 'idea', priority: 1, tags: ['environment'], source: PASTED, summary,
    reaction: 'I think that\'s cool.',
    fields: { trigger, effect },
    body: q('Environmental gameplay ideas: Cool environmental traps: exploding barrels, falling logs, electrical fences, suspended objects that players can shoot to activate. Rewards players for paying attention to their surroundings. I think that\'s cool.'),
    links: slug === 'trap-electric-fence' ? [['related', 'camp-generator']] : [],
  })),

  // ───────────────────────── weather ─────────────────────────
  {
    slug: 'weather-heavy-fog', kind: 'weather', title: 'Heavy fog', status: 'idea', priority: 1, tags: ['weather', 'visibility'], source: PASTED,
    summary: 'Fog rolls in and visibility drops.',
    fields: { effect: 'Visibility drops sharply for a while.', variables: { 'LOOK.fogDensity': 'up (owner value 0.0545 today)' } },
    body: q('Random weather events: heavy fog, thunderstorms, darkness temporarily changing visibility.'),
  },
  {
    slug: 'weather-thunderstorm', kind: 'weather', title: 'Thunderstorm', status: 'idea', priority: 2, tags: ['weather', 'visibility', 'lightning'], source: PASTED,
    summary: 'Storm with lightning flashes — the flashes are what make the big reveal possible.',
    fields: { effect: 'Rain, thunder, lightning flashes that light the whole forest for an instant.' },
    body: q('Random weather events: heavy fog, thunderstorms, darkness temporarily changing visibility.'),
    links: [['part-of', 'weather-reveal-30-zombies']],
  },
  {
    slug: 'weather-darkness', kind: 'weather', title: 'Darkness (temporary)', status: 'idea', priority: 1, tags: ['weather', 'visibility'], source: PASTED,
    summary: 'It goes properly dark for a while; visibility temporarily changes.',
    fields: { effect: 'Moon and ambient light fall away; the flashlight is all you have (until it fails too).' },
    body: q('Random weather events: heavy fog, thunderstorms, darkness temporarily changing visibility.'),
    links: [['part-of', 'weather-reveal-30-zombies'], ['related', 'mod-blackout']],
  },
  {
    slug: 'weather-reveal-30-zombies', kind: 'weather', title: 'The reveal: 30 zombies between the trees', status: 'idea', priority: 3,
    tags: ['weather', 'set-piece', 'lightning', 'flashlight', 'favourite'], source: OWNER,
    summary: 'It goes dark, the flashlight dies, the clouds part — and moonlight shows the silhouettes of 30 zombies walking at you.',
    reaction: "Imagine lighting briefly revealing 30 zombies standing between the trees. That would be pretty crazy. Gets really dark. Your flashlight comes out, goes out, and then all of a sudden you can't really turn much. The clouds part, and moonlight just gets really bright. All you see is the silhouette of 30 zombies walking towards you, and then your flashlight comes back on after blinking a couple times. Would be fucking sick.",
    fields: {
      effect: '1. It gets really dark. 2. The flashlight flickers and goes out. 3. The clouds part / lightning: moonlight gets really bright. 4. Silhouettes of ~30 zombies walking toward you between the trees. 5. The flashlight blinks a couple of times and comes back on.',
      variables: { 'moon intensity': 'dip, then spike', 'flashlight': 'flicker → off → blink back on', 'zombie count': '~30 spawned out of sight first', 'LOOK.fogDensity': 'thin for the reveal so silhouettes read' },
      duration: 'a few seconds of reveal inside a longer dark spell',
    },
    body: `The owner's description, verbatim:

${q("Imagine lighting briefly revealing 30 zombies standing between the trees. That would be pretty crazy. Gets really dark. Your flashlight comes out, goes out, and then all of a sudden you can't really turn much. The clouds part, and moonlight just gets really bright. All you see is the silhouette of 30 zombies walking towards you, and then your flashlight comes back on after blinking a couple times. Would be fucking sick.")}

Codex note: every knob exists today — moon intensity, fog density and the flashlight are all in the look-tuning panel; \`zombies.spawn\` can place 30 out of view first. \`SETTINGS.maxAlive\` (24) would need lifting for this moment.`,
    links: [['uses', 'system-look-tuning']],
  },

  // ───────────────────────── map / trails / systems ─────────────────────────
  {
    slug: 'system-branching-trails', kind: 'system', title: 'Branching trails — choose your route', status: 'playable', priority: 3,
    tags: ['map', 'trails', 'choice', 'in-game'], source: PASTED,
    summary: 'One path longer but safer, another shorter with more zombies and maybe better weapons. Each path leads to a different camp, which leads to the next.',
    reaction: mapQuote + ' The idea originally was a choose-your-own-adventure feeling. You spawn, and you kind of see multiple paths you can take, multiple lanterns, and it\'s like, "Well, which direction do we take?"',
    fields: {
      area: 'World / map structure',
      notes: 'First step built overnight and playable: from Camp 1 the route forks east to the Blackwood Generator Camp and north to Checkpoint Echo, plus a connector trail between those two (bidirectional), so the other camp stays reachable. World: WORLD_LAYOUT in src/world/network.js (world.trails / world.trailFrom); game: the campaign graph in src/game/campaign.js. Not yet: safer-but-longer vs shorter-and-deadlier routes, better weapons down the risky one, more than one fork.',
    },
    body: `${q('Branching trails: one path is longer but safer, another is shorter and has more zombies, potentially better weapons. Let players choose their route.')}

The owner:
${q(mapQuote + ' The idea originally was a choose-your-own-adventure feeling. You spawn, and you kind of see multiple paths you can take, multiple lanterns, and it\'s like, "Well, which direction do we take?" That can be part of it: each option and direction you go leads you to a different camp, which leads you to the next different camp, which might lead you to the next different camp. That one might circle over to a different one. You build this top-down perspective of things, and you can really create a very fun, kind of always changing, never the same, but really interesting way of, I wouldn\'t say, randomizing (because that was something I was going to talk about before).')}`,
    links: [['related', 'system-spider-map'], ['related', sketch.asset], ['related', 'q-fresh-not-random']],
  },
  {
    slug: 'system-spider-map', kind: 'system', title: 'Seven winding routes from the central clearing', status: 'playable', priority: 3,
    tags: ['map', 'trails', 'multiplayer'], source: OWNER,
    summary: 'You and your team spawn in the middle; each leg is a winding trail that can fork (Y), cross over to another leg, or loop back.',
    reaction: "Those would be fun ways to not make it seem like a corn maze but give some optional randomization to it if that makes sense.",
    fields: { area: 'World / map structure', notes: 'The map has seven routes and fourteen smaller camps. Cross between A1 and B2 or between C2 and D2. The World tab uses game coordinates and the Spider tab spaces routes evenly.' },
    body: `${q("I like our overarching image idea of the paths, but my thought was like a spider with six or eight legs, right? Each leg is like a trail, a windy trail. You and your team spawn in the middle and then any direction you choose is a direction that may lead to its own path and then wind into another path. It could link over or maybe there's a Y in the path. One would connect your trail to a different one down the road. Maybe you take the wrong early Y path and then you're on path B, but at path B2, whereas you were at A4. You circle back and now it's even longer, right? Those would be fun ways to not make it seem like a corn maze but give some optional randomization to it if that makes sense.")}`,
    links: [['related', 'system-multiplayer']],
  },
  {
    slug: 'system-multiplayer', kind: 'system', title: 'Multiplayer (co-op)', status: 'idea', priority: 1, tags: ['multiplayer', 'later'], source: OWNER,
    summary: 'Intended: the team spawns together in the middle of the map. Later.',
    reaction: "We do intend on having multiplayer working with this, so that's something we'll get to later as well.",
    fields: { area: 'Networking', notes: 'Codex note: worth keeping in mind now — anything random (spawns, weather, modifiers) should come from a shared seed so every player sees the same thing.' },
    body: q("We do intend on having multiplayer working with this, so that's something we'll get to later as well.\n…You and your team spawn in the middle…"),
  },
  {
    slug: sketch.asset, kind: 'asset', title: sketch.author ? `${sketch.author}' drawn map (choose-your-own-adventure)` : 'Original hand-drawn map', status: 'idea', priority: 2, tags: ['map', 'history'], source: OWNER,
    summary: sketch.author ? `${sketch.author} talked about branching paths very early on, and there is a drawn map. Attach a photo of it here.` : 'Attach the original sketch of the branching trails here.',
    reaction: mapQuote,
    fields: { need: 'A photo or scan of the drawn map — use "Attach image" on this entry.' },
    body: 'Codex note: upload a photo of the map with the image button on this page so it sits next to the Map view.',
  },

  // ───────────────────────── random encounters ─────────────────────────
  ...[
    ['enc-crashed-helicopter', 'Crashed helicopter', 'A downed helicopter in the woods.', "That's cool.", ['crashed helicopter model']],
    ['enc-abandoned-vehicles', 'Abandoned vehicles', 'Vehicles left on an old track; loot or an ambush.', '', ['wrecked cars / trucks']],
    ['enc-dead-soldiers', 'Dead soldiers', 'Fallen soldiers with gear — a clue, ammo, or bodies that get up.', '', ['dead soldier props']],
    ['enc-hidden-cabin', 'Hidden cabin with rare weapons', 'A cabin off the trail that holds a rare weapon.', '', ['cabin model']],
    ['enc-optional-mini-wave', 'Optional mini wave', 'Something you can trigger that starts a short optional wave.', '', []],
  ].map(([slug, title, summary, reaction, assets]) => ({
    slug, kind: 'encounter', title, status: 'idea', priority: 1, tags: ['random-encounter'], source: PASTED, summary, reaction,
    fields: { assets_needed: assets },
    body: q("Random encounters. Crash helicopters. That's cool. Abandoned vehicles. Dead soldiers. Hidden cabins containing rare weapons. Triggering optional mini waves."),
    links: slug === 'enc-hidden-cabin' ? [['related', 'q-weapon-unlocks']] : [],
  })),
  {
    slug: 'enc-survivor-turns', kind: 'encounter', title: 'The survivor you try to save turns into a mini-boss', status: 'idea', priority: 2,
    tags: ['random-encounter', 'mini-boss', 'optional'], source: OWNER,
    summary: 'At a random spot you find a guy and try to save him — then he turns, and you have to kill him. Optional: you did not have to go there.',
    reaction: "That would be cool if I could find a random spot, and then you find a random guy and you try and save him, but then he turns into this guy, and you have to kill him. He's like a mini boss, but you wouldn't have had to go there. It's just random.",
    fields: { trigger: 'Random spot off the trail', risk: 'A mini-boss fight', reward: 'Codex suggestion: a rare weapon or ammo' },
    body: q("That would be cool if I could find a random spot, and then you find a random guy and you try and save him, but then he turns into this guy, and you have to kill him. He's like a mini boss, but you wouldn't have had to go there. It's just random.") +
      '\n\nCodex note: the Mixamo **Zombie Transition** clip (human → zombie turn) is now in every zombie GLB as `transition` (the game already uses it for a few trail shamblers that "turn" as you approach), and the soldier-mutation model was prepared with a `survivor_idle` → `mutate` turn — both fit this.',
    links: [['uses', 'anim-set2-transition'], ['related', 'enc-soldier-mutation'], ['uses', 'anim-transition'], ['related', 'char-soldier-mutation']],
  },
  {
    slug: 'enc-soldier-mutation', kind: 'encounter', title: 'Soldier mutating at a campsite', status: 'idea', priority: 2,
    tags: ['random-encounter', 'characters', 'non-commercial'], source: OWNER,
    summary: 'Come up on a soldier with worms coming out of him, who wobbles, turns and becomes a zombie.',
    reaction: "That'd be a cool guy to come up on at some sort of campsite.",
    fields: { trigger: 'Found at a campsite', assets_needed: ['zombie soldier mutation — prepared as public/models/characters/soldier_mutation.glb (CC-BY-NC)', 'an encounter script in the game (not built)'] },
    body: q('I downloaded a zombie soldier mutation GLB that has a zombie with worms coming out of him, or a soldier with worms coming out of him. They animate for a second, wobble around, and he looks like he turns and then essentially turns into a zombie. That\'d be a cool guy to come up on at some sort of campsite.') +
      '\n\n**Licence:** the model is **CC-BY-NC 4.0** (non-commercial). Fine for a free game, must be replaced if the game is ever sold.' +
      '\n\n**Model prepared (Lane D):** `models/characters/soldier_mutation.glb` with `survivor_idle` (worms hidden), `mutate` (the turn: worms erupt at 0.5–1.5 s), `convulse`, `burst` and a retargeted zombie set (walk, run, two attacks, scream, two deaths). The game does not use it yet: it needs the encounter script (see the model\'s entry).',
  },

  // ───────────────────────── zombie behaviours (types) ─────────────────────────
  ...[
    ['zombie-screamer', 'Screamer', 'Calls additional zombies.', 'special', 'Kill it before it finishes screaming.', 'Codex note: the scream clip and `zombies.alert(position, radius)` already exist; a screamer could trigger a spawn burst at the end of its scream.', [['uses', 'anim-scream']]],
    ['zombie-bloater', 'Bloater', 'Explodes when killed.', 'special', 'Kill it at range; do not let it die next to you.', '', []],
    ['zombie-stalker', 'Stalker', 'Follows you from a distance until you turn away.', 'special', 'Keep checking behind you.', '', []],
    ['zombie-sleeper', 'Sleeper', 'Appears dead until approached.', 'special', 'Shoot corpses that look too fresh.', 'Codex note: the kneeling feed loop `bite_2` or a corpse pose would sell "looks dead".', [['uses', 'anim-bite-2']]],
    ['zombie-berserker', 'Berserker', 'Becomes faster when damaged.', 'special', 'Finish it fast — wounding makes it worse.', '', []],
    ['zombie-mimic', 'Mimic', 'Makes human cries for help.', 'special', 'Do not trust a voice in the woods.', 'Codex note: a natural Creature Lab job — a voice with "humanity" high.', []],
    ['zombie-reanimator', 'Reanimator', 'Revives nearby dead zombies.', 'elite', 'Kill it first, or the corpses get back up.', 'Codex note: the boss version is "The Reanimator" (Humanity Reconstructed design).', [['related', 'boss-reanimator']]],
    ['zombie-carrier', 'Carrier', 'Spawns crawlers when killed.', 'special', 'Expect crawlers when it drops.', '', [['spawns', 'zombie-crawler']]],
    ['zombie-swarm', 'Swarm', 'Extremely weak but swarms in large groups.', 'swarm', 'Area damage; automatic weapons; the mounted gun.', 'Codex note: `SETTINGS.maxAlive` is 24 by default; Checkpoint Echo already raises it to 36 for its flood of weak zombies (hp ×0.55), which is the nearest thing to a swarm in the game — and the heaviest scene for performance.', []],
  ].map(([slug, title, summary, tier, counter, note, links]) => ({
    slug, kind: 'zombie', title, status: 'idea', priority: 1, tags: ['behaviour'], source: PASTED, summary,
    reaction: 'This is kind of cool, right? … Be fun: make these different levels of it, right?',
    fields: { behaviour: summary, tier, counter, levels: 'Owner: "make these different levels of it" — each behaviour could come in tiers.' },
    body: `${q(`More interesting zombie behaviors. This is kind of cool, right? … ${VERBATIM_BEHAVIOUR[slug]}`)}${note ? `\n\n${note}` : ''}`,
    links,
  })),
  {
    slug: 'zombie-alpha', kind: 'zombie', title: 'Alpha', status: 'idea', priority: 2, tags: ['behaviour', 'aura', 'favourite'], source: PASTED,
    summary: 'A big, high-health zombie that makes every zombie near it faster.',
    reaction: "That one's really cool, like the main big-ass guy who's got a lot of health, but he makes everybody else a bit faster. Be fun: make these different levels of it, right?",
    fields: { behaviour: 'Aura: increases the movement speed of nearby zombies. Lots of health.', tier: 'elite', counter: 'Kill the Alpha and the pack slows down.', levels: 'Owner: "make these different levels of it" — e.g. a bigger aura or a stronger buff per tier.' },
    body: q("Alpha increases movement speed of nearby zombies. That one's really cool, like the main big-ass guy who's got a lot of health, but he makes everybody else a bit faster. Be fun: make these different levels of it, right?"),
  },

  // ───────────────────────── wave modifiers ─────────────────────────
  {
    slug: 'system-wave-modifiers', kind: 'system', title: 'Random wave modifiers (dozens from existing variables)', status: 'idea', priority: 3,
    tags: ['waves', 'modifiers', 'variety'], source: PASTED,
    summary: 'At the start of some waves, announce a modifier. Most can be built by changing variables we already have.',
    reaction: 'Random wave modifiers would be cool.',
    fields: {
      area: 'Waves',
      values: {
        'movement speed': 'TYPES.*.speed, waves speedScale', 'spawn count': 'GAME.camp.waves[n].count', damage: 'TYPES.*.damage, weapon damage',
        health: 'TYPES.*.hp, waves hpScale', ammunition: 'ammo boxes / ammoOnClear', lighting: 'LOOK + flashlight, generator lights',
      },
    },
    body: `${q('Random wave modifiers would be cool. At the beginning of some waves, display a crucial modifier … You could build dozens by simply changing variables you already have: movement speed, spawn count, damage, health, ammunition, lighting.')}

Codex note: the right-hand column of the table above is where each variable lives in the game today.`,
  },
  ...[
    ['mod-the-hunt', 'The Hunt', 'All zombies are runners.', { 'wave mix': 'runner: 1, others 0' }, [['uses', 'zombie-runner']]],
    ['mod-blackout', 'Blackout', 'All artificial lighting shuts off.', { lighting: 'lanterns, campfire, generator lights off' }, [['related', 'camp-generator']]],
    ['mod-rising-dead', 'The Rising Dead', 'Zombies have a chance to revive.', { 'revive chance': 'e.g. 25 %' }, [['related', 'behaviour-knockdown']]],
    ['mod-one-in-the-chamber', 'One in the Chamber', 'Ammo drops become extremely rare.', { 'ammo drops': '× 0.1', 'ammo box restock': 'off' }, []],
    ['mod-double-trouble', 'Double Trouble', 'Two bosses spawn instead of one.', { 'boss count': 2 }, [['uses', 'boss-bloodthirsty']]],
    ['mod-from-below', 'From Below', 'Crawlers emerge from the ground.', { 'spawn type': 'crawler', 'spawn style': 'rise (SETTINGS.riseTime)' }, [['uses', 'zombie-crawler']]],
    ['mod-blood-moon', 'Blood Moon', 'Double zombie count and increased rewards.', { 'spawn count': '× 2', rewards: 'up', 'moon colour': 'red' }, []],
    ['mod-glass-cannon', 'Glass Cannon', 'Everyone deals increased damage, including you.', { 'player damage': '× 2', 'zombie damage': '× 2' }, []],
  ].map(([slug, title, effect, variables, links]) => ({
    slug, kind: 'wave-modifier', title, status: 'idea', priority: 1, tags: ['waves'], source: PASTED,
    summary: effect, reaction: 'Random wave modifiers would be cool.',
    fields: { effect, variables, banner: `${title.toUpperCase()} — ${effect}` },
    body: q(`${title}: ${effect.charAt(0).toLowerCase() + effect.slice(1)}`),
    links: [['part-of', 'system-wave-modifiers'], ...links],
  })),

  // ───────────────────────── temporary upgrades ─────────────────────────
  ...[
    ['upgrade-blood-rush', 'Blood Rush', 'Kills increase movement speed for 3 seconds.', 'movement speed up', '3 s after each kill', 'Codex note: close cousin of the existing adrenaline (when hit: unlimited stamina + 5 % faster run for 5 s).'],
    ['upgrade-quick-hands', 'Quick Hands', '20 % faster reload speed.', '+20 % reload speed', 'until the end of the camp', 'Codex note: reload clips already have a `rate` per weapon (the SMG uses 1.3).'],
    ['upgrade-dead-eye', 'Dead Eye', '50 % increased headshot damage.', '+50 % headshot damage', 'until the end of the camp', 'Codex note: `SETTINGS.headshotMultiplier` is 3 today.'],
  ].map(([slug, title, effect, magnitude, duration, note]) => ({
    slug, kind: 'upgrade', title, status: 'idea', priority: 1, tags: ['between-waves'], source: PASTED,
    summary: effect, reaction: 'I thought this was cool.',
    fields: { effect, magnitude, duration },
    body: `${q(`Temporary upgrades between waves. I thought this was cool: ${VERBATIM_UPGRADE[slug]}`)}\n\n${note}`,
  })),

  // ───────────────────────── bosses ─────────────────────────
  {
    slug: 'boss-brute', kind: 'boss', title: 'The Brute', status: 'playable', priority: 2, tags: ['boss-ability', 'charge'], source: PASTED,
    summary: 'Charges at the player and is briefly stunned when it crashes into a tree.',
    reaction: "That's kind of what our first boss already does.",
    fields: { abilities: ['Charge at the player', 'Crashes into a tree → briefly stunned'] },
    body: `${q("Give bosses unique abilities. Don't make bosses just bigger zombies: The Brute charges at the player and becomes briefly stunned until it crashes into a tree. That's kind of what our first boss already does.")}

Codex note: The Bloodthirsty already does this — phase 2+ charges (\`SETTINGS.boss.charge\`, 7.5 m/s), and hitting a tree or tent mid-charge makes it kneel for 1.5 s (\`crashStagger\`).`,
    links: [['variant-of', 'boss-bloodthirsty']],
  },
  {
    slug: 'boss-mother', kind: 'boss', title: 'The Mother', status: 'idea', priority: 2, tags: ['boss-ability', 'adds'], source: PASTED,
    summary: 'Periodically spawns smaller zombies until defeated.',
    fields: { abilities: ['Periodically spawns smaller zombies until defeated'] },
    body: `${q('The Mother periodically spawns smaller zombies until defeated.')}\n\nCodex note: the current boss's slam already calls 3–4 runners from the tree line (\`SETTINGS.boss.slam.adds\`) — the spawning half exists.`,
    links: [['spawns', 'zombie-crawler']],
  },
  {
    slug: 'boss-hollow', kind: 'boss', title: 'The Hollow', status: 'idea', priority: 2, tags: ['boss-ability', 'teleport'], source: PASTED,
    summary: 'Retreats into the forest and reappears from random directions throughout the fight.',
    fields: { abilities: ['Retreats into the forest', 'Reappears from random directions'] },
    body: `${q('The Hollow retreats into the forest and reappears from random directions throughout the fight.')}\n\nCodex note: the hooded horror woman (warps around the forest) would suit this. The Creature Lab has a "Hollow Husk" voice preset.`,
    links: [['related', 'zombie-hooded-demon']],
  },
  {
    slug: 'boss-infection', kind: 'boss', title: 'The Infection', status: 'idea', priority: 1, tags: ['boss-ability', 'area-denial'], source: PASTED,
    summary: 'Creates damaging pools on the ground, gradually shrinking the playable area.',
    reaction: "It's very WoW-esque.",
    fields: { abilities: ['Damaging pools on the ground', 'Playable area gradually shrinks'] },
    body: q("The Infection creates damaging pools on the ground, gradually reducing the playable area. It's very WoW-esque."),
  },
  {
    slug: 'boss-reanimator', kind: 'boss', title: 'The Reanimator (Humanity Reconstructed design)', status: 'idea', priority: 2,
    tags: ['boss', 'revive', 'model-needed', 'hold'], source: OWNER,
    summary: 'Slow, huge health, his own attacks — and he raises the zombies you have just shot.',
    reaction: "The Humanity reconstructed is a very boss-seeming guy. You'd shoot other fucking zombies and then he would just raise it back up from the undead. He would have a shit ton of health and have his own attacks but he just seems like the kind that would walk slow and utilize everybody else to do stuff.",
    fields: {
      abilities: ['Raises dead zombies back up', 'His own attacks', 'Uses the others to do the work'],
      phases: 'Walks slowly; huge health pool; the threat is the horde he keeps bringing back.',
      model_needed: 'An original or properly licensed model. The downloaded "Humanity Reconstructed (Mir4)" is ON HOLD: listed CC-BY 4.0 by Doctor A., but its names (`Mon_BlackDragon31_*`, "MIR4") indicate it is extracted from the commercial game MIR4. Not to be put in the game.',
    },
    body: `${q("The Humanity reconstructed is a very boss-seeming guy. You'd shoot other fucking zombies and then he would just raise it back up from the undead. He would have a shit ton of health and have his own attacks but he just seems like the kind that would walk slow and utilize everybody else to do stuff.")}

**Hold (brief):** the downloaded model is not to be put in the game — it appears to be ripped from MIR4. The design stays; the model must be replaced by an original or properly licensed one.

Codex note: the raising half already exists in the engine — \`zombies.reviveNear(position, radius, n)\` / \`zombie.revive()\` (Lane A), unused so far. A model wishlist (necromancer / plague-doctor silhouette, CC0 / CC-BY) is in \`docs/CHARACTERS.md\`.`,
    links: [['related', 'zombie-reanimator'], ['related', 'mod-rising-dead']],
  },

  // ───────────────────────── risk / reward ─────────────────────────
  ...[
    ['obj-supply-drop', 'Supply drop', 'A supply drop lands during a wave and disappears after ~60 s, forcing you into an uncomfortable area.', 'You could die getting it', 'Supplies', '~60 s (or whatever works)',
      'A supply drop lands during a wave but disappears after 60 seconds or whatever amount of seconds so it forces you to go to an uncomfortable area to either get it. You could possibly die or whatnot.'],
    ['obj-radio-signal', 'Mysterious radio signal', 'A radio signal leads you to a hidden weapon.', 'Leaving the trail', 'A hidden weapon', '', 'A mysterious radio signal leads to a hidden weapon.'],
    ['obj-locked-crate', 'Locked weapons crate / optional sixth wave', 'Survive an optional sixth wave to open a locked weapons crate.', 'A harder extra wave', 'The crate\'s weapon', 'after wave 6', 'A locked weapons crate opens after surviving an optional sixth wave.'],
    ['obj-golden-zombie', 'Golden zombie', 'A golden zombie runs away from you and drops a rare weapon if killed.', 'Chasing it away from safety', 'A rare weapon', 'until it escapes', 'A golden zombie runs away from the player and drops a rare weapon if killed.'],
    ['obj-cursed-weapon', 'Cursed weapon', 'Deals double damage but attracts more zombies.', 'More zombies', 'Double damage', '', 'A cursed weapon deals double damage but attracts more zombies.'],
    ['obj-abandon-camp', 'Abandon a camp early', 'Leave a camp before it is cleared, sacrificing its boss reward.', 'Lose the boss reward', 'Save time / health', '', 'A camp can be abandoned early, sacrificing its boss reward.'],
    ['obj-distant-flare', 'Distant flare', 'A flare in the distance reveals a secret encounter in the woods.', 'Going off the trail', 'A secret encounter', '', 'A distant flare reveals a secret encounter in the woods.'],
  ].map(([slug, title, summary, risk, reward, timer, quote]) => ({
    slug, kind: 'objective', title, status: 'idea', priority: 1, tags: ['risk-reward', 'optional'], source: PASTED, summary,
    reaction: slug === 'obj-supply-drop' ? 'Disappears after 60 seconds or whatever amount of seconds so it forces you to go to an uncomfortable area to either get it. You could possibly die or whatnot.' : '',
    fields: { risk, reward, timer },
    body: q(`Optional risk-versus-reward objectives: ${quote}`),
    links: ['obj-radio-signal', 'obj-locked-crate', 'obj-golden-zombie'].includes(slug) ? [['related', 'q-weapon-unlocks']] : [],
  })),

  // ───────────────────────── downloaded characters (designs) ─────────────────────────
  {
    slug: 'zombie-hooded-demon', kind: 'zombie', title: 'The Hooded Horror — warping forest demon', status: 'idea', priority: 2,
    tags: ['demonic', 'possessed', 'teleport', 'favourite'], source: OWNER,
    summary: 'One of the demonic, possessed ones: out in the forest, warping around.',
    reaction: "The hooded one, I figure, would be a good one of the demonic possessed ones. Maybe that would be out in the forest and warp around. We can fuck with that later but I just saw that model and thought it was really good.",
    fields: { behaviour: 'Out in the forest; warps (teleports) around the player.', tier: 'elite', model: 'models/characters/hooded_woman.glb', counter: '', anims: ['idle', 'stare', 'glide', 'lunge', 'run'] },
    body: `${q("I downloaded a bunch of model files: Zombie woman. Possessed undead. Terrifying hooded horror woman. Humanity reconstructed. The hooded one, I figure, would be a good one of the demonic possessed ones. Maybe that would be out in the forest and warp around. We can fuck with that later but I just saw that model and thought it was really good.")}

Codex note (corrected after Lane D's intake): the model **does** have arm bones (shoulder / arm / forearm / hand, no fingers) — the brief was wrong. Lane D prepared it as an **apparition**: \`models/characters/hooded_woman.glb\` (20k triangles) with \`idle\`, \`stare\` (held), \`glide\`, a two-handed \`lunge\` (hit at 0.467 s) and her own frantic \`run\`. A warper that stares, vanishes and lunges is still the fit. The game does not use her yet (needs an apparition behaviour). The Creature Lab's **Demon Possession** voice would suit her.`,
    links: [['related', 'boss-hollow']],
  },
];

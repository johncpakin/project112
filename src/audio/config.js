// Zombie voice tunables. Units: metres, seconds, linear gain (0..1+), dB where named *Db.
// The live object is exposed as voices.settings (most values can be changed at runtime).
//
// Sounds come from the Creature Lab (studio/): public/audio/zombies/manifest.json lists
//   creatures: { [creatureId]: { name, gameType, sounds: { [category]: ['idle_01.wav', ...] } } }
// See zombieVoices.js for how creatures map to zombies and categories map to gameplay moments.

export const VOICE_SETTINGS = {
  enabled: true,
  master: 1.0,                  // output level of the whole zombie-voice bus
  baseUrl: null,                // null = Vite BASE_URL + 'audio/zombies/'
  hotReload: 'dev',             // 'dev' (only under `vite` dev server) | true | false — poll the manifest for Creature Lab exports
  pollInterval: 2.5,            // s between manifest polls while hot-reloading (also re-checked on window focus)
  debugKeys: true,              // V = play the nearest zombie's idle
  debugReadout: true,           // small readout under the backquote debug HUD

  // ---------------------------------------------------------------- 3D
  panningModel: 'HRTF',         // 'HRTF' (front/back + height cues, ~12 voices is cheap) | 'equalpower' (cheapest)
  distance: {
    ref: 3.5,                   // full level inside this radius
    rolloff: 1,                 // inverse-distance rolloff beyond ref: g = ref / (ref + rolloff * (d - ref))
    max: 55,                    // inaudible (and never started) beyond this; boss uses bossMax
    fadeFrac: 0.75,             // last 25 % of the range fades smoothly to 0 (no pop at the edge)
    bossMax: 90,
    lowpassNear: 6,             // fully open filter inside this
    lowpassFar: 55,             // at/after this the filter is at lowpassMinHz
    lowpassMaxHz: 18000,
    lowpassMinHz: 1500,         // far zombies are muffled by the fog / trees
    headHeight: 1.55,           // voice height above the zombie's feet (x zombie.scale); crawlers 0.45
  },
  reverb: {
    enabled: true,              // one shared, cheap outdoor convolution send (procedural impulse, built once)
    near: 0.10,                 // send level at lowpassNear
    far: 0.42,                  // send level at lowpassFar (far voices are mostly "forest")
    decay: 1.5,                 // s
    level: 0.9,
  },

  // ---------------------------------------------------------------- voice management
  caps: {
    global: 12,                 // simultaneous zombie voices
    perZombie: 1,               // a regular zombie only ever has one mouth
    perBoss: 2,
    idleVoices: 5,              // at most this many periodic (idle/chase) voices at once
    idleMinGap: 0.55,           // s between any two periodic voice starts (never a chorus)
  },
  pitchJitter: 0.04,            // +- random playbackRate per play
  individualPitch: 0.03,        // +- fixed per-zombie pitch offset (picked at spawn)
  bossVolume: 1.3,              // the boss is big: its voice carries more
  sizePitch: 0.35,              // rate *= (1/scale)^sizePitch — bigger zombies a touch deeper
  normalize: { enabled: true, targetDb: -17, maxBoostDb: 6, maxCutDb: 10 },   // per-file loudness match (RMS of the active part)
  duck: { enabled: true, db: -4.5, release: 0.28 },  // dip under each gunshot (ctx.weapons 'fire')
  bus: { threshold: -14, knee: 6, ratio: 4, attack: 0.003, release: 0.2, trimDb: -2 },  // glue/limiter + soft clip

  // Per gameplay moment: volume, priority (boss > scream/attack > hurt > idle; nearer beats farther),
  // and timing. Categories not listed here still play (priority 30, volume 1) via voices.play(z, name).
  categories: {
    idle:      { volume: 0.75, priority: 10, interval: [4, 11], bossInterval: [5, 10] }, // wandering / unaware (boss: whenever it walks)
    chase:     { volume: 0.8,  priority: 12, interval: [3.5, 8] },       // approaching (aggro, moving)
    alert:     { volume: 1.0,  priority: 60, chance: 1, globalGap: 0.35 }, // aggro scream (two at once -> one)
    aggro:     { volume: 0.85, priority: 45, chance: 0.4 },              // noticed you without the scream clip
    attack:    { volume: 0.95, priority: 55, chance: 0.8, cooldown: 1.6 },  // not every swing: grunts, not a metronome
    bite:      { volume: 0.95, priority: 55, cooldown: 1.6 },
    hurt:      { volume: 0.85, priority: 40, cooldown: 0.7, chance: 0.85, globalGap: 0.1 },
    death:     { volume: 1.0,  priority: 50, headshotChance: 0.55 },
    knockdown: { volume: 0.9,  priority: 42 },
    getup:     { volume: 0.8,  priority: 35 },
    stumble:   { volume: 0.8,  priority: 32, chance: 0.5 },
    pause:     { volume: 0.75, priority: 14, chance: 0.35 },             // approach beat: stops, sniffs / groans
    spawn:     { volume: 0.9,  priority: 45 },                           // turning (intro transition), revived corpse
    // boss moments (priority gets +100 for any boss voice)
    roar:      { volume: 1.0,  priority: 70 },
    charge:    { volume: 1.0,  priority: 70 },
    slam:      { volume: 1.0,  priority: 70 },
    enrage:    { volume: 1.0,  priority: 72 },
    crash:     { volume: 0.9,  priority: 60 },
    incoming:  { volume: 0.9,  priority: 80, distance: 55, muffle: 0.5 }, // distant roar before the boss appears
    steps:     { volume: 0.55, priority: 5, maxDistance: 30 },
  },

  // Category -> fallbacks tried in order when a creature has no file for it. A creature's category also
  // answers to its first word: 'roar_big_01.wav' (category 'roar_big') plays for 'roar'.
  aliases: {
    idle:      ['ambient', 'groan', 'moan', 'breath'],
    chase:     ['breath', 'idle', 'ambient', 'groan'],
    alert:     ['scream', 'roar', 'aggro'],
    aggro:     ['alert', 'scream', 'growl'],
    attack:    ['swipe', 'bite'],
    bite:      ['attack', 'swipe'],
    hurt:      ['pain', 'hit'],
    death:     ['die', 'dying'],
    knockdown: ['fall', 'hurt', 'pain'],
    getup:     ['rise', 'standup', 'spawn'],
    stumble:   ['hurt', 'pain'],
    pause:     ['breath', 'idle', 'ambient', 'groan'],
    spawn:     ['rise', 'agony', 'idle'],
    roar:      ['alert', 'scream', 'spawn'],
    charge:    ['roar', 'alert', 'scream', 'chase'],
    slam:      ['attack'],
    enrage:    ['phase', 'roar', 'alert', 'scream'],
    crash:     ['hurt', 'pain'],
    incoming:  ['distant', 'spawn', 'roar', 'alert', 'scream'],
    steps:     ['footsteps', 'step', 'footstep'],
  },

  // ---------------------------------------------------------------- creature -> zombie mapping
  // Order: byCharacter[zombie.character] -> byType[zombie.type] -> creatures whose gameType === zombie.type
  //        -> fallback[zombie.type] (borrowed voice, re-pitched by typeRate) -> placeholders -> silent.
  // Entries are creature ids or gameType names. Several candidates: one is assigned per zombie at spawn
  // (least-used first), stable for that zombie's life.
  mapping: {
    byCharacter: {
      // deadman: ['shambler-02'],
    },
    byType: {
      // runner: ['runner', 'static-revenant'],
    },
    fallback: {
      shambler: ['default'],
      runner: ['default', 'shambler'],
      crawler: ['default', 'shambler'],
      boss: ['default'],
    },
  },
  typeRate: { shambler: 0.97, runner: 1.1, crawler: 1.16, boss: 0.74 }, // applied to borrowed voices and placeholders only

  // ---------------------------------------------------------------- placeholder layer (REPLACEABLE)
  // Procedural vocalisations rendered once at boot (OfflineAudioContext) so the forest is not silent
  // while only a few Creature Lab voices exist. A zombie that resolves to a real creature never uses them.
  placeholders: true,
  placeholderVolume: 0.6,       // extra gain on top of the category volume
  placeholderFillGaps: false,   // true: a zombie WITH a creature voice also gets placeholders for categories it lacks

  // ---------------------------------------------------------------- footsteps
  steps: {
    enabled: true,
    bossSynth: true,            // boss without 'steps' files: synthesised low thud per footfall (from its foot bones)
    bossSynthVolume: 0.7,
    maxDistance: 30,
  },
};

/** Deep-ish merge of user overrides into a fresh copy of the defaults (objects merge, arrays replace). */
export function mergeSettings(base, over) {
  const out = Array.isArray(base) ? base.slice() : { ...base };
  if (!over) return cloneDeep(out);
  for (const [k, v] of Object.entries(over)) {
    if (v && typeof v === 'object' && !Array.isArray(v) && base[k] && typeof base[k] === 'object' && !Array.isArray(base[k])) out[k] = mergeSettings(base[k], v);
    else out[k] = v;
  }
  return cloneDeep(out);
}

function cloneDeep(o) {
  if (Array.isArray(o)) return o.map(cloneDeep);
  if (o && typeof o === 'object') { const r = {}; for (const k in o) r[k] = cloneDeep(o[k]); return r; }
  return o;
}

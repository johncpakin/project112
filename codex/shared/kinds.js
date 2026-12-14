// The Codex schema: kinds, their typed fields, statuses, priorities and link relations.
// Shared by the server (validation, seed) and the browser (forms, galleries). Plain data, no imports.
//
// To add a kind: add an entry to KINDS (key = kind id, lower-case a-z and dashes). To add a field to a
// kind: add it to that kind's `fields`. Field values live in the entry's `fields` JSON column, so no
// database migration is needed for either. Field types:
//   text      one line                 longtext  multi-line (rendered as markdown)
//   number    numeric                  bool      yes / no / unknown
//   select    one of `options`         list      list of short strings (one per line in the editor)
//   ref       slug of another entry    kv        key -> value table (stats); editor: "key: value" lines
//   url       a link                   path      a file path inside the game's public/ folder

export const STATUSES = [
  { id: 'idea', label: 'Idea', color: '#8f8a7a', hint: 'Noted down, nothing decided' },
  { id: 'planned', label: 'Planned', color: '#c9a36a', hint: 'We intend to build it' },
  { id: 'in-progress', label: 'In progress', color: '#d9773f', hint: 'Someone is building it now' },
  { id: 'playable', label: 'Playable', color: '#7fb069', hint: 'In the game, can be played, still rough' },
  { id: 'done', label: 'Done', color: '#5fa8a0', hint: 'Finished and approved' },
  { id: 'parked', label: 'Parked', color: '#6b6f80', hint: 'On hold on purpose' },
];
export const STATUS_IDS = STATUSES.map((s) => s.id);

export const PRIORITIES = [
  { id: 0, label: '—' },
  { id: 1, label: 'Low' },
  { id: 2, label: 'Medium' },
  { id: 3, label: 'High' },
];

export const RELATIONS = [
  { id: 'uses', label: 'uses', inverse: 'used by' },
  { id: 'part-of', label: 'part of', inverse: 'has part' },
  { id: 'variant-of', label: 'variant of', inverse: 'has variant' },
  { id: 'blocks', label: 'blocks', inverse: 'blocked by' },
  { id: 'spawns', label: 'spawns', inverse: 'spawned by' },
  { id: 'located-at', label: 'located at', inverse: 'location of' },
  { id: 'leads-to', label: 'leads to', inverse: 'reached from' },
  { id: 'voices', label: 'is the voice of', inverse: 'voiced by' },
  { id: 'model-for', label: 'is the model for', inverse: 'model' },
  { id: 'animates', label: 'animates', inverse: 'animated by' },
  { id: 'answers', label: 'answers', inverse: 'answered by' },
  { id: 'inspired-by', label: 'inspired by', inverse: 'inspired' },
  { id: 'replaces', label: 'replaces', inverse: 'replaced by' },
  { id: 'related', label: 'related to', inverse: 'related to' },
];
export const RELATION_IDS = RELATIONS.map((r) => r.id);

const f = (id, label, type = 'text', extra = {}) => ({ id, label, type, ...extra });

// group: which section of the sidebar the kind sits under.
export const KINDS = {
  camp: {
    label: 'Camp', plural: 'Camps', group: 'World', icon: 'tent', color: '#d9773f',
    blurb: 'Campsites: each one a set-piece with its own twist on surviving the waves.',
    fields: [
      f('setting', 'Setting', 'longtext'),
      f('twist', 'The twist (mechanic)', 'longtext'),
      f('waves', 'Waves', 'number'),
      f('boss', 'Boss', 'ref'),
      f('enemies', 'Enemy mix'),
      f('features', 'Features / props', 'list'),
      f('assets_needed', 'Assets needed', 'list'),
      f('world_id', 'Game id (world.camps)'),
    ],
  },
  trail: {
    label: 'Trail', plural: 'Trails', group: 'World', icon: 'trail', color: '#b5a06a',
    blurb: 'Paths between places. On the map every trail is a line from one place to another.',
    fields: [
      f('from', 'From', 'ref'),
      f('via', 'Intermediate places (slugs)', 'list'),
      f('to', 'To', 'ref'),
      f('length_m', 'Length (m)', 'number'),
      f('risk', 'Risk', 'select', { options: ['safer', 'balanced', 'dangerous', 'unknown'] }),
      f('reward', 'Reward / why take it'),
      f('notes', 'Lining / lighting / spawns', 'longtext'),
      f('maps', 'Only drawn on these maps (empty = every map)', 'list'),
      f('game_id', 'Game id (world.trails)'),
      f('bidirectional', 'Walkable both ways (connector)', 'bool'),
    ],
  },
  place: {
    label: 'Place', plural: 'Places', group: 'World', icon: 'pin', color: '#a3b18a',
    blurb: 'Map nodes that are not camps: the spawn, forks in a trail, landmarks, placeholders.',
    fields: [
      f('node_type', 'Type', 'select', { options: ['spawn', 'small-camp', 'fork', 'junction', 'landmark', 'placeholder'] }),
      f('notes', 'Notes', 'longtext'),
    ],
  },
  zombie: {
    label: 'Zombie type', plural: 'Zombie types', group: 'Bestiary', icon: 'skull', color: '#b0504a',
    blurb: 'Regular enemies and behaviour variants.',
    fields: [
      f('game_type', 'Game type id (TYPES key)'),
      f('behaviour', 'Behaviour', 'longtext'),
      f('tier', 'Tier', 'select', { options: ['common', 'special', 'elite', 'swarm'] }),
      f('counter', 'How to deal with it'),
      f('stats', 'Stats', 'kv'),
      f('model', 'Model (game path)', 'path'),
      f('anims', 'Animation clips used', 'list'),
      f('levels', 'Levels / escalation', 'longtext'),
    ],
  },
  boss: {
    label: 'Boss', plural: 'Bosses', group: 'Bestiary', icon: 'crown', color: '#8e3b46',
    blurb: 'Bosses with their own abilities, not just bigger zombies.',
    fields: [
      f('game_type', 'Game type id'),
      f('abilities', 'Abilities', 'list'),
      f('phases', 'Phases', 'longtext'),
      f('arena', 'Where / arena'),
      f('stats', 'Stats', 'kv'),
      f('model', 'Model (game path)', 'path'),
      f('model_needed', 'Model needed', 'longtext'),
    ],
  },
  character: {
    label: 'Character model', plural: 'Character models', group: 'Bestiary', icon: 'figure', color: '#9d8cf0',
    blurb: 'Downloaded or converted character models, with their licence flags.',
    fields: [
      f('model', 'Game file (public/)', 'path'),
      f('role', 'Role', 'select', { options: ['skin', 'boss', 'apparition', 'encounter', 'player', 'reference'] }),
      f('spawn_share', 'Share of regular spawns'),
      f('raw', 'Raw file (assets/raw/)'),
      f('author', 'Author'),
      f('licence', 'Licence'),
      f('commercial_ok', 'Commercial use OK', 'bool'),
      f('source_url', 'Source', 'url'),
      f('stats', 'Mesh / rig', 'kv'),
      f('clips', 'Clips', 'list'),
      f('intended_use', 'Intended use', 'longtext'),
      f('hold', 'Hold — not for the game', 'bool'),
    ],
  },
  animation: {
    label: 'Animation clip', plural: 'Animation clips', group: 'Bestiary', icon: 'film', color: '#6fc7b8',
    blurb: 'Zombie animation clips in the game GLBs, plus the ones on the wish list.',
    fields: [
      f('clip', 'Clip name'),
      f('duration', 'Duration (s)', 'number'),
      f('loop', 'Loops', 'bool'),
      f('in_place', 'In place', 'bool'),
      f('characters', 'In characters', 'list'),
      f('use', 'Used for', 'longtext'),
      f('hit_time', 'Hit time (s)', 'number'),
      f('source', 'Source file'),
    ],
  },
  voice: {
    label: 'Creature voice', plural: 'Creature voices', group: 'Bestiary', icon: 'wave', color: '#7fb2e5',
    blurb: 'Voice profiles from the Creature Lab and the sounds they export to the game.',
    fields: [
      f('creature_id', 'Creature Lab id'),
      f('game_type', 'Game type it targets'),
      f('preset', 'Based on preset'),
      f('notes', 'Voice notes', 'longtext'),
    ],
  },
  weapon: {
    label: 'Weapon', plural: 'Weapons', group: 'Armoury', icon: 'gun', color: '#c9a36a',
    blurb: 'Guns and other weapons, with the numbers the game actually uses.',
    fields: [
      f('weapon_id', 'Game id'),
      f('slot', 'Key'),
      f('fire_mode', 'Fire mode', 'select', { options: ['semi', 'auto', 'bolt', 'mounted', 'other'] }),
      f('stats', 'Stats', 'kv'),
      f('model', 'Model (game path)', 'path'),
      f('sounds', 'Sound files', 'list'),
      f('unlock', 'How it is found / unlocked', 'longtext'),
      f('credit', 'Credit', 'longtext'),
    ],
  },
  'wave-modifier': {
    label: 'Wave modifier', plural: 'Wave modifiers', group: 'Gameplay', icon: 'dice', color: '#d0613a',
    blurb: 'Announced at the start of some waves. Most are just existing variables turned up or down.',
    fields: [
      f('effect', 'Effect', 'longtext'),
      f('variables', 'Variables it changes', 'kv'),
      f('banner', 'Banner text'),
    ],
  },
  upgrade: {
    label: 'Upgrade / perk', plural: 'Upgrades & perks', group: 'Gameplay', icon: 'bolt', color: '#e0b04a',
    blurb: 'Temporary upgrades picked between waves.',
    fields: [f('effect', 'Effect'), f('magnitude', 'Magnitude'), f('duration', 'Duration'), f('variables', 'Variables', 'kv')],
  },
  trap: {
    label: 'Environmental trap', plural: 'Environmental traps', group: 'Gameplay', icon: 'flame', color: '#c46a3a',
    blurb: 'Things in the world the player can shoot or trigger. Rewards paying attention.',
    fields: [f('trigger', 'Trigger'), f('effect', 'Effect', 'longtext'), f('placement', 'Where it shows up')],
  },
  weather: {
    label: 'Weather event', plural: 'Weather events', group: 'Gameplay', icon: 'cloud', color: '#8fa3c0',
    blurb: 'Random weather that changes what the player can see.',
    fields: [f('effect', 'Effect on visibility', 'longtext'), f('duration', 'Duration'), f('variables', 'Variables', 'kv')],
  },
  encounter: {
    label: 'Random encounter', plural: 'Random encounters', group: 'Gameplay', icon: 'eye', color: '#a07ad0',
    blurb: 'Optional things found off the beaten path.',
    fields: [f('trigger', 'How you find it'), f('risk', 'Risk'), f('reward', 'Reward'), f('assets_needed', 'Assets needed', 'list')],
  },
  objective: {
    label: 'Risk / reward objective', plural: 'Risk / reward objectives', group: 'Gameplay', icon: 'target', color: '#d9a45b',
    blurb: 'Optional objectives that trade safety for a reward.',
    fields: [f('risk', 'Risk'), f('reward', 'Reward'), f('timer', 'Timer / window')],
  },
  system: {
    label: 'System', plural: 'Systems', group: 'Design', icon: 'cog', color: '#6fa0c7',
    blurb: 'Cross-cutting systems: map structure, multiplayer, variety, AI behaviour, tuning.',
    fields: [f('area', 'Area'), f('values', 'Values', 'kv'), f('notes', 'Design notes', 'longtext')],
  },
  sound: {
    label: 'Sound set', plural: 'Sound sets', group: 'Assets', icon: 'speaker', color: '#5aa0a8',
    blurb: 'Groups of sound files the game plays.',
    fields: [f('folder', 'Folder (public/)'), f('files', 'Files', 'list'), f('licence', 'Licence'), f('credit', 'Credit', 'longtext')],
  },
  asset: {
    label: 'Asset', plural: 'Assets (wish list)', group: 'Assets', icon: 'box', color: '#8a9a5b',
    blurb: 'Models, textures or sounds we have or want. Files with licences live in the Assets view.',
    fields: [f('need', 'What we need', 'longtext'), f('where', 'Where to get it'), f('licence', 'Licence required')],
  },
  roadmap: {
    label: 'Roadmap item', plural: 'Roadmap', group: 'Plan', icon: 'flag', color: '#c98a4b',
    blurb: 'Stages and lanes done so far, the lanes being worked on now, and the proposed order for the backlog.',
    fields: [
      // 'tonight' = lanes being worked on right now (shown as "Now"; the id is kept so old exports still load)
      f('horizon', 'Horizon', 'select', { options: ['done', 'tonight', 'near', 'next', 'later'] }),
      f('order', 'Order', 'number'),
      f('lane', 'Lane / owner'),
      f('proposal', 'Proposal (not a decision)', 'bool'),
      f('reasoning', 'Reasoning', 'longtext'),
    ],
  },
  decision: {
    label: 'Decision', plural: 'Decisions', group: 'Plan', icon: 'gavel', color: '#5fa8a0',
    blurb: 'Calls that were made, with the reason, so they do not get re-argued.',
    fields: [f('decided_by', 'Decided by'), f('decided_on', 'Date'), f('rationale', 'Why', 'longtext'), f('alternatives', 'Alternatives considered', 'longtext')],
  },
  question: {
    label: 'Open question', plural: 'Open questions', group: 'Plan', icon: 'question', color: '#e0796b',
    blurb: 'Things only the owner can decide. Mark one done when it is answered.',
    fields: [f('ask', 'Who to ask'), f('options', 'Options', 'list'), f('answer', 'Answer', 'longtext'), f('context', 'Context', 'longtext')],
  },
  idea: {
    label: 'Unsorted idea', plural: 'Unsorted ideas', group: 'Plan', icon: 'spark', color: '#b5c46a',
    blurb: 'Quick captures that have not been given a kind yet. Open one and change its kind.',
    fields: [],
  },
};
export const KIND_IDS = Object.keys(KINDS);
export const GROUPS = ['World', 'Bestiary', 'Armoury', 'Gameplay', 'Design', 'Assets', 'Plan'];

// Sound categories the game will want per enemy (for the "needs voice" checklist).
// Defaults match src/audio/config.js (VOICE_SETTINGS.categories); the server reads that file live when it exists.
export const VOICE_CATEGORIES = {
  regular: ['idle', 'chase', 'alert', 'aggro', 'attack', 'bite', 'hurt', 'death', 'knockdown', 'getup', 'stumble', 'pause', 'spawn'],
  boss: ['idle', 'roar', 'charge', 'slam', 'enrage', 'crash', 'incoming', 'attack', 'hurt', 'death', 'steps'],
};
export const BOSS_ONLY_CATEGORIES = ['roar', 'charge', 'slam', 'enrage', 'crash', 'incoming', 'steps'];

export const SOURCES = {
  owner: 'owner, 2026-12-12',
  chatgpt: 'ChatGPT list via owner',
  game: 'game files',
  brief: 'overnight brief, 2026-12-12',
  codex: 'Codex proposal',
};

export function slugify(s) {
  return String(s ?? '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
}

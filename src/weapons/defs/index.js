// First entry in each slot is the default. The model viewer can try an
// alternate in the same slot without adding extra hotkeys or wheel stops.
import { BLACKWOOD, LEGACY } from './blackwood.js';
import { animated } from './animated.js';

const slots = [
  ['pistol'],
  ['ember'],
  ['mp5', 'uzi', 'p90'],
  ['ak', 'ak74m', 'ak47', 'm4a1'],
  ['garand'],
  ['double'],
  ['pump'],
  ['auto'],
  ['sniper'],
];

export function campaignLoadout(preview, catalog = BLACKWOOD) {
  return slots.map((choices, i) => {
    const id = choices.includes(preview) ? preview : choices[0];
    const def =
      id === 'ak74m'
        ? {
            ...LEGACY.find((d) => d.id === 'ak'),
            id,
            family: 'ak',
            group: 'Rifle',
            hud: { ...catalog.find((d) => d.id === 'ak').hud, sub: 'CRANSH · ANIMATED' },
          }
        : id === 'ak47'
          ? importedAK(catalog)
          : catalog.find((d) => d.id === id);
    if (!def) throw new Error('Missing campaign model ' + id);
    return { ...def, key: 'Digit' + (i + 1) };
  });
}

export const DEFS = campaignLoadout();

// Pair only these five slots. Several new models use the same gameplay
// family but have a different silhouette and no matching authored animation.
const originals = new Map(
  ['pistol', 'mp5', 'ak', 'auto', 'sniper'].map((id) => {
    const slot = DEFS.find((d) => d.id === id);
    const rig = LEGACY.find((d) => d.id === slot.family);
    return [
      id,
      {
        ...slot,
        name: rig.name,
        url: rig.url,
        kind: rig.kind,
        rig: rig.rig,
        view: rig.view,
        feel: rig.feel,
        anim: rig.anim,
        reload: rig.reload,
      },
    ];
  }),
);
export const originalRig = (id) => originals.get(id);

export function gameLoadout(preview, mode) {
  if (mode === 'legacy') return LEGACY;
  // ?arsenal=blackwood keeps the shared arms and hand-solved reloads for comparison.
  const art = (list) => (mode === 'blackwood' ? list : list.map(animated));
  // In an expedition these are separate guns with their own ammo and ownership.
  if (!preview && mode !== 'mixed' && mode !== 'full')
    return art([...DEFS, ...BLACKWOOD.filter((d) => !DEFS.some((slot) => slot.id === d.id))]);
  const shared = preview ? campaignLoadout(preview) : DEFS;
  return mode === 'mixed' ? shared.map((d) => originalRig(d.id) ?? d) : art(shared);
}

function importedAK(catalog) {
  const base = catalog.find((d) => d.id === 'ak');
  const take = (clip, at) => ({
    clip,
    duration: 8 / 3,
    ammoAt: at,
    events: [
      [0.43, 'magOut'],
      [at, 'magIn'],
    ],
  });
  return {
    ...base,
    id: 'ak47',
    name: 'AK47',
    imported: true,
    url: 'models/blackwood/ak47.glb',
    reload: { type: 'mag', empty: take('reload', 1.55), tactical: take('reload_alt', 1.27) },
  };
}
const rifles = slots[3].map((id) => campaignLoadout(id)[3]);
export const rifleVariants = rifles.map(animated);
export const AK47 = rifleVariants.find((d) => d.id === 'ak47');
export const AK74M = rifles.find((d) => d.id === 'ak74m');
export function actorFile(params) {
  const choice = params.get('gloves');
  return choice === 'fingerless' || (!choice && params.get('prop') === 'ak47') ? 'fingerless' : 'arms';
}

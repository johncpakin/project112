// Existing gameplay and sound families. The seven earlier models remain available for comparison.
import fpsPistol from './fpsPistol.js';
import scifiPistol from './scifiPistol.js';
import fn502 from './fn502.js';
import smg from './smg.js';
import ak74m from './ak74m.js';
import benelli from './benelli.js';
import sniper from './sniper.js';
import { RELOADS } from './reloads.js';

export const LEGACY = [fpsPistol, scifiPistol, fn502, smg, ak74m, benelli, sniper];

const catalog = [
  ['pistol', 'Trail Pistol', 'pistol', 'Sidearm'],
  ['ember', 'Ember', 'arc', 'Sidearm'],
  ['uzi', 'Uzi', 'smg', 'Compact'],
  ['mp5', 'MP5', 'smg', 'Compact'],
  ['p90', 'P90', 'smg', 'Compact'],
  ['ak', 'AK', 'ak', 'Rifle'],
  ['m4a1', 'M4A1', 'ak', 'Rifle'],
  ['garand', 'Garand', 'ak', 'Rifle'],
  ['double', 'Double Barrel', 'shotgun', 'Shotgun'],
  ['pump', 'Pump', 'shotgun', 'Shotgun'],
  ['auto', 'Auto', 'shotgun', 'Shotgun'],
  ['sniper', 'Watchtower', 'sniper', 'Long range'],
];

export function createCatalog(families = LEGACY) {
  return catalog.map(([id, name, family, group]) => {
    const base = families.find((d) => d.id === family);
    const def = {
      ...base,
      id,
      name,
      key: null,
      family,
      group,
      kind: 'shared',
      rig: null,
      url: 'models/blackwood/' + id + '.glb',
      hud: { ...base.hud, icon: family, sub: group.toUpperCase() },
      reload: RELOADS[id],
      feel: { ...base.feel, bob: 0.88, breath: 0.9, kick: 0.78 },
    };
    // Individual test settings do not mutate the source families.
    if (id === 'm4a1') Object.assign(def, {
      ammoType: '.223', rpm: 750, damage: 25,
      sounds: { ...base.sounds, shot: ['m4_shot_1', 'm4_shot_2'] },
      recoil: { ...base.recoil, pitch: 0.008, drift: 0.0035 },
      hud: { ...def.hud, sub: '.223 · AUTO' },
    });
    if (id === 'garand') {
      Object.assign(def, { fireMode: 'semi', magSize: 8 });
    }
    if (id === 'double') Object.assign(def, { magSize: 2 });
    if (id === 'pump') Object.assign(def, { magSize: 6, rpm: 78 });
    // The Auto feeds from its box magazine, so it swaps magazines.
    if (id === 'auto') Object.assign(def, { fireMode: 'auto', sounds: { ...base.sounds, magOut: 'ak_mag_out', magIn: 'ak_mag_in' } });
    return def;
  });
}

export const BLACKWOOD = createCatalog();

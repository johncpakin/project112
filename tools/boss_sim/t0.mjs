import './shim.mjs';
import { loadZombieAssets } from '../../src/enemies/assets.js';
import { SETTINGS } from '../../src/enemies/config.js';
const r = await loadZombieAssets(SETTINGS, { baseUrl: 'http://local/' });
for (const [k, t] of r.templates) console.log(k, t.height.toFixed(2), t.headRadius, [...t.clips.keys()].join(','));

// Builds all camps beyond Survivor Camp at the positions the
// network planned, shares one fixed camp-light pool between them, hides each camp's geometry when the
// camera is far away (the glow domes stay), and returns the contract camp objects:
//   { id, name, kind, position, radius, triggerRadius, fire, entrances, features }
import * as THREE from 'three';
import { loadCampTextures, createCampLightPool } from './campKit.js';
import { createGeneratorCamp } from './generatorCamp.js';
import { createMilitaryCamp } from './militaryCamp.js';
import { createWatchtower } from './watchtower.js';
import { createOuterCamp } from './outerCamps.js';

const BUILDERS = {
  watchtower: createWatchtower, generator: createGeneratorCamp, military: createMilitaryCamp,
  lakeside: createOuterCamp, bridge: createOuterCamp, lodge: createOuterCamp,
};

export async function createCampSites({ scene, settings, network, getHeightAt, props, colliders, raycastTargets, fog, campAssets }) {
  const tex = await loadCampTextures();
  const pool = createCampLightPool({ scene, settings });
  const built = [];
  const camps = [];
  for (const c of network.camps) {
    if (c.legacy) continue;
    const build = BUILDERS[c.kind];
    const position = new THREE.Vector3(c.x, getHeightAt(c.x, c.z), c.z);
    let site = null;
    if (build) {
      try {
        site = build({
          scene, settings, camp: c, getHeightAt, colliders, raycastTargets, fog, tex, props, pool,
          campScene: campAssets?.camp ?? null, campJson: campAssets?.json ?? null, network,
        });
      } catch (e) {
        console.error(`[world/camps] building ${c.id} failed — the clearing stays empty:`, e);
      }
    }
    if (site) built.push(site);
    camps.push({
      id: c.id, name: c.name, kind: c.kind,
      position,
      radius: c.radius,
      triggerRadius: +(c.radius - 4).toFixed(2),
      fire: site?.fire ?? null,
      entrances: [
        ...c.gaps.map((g) => ({ x: +g.x.toFixed(3), z: +g.z.toFixed(3), trail: g.trail })),
        ...(site?.extraEntrances ?? []),
      ],
      features: site?.features ?? {},
    });
  }
  // Beyond this a camp's geometry is hidden (same reach as the forest; the glow domes stay visible).
  const DRAW = settings.treeDrawDistance + 30;
  return {
    camps, built, pool,
    stats: Object.fromEntries(built.map((b) => [b.id, b.stats])),
    update(dt, t, camera, camPos) {
      pool.update(camPos, t);
      for (const b of built) {
        const d = Math.hypot(camPos.x - b.centre.x, camPos.z - b.centre.z);
        const vis = d < DRAW;
        if (b.group.visible !== vis) b.group.visible = vis;
        b.update(dt, t, camPos, d < 60);
      }
    },
  };
}

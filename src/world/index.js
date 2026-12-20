// World module: moonlit foggy forest. Contract: docs/PLAN.md "Module contracts".
//   createWorld(ctx) -> { size, getHeightAt(x,z), colliders, raycastTargets, update(dt, elapsed), ... }
// Stage 5 contract: world.trail { points, length, width, sample(s), closest(x,z) },
//   world.camp { position, radius, triggerRadius, fire }, world.spawn { x, z, yaw }.
// Multi-camp contract (docs/OVERNIGHT.md "World contract for camps", docs/CAMP_SITES.md):
//   world.camps[] (camp 1 first; { id, name, kind, position, radius, triggerRadius, fire, entrances, features }),
//   world.trails[] (trails[0] === world.trail; + { id, from, to }), world.trailFrom(id) -> trail[].
// Dev aid: ?camp=<id> (survivor | generator | military | watchtower) starts the player at that camp's entrance.
// Extra (non-contract) fields: settings (resolved quality preset + LOOK), moon, hemi, fog, fogControl,
// wind, stats. Live-tweakable at runtime: renderer.toneMappingExposure, moon/hemi .intensity,
// fogControl.baseDensity/edgeDensity, wind uniforms, ctx.postfx.{bloom,vignette,grade,grain}.
import * as THREE from 'three';
import { resolveQuality } from './settings.js';
import { setMaxAnisotropy } from './textures.js';
import { sharedUniforms } from './shaderlib.js';
import { createTerrain } from './terrain.js';
import { installHeightFog, createFog } from './fog.js';
import { installLightGate } from './lightGate.js';
import { createSky } from './sky.js';
import { createLighting } from './lighting.js';
import { createTreeAssets } from './trees.js';
import { createPropAssets } from './props.js';
import { scatterWorld } from './scatter.js';
import { createGrass } from './grass.js';
import { createAtmosphere } from './atmosphere.js';
import { createTrailAPI } from './trail.js';
import { createSpiderNetwork, bakeNetworkMask, reverseTrailView } from './network.js';
import { createTrailDressing } from './trailProps.js';
import { loadCampAssets, createCamp } from './camp.js';
import { loadLandmarks, createLandmarks } from './landmarks.js';
import { createCampSites } from './campSites.js';
import { prewarmWorld } from './prewarm.js';

export { QUALITY, LOOK } from './settings.js';
// Layer a mesh must enable (besides castShadow) to cast the camps' floodlight shadow (see campKit.js).
export { CAMP_SHADOW_LAYER } from './campKit.js';

export async function createWorld(ctx) {
  const { renderer, scene, camera } = ctx;
  const settings = resolveQuality();
  const { look } = settings;

  // Renderer: linear HDR into the composer; tone mapping happens ONCE in postfx (ToneMappingEffect),
  // which reads renderer.toneMappingExposure.
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, settings.maxPixelRatio));
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.toneMappingExposure = look.exposure;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  setMaxAnisotropy(renderer);
  sharedUniforms.uWindDir.value.set(look.windDir[0], look.windDir[1]).normalize();
  sharedUniforms.uWindStrength.value = look.windStrength;

  const moonDir = new THREE.Vector3(...look.moonDir).normalize();

  // Kick off vegetation texture + camp model loads while the terrain builds.
  const assetsP = Promise.all([createTreeAssets(), createPropAssets()]);
  const campLoad = loadCampAssets();
  const landmarkLoad = loadLandmarks();

  // Trail + camp layout first: the terrain levels the path / flattens the camp, scatter keeps them clear.
  const campJson = await campLoad.json;
  const campRadius = campJson ? THREE.MathUtils.clamp(campJson.radius + 5.4, 16, 18) : 17;
  const network = createSpiderNetwork(look, { campRadius });
  const layout = network.legacy;
  const trailMask = bakeNetworkMask(network, 0.21); // fit every spoke in the 2048² mask
  const terrain = await createTerrain({ scene, settings, network, trailMask });

  // Height fog is relative to the spawn clearing level (fog pools in the hollows below it).
  installHeightFog({ ...look.heightFog, base: terrain.clearLevel + look.heightFog.base });
  // Skip shadow + BRDF work for point/spot lights that don't reach a fragment (exact; see lightGate.js).
  installLightGate();
  const fog = createFog({ scene, settings });
  scene.background = null;
  renderer.setClearColor(fog.fog.color, 1);

  const sky = createSky({ scene, moonDir, moonColor: look.moonColor, fogColor: fog.fog.color, zenith: look.skyZenith });
  // Keep the dome glued to whatever camera is rendering this frame (no 1-frame lag).
  sky.mesh.onBeforeRender = (_r, _s, cam) => { sky.mesh.position.copy(cam.position); sky.mesh.updateMatrixWorld(); };

  const lighting = createLighting({ scene, renderer, settings, moonDir });

  const [trees, props] = await assetsP;
  const scatter = scatterWorld({ scene, settings, terrain, trees, props, network });
  const grass = createGrass({ scene, settings, terrain });
  const atmos = createAtmosphere({ scene, settings, terrain, fogColor: fog.fog.color, moonColor: look.moonColor });
  const dressing = createTrailDressing({ scene, settings, props, lining: scatter.lining, fog: fog.fog });

  const campAssets = await campLoad.all;
  if (campAssets.error) console.warn('[world/camp] camp assets unavailable, using a placeholder camp:', campAssets.error.message);
  const campTargets = [];
  const camp = createCamp({
    scene, settings, layout, getHeightAt: terrain.getHeightAt, assets: campAssets,
    colliders: scatter.colliders, raycastTargets: campTargets, props, fog: fog.fog,
  });

  // Later camps and the shared camp-light pool.
  const sites = await createCampSites({
    scene, renderer, settings, network, terrain, getHeightAt: terrain.getHeightAt, props, trees,
    colliders: scatter.colliders, raycastTargets: campTargets, fog: fog.fog, scatter, campAssets,
  });

  const landmarks = await createLandmarks({ scene, network, props, terrain, colliders: scatter.colliders,
    targets: campTargets, assets: await landmarkLoad });
  const raycastTargets = [...terrain.tiles, ...scatter.raycastTargets, ...dressing.raycastTargets, ...campTargets];
  const camPos = new THREE.Vector3();
  let warmed = false;
  const flood = sites.pool.lights.find(p => p.kind === 'main')?.light;
  let shadowPhase = 0;
  const shadowCenter = new THREE.Vector3();

  // ---- contract: trails ----
  const trails = network.trails.map((t, i) => Object.assign(createTrailAPI(t, terrain.getHeightAt), {
    id: t.id, from: t.from, to: t.to, lanterns: scatter.lining?.byTrail[i] ?? [],
  }));
  const reversed = network.trails
    .map((t, i) => (t.bidirectional ? reverseTrailView(trails[i], terrain.getHeightAt) : null)).filter(Boolean);
  // ---- contract: camps ----
  const c1 = network.camps[0];
  const camp1 = {
    id: c1.id, name: c1.name, kind: c1.kind,
    position: camp.position, radius: camp.radius, triggerRadius: camp.triggerRadius, fire: camp.fire,
    entrances: c1.gaps.map((g) => ({ x: +g.x.toFixed(3), z: +g.z.toFixed(3), trail: g.trail })),
    features: {},
  };
  const camps = [camp1, ...sites.camps];
  const lodge = camps.find(c => c.features.lodge)?.features.lodge;

  const world = {
    size: look.size,
    getHeightAt: lodge ? (x, z) => lodge.heightAt(x, z) ?? terrain.getHeightAt(x, z) : terrain.getHeightAt,
    colliders: scatter.colliders,
    raycastTargets,
    settings,
    moon: lighting.moon,
    hemi: lighting.hemi,
    fog: fog.fog,
    fogControl: fog,          // live: fogControl.baseDensity / fogControl.edgeDensity
    wind: sharedUniforms,     // live: wind.uWindStrength.value, wind.uWindDir.value
    moonDir,
    stats: {
      ...scatter.stats, colliders: scatter.colliders.length, raycastTargets: raycastTargets.length,
      trail: layout.stats, camp: camp.stats, network: network.stats, sites: sites.stats,
    },
    // Stage 5 contract (docs/PLAN.md): trail to the first camp.
    trail: trails[0],
    camp: camp1,
    spawn: { ...layout.spawn },
    campfireLight: camp.fireLight,
    // Multi-camp contract (docs/OVERNIGHT.md, docs/CAMP_SITES.md).
    camps,
    trails,
    /** Trails leaving 'spawn' or a camp id (bidirectional connectors also appear reversed from their far end). */
    trailFrom(id) { return [...trails.filter((t) => t.from === id), ...reversed.filter((t) => t.from === id)]; },
    campById(id) { return camps.find((c) => c.id === id) ?? null; },
    network, landmarks,
    lamps: new Map(camps.flatMap(c => (c.features.lamps ?? []).map(l => [l.glass.name, l]))),
    trailMask,
    update(dt, elapsed) {
      // First game frame (every module and light exists by now): compile / upload the camps up front.
      if (!warmed && ctx.postfx) {
        warmed = true;
        world.stats.prewarm = prewarmWorld({
          renderer, scene, camera, target: ctx.postfx.composer?.inputBuffer ?? null,
          roots: [camp.group, camp.fireLight?.parent, ...sites.built.map((b) => b.group)].filter(Boolean),
          shadowLights: [camp.fireLight, ...sites.pool.lights.map((p) => p.light)],
        });
      }
      sharedUniforms.uTime.value = elapsed;
      camera.getWorldPosition(camPos);
      sky.update(camPos, elapsed);
      lighting.update(camera);
      fog.update(camPos);
      terrain.update(camPos, settings.treeDrawDistance + 40);
      scatter.update(camPos);
      grass.update(camPos);
      atmos.update(camera, renderer);
      dressing.update(camPos, elapsed);
      camp.update(dt, elapsed, camera, renderer);
      sites.update(dt, elapsed, camera, camPos);
      landmarks.update(camPos);

      // In High FPS mode spread the two expensive shadow passes across frames.
      // The flashlight still tracks every frame. Refresh immediately on a large
      // camera turn or teleport, and avoid stale shadows at lower frame rates.
      const moon = lighting.moon;
      if (ctx.pacer?.mode === 'fast' && dt < 1 / 60) {
        moon.shadow.autoUpdate = shadowPhase === 0 || moon.target.position.distanceToSquared(shadowCenter) > 16;
        if (moon.shadow.autoUpdate) shadowCenter.copy(moon.target.position);
        // The pool enables its own shadow only for an active, nearby lamp.
        if (flood?.castShadow && shadowPhase !== 1) flood.shadow.autoUpdate = false;
        shadowPhase = (shadowPhase + 1) % 3;
      } else {
        moon.shadow.autoUpdate = true;
        shadowPhase = 0;
      }
    },
  };
  // Dev aid: ?camp=<id> moves the spawn to that camp's first entrance, facing the camp centre.
  try {
    const want = new URLSearchParams(window.location.search).get('camp');
    const c = want && camps.find((k) => k.id === want);
    if (c) {
      const e = c.entrances[0] ?? { x: c.position.x, z: c.position.z + c.radius };
      const dx = e.x - c.position.x, dz = e.z - c.position.z, l = Math.hypot(dx, dz) || 1;
      const x = e.x + (dx / l) * 6, z = e.z + (dz / l) * 6;
      world.spawn = { x, z, yaw: Math.atan2(-(c.position.x - x), -(c.position.z - z)) };
    }
  } catch { /* non-browser */ }
  // Prime per-frame state so the very first frame is correct.
  world.update(0, 0);
  return world;
}

// Quality presets + art-direction knobs for the world and post FX.
// Pick a preset with ?quality=low|medium|high|ultra (or localStorage 'zf.quality'); default 'high'.
// Everything here is read once at createWorld()/createPostFX() time (reload to change preset);
// world.settings exposes the resolved object. Runtime-live knobs are listed in world/index.js.

export const QUALITY = {
  low: {
    maxPixelRatio: 1.0,
    terrainSegments: 192,
    treeCount: 1300,
    treeDrawDistance: 85,
    treeLodDistance: 40,
    fernCount: 700,
    bushCount: 80,
    rockCount: 140,
    grassBlades: 22000,
    grassRadius: 20,
    shadowMapSize: 1024,
    shadowDistance: 32,
    shadowRadius: 2,
    mist: false,
    fireflies: 30,
    trailLanterns: 5,        // lanterns along the trail (glass + halo always; real lights pooled)
    lanternLights: 1,        // PointLights shared by the nearest lanterns (fixed count = no recompiles)
    campfireShadow: false,     // campfire PointLight casts a cube shadow (camp meshes only)
    campfireShadowSize: 256,
    embers: 50,              // campfire spark particles
    fireSmoke: false,
    campLights: 0,           // camps 2+3 shared light pool: main spot + this many extra spots + 1 point light
    campSpotShadow: false,     // camps 2+3: the main floodlight / work light casts a spot shadow
    campShadowSize: 512,
    lightShafts: false,       // additive light cones under floodlights
    post: { bloom: true, smaa: false, grain: true, vignette: true, grade: true },
  },
  medium: {
    maxPixelRatio: 1.25,
    terrainSegments: 256,
    treeCount: 1800,
    treeDrawDistance: 92,
    treeLodDistance: 48,
    fernCount: 1200,
    bushCount: 130,
    rockCount: 200,
    grassBlades: 45000,
    grassRadius: 24,
    shadowMapSize: 2048,
    shadowDistance: 40,
    shadowRadius: 3,
    mist: true,
    fireflies: 60,
    trailLanterns: 6,        // lanterns along the trail (glass + halo always; real lights pooled)
    lanternLights: 2,        // PointLights shared by the nearest lanterns (fixed count = no recompiles)
    campfireShadow: false,     // campfire PointLight casts a cube shadow (camp meshes only)
    campfireShadowSize: 512,
    embers: 90,              // campfire spark particles
    fireSmoke: true,
    campLights: 1,           // camps 2+3 shared light pool: main spot + this many extra spots + 1 point light
    campSpotShadow: false,     // camps 2+3: the main floodlight / work light casts a spot shadow
    campShadowSize: 512,
    lightShafts: true,       // additive light cones under floodlights
    post: { bloom: true, smaa: true, grain: true, vignette: true, grade: true },
  },
  high: {
    maxPixelRatio: 1.5,
    terrainSegments: 320,
    treeCount: 2300,
    treeDrawDistance: 98,
    treeLodDistance: 55,
    fernCount: 1800,
    bushCount: 180,
    rockCount: 260,
    grassBlades: 80000,
    grassRadius: 28,
    shadowMapSize: 2048,
    shadowDistance: 45,
    shadowRadius: 3,
    mist: true,
    fireflies: 90,
    trailLanterns: 7,        // lanterns along the trail (glass + halo always; real lights pooled)
    lanternLights: 2,        // PointLights shared by the nearest lanterns (fixed count = no recompiles)
    campfireShadow: true,     // campfire PointLight casts a cube shadow (camp meshes only)
    campfireShadowSize: 512,
    embers: 140,              // campfire spark particles
    fireSmoke: true,
    campLights: 2,           // camps 2+3 shared light pool: main spot + this many extra spots + 1 point light
    campSpotShadow: true,     // camps 2+3: the main floodlight / work light casts a spot shadow
    campShadowSize: 1024,
    lightShafts: true,       // additive light cones under floodlights
    post: { bloom: true, smaa: true, grain: true, vignette: true, grade: true },
  },
  ultra: {
    maxPixelRatio: 2,
    terrainSegments: 384,
    treeCount: 2800,
    treeDrawDistance: 110,
    treeLodDistance: 65,
    fernCount: 2600,
    bushCount: 240,
    rockCount: 320,
    grassBlades: 130000,
    grassRadius: 34,
    shadowMapSize: 4096,
    shadowDistance: 55,
    shadowRadius: 3,
    mist: true,
    fireflies: 120,
    trailLanterns: 8,        // lanterns along the trail (glass + halo always; real lights pooled)
    lanternLights: 3,        // PointLights shared by the nearest lanterns (fixed count = no recompiles)
    campfireShadow: true,     // campfire PointLight casts a cube shadow (camp meshes only)
    campfireShadowSize: 1024,
    embers: 220,              // campfire spark particles
    fireSmoke: true,
    campLights: 3,           // camps 2+3 shared light pool: main spot + this many extra spots + 1 point light
    campSpotShadow: true,     // camps 2+3: the main floodlight / work light casts a spot shadow
    campShadowSize: 1024,
    lightShafts: true,       // additive light cones under floodlights
    post: { bloom: true, smaa: true, grain: true, vignette: true, grade: true },
  },
};

// Art direction — shared by every preset.
export const LOOK = {
  seed: 1337,
  // Playable square (m). Was 300 until the camps 2 + 3 build; trail 1 / camp 1 are still planned in the
  // original 300 m square (network.js LEGACY_SIZE). Keep size = 300 + k * 13.75 so the terrain grid
  // stays aligned with the original (identical heights under spawn / trail 1 / camp 1).
  size: 410,
  margin: 70,            // extra terrain/forest beyond the playable square on each side
  clearingRadius: 20,    // flat spawn clearing at origin

  // Moon: direction it shines FROM (normalised at use). In front-left of the default -Z view.
  moonDir: [-0.42, 0.58, -0.70],
  moonColor: 0xb4c6ff,
  moonIntensity: 1.35,
  hemiSky: 0x2b3c5e,
  hemiGround: 0x0b0d10,
  hemiIntensity: 0.7,

  exposure: 1.6,          // renderer.toneMappingExposure (used by the ToneMappingEffect)
  fogColor: 0x1a2330,     // sRGB
  fogDensity: 0.026,      // FogExp2 — trees silhouette ~40 m, gone by ~80 m
  fogDensityEdge: 0.06,   // density when standing at the playable boundary
  heightFog: { density: 0.022, falloff: 0.32, base: -1.0 }, // extra ground mist (baked into shaders)

  skyZenith: 0x03060d,    // sRGB
  windDir: [0.8, 0.6],
  windStrength: 1.0,
};

export function resolveQuality() {
  let name = 'high';
  try {
    const q = new URLSearchParams(window.location.search).get('quality') || window.localStorage?.getItem('zf.quality');
    if (q && QUALITY[q]) name = q;
  } catch { /* non-browser or blocked storage */ }
  return { name, ...structuredClone(QUALITY[name]), look: LOOK };
}

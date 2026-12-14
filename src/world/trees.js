// Procedural forest trees: spruce (full cone), tall pine (high crown, dead lower stubs), dead snag,
// and a young fir used as underbrush. Trunks use the Poly Haven pine_bark PBR set; needles are
// alpha-tested cards cut from the Poly Haven fir_tree_01 twig atlas. Rendered as chunked
// InstancedMeshes with a low-poly foliage LOD.
import * as THREE from 'three';
import { mulberry32 } from './noise.js';
import { GeoBuilder, addTube, addCard } from './geom.js';
import { loadPBRSet, loadTexture } from './textures.js';
import { NO_BACKFACE_FLIP, patchMaterial, windVertexPatch } from './shaderlib.js';

// Sub-rectangles of /textures/foliage/fir_twig_1k.png (UV space, flipY). Base of spray = v0.
const SPRAYS = [
  { u0: 0.300, u1: 0.648, v0: 0.215, v1: 0.606 }, // big full spray
  { u0: 0.632, u1: 0.965, v0: 0.160, v1: 0.556 }, // big forked spray
  { u0: 0.647, u1: 0.940, v0: 0.625, v1: 0.963 }, // medium
  { u0: 0.183, u1: 0.432, v0: 0.684, v1: 0.958 }, // small cross
];

const UP = new THREE.Vector3(0, 1, 0);

function trunkProfile(rng, H, baseR, topR, segs, lean = 0.12) {
  const pts = [], radii = [];
  const wob = () => (rng() - 0.5) * lean;
  const lx = (rng() - 0.5) * lean * 2, lz = (rng() - 0.5) * lean * 2;
  const ys = [-0.7, 0, 0.35, 0.9];
  for (let i = 1; i <= segs; i++) ys.push(0.9 + (H - 0.9) * (i / segs));
  for (const y of ys) {
    const t = Math.max(0, y) / H;
    const off = t * t;
    pts.push(new THREE.Vector3(lx * off * H * 0.1 + (y > 1 ? wob() : 0), y, lz * off * H * 0.1 + (y > 1 ? wob() : 0)));
    let r = topR + (baseR - topR) * Math.pow(1 - t, 0.9);
    if (y < 1.2) r *= 1 + 0.75 * Math.pow(Math.max(0, 1.2 - Math.max(y, 0)) / 1.2, 2.2); // root flare
    radii.push(r);
  }
  return { pts, radii };
}

function centreAt(pts, y) {
  for (let i = 1; i < pts.length; i++) {
    if (pts[i].y >= y) {
      const a = pts[i - 1], b = pts[i];
      const t = (y - a.y) / Math.max(1e-6, b.y - a.y);
      return new THREE.Vector3().lerpVectors(a, b, t);
    }
  }
  return pts[pts.length - 1].clone();
}

/** Conifer foliage: whorls of bent spray cards. profile(t) -> branch length factor (t: 0 bottom..1 top). */
function addConiferCrown(fb, rng, { pts, H, crownStart, whorls, perWhorl, maxBranch, profile, droopBottom, droopTop, lod, crownCentreY }) {
  const golden = 2.39996;
  const cy = crownCentreY;
  const tmpN = new THREE.Vector3();
  const normalFn = (q, out) => {
    const c = centreAt(pts, Math.min(Math.max(q.y, 0), H));
    tmpN.set(q.x - c.x, (q.y - cy) * 0.12, q.z - c.z);
    if (tmpN.lengthSq() < 1e-6) tmpN.set(0, 1, 0);
    tmpN.normalize();
    tmpN.y += 0.35;
    return out.copy(tmpN).normalize();
  };
  const nW = lod ? Math.ceil(whorls * 0.5) : whorls;
  for (let k = 0; k < nW; k++) {
    const t = (k + rng() * 0.4) / nW;
    const y = crownStart + (H - 0.8 - crownStart) * Math.pow(t, 0.92);
    const c = centreAt(pts, y);
    const Lf = profile(t);
    const nb = Math.max(3, (lod ? perWhorl - 2 : perWhorl) + Math.floor(rng() * 2));
    const rot = k * golden;
    for (let i = 0; i < nb; i++) {
      const a = rot + (i / nb) * Math.PI * 2 + (rng() - 0.5) * 0.5;
      const L = (maxBranch * Lf * (0.8 + rng() * 0.35) + 0.45) * (lod ? 1.15 : 1);
      const droop = droopBottom + (droopTop - droopBottom) * t + (rng() - 0.5) * 0.15;
      const dir = new THREE.Vector3(Math.cos(a), -droop, Math.sin(a)).normalize();
      const start = c.clone().addScaledVector(new THREE.Vector3(Math.cos(a), 0, Math.sin(a)), 0.05);
      const rect = SPRAYS[(k + i) % 2 === 0 ? 0 : 1];
      const horiz = new THREE.Vector3().crossVectors(UP, dir).normalize();
      // Card 1: roughly horizontal (reads from below), small random roll.
      const roll1 = (rng() - 0.5) * 0.7;
      const side1 = horiz.clone().applyAxisAngle(dir, roll1);
      const W = L * (lod ? 1.15 : 0.95);
      addCard(fb, start, dir, side1, L, W, rect, { rows: 2, bend: 0.12 + 0.1 * (1 - t), normalFn, windBase: 0.1, windTip: 1, baseWidth: 0.55 });
      if (!lod) {
        // Card 2: steep roll so the branch also has a silhouette from the side.
        const side2 = horiz.clone().applyAxisAngle(dir, Math.PI * 0.5 + (rng() - 0.5) * 0.5);
        const rect2 = SPRAYS[(k + i) % 2 === 0 ? 1 : 2];
        addCard(fb, start, dir, side2, L * 0.85, W * 0.75, rect2, { rows: 2, bend: 0.1, normalFn, windBase: 0.1, windTip: 1, baseWidth: 0.5 });
      }
    }
  }
  // Leader at the top: two crossed upright cards.
  const top = centreAt(pts, H - 1.9);
  for (let i = 0; i < (lod ? 1 : 2); i++) {
    const a = i * Math.PI * 0.5 + rng();
    const side = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
    addCard(fb, top, UP, side, 2.4, 1.5, SPRAYS[2], { rows: 1, normalFn, windBase: 0.4, windTip: 1 });
  }
}

function buildSpruce(seed, lod) {
  const rng = mulberry32(seed);
  const H = 15.5, baseR = 0.3;
  const { pts, radii } = trunkProfile(rng, H, baseR, 0.03, 6, 0.1);
  const tb = new GeoBuilder();
  addTube(tb, pts, radii, { radial: lod ? 6 : 8, uRepeat: 2, vScale: 1 / 1.8 });
  const fb = new GeoBuilder();
  addConiferCrown(fb, rng, {
    pts, H, crownStart: 1.9, whorls: 17, perWhorl: 6, maxBranch: 3.3,
    profile: (t) => Math.pow(1 - t, 0.85), droopBottom: 0.55, droopTop: -0.15, lod, crownCentreY: H * 0.35,
  });
  return { trunk: tb.build(), foliage: fb.build(), trunkRadius: baseR, height: H };
}

function buildPine(seed, lod) {
  const rng = mulberry32(seed);
  const H = 21, baseR = 0.34, crownStart = H * 0.5;
  const { pts, radii } = trunkProfile(rng, H, baseR, 0.04, 7, 0.16);
  const tb = new GeoBuilder();
  addTube(tb, pts, radii, { radial: lod ? 6 : 8, uRepeat: 2, vScale: 1 / 1.8 });
  // Dead lower stubs.
  const stubs = lod ? 0 : 9;
  for (let i = 0; i < stubs; i++) {
    const y = 2.5 + rng() * (crownStart - 3);
    const c = centreAt(pts, y);
    const a = rng() * Math.PI * 2;
    const L = 0.5 + rng() * 1.3;
    const dir = new THREE.Vector3(Math.cos(a), -0.1 + rng() * 0.3, Math.sin(a)).normalize();
    const p0 = c.clone(), p1 = c.clone().addScaledVector(dir, L * 0.5), p2 = c.clone().addScaledVector(dir, L);
    p2.y -= 0.1;
    addTube(tb, [p0, p1, p2], [0.05, 0.03, 0.008], { radial: 4, uRepeat: 0.5, vScale: 1 / 1.8 });
  }
  const fb = new GeoBuilder();
  addConiferCrown(fb, rng, {
    pts, H, crownStart, whorls: 13, perWhorl: 6, maxBranch: 2.7,
    profile: (t) => Math.pow(Math.sin(Math.PI * (0.18 + 0.82 * (1 - t)) * 0.62), 0.8) * (1 - t * 0.55),
    droopBottom: 0.35, droopTop: -0.2, lod, crownCentreY: H * 0.72,
  });
  return { trunk: tb.build(), foliage: fb.build(), trunkRadius: baseR, height: H };
}

function buildSnag(seed) {
  const rng = mulberry32(seed);
  const H = 11.5, baseR = 0.36;
  const { pts, radii } = trunkProfile(rng, H, baseR, 0.11, 6, 0.3);
  const tb = new GeoBuilder();
  addTube(tb, pts, radii, { radial: 8, uRepeat: 2, vScale: 1 / 1.8, capEnd: true });
  const branch = (origin, dir, L, r0, depth) => {
    const p = [origin.clone()];
    const rs = [r0];
    const d = dir.clone();
    const segs = 3;
    for (let i = 1; i <= segs; i++) {
      d.x += (rng() - 0.5) * 0.35; d.z += (rng() - 0.5) * 0.35; d.y += (rng() - 0.6) * 0.25;
      d.normalize();
      p.push(p[i - 1].clone().addScaledVector(d, L / segs));
      rs.push(r0 * (1 - i / segs) + 0.01);
    }
    addTube(tb, p, rs, { radial: depth === 0 ? 5 : 4, uRepeat: 0.5, vScale: 1 / 1.8 });
    if (depth === 0 && L > 2.2) {
      const o = p[2];
      const sd = new THREE.Vector3(d.x + (rng() - 0.5) * 1.5, d.y + 0.4, d.z + (rng() - 0.5) * 1.5).normalize();
      branch(o, sd, L * 0.45, r0 * 0.5, 1);
    }
  };
  const nb = 8;
  for (let i = 0; i < nb; i++) {
    const y = 3.2 + (H - 4.2) * (i / nb) + rng() * 0.8;
    const c = centreAt(pts, y);
    const a = i * 2.39996 + rng() * 0.6;
    const up = 0.25 + rng() * 0.7;
    const dir = new THREE.Vector3(Math.cos(a), up, Math.sin(a)).normalize();
    branch(c, dir, 1.4 + rng() * 2.8 * (1 - (y / H) * 0.5), 0.09 + rng() * 0.04, 0);
  }
  return { trunk: tb.build(), foliage: null, trunkRadius: baseR, height: H };
}

function buildSapling(seed, lod) {
  const rng = mulberry32(seed);
  const H = 3.4, baseR = 0.06;
  const { pts, radii } = trunkProfile(rng, H, baseR, 0.01, 3, 0.05);
  const tb = new GeoBuilder();
  addTube(tb, pts, radii, { radial: 5, uRepeat: 1, vScale: 1 / 1.8 });
  const fb = new GeoBuilder();
  addConiferCrown(fb, rng, {
    pts, H, crownStart: 0.25, whorls: 8, perWhorl: 5, maxBranch: 1.2,
    profile: (t) => Math.pow(1 - t, 0.8), droopBottom: 0.3, droopTop: -0.2, lod, crownCentreY: H * 0.4,
  });
  return { trunk: tb.build(), foliage: fb.build(), trunkRadius: baseR, height: H };
}

const windFoliageVertex = (shader) => windVertexPatch(shader, { heightRef: 18 });

/**
 * Alpha test that boosts alpha in lower mips so distant/fine cards keep their coverage, plus a
 * screen-door dither fade for cards right in front of the camera (walking through bushes/branches).
 */
export const COVERAGE_ALPHATEST = /* glsl */`
#ifdef USE_MAP
  vec2 fdx = dFdx(vMapUv * 1024.0), fdy = dFdy(vMapUv * 1024.0);
  float fLod = max(0.0, 0.5 * log2(max(dot(fdx, fdx), dot(fdy, fdy))));
  diffuseColor.a *= 1.0 + fLod * 0.3;
#endif
if (diffuseColor.a < alphaTest) discard;
{
  float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  if (smoothstep(0.25, 1.1, length(vViewPosition)) < ign) discard;
}
`;

/** Tame the bright yellow-green atlas into a darker, cooler night conifer. */
export const FOLIAGE_TINT = /* glsl */`
#include <map_fragment>
diffuseColor.rgb = mix(vec3(dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114))), diffuseColor.rgb, 0.72) * 0.85;
`;

const BARK_GAIN = 1.27;

export async function createTreeAssets() {
  const [bark, twig] = await Promise.all([
    loadPBRSet('/textures/bark/pine_bark', '1k'),
    loadTexture('/textures/foliage/fir_twig_1k.png', { srgb: true, repeat: false }),
  ]);
  twig.wrapS = twig.wrapT = THREE.ClampToEdgeWrapping;

  // Bark is matte (roughness 1, metalness 0): Lambert instead of the full PBR path (no GGX specular,
  // no multi-scatter terms) — trunks are the biggest lit surface in the forest. BARK_GAIN matches the
  // brightness of the previous MeshStandardMaterial bark (measured under moonlight, flashlight and
  // lantern light, default and saved-tuning looks, within about 3%); only the faint sheen is gone.
  const barkMat = new THREE.MeshLambertMaterial({
    map: bark.map, normalMap: bark.normal, aoMap: bark.arm,
    normalScale: new THREE.Vector2(1.3, 1.3), color: new THREE.Color().setScalar(BARK_GAIN),
  });
  barkMat.name = 'bark';

  const foliageMat = new THREE.MeshLambertMaterial({
    map: twig, alphaTest: 0.42, side: THREE.DoubleSide,
  });
  foliageMat.name = 'foliage';
  patchMaterial(foliageMat, 'zf-foliage-v1', (shader) => {
    windFoliageVertex(shader);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <normal_fragment_begin>', NO_BACKFACE_FLIP)
      .replace('#include <map_fragment>', FOLIAGE_TINT)
      .replace('#include <alphatest_fragment>', COVERAGE_ALPHATEST);
  });

  // Shadow maps are sampled from the hardware depth attachment (PCF compare), never from this
  // material's colour output, so the cheap BasicDepthPacking (three's default) is exact. The alpha
  // test (needle cut-outs) and the wind sway below are what shape the shadow.
  const foliageDepth = new THREE.MeshDepthMaterial({
    map: twig, alphaTest: 0.42, side: THREE.DoubleSide,
  });
  patchMaterial(foliageDepth, 'zf-foliage-depth-v1', windFoliageVertex);

  const variants = {
    spruce: [buildSpruce(11, false), buildSpruce(11, true)],
    spruce2: [buildSpruce(29, false), buildSpruce(29, true)],
    pine: [buildPine(7, false), buildPine(7, true)],
    snag: [buildSnag(5)],
    sapling: [buildSapling(3, false), buildSapling(3, true)],
  };
  return { barkMat, foliageMat, foliageDepth, variants };
}

export function triangleCount(geo) { return geo ? geo.index.count / 3 : 0; }

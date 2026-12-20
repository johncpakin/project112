// Places trees, saplings, rocks, logs, stumps and ferns with seeded noise-driven clustering,
// builds the chunked instanced meshes, and produces colliders + raycast targets.
//
// Multi-camp world (network.js): the forest is placed in two phases so the original area stays
// exactly as the owner knows it.
//   Phase A replays the ORIGINAL scatter (same seeded RNG stream, same 300 m square, same decisions,
//     made against its own spatial hash) and only KEEPS what does not land on a new trail / camp /
//     killing field and lies inside the old core (|x|,|z| < 136 m). Every tree, rock and fern along
//     trail 1 / around camp 1 is therefore exactly where it always was.
//   New-trail lining then goes in (edge rocks, cairns, logs, stakes, lanterns).
//   Phase B fills everything outside the old core (out to the new, larger boundary) at the same
//     densities with its own RNG, avoiding every trail and clearing.
// Trees that fall in a killing field are cut: most become stumps (some with a felled log beside them),
// a few trunks are left standing as cover; brush and rocks stay.
import * as THREE from 'three';
import { createNoise2D, fbm, mulberry32, smoothstep } from './noise.js';
import { ChunkedInstances } from './chunks.js';
import { lineTrail } from './trailProps.js';
import { LEGACY_SIZE } from './network.js';

class SpatialHash {
  constructor(cell) { this.cell = cell; this.map = new Map(); this.block = null; }
  key(i, j) { return i * 73856093 ^ j * 19349663; }
  insert(o) {
    const i = Math.floor(o.x / this.cell), j = Math.floor(o.z / this.cell);
    const k = this.key(i, j);
    let a = this.map.get(k);
    if (!a) { a = []; this.map.set(k, a); }
    a.push(o);
  }
  /**
   * true if a circle at (x,z,r) keeps `gap` clearance from everything stored (and, unless
   * ignoreBlock, stays out of the reserved trail corridor / camp clearing).
   */
  free(x, z, r, gap = 0, ignoreBlock = false) {
    if (!ignoreBlock && this.block && this.block(x, z, r + gap)) return false;
    const reach = r + gap + 3.5;
    const i0 = Math.floor((x - reach) / this.cell), i1 = Math.floor((x + reach) / this.cell);
    const j0 = Math.floor((z - reach) / this.cell), j1 = Math.floor((z + reach) / this.cell);
    for (let i = i0; i <= i1; i++) {
      for (let j = j0; j <= j1; j++) {
        const a = this.map.get(this.key(i, j));
        if (!a) continue;
        for (const o of a) {
          const d = Math.hypot(o.x - x, o.z - z);
          if (d < o.r + r + gap) return false;
        }
      }
    }
    return true;
  }
}

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();

// keep() results
const DROP = 0, KEEP = 1, CUT = 2;
/** Position hash in [0,1) — decisions that must not consume the phase RNG streams. */
const hash01 = (x, z, k = 0) => {
  const s = Math.sin(x * 12.9898 + z * 78.233 + k * 37.719) * 43758.5453;
  return s - Math.floor(s);
};

/**
 * @param {object} o
 * @param {object} [o.layout]  trail/camp layout (single trail): keeps the corridor + camp clear and lines the trail.
 * @param {object} [o.network] multi-camp network (network.js): two-phase scatter, every trail lined.
 */
export function scatterWorld({ scene, settings, terrain, trees, props, layout = null, network = null }) {
  const { look } = settings;
  const legacyLayout = network ? network.legacy : layout;
  const noise = createNoise2D(look.seed + 3);
  const noiseB = createNoise2D(look.seed + 4);
  const { extent, getHeightAt } = terrain;
  const playHalf = look.size / 2;
  const legacyHalf = network ? LEGACY_SIZE / 2 : playHalf;   // the square phase A samples
  const coreHalf = network ? legacyHalf - 14 : Infinity;      // phase A keeps only |x|,|z| < this
  const clearR = look.clearingRadius;
  const hashA = new SpatialHash(4);                           // phase A decisions (original behaviour)
  const hashK = network ? new SpatialHash(4) : hashA;          // what actually exists
  const colliders = [];
  const raycastTargets = [];
  const sets = [];
  const stats = {};
  // Reserve the trail corridor + camp clearing: scatter placements that would intrude are rejected
  // (trees keep their usual 1.6 m gap, so trunks stand >= ~1.6 m back from the dirt edge).
  if (legacyLayout) hashA.block = (x, z, R) => legacyLayout.intrudes(x, z, R);
  if (network) hashK.block = (x, z, R) => network.intrudes(x, z, R);
  const fields = network?.fields ?? [];

  const groundMin = (x, z, r) => Math.min(
    getHeightAt(x, z), getHeightAt(x + r, z), getHeightAt(x - r, z), getHeightAt(x, z + r), getHeightAt(x, z - r));

  const interiorDensity = (x, z) => {
    const n = fbm(noise, x * 0.017, z * 0.017, 3);
    let d = 0.18 + 0.82 * smoothstep(-0.4, 0.4, n);
    d *= smoothstep(clearR + 1, clearR + 10, Math.hypot(x, z));
    return d;
  };
  const deadness = (x, z) => smoothstep(0.1, 0.6, noiseB(x * 0.009 + 40, z * 0.009 - 70));

  // ---------------- keep rules ----------------
  // Clearance each kind keeps from new trails/clearings (the same gaps the placers use against trail 1).
  const GAP = { tree: 1.6, sapling: 0.8, rock: 0.4, log: 0.5, stump: 0.6, fern: 0.1 };
  const fieldRule = (x, z, kind) => {
    for (const f of fields) {
      if (!f.contains(x, z, 1.5)) continue;
      const { d, a } = f.polar(x, z);
      const edge = smoothstep(f.halfAngle * 0.7, f.halfAngle, a);
      if (kind === 'tree') {
        // Cleared near the gun; a few trunks left standing further out (and more along the edges).
        const keepP = d < 28 ? 0 : 0.08 + 0.14 * smoothstep(45, f.depth, d) + 0.45 * edge;
        return hash01(x, z, 1) < keepP ? KEEP : CUT;
      }
      if (kind === 'sapling') return d > 14 && hash01(x, z, 2) < 0.55 ? KEEP : DROP;
      if (kind === 'fern') return d > 10 ? KEEP : DROP;
      if (kind === 'rock') return d > 6 ? KEEP : DROP;
      return d > 8 ? KEEP : DROP;   // logs, stumps
    }
    return KEEP;
  };
  /** Phase A keep test: original decision stands, but only inside the core and off the new features. */
  const keepA = network ? (x, z, r, kind) => {
    if (Math.max(Math.abs(x), Math.abs(z)) >= coreHalf) return DROP;
    if (network.intrudesNew(x, z, r + GAP[kind])) return DROP;
    return fieldRule(x, z, kind);
  } : () => KEEP;
  const keepB = network ? (x, z, r, kind) => fieldRule(x, z, kind) : () => KEEP;
  const keepAll = () => KEEP;

  // ---------------- trees ----------------
  const tv = trees.variants;
  const mkTreeSet = (name, variant) => {
    const [full, lod] = variant;
    // Trunks beyond treeLodDistance use the variant's LOD trunk (6-sided, no dead stubs) like the foliage.
    const parts = [{ name: 'trunk', geometry: full.trunk, lod: lod ? lod.trunk : undefined, material: trees.barkMat, castShadow: true }];
    if (full.foliage) {
      parts.push({
        name: 'foliage', geometry: full.foliage, lod: lod ? lod.foliage : undefined,
        material: trees.foliageMat, customDepthMaterial: trees.foliageDepth, castShadow: true,
      });
    }
    const set = new ChunkedInstances({
      name, extent, chunkSize: 64, parts,
      drawDistance: settings.treeDrawDistance, lodDistance: settings.treeLodDistance,
    });
    set.info = full;
    sets.push(set);
    return set;
  };
  const treeSets = {
    spruce: mkTreeSet('spruce', tv.spruce),
    spruce2: mkTreeSet('spruce2', tv.spruce2),
    pine: mkTreeSet('pine', tv.pine),
    snag: mkTreeSet('snag', tv.snag),
  };

  const rockSets = props.rocks.map((geo, i) => {
    const set = new ChunkedInstances({
      name: `rocks${i}`, extent, chunkSize: 64,
      parts: [{ name: 'rock', geometry: geo, material: props.rockMat, castShadow: true }],
      drawDistance: settings.treeDrawDistance,
    });
    sets.push(set);
    return set;
  });
  const logs = new ChunkedInstances({
    name: 'logs', extent, chunkSize: 64,
    parts: [{ name: 'log', geometry: props.log.geometry, material: props.logMats, castShadow: true }],
    drawDistance: settings.treeDrawDistance,
  });
  sets.push(logs);
  const stumps = new ChunkedInstances({
    name: 'stumps', extent, chunkSize: 64,
    parts: [{ name: 'stump', geometry: props.stump.geometry, material: props.logMats, castShadow: true }],
    drawDistance: settings.treeDrawDistance,
  });
  sets.push(stumps);
  const saplings = new ChunkedInstances({
    name: 'saplings', extent, chunkSize: 64,
    parts: [
      { name: 'trunk', geometry: tv.sapling[0].trunk, material: trees.barkMat, castShadow: false },
      { name: 'foliage', geometry: tv.sapling[0].foliage, lod: tv.sapling[1].foliage, material: trees.foliageMat, customDepthMaterial: trees.foliageDepth, castShadow: true },
    ],
    drawDistance: 80, lodDistance: 30,
  });
  sets.push(saplings);
  const ferns = new ChunkedInstances({
    name: 'ferns', extent, chunkSize: 32,
    parts: [{ name: 'fern', geometry: props.fern, lod: props.fernLod, material: props.fernMat, castShadow: false }],
    drawDistance: 60, lodDistance: 26,
  });
  sets.push(ferns);

  const fieldRng = mulberry32(look.seed + 8080);
  stats.fieldCut = 0; stats.fieldLeft = 0;

  /**
   * Placement functions bound to one phase. ph = { rng, hash (decisions), keep(x,z,r,kind) }.
   * A decision always goes into ph.hash; only kept things are instanced, collided and put in hashK.
   * The RNG is consumed exactly as the original code did, kept or not.
   */
  function makePlacers(ph) {
    const insertKept = (o) => { if (ph.hash !== hashK) hashK.insert(o); };
    /**
     * Generic rock placer. opts: { rand (rng fn), force (skip the corridor guard), y (absolute base),
     * vi (variant), tilt, syMul, gap, collider (true/false/undefined = by size) }.
     * Returns { vi, top } or null.
     */
    const placeRockAt = (x, z, scale, opts = {}) => {
      const r = opts.rand || ph.rng;
      const vi = opts.vi ?? Math.floor(r() * rockSets.length);
      const geo = props.rocks[vi];
      const bb = geo.boundingBox;
      const footR = Math.max(bb.max.x - bb.min.x, bb.max.z - bb.min.z) * 0.5 * scale;
      if (opts.y === undefined && !ph.hash.free(x, z, footR * 0.8, opts.gap ?? 0.4, !!opts.force)) return null;
      const tilt = opts.tilt ?? 0.3;
      _e.set((r() - 0.5) * tilt, r() * Math.PI * 2, (r() - 0.5) * tilt);
      _q.setFromEuler(_e);
      const y = opts.y ?? groundMin(x, z, footR * 0.7) - scale * 0.12;
      const sy = scale * (opts.syMul ?? (0.85 + r() * 0.3));
      _m.compose(_p.set(x, y, z), _q, _s.set(scale, sy, scale));
      const g = 0.75 + r() * 0.35;
      const col = new THREE.Color(g, g * (0.97 + r() * 0.05), g * (0.95 + r() * 0.08));
      const keep = ph.keep(x, z, footR * 0.8, 'rock');
      if (keep) rockSets[vi].add(_m, col);
      if (opts.y === undefined) {
        const o = { x, z, r: footR * 0.8 };
        ph.hash.insert(o);
        if (keep) insertKept(o);
      }
      const isCol = opts.collider ?? scale > 0.45;
      if (isCol && keep) colliders.push({ x: +x.toFixed(3), z: +z.toFixed(3), radius: +(footR * 0.85).toFixed(3),
        base: getHeightAt(x, z), walkTop: y + bb.max.y * sy });
      return { vi, top: y + bb.max.y * sy, footR };
    };
    const placeRock = (x, z, scale) => !!placeRockAt(x, z, scale);

    /** Log centred at (x,z), local +X along (cos yaw, -sin yaw). Returns false if blocked. */
    const placeLogAt = (x, z, yaw, sL, sR, opts = {}) => {
      const r = opts.rand || ph.rng;
      const hash = opts.hash || ph.hash;
      const len = props.log.length * sL, rad = props.log.radius * sR;
      const dx = Math.cos(yaw), dz = -Math.sin(yaw); // local +X after rotation about Y
      const samples = Math.ceil(len / 1.2);
      for (let i = 0; i <= samples; i++) {
        const t = i / samples - 0.5;
        if (!hash.free(x + dx * len * t, z + dz * len * t, rad, opts.gap ?? 0.5, !!opts.force)) return false;
      }
      const h1 = getHeightAt(x - dx * len / 2, z - dz * len / 2), h2 = getHeightAt(x + dx * len / 2, z + dz * len / 2);
      const pitch = Math.atan2(h2 - h1, len);
      _e.set(0, yaw, pitch, 'YXZ');
      _q.setFromEuler(_e);
      const yMid = Math.min((h1 + h2) / 2, getHeightAt(x, z)) + rad * 0.6;
      _m.compose(_p.set(x, yMid, z), _q, _s.set(sL, sR, sR));
      const g = 0.75 + r() * 0.3;
      let keep = opts.keep ?? KEEP;
      if (opts.keep === undefined) {
        for (const t of [-0.5, 0, 0.5]) {
          if (!ph.keep(x + dx * len * t, z + dz * len * t, rad, 'log')) { keep = DROP; break; }
        }
      }
      if (keep) logs.add(_m, new THREE.Color(g, g * 0.97, g * 0.94));
      for (let i = 0; i <= samples; i++) {
        const t = i / samples - 0.5;
        const cx = x + dx * len * t, cz = z + dz * len * t;
        const o = { x: cx, z: cz, r: rad };
        hash.insert(o);
        if (keep) {
          if (hash !== hashK) hashK.insert(o);
          colliders.push({ x: +cx.toFixed(3), z: +cz.toFixed(3), radius: +(rad * 0.95).toFixed(3),
            base: getHeightAt(cx, cz), walkTop: yMid + (h2 - h1) * t + rad });
        }
      }
      return true;
    };

    const placeStumpAt = (x, z, sc, opts = {}) => {
      const r = opts.rand || ph.rng;
      const hash = opts.hash || ph.hash;
      const rr = props.stump.radius * sc;
      if (!hash.free(x, z, rr, opts.gap ?? 0.6, !!opts.force)) return false;
      _e.set(0, r() * Math.PI * 2, 0);
      _q.setFromEuler(_e);
      _m.compose(_p.set(x, groundMin(x, z, rr) - 0.02, z), _q, _s.set(sc, sc * (0.7 + r() * 0.7), sc));
      const g = 0.8 + r() * 0.25;
      const keep = opts.keep ?? ph.keep(x, z, rr, 'stump');
      if (keep) stumps.add(_m, new THREE.Color(g, g * 0.96, g * 0.92));
      const o = { x, z, r: rr };
      hash.insert(o);
      if (keep) {
        if (hash !== hashK) hashK.insert(o);
        colliders.push({ x, z, radius: +(rr * 1.05).toFixed(3) });
      }
      return true;
    };

    /** A tree cut down in a killing field: stump (sized to the trunk), sometimes a felled log beside it. */
    const cutTree = (x, z, trunkR) => {
      const sc = Math.min(1.6, Math.max(0.55, trunkR / props.stump.radius * 0.95));
      const rr = props.stump.radius * sc;
      // (no free test: the felled tree's own decision already reserved this spot)
      _e.set(0, fieldRng() * Math.PI * 2, 0);
      _q.setFromEuler(_e);
      _m.compose(_p.set(x, groundMin(x, z, rr) - 0.02, z), _q, _s.set(sc, sc * (0.45 + fieldRng() * 0.5), sc));
      const g = 0.85 + fieldRng() * 0.25;  // fresher cut: a touch lighter
      stumps.add(_m, new THREE.Color(g, g * 0.95, g * 0.88));
      hashK.insert({ x, z, r: rr });
      colliders.push({ x: +x.toFixed(3), z: +z.toFixed(3), radius: +(rr * 1.05).toFixed(3) });
      stats.fieldCut++;
      if (fieldRng() < 0.22) {
        const yaw = fieldRng() * Math.PI * 2;
        const sL = 0.7 + fieldRng() * 0.5, sR = Math.min(1.5, Math.max(0.7, trunkR / props.log.radius * 1.1));
        const off = props.log.length * sL * 0.5 + rr + props.log.radius * sR + 0.35;
        const lx = x + Math.cos(yaw) * off, lz = z - Math.sin(yaw) * off;
        placeLogAt(lx, lz, yaw, sL, sR, { rand: fieldRng, hash: hashK, gap: 0.2, keep: KEEP });
      }
    };

    const placeTree = (x, z, scaleBias = 1) => {
      const rng = ph.rng;
      const dead = deadness(x, z);
      const roll = rng();
      let kind;
      if (roll < 0.07 + 0.33 * dead) kind = 'snag';
      else if (roll < 0.45 + 0.1 * dead) kind = 'pine';
      else kind = rng() < 0.5 ? 'spruce' : 'spruce2';
      const set = treeSets[kind];
      const s = (kind === 'pine' ? 0.8 + rng() * 0.45 : 0.7 + rng() * 0.6) * scaleBias;
      const trunkR = set.info.trunkRadius * s * 1.1;
      if (!ph.hash.free(x, z, trunkR, 1.6)) return false;
      const sy = s * (0.88 + rng() * 0.24);
      const y = groundMin(x, z, trunkR * 1.5) - 0.05;
      const tilt = kind === 'snag' ? 0.08 : 0.025;
      _e.set((rng() - 0.5) * tilt, rng() * Math.PI * 2, (rng() - 0.5) * tilt);
      _q.setFromEuler(_e);
      _m.compose(_p.set(x, y, z), _q, _s.set(s, sy, s));
      const bt = 0.8 + rng() * 0.3;
      const trunkCol = kind === 'snag'
        ? new THREE.Color(0.78 * bt, 0.74 * bt, 0.7 * bt)
        : new THREE.Color(0.95 * bt, 0.88 * bt, 0.8 * bt);
      const ft = 0.75 + rng() * 0.3;
      const folCol = new THREE.Color((0.55 + rng() * 0.12) * ft, (0.68 + rng() * 0.1) * ft, (0.58 + rng() * 0.1) * ft);
      const o = { x, z, r: trunkR };
      ph.hash.insert(o);
      const keep = ph.keep(x, z, trunkR, 'tree');
      if (keep === KEEP) {
        set.add(_m, [trunkCol, folCol]);
        insertKept(o);
        colliders.push({ x, z, radius: +trunkR.toFixed(3) });
        stats[kind] = (stats[kind] || 0) + 1;
      } else if (keep === CUT) {
        cutTree(x, z, trunkR);
      }
      return true;
    };

    const placeSapling = (x, z) => {
      const rng = ph.rng;
      if (!ph.hash.free(x, z, 0.4, 0.8)) return false;
      const s = 0.45 + rng() * 0.85;
      _e.set(0, rng() * Math.PI * 2, 0);
      _q.setFromEuler(_e);
      _m.compose(_p.set(x, getHeightAt(x, z) - 0.05, z), _q, _s.set(s, s * (0.85 + rng() * 0.3), s));
      const ft = 0.7 + rng() * 0.3;
      const o = { x, z, r: 0.3 };
      ph.hash.insert(o);
      if (ph.keep(x, z, 0.4, 'sapling')) {
        saplings.add(_m, [new THREE.Color(0.8, 0.75, 0.7), new THREE.Color(0.55 * ft, 0.7 * ft, 0.56 * ft)]);
        insertKept(o);
      }
      return true;
    };

    const placeFern = (x, z) => {
      const rng = ph.rng;
      if (!ph.hash.free(x, z, 0.2, 0.1)) return false;
      const s = 0.55 + rng() * 0.8;
      _e.set((rng() - 0.5) * 0.15, rng() * Math.PI * 2, (rng() - 0.5) * 0.15);
      _q.setFromEuler(_e);
      _m.compose(_p.set(x, getHeightAt(x, z) - 0.04, z), _q, _s.set(s, s * (0.8 + rng() * 0.4), s));
      const t = 0.6 + rng() * 0.35;
      if (ph.keep(x, z, 0.2, 'fern')) ferns.add(_m, new THREE.Color(0.75 * t, 0.85 * t, 0.7 * t));
      return true;
    };

    return { placeRockAt, placeRock, placeLogAt, placeStumpAt, placeTree, placeSapling, placeFern };
  }

  /**
   * One forest population pass (the original algorithm). R = sample half-sizes per kind; counts per
   * kind; inRegion(x,z) filters samples (phase B: outside the old core only); spawnExtras = clearing
   * ring + cover boulders (phase A only).
   */
  function populate(ph, P, { half, counts, inRegion = () => true, spawnExtras = false }) {
    const rng = ph.rng;
    const local = {};
    const interiorHalf = half - 8;
    const bandIn = half - 14, bandOut = half + 24;
    let placed = 0;
    for (let a = 0; a < counts.interior * 30 && placed < counts.interior; a++) {
      const x = (rng() * 2 - 1) * interiorHalf, z = (rng() * 2 - 1) * interiorHalf;
      if (!inRegion(x, z)) continue;
      if (rng() > interiorDensity(x, z)) continue;
      if (P.placeTree(x, z)) placed++;
    }
    if (spawnExtras) {
      // Clearing ring: a few big trees right at the clearing edge to frame it.
      for (let i = 0; i < 14; i++) {
        const a = (i / 14) * Math.PI * 2 + rng() * 0.3;
        const r = clearR + 3 + rng() * 6;
        P.placeTree(Math.cos(a) * r, Math.sin(a) * r, 1.1);
      }
    }
    placed = 0;
    for (let a = 0; a < counts.band * 30 && placed < counts.band; a++) {
      const x = (rng() * 2 - 1) * bandOut, z = (rng() * 2 - 1) * bandOut;
      const e = Math.max(Math.abs(x), Math.abs(z));
      if (e < bandIn) continue;
      if (P.placeTree(x, z, 1.05)) placed++;
    }

    // ---------------- saplings (underbrush) ----------------
    placed = 0;
    for (let a = 0; a < counts.saplings * 30 && placed < counts.saplings; a++) {
      const x = (rng() * 2 - 1) * (half + 10), z = (rng() * 2 - 1) * (half + 10);
      if (!inRegion(x, z)) continue;
      const r = Math.hypot(x, z);
      if (r < clearR * 0.9) continue;
      if (rng() > interiorDensity(x, z) * 0.9 + 0.1) continue;
      if (P.placeSapling(x, z)) placed++;
    }
    local.saplings = placed;

    // ---------------- rocks ----------------
    placed = 0;
    for (let a = 0; a < counts.rocks * 30 && placed < counts.rocks; a++) {
      const x = (rng() * 2 - 1) * (half + 15), z = (rng() * 2 - 1) * (half + 15);
      if (!inRegion(x, z)) continue;
      if (Math.hypot(x, z) < clearR * 0.8) continue;
      const k = rng();
      const scale = k < 0.68 ? 0.25 + rng() * 0.45 : k < 0.94 ? 0.75 + rng() * 0.8 : 1.8 + rng() * 1.4;
      // Rocks like to cluster in rocky patches.
      const rocky = smoothstep(-0.1, 0.5, noiseB(x * 0.02 - 99, z * 0.02 + 13));
      if (rng() > 0.25 + 0.75 * rocky) continue;
      if (P.placeRock(x, z, scale)) placed++;
    }
    if (spawnExtras) {
      // A few cover boulders around the clearing.
      for (let i = 0; i < 5; i++) {
        const a = i * 1.3 + rng() * 0.5;
        const r = clearR * (0.65 + rng() * 0.35);
        P.placeRock(Math.cos(a) * r, Math.sin(a) * r, 0.9 + rng() * 0.8);
      }
    }
    local.rocks = placed;

    // ---------------- logs ----------------
    placed = 0;
    for (let a = 0; a < counts.logs * 40 && placed < counts.logs; a++) {
      const x = (rng() * 2 - 1) * (half - 5), z = (rng() * 2 - 1) * (half - 5);
      if (!inRegion(x, z)) continue;
      if (Math.hypot(x, z) < clearR + 2) continue;
      const sL = 0.6 + rng() * 0.7, sR = 0.75 + rng() * 0.55;
      const yaw = rng() * Math.PI * 2;
      if (P.placeLogAt(x, z, yaw, sL, sR)) placed++;
    }
    local.logs = placed;

    // ---------------- stumps ----------------
    placed = 0;
    for (let a = 0; a < counts.stumps * 30 && placed < counts.stumps; a++) {
      const x = (rng() * 2 - 1) * (half - 5), z = (rng() * 2 - 1) * (half - 5);
      if (!inRegion(x, z)) continue;
      if (Math.hypot(x, z) < clearR * 0.7) continue;
      const sc = 0.7 + rng() * 0.7;
      if (P.placeStumpAt(x, z, sc)) placed++;
    }
    local.stumps = placed;

    // ---------------- ferns ----------------
    placed = 0;
    for (let a = 0; a < counts.ferns * 25 && placed < counts.ferns; a++) {
      const x = (rng() * 2 - 1) * (half + 12), z = (rng() * 2 - 1) * (half + 12);
      if (!inRegion(x, z)) continue;
      const r = Math.hypot(x, z);
      if (r < clearR * 0.75) continue;
      const patch = smoothstep(-0.05, 0.45, fbm(noiseB, x * 0.03 + 7, z * 0.03 - 3, 2));
      if (rng() > patch * (0.35 + 0.65 * interiorDensity(x, z)) + 0.03) continue;
      if (P.placeFern(x, z)) placed++;
    }
    local.ferns = placed;
    return local;
  }

  const nInterior = Math.round(settings.treeCount * 0.62);
  const legacyCounts = {
    interior: nInterior, band: settings.treeCount - nInterior,
    saplings: settings.bushCount, rocks: settings.rockCount,
    logs: Math.round(settings.rockCount * 0.22), stumps: Math.round(settings.rockCount * 0.3),
    ferns: settings.fernCount,
  };

  // ---------------- phase A: the original forest ----------------
  const phA = { rng: mulberry32(look.seed + 7), hash: hashA, keep: keepA };
  const PA = makePlacers(phA);
  // Trail 1 lining goes first, exactly as before (everything it places is kept).
  const dualHash = network ? {
    free: (...a) => hashA.free(...a),
    insert: (o) => { hashA.insert(o); hashK.insert(o); },
  } : hashA;
  const PL = network ? makePlacers({ rng: phA.rng, hash: hashA, keep: keepAll }) : PA;
  const linings = [];
  if (legacyLayout) {
    linings.push(lineTrail({
      layout: legacyLayout, settings, getHeightAt, hash: dualHash, colliders,
      ...(network?.spider ? { trailhead: true, signs: { start: 'A · SURVIVOR CAMP', end: 'CLEARING' } } : {}),
      placeRockAt: PL.placeRockAt, placeLogAt: PL.placeLogAt, placeStumpAt: PL.placeStumpAt,
      logInfo: props.log, stumpInfo: props.stump,
    }));
  }
  const localA = populate(phA, PA, { half: legacyHalf, counts: legacyCounts, spawnExtras: true });

  if (network) {
    // ---------------- new trails: lining (against what exists) ----------------
    const PK = makePlacers({ rng: mulberry32(look.seed + 7100), hash: hashK, keep: keepAll });
    network.trails.forEach((t, k) => {
      if (t.legacy) return;
      linings.push(lineTrail({
        layout: t, settings, getHeightAt, hash: hashK, colliders,
        placeRockAt: PK.placeRockAt, placeLogAt: PK.placeLogAt, placeStumpAt: PK.placeStumpAt,
        logInfo: props.log, stumpInfo: props.stump,
        seed: look.seed + 77 + 1000 * k,
        clearOf: (x, z, r) => { const nn = network.nearest(x, z); return !nn.trail || nn.dist >= nn.trail.halfWidthAt(nn.s) + r; },
        trailhead: true,
        signs: { start: ((network.spider?.routes[k] ? network.spider.routes[k].letter + ' · ' : '') + (network.byId[t.to]?.name ?? t.to)).toUpperCase(),
          end: t.from === 'spawn' ? 'CLEARING' : (network.byId[t.from]?.name ?? t.from).toUpperCase() },
        lanterns: Math.max(3, Math.round(settings.trailLanterns * t.length / 166)),
      }));
    });

    // ---------------- phase B: the new outer forest ----------------
    const area = (h) => (2 * h) * (2 * h);
    const core = area(coreHalf);
    const scale = (legacyArea, newHalf) => Math.max(0, (area(newHalf) - core) / legacyArea);
    const bandArea = (h) => area(h + 24) - area(h - 14);
    const countsB = {
      interior: Math.round(legacyCounts.interior * scale(area(legacyHalf - 8), playHalf - 8)),
      band: Math.round(legacyCounts.band * bandArea(playHalf) / bandArea(legacyHalf)),
      saplings: Math.round(legacyCounts.saplings * scale(area(legacyHalf + 10), playHalf + 10)),
      rocks: Math.round(legacyCounts.rocks * scale(area(legacyHalf + 15), playHalf + 15)),
      logs: Math.round(legacyCounts.logs * scale(area(legacyHalf - 5), playHalf - 5)),
      stumps: Math.round(legacyCounts.stumps * scale(area(legacyHalf - 5), playHalf - 5)),
      ferns: Math.round(legacyCounts.ferns * scale(area(legacyHalf + 12), playHalf + 12)),
    };
    const phB = { rng: mulberry32(look.seed + 7007), hash: hashK, keep: keepB };
    const PB = makePlacers(phB);
    const localB = populate(phB, PB, {
      half: playHalf, counts: countsB,
      inRegion: (x, z) => Math.max(Math.abs(x), Math.abs(z)) >= coreHalf,
    });
    stats.phaseB = { counts: countsB, placed: localB };
  }
  Object.assign(stats, { saplings: localA.saplings, rocks: localA.rocks, logs: localA.logs, stumps: localA.stumps, ferns: localA.ferns });

  // ---------------- build ----------------
  const root = new THREE.Group();
  root.name = 'vegetation';
  for (const s of sets) s.build(root);
  scene.add(root);

  for (const k of ['spruce', 'spruce2', 'pine', 'snag']) raycastTargets.push(...treeSets[k].meshesForParts([0]));
  for (const s of rockSets) raycastTargets.push(...s.meshesForParts([0]));
  raycastTargets.push(...logs.meshesForParts([0]), ...stumps.meshesForParts([0]));

  // Merge every trail's lining into one (trail 1 first, so its lanterns keep their indices).
  const lining = linings.length ? {
    // Retain each road's own posts separately from the instanced lighting pool.
    byTrail: linings.map(l => [...l.lanterns].sort((a, b) => a.s - b.s)),
    posts: linings.flatMap((l) => l.posts),
    lanterns: linings.flatMap((l) => l.lanterns),
    signs: linings.flatMap((l) => l.signs ?? []),
    stats: linings.map((l) => l.stats),
  } : null;
  if (lining) stats.trailLining = lining.stats.length === 1 ? lining.stats[0] : lining.stats;
  stats.instances = Object.fromEntries(sets.map((s) => [s.name, s.chunks.reduce((a, c) => a + c.entries[0].full.count, 0)]));
  return {
    colliders, raycastTargets, sets, stats, root, lining,
    /** Free-space test against everything placed (for camps that add their own dressing). */
    free: (x, z, r, gap = 0) => hashK.free(x, z, r, gap, true),
    reserve: (x, z, r) => hashK.insert({ x, z, r }),
    update(camPos) { for (let i = 0; i < sets.length; i++) sets[i].update(camPos); },
  };
}

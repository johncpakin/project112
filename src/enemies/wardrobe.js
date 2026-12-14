// zombieForest. Clothing is skinned with the civilian, accessories share
// the same skeleton. The original infected keep their authored clothes.
import * as THREE from 'three';
import { canonicalBoneName } from './assets.js';

// Garment fit in model space: hem, shoulder, half width, depth, centre, crown height/depth.
const fits = {
  civilian: [1.02, 1.46, 0.166, 0.132, -0.004, 1.731, 0.037],
};

// A look is just a set of interchangeable layers. Colours are deliberately
// dirty and desaturated to stay legible under moonlight and the flashlight.
export const OUTFITS = {
  original: { label: 'Original' },
  trek: { label: 'Trail shirt', suit: 'flannel', hat: 'none', cloth: 0x714336, trim: 0x342523, accent: 0xb58964 },
  lake: { label: 'Lakeside', suit: 'tee', hat: 'cap', bag: 'pack', cloth: 0x355666, trim: 0x212d38, accent: 0xbaa982 },
  road: { label: 'Road crew', suit: 'crew', hat: 'cap', cloth: 0xc07424, trim: 0x492e28, accent: 0xe4e0a5 },
  ranger: {
    label: 'Park ranger',
    suit: 'shell',
    hat: 'brim',
    bag: 'roll',
    cloth: 0x596246,
    trim: 0x30392e,
    accent: 0xdac78e,
  },
  scout: {
    label: 'Recon',
    suit: 'flannel',
    hat: 'knit',
    bag: 'pack',
    cloth: 0x535748,
    trim: 0x202b28,
    accent: 0x939072,
  },
  guard: { label: 'Checkpoint', suit: 'shell', hat: 'helmet', cloth: 0x474e3b, trim: 0x252722, accent: 0xb6a173 },
  civil: { label: 'Day hiker', suit: 'tee', hat: 'none', cloth: 0x935337, trim: 0x47342f, accent: 0xcdad7c },
  cold: { label: 'Cold front', suit: 'shell', hat: 'knit', cloth: 0x7f2831, trim: 0x4c2422, accent: 0xd2a27a },
};
export const MUTATIONS = {
  original: { label: 'Original' },
  bramble: { label: 'Bramble crown' },
  shelf: { label: 'Shelf fungus' },
};
export const HEADWEAR = {
  none: 'Bare head',
  cap: 'Trail cap',
  knit: 'Watch cap',
  brim: 'Ranger hat',
  helmet: 'Field helmet',
};
export const PACKS = { none: 'No pack', roll: 'Bedroll', pack: 'Day pack' };

// A shareable look keeps the colourway and swaps only compatible layers.
export function mixLook(look, hat, bag) {
  if (!Object.hasOwn(OUTFITS, look) || look === 'original') return 'original';
  const base = OUTFITS[look];
  const h = Object.hasOwn(HEADWEAR, hat) ? hat : base.hat;
  const b = Object.hasOwn(PACKS, bag) ? bag : (base.bag ?? 'none');
  return [look, h, b].join('.');
}

const pools = {
  trail: ['civil', 'original', 'trek', 'original', 'cold', 'lake', 'original', 'ranger'],
  survivor: ['civil', 'original', 'lake', 'cold', 'trek', 'original', 'ranger'],
  generator: ['road', 'original', 'trek', 'cold', 'civil', 'road', 'ranger', 'lake'],
  military: ['guard', 'scout', 'original', 'guard', 'road', 'scout', 'civil', 'ranger'],
  boss: ['shelf', 'original'],
};

// Cosmetic randomisation must not consume any of the wave/behaviour RNG.
// Deal a fresh shuffled bag per location, avoiding immediate repeats.
export function createWardrobe(seed) {
  let state = seed >>> 0;
  const bags = new Map();
  function next(area) {
    const pool = pools[area] ?? pools.trail;
    if (!bags.has(pool)) bags.set(pool, { items: [], prev: null });
    const bag = bags.get(pool);
    if (!bag.items.length) bag.items.push(...pool);
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    let i = Math.floor((state / 4294967296) * bag.items.length);
    if (bag.items[i] === bag.prev) {
      const alt = bag.items.findIndex((n) => n !== bag.prev);
      if (alt !== -1) i = alt;
    }
    const name = (bag.prev = bag.items.splice(i, 1)[0]);
    // Keep the in-game cache bounded to a couple of layer variants per preset.
    if (area === 'boss' || name === 'original' || !(state & 0x100)) return name;
    return mixLook(name, area === 'military' ? 'helmet' : 'knit', area === 'trail' ? 'pack' : 'none');
  }
  return { next };
}

const cache = new WeakMap();
// Tiled canvas weave, ground-in dirt and faded patches. One tiny shared
// texture keeps the wardrobe to a single extra draw per dressed character.
function wornCloth() {
  const n = 256,
    pixels = new Uint8Array(n * n * 4);
  let seed = 901;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const field = Float32Array.from({ length: n * n }, random);
  function noise(x, y, step) {
    const i = Math.floor(x / step) * step,
      j = Math.floor(y / step) * step,
      u = (x - i) / step,
      v = (y - j) / step;
    const a = (i + step) % n,
      b = (j + step) % n;
    return (
      (field[j * n + i] * (1 - u) + field[j * n + a] * u) * (1 - v) +
      (field[b * n + i] * (1 - u) + field[b * n + a] * u) * v
    );
  }
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const k = 4 * (y * n + x),
        grain = field[k / 4];
      const dirt =
        noise(x, y, 32) * 0.43 + noise(x, y, 16) * 0.21 + noise(x, y, 8) * 0.13 + noise(x, y, 4) * 0.13 + grain * 0.1;
      const stain = THREE.MathUtils.clamp((dirt - 0.49) * 7, 0, 1);
      const level = THREE.MathUtils.clamp(
        0.83 + grain * 0.28 + ((x + y) % 3 === 1 ? 0.085 : 0) - dirt * 0.55 - stain * 0.39,
        0.12,
        1,
      );
      pixels[k] = 255 * level;
      pixels[k + 1] = 247 * level * (1 - 0.43 * stain);
      pixels[k + 2] = 243 * level * (1 - 0.57 * stain);
      pixels[k + 3] = 255;
    }
  const tex = new THREE.DataTexture(pixels, n, n);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}
const surface = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.91, side: THREE.DoubleSide });
surface.name = 'zombieForest cloth';
const V = THREE.Vector3;
const TAU = Math.PI * 2;

// Indexed lofts, straps and panels are emitted directly into one geometry.
// Every station is [y, radiusX, radiusZ, centreX, centreZ, shade].
function tailor(template, skeleton, name) {
  const index = {},
    rest = {};
  skeleton.bones.forEach((b, i) => {
    const k = canonicalBoneName(b.name);
    index[k] = i;
    rest[k] = new V().setFromMatrixPosition(skeleton.boneInverses[i].clone().invert());
  });
  const torso = ['Hips', 'Spine', 'Spine1', 'Spine2'].filter((k) => rest[k]);
  if (!rest.Head || !rest.Spine2 || !rest.Hips) return null;
  const uv = [],
    positions = [],
    faces = [],
    weights = [],
    joints = [],
    colors = [];
  const col = new THREE.Color();
  function point(x, y, z, color, shade, bone) {
    const i = positions.length / 3;
    positions.push(x, y, z);
    uv.push((x + 0.56 * z) * 2.4, (y + 0.32 * z) * 2.4);
    col
      .setHex(color)
      .multiplyScalar(
        shade * (0.88 + 0.12 * Math.sin(52 * x + 126 * y + 33 * z) + 0.075 * Math.sin(257 * z - 512 * y)),
      );
    colors.push(col.r, col.g, col.b);
    if (bone) {
      joints.push(index[bone], 0, 0, 0);
      weights.push(1, 0, 0, 0);
    } else {
      let j = 0;
      while (j < torso.length - 2 && y > rest[torso[j + 1]].y) j++;
      const a = torso[j],
        b = torso[j + 1] ?? a;
      const u = THREE.MathUtils.clamp((y - rest[a].y) / Math.max(0.01, rest[b].y - rest[a].y), 0, 1);
      joints.push(index[a], index[b], 0, 0);
      weights.push(1 - u, u, 0, 0);
    }
    return i;
  }
  function loft(color, rings, bone, n = 16, power = 1) {
    const off = positions.length / 3,
      curve = (x) => Math.sign(x) * Math.pow(Math.abs(x), power);
    for (let j = 0; j < rings.length; j++) {
      const [y, w, d, x, z, shade = 1] = rings[j];
      for (let i = 0; i < n; i++) {
        const a = ((i + 0.5) * TAU) / n;
        const v = point(x + curve(Math.sin(a)) * w, y, z + curve(Math.cos(a)) * d, color, shade, bone);
        if (j) {
          const k = off + j * n + ((i + 1) % n);
          faces.push(v - n, k - n, v, k - n, k, v);
        }
      }
    }
    const end = off + (rings.length - 1) * n;
    for (let i = 1; i < n - 1; i++) faces.push(off, off + i + 1, off + i, end, end + i, end + i + 1);
  }
  function pad(color, x, y, z, w, h, d, bone) {
    const edge = Math.min(h * 0.35, 0.012);
    loft(
      color,
      [
        [y - h, w * 0.94, d * 0.9, x, z, 0.48],
        [y - h + edge, w, d, x, z, 0.76],
        [y + h - edge, w, d, x, z, 1],
        [y + h, w * 0.92, d * 0.9, x, z, 1.12],
      ],
      bone,
      8,
      0.3,
    );
  }
  if (template.key === 'boss') {
    // Original growths sprout from the shoulder roots, leaving the face clear.
    for (const [side, b] of [
      [-1, 'RightArm'],
      [1, 'LeftArm'],
    ]) {
      const origin = rest[b];
      if (!origin) continue;
      const { x, y, z } = origin;
      const size = side < 0 ? 1 : 0.72;
      if (name === 'bramble') {
        for (let i = 0; i < 8; i++) {
          const h = (0.32 + 0.22 * Math.sin(i * 1.5 + 1)) * size,
            dx = side * (0.08 + i * 0.036);
          const a = x + side * ((i % 3) - 1) * 0.092,
            c = z - 0.26 + i * 0.056;
          loft(
            0x76503d,
            [
              [y - 0.09, 0.11, 0.11, a, c, 0.35],
              [y + 0.14, 0.078, 0.08, a + dx * 0.34, c - 0.06, 0.7],
              [y + 0.16 + h * 0.67, 0.04, 0.036, a + dx * 0.7, c - 0.11],
              [y + 0.18 + h, 0.004, 0.004, a + dx, c - 0.19, 2.3],
            ],
            'Spine2',
            7,
          );
        }
      } else {
        for (let i = 0; i < 10; i++) {
          const r = (0.106 + 0.057 * Math.cos(i * 2.6)) * size,
            a = x + side * (0.06 + 0.095 * Math.sin(i * 2.3));
          const h = y - 0.04 + 0.042 * i,
            c = z - 0.17 + 0.14 * Math.sin(i);
          loft(
            0x96391e,
            [
              [h - 0.08, 0.03, 0.035, a, c, 0.45],
              [h - 0.025, r, r * 0.92, a, c, 0.88],
              [h, r * 1.13, r, a, c, 2.35],
              [h + 0.02, r, r * 0.88, a, c, 1.2],
              [h + 0.055, 0.02, 0.03, a, c, 0.5],
            ],
            'Spine2',
            10,
          );
        }
      }
    }
  } else {
    const [hem, top, w, d, z, crown, hz] = fits[template.key];
    const [preset, hat, bagId] = name.split('.');
    const bag = bagId !== 'none' ? bagId : null;
    const { cloth, trim, accent } = OUTFITS[preset];
    const h = top - hem,
      Y = (u) => hem + u * h,
      front = z + d,
      back = z - d;
    if (bag) {
      pad(trim, 0, Y(0.63), back - 0.046, w * 0.91, 0.204, 0.079);
      pad(cloth, 0, Y(0.61), back - 0.082, w * 0.78, 0.162, 0.078);
      pad(trim, 0, Y(0.52), back - 0.147, w * 0.63, 0.077, 0.035);
      if (bag === 'roll') pad(accent, 0, top - 0.004, back - 0.09, w * 1.16, 0.064, 0.062, 'Spine2');
      for (const side of [-1, 1]) {
        const x = side * w * 0.62;
        loft(
          trim,
          [
            [Y(0.19), 0.019, 0.016, x, front - 0.026],
            [Y(0.7), 0.025, 0.017, x, front - 0.004],
            [Y(0.95), 0.029, 0.02, x, front - 0.04],
            [top + 0.005, 0.027, 0.07, x, z + 0.023],
            [top + 0.013, 0.023, 0.063, x, z - 0.043],
          ],
          null,
          8,
          0.48,
        );
        pad(accent, x, Y(0.6), front + 0.014, 0.023, 0.014, 0.006);
        pad(trim, x, Y(0.72), back - 0.159, 0.018, 0.165, 0.009);
      }
    }
    const y = crown - 0.057,
      head = 'Head',
      radius = 0.103;
    if (hat === 'helmet') {
      loft(
        cloth,
        [
          [y, 0.12, 0.144, 0, hz, 0.42],
          [y + 0.024, 0.126, 0.149, 0, hz],
          [y + 0.085, 0.116, 0.131, 0, hz],
          [y + 0.129, 0.07, 0.09, 0, hz],
          [y + 0.143, 0.014, 0.021, 0, hz],
        ],
        head,
      );
      loft(
        trim,
        [
          [y + 0.018, 0.127, 0.151, 0, hz],
          [y + 0.045, 0.126, 0.149, 0, hz],
        ],
        head,
      );
      pad(trim, 0, y + 0.046, hz + 0.143, 0.037, 0.029, 0.012, head);
      pad(accent, 0, y + 0.042, hz + 0.156, 0.018, 0.008, 0.002, head);
    } else if (hat !== 'none') {
      const knit = hat === 'knit',
        brim = hat === 'brim',
        base = brim ? cloth : trim;
      loft(
        knit ? cloth : base,
        [
          [y, radius, 0.127, 0, hz, 0.55],
          [y + 0.044, radius, 0.123, 0, hz],
          [y + 0.109, radius * 0.81, 0.089, 0, hz - 0.009],
          [y + (knit ? 0.161 : 0.129), 0.027, 0.031, 0, hz - 0.022],
        ],
        head,
      );
      if (knit) {
        loft(
          trim,
          [
            [y - 0.014, radius, 0.129, 0, hz, 0.59],
            [y, radius + 0.007, 0.135, 0, hz],
            [y + 0.034, radius + 0.006, 0.132, 0, hz],
            [y + 0.04, radius, 0.127, 0, hz],
          ],
          head,
          24,
        );
        pad(accent, -0.035, y + 0.014, hz + 0.123, 0.016, 0.014, 0.006, head);
      } else {
        if (brim)
          loft(
            trim,
            [
              [y, 0.195, 0.198, 0, hz],
              [y + 0.012, 0.193, 0.2, 0, hz],
            ],
            head,
            24,
          );
        else
          loft(
            cloth,
            [
              [y - 0.013, 0.094, 0.093, 0, hz + 0.116],
              [y - 0.004, 0.098, 0.1, 0, hz + 0.116],
            ],
            head,
          );
        pad(accent, 0, y + 0.046, hz + 0.122, 0.026, 0.018, 0.005, head);
        pad(cloth, 0, y + 0.046, hz + 0.128, 0.017, 0.009, 0.002, head);
      }
    }
  }
  if (!faces.length) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(joints, 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(weights, 4));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(faces);
  geo.computeVertexNormals();
  return geo;
}

export function dress(body, look) {
  const t = body.template;
  const wardrobe = t.key === 'boss' ? MUTATIONS : OUTFITS;
  const skin = body.meshes.find((m) => m.isSkinnedMesh && !m.userData.isEye);
  const hide = () => {
    if (body.garment) body.garment.visible = false;
    body.outfit = 'original';
  };
  if (t.source === 'fallback' || !skin || (!fits[t.key] && t.key !== 'boss') || typeof look !== 'string') return hide();
  if (t.key !== 'boss') look = mixLook(...look.split('.'));
  else if (!Object.hasOwn(wardrobe, look)) return hide();
  if (t.key === 'civilian') {
    const preset = OUTFITS[look.split('.')[0]];
    const suit = t.suits.get(preset?.suit ?? 'flannel');
    if (suit) {
      skin.geometry = suit.geometry;
      skin.material = suit.material;
    }
  }
  if (look === 'original') return hide();
  surface.map ??= wornCloth();
  if (!cache.has(t)) cache.set(t, new Map());
  const catalog = cache.get(t);
  if (!catalog.has(look)) catalog.set(look, tailor(t, skin.skeleton, look));
  const geo = catalog.get(look);
  if (!geo) {
    hide();
    body.outfit = look;
    return;
  }
  if (!body.garment) {
    const m = (body.garment = new THREE.SkinnedMesh(geo, surface));
    m.bind(skin.skeleton, new THREE.Matrix4());
    m.name = 'Wardrobe';
    m.frustumCulled = false;
    m.receiveShadow = true;
    m.layers.enable(6);
    body.model.add(m);
  }
  const m = body.garment;
  m.geometry = geo;
  m.visible = true;
  m.castShadow = skin.castShadow;
  body.outfit = look;
}

import { BufferGeometry, Sphere, Vector3 } from 'three';
import { optionsFor, hollowChoice } from './hollowOptions.js';
import { garmentIds, outfitKey, layersFor, separateTop, layerGeometry, tops } from './hollowWardrobe.js';
import { advanceJaw, jawProfile, jawSettings } from './jaw.js';

// Bake the chosen silhouette and injury once into the template. Most actors
// render only these shared attributes, with no morph shader or influence list.
async function bakeShape(parser, geometry, shape) {
  for (const [name, index] of Object.entries(shape)) {
    const attr = geometry.attributes[name.toLowerCase()];
    const delta = await parser.getDependency('accessor', index);
    for (let i = 0; i < attr.array.length; i++) attr.array[i] += delta.array[i];
    if (name === 'NORMAL') {
      const v = new Vector3();
      for (let i = 0; i < attr.count; i++) v.fromBufferAttribute(attr, i).normalize().toArray(attr.array, 3 * i);
    }
  }
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
}

async function nearGeometry(parser, base, shapes) {
  const geometry = new BufferGeometry();
  geometry.setIndex(base.index);
  for (const [key, attr] of Object.entries(base.attributes)) geometry.setAttribute(key, attr);
  geometry.morphTargetsRelative = true;
  for (const component of ['POSITION', 'NORMAL']) {
    geometry.morphAttributes[component.toLowerCase()] = await Promise.all(['Clench', 'Gape'].map(async (name) => {
      const attr = await parser.getDependency('accessor', shapes[name][component]);
      attr.name = name;
      return attr;
    }));
  }
  return geometry;
}

function withIndex(base, index) {
  const g = new BufferGeometry();
  g.setIndex(index);
  for (const [key, attr] of Object.entries(base.attributes)) g.setAttribute(key, attr);
  return g;
}

async function fittedGeometry(parser, base, shapes, build) {
  const shape = shapes[build];
  if (!shape) return base;
  const delta = parser.json.accessors[shape.POSITION];
  if (delta.bufferView == null && !delta.sparse) return base;
  const g = withIndex(base, base.index);
  for (const key of ['position', 'normal']) g.setAttribute(key, base.attributes[key].clone());
  await bakeShape(parser, g, shape);
  return g;
}

// The forest loads half-resolution atlases and bakes each shape once.
// Keep only the fitted geometry and material. Every actor reuses its own rig.
async function forestOutfit(loader, baseUrl, id, builds) {
  const { scene, parser } = await loader.loadAsync(baseUrl + 'models/characters/outfits/' + id + '-runtime.glb');
  const extras = parser.json.meshes[0].primitives[0].extras;
  const { shapes, coveredIndex } = extras;
  let garment;
  scene.traverse((o) => { if (o.isSkinnedMesh) garment = o; });
  const geometries = await Promise.all(builds.map((build) => fittedGeometry(parser, garment.geometry, shapes, build)));
  const mask = coveredIndex == null ? null : await parser.getDependency('accessor', coveredIndex);
  const materials = {};
  for (const [key, index] of Object.entries(extras.tops ?? {})) {
    materials[key] = await parser.getDependency('material', index);
  }
  return { id, geometries, material: garment.material, materials, mask, extras };
}

export async function prepareHollow({ scene, parser }, query, loader, baseUrl) {
  const { mesh, groups, options } = optionsFor(parser.json);
  const choice = hollowChoice(options, query);
  const config = jawSettings(query);
  const preview = query.get('body') === 'hollow';
  const dressed = !preview || query.get('outfit') !== 'study';
  const builds = preview ? [options.build[choice.build]] : options.build.filter((b) => b !== 'Bloated');
  const parts = [];
  const moving = new Map();
  scene.traverse((object) => {
    if (!object.isSkinnedMesh) return;
    const primitive = mesh.primitives.find((p) => p.extras.part === object.material.name);
    parts.push({ object, primitive });
  });
  await Promise.all(parts.map(async (part) => {
    const { object, primitive } = part;
    const { fullIndex, pieces, shapes } = primitive.extras;
    const base = object.geometry;
    if (pieces) object.visible = dressed;
    if (!dressed && fullIndex != null) base.setIndex(await parser.getDependency('accessor', fullIndex));
    const group = groups.find((g) => g.primitive === primitive);
    const vary = !preview && (group?.key === 'skin' || group?.key === 'eyes');
    if (group && (vary || choice[group.key])) {
      const ids = vary ? group.indices : [group.indices[choice[group.key]]];
      const sources = await Promise.all(ids.map((id) => parser.getDependency('material', id)));
      part.materials = sources.map((mat) => {
        object.material = mat;
        parser.assignFinalMaterial(object);
        return object.material;
      });
      object.material = part.materials[0];
    }
    if (choice.injury) await bakeShape(parser, base, shapes[options.injury[choice.injury]]);
    // Build one shared geometry per actual shape. No per-zombie vertex copies,
    // and no clothing/eye morph shader when close-up jaws are enabled.
    part.geometries = await Promise.all(builds.map((build) => fittedGeometry(parser, base, shapes, build)));
    object.geometry = part.geometries[0];
    if (fullIndex != null || ['Head', 'Teeth'].includes(primitive.extras.part)) {
      for (const g of part.geometries) moving.set(g, shapes);
    }
  }));

  const clothes = parts.findIndex((p) => p.primitive.extras.pieces);
  const skin = parts.findIndex((p) => p.primitive.extras.fullIndex != null);
  const crew = { id: dressed ? 'crew' : 'study', geometries: parts[clothes].geometries,
    material: parts[clothes].object.material, extras: parts[clothes].primitive.extras };
  const requested = outfitKey(query.get('outfit'));
  const ids = preview ? garmentIds.filter((id) => id === requested) : garmentIds;
  const selected = layersFor(requested, query.get('top'), query.get('cap'));
  const loaded = await Promise.all([...ids, ...(!preview || separateTop(selected.top) ? ['tops'] : [])].map(async (id) => {
    try {
      return await forestOutfit(loader, baseUrl, id, builds);
    } catch (error) {
      console.warn('[Hollow] skipping unavailable outfit', id, error);
      return null;
    }
  }));
  const cotton = loaded.find((part) => part?.id === 'tops');
  const wardrobe = loaded.filter((part) => part && part !== cotton);
  if (cotton) {
    const shirt = parts[clothes].object.clone(false);
    shirt.name = 'HollowCotton';
    shirt.visible = false;
    shirt.geometry = cotton.geometries[0];
    shirt.material = cotton.material;
    parts[clothes].object.parent.add(shirt);
  }
  if (!preview || !wardrobe.length) wardrobe.unshift(crew);
  // All long sleeves use one wrist mask. Share the same per-build body and
  // mouth buffers rather than copying a character for every outfit.
  const mask = wardrobe.find((suit) => suit.mask)?.mask;
  function bodiesWith(index) {
    return parts[skin].geometries.map((base) => {
      const covered = withIndex(base, index);
      moving.set(covered, moving.get(base));
      return covered;
    });
  }
  const sleeved = mask && bodiesWith(mask);
  const upper = bodiesWith(await parser.getDependency('accessor', parts[skin].primitive.extras.upperIndex));
  const cuts = new Map();
  const choices = Object.keys(tops);
  function outfitLayers(suit, seed) {
    const layers = preview ? layersFor(suit.id, selected.top, selected.cap) :
      layersFor(suit.id, choices[(seed >>> 3) % choices.length], (seed >>> 22) % 3 ? 'on' : 'off');
    if (separateTop(layers.top) && !cotton) layers.top = 'original';
    const key = [suit.id, layers.top === 'original', layers.cap].join('/');
    if (!cuts.has(key)) cuts.set(key, suit.geometries.map((g) => layerGeometry(g, suit.extras, layers)));
    return { ...layers, cuts: cuts.get(key) };
  }

  // Deal the full rack before repeating an outfit. The seed comes from the
  // cosmetic stream, leaving the director's sequence untouched.
  const bag = [];
  let previous;
  function deal(seed) {
    if (wardrobe.length === 1) return wardrobe[0];
    if (!bag.length) bag.push(...wardrobe);
    const mixed = Math.imul(seed ^ (seed >>> 16), 0x85ebca6b);
    let i = ((mixed ^ (mixed >>> 13)) >>> 0) % bag.length;
    if (bag[i] === previous) i = (i + 1) % bag.length;
    previous = bag.splice(i, 1)[0];
    return previous;
  }
  // The second glTF buffer and its close-up geometry are shared across the pool.
  const near = new Map(), distant = new Map();
  let pending;
  return {
    config, wardrobe, clothes,
    resetWardrobe() {
      bag.length = 0;
      previous = undefined;
    },
    status: 'idle',
    dress(z, seed) {
      // One visual seed per spawn, independent of AI, wave and voice rolls.
      const index = (seed >>> 8) % builds.length;
      z.build = builds[index];
      const suit = deal(seed);
      z.outfit = suit.id;
      const layers = outfitLayers(suit, seed);
      z.shirt = layers.top;
      z.headwear = layers.cap;
      if (cotton) {
        const shirt = z.meshes[parts.length];
        shirt.visible = separateTop(layers.top);
        if (shirt.visible) {
          shirt.geometry = cotton.geometries[index];
          shirt.material = cotton.materials[layers.top];
        }
      }
      for (let i = 0; i < parts.length; i++) {
        const { geometries, materials, primitive } = parts[i];
        const m = z.meshes[i];
        if (i === clothes) {
          m.geometry = layers.cuts[index];
          m.material = suit.material;
          continue;
        }
        m.geometry = geometries[index];
        if (i === skin && suit.mask) m.geometry = sleeved[index];
        if (i === skin && layers.top !== 'original') m.geometry = upper[index];
        if (materials) {
          const roll = seed >>> (primitive.extras.part === 'Eyes' ? 19 : 0);
          m.material = materials[roll % materials.length];
        }
      }
    },
    request() {
      if (!pending) {
        this.status = 'loading';
        pending = Promise.all(Array.from(moving, async ([base, shapes]) => {
          const geometry = await nearGeometry(parser, base, shapes);
          near.set(base, geometry);
          distant.set(geometry, base);
        })).then(() => {
          this.status = 'ready';
        }).catch((e) => {
          this.status = 'failed';
          console.warn('[Hollow] keeping the static mouth', e);
        });
      }
      return pending;
    },
    attach(z) {
      for (const m of z.meshes) {
        const geometry = near.get(m.geometry);
        if (!geometry) continue;
        m.geometry = geometry;
        m.updateMorphTargets();
      }
    },
    detach(z) {
      for (const m of z.meshes) {
        const base = distant.get(m.geometry);
        if (!base) continue;
        m.geometry = base;
        m.morphTargetDictionary = m.morphTargetInfluences = undefined;
      }
    },
  };
}

const head = new Sphere(new Vector3(), 0.16);

// Bounded nearest-first queue. Reuse the arrays, and give an incumbent a
// small advantage so two equally distant walkers don't swap every frame.
export function faceBudget(asset, settings) {
  const nearest = [], active = new Set();
  let updates = 0;
  function remove(z) {
    if (!active.delete(z)) return;
    asset.detach(z);
  }
  return {
    consider(z, cameraPosition, frustum, distance) {
      const cutoff = settings.distance;
      const maxFaces = Math.max(0, Math.floor(settings.maxFaces));
      if (!asset.config.motion || !maxFaces || distance > cutoff + 2 || z.state === 'dead' || z.state === 'sinking' ||
          z.state === 'pooled' || (z.state === 'dying' && z.stateTime > 0.5) || z.introPhase === 'hold' || !z.bones.Head) return;
      z.bones.Head.getWorldPosition(head.center);
      const d = head.center.distanceTo(cameraPosition);
      if (d >= cutoff || !frustum.intersectsSphere(head)) return;
      z.faceDistance = d;
      z.faceRank = d - (active.has(z) ? 0.25 : 0);
      let i = nearest.length;
      while (i > 0 && nearest[i - 1].faceRank > z.faceRank) i--;
      if (i >= maxFaces) return;
      for (let k = Math.min(nearest.length, maxFaces - 1); k > i; k--) nearest[k] = nearest[k - 1];
      nearest[i] = z;
    },
    update(clock) {
      updates = 0;
      if (nearest.length && asset.status === 'idle') asset.request();
      for (const z of active) if (!nearest.includes(z)) remove(z);
      if (asset.status === 'ready') {
        for (const z of nearest) {
          if (!active.has(z)) {
            asset.attach(z);
            active.add(z);
            z.face ??= { profile: jawProfile(asset.config, z.faceSeed) };
            z.face.value = 0;
            z.face.last = clock - 1 / 30;
            z.face.next = clock;
          }
          const face = z.face;
          if (clock + 1e-8 < face.next) continue;
          const hz = z.faceDistance <= settings.close ? settings.nearHz : settings.farHz;
          const strength = Math.min(1, (settings.distance - z.faceDistance) / 2);
          advanceJaw(face, z.meshes, clock - face.last, clock, z.current, z.state, z.staggerT,
            z.state === 'attack' ? z.attackDef?.hitTime : z.template.meta[z.currentName]?.hitTime, strength);
          face.last = clock;
          face.next = Math.max(clock, face.next) + 1 / hz;
          updates++;
        }
      }
      nearest.length = 0;
    },
    remove,
    stats: () => ({ active: active.size, updates, detail: asset.status }),
  };
}

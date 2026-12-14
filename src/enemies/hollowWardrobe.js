// Garments use Hollow's joint order. The body rig, clips and jaw data are shared.
export const outfits = {
  crew: 'Trail Crew',
  patrol: 'Woodland Patrol',
  medic: 'Desert Medic',
  logger: 'Logger',
  backwoods: 'Backwoods',
  road: 'Road Crew',
  ranger: 'Park Ranger',
  sunday: 'Sunday Best',
  study: 'Body only',
};

export const garmentIds = Object.keys(outfits).filter((id) => id !== 'study' && id !== 'crew');
export const outfitKey = (id) => Object.hasOwn(outfits, id) ? id : 'crew';

export async function loadGarment(loader, base, id) {
  if (!garmentIds.includes(id)) throw new Error('Unknown Hollow garment');
  const response = await fetch(base + 'models/characters/outfits/' + id + '.glb');
  if (!response.ok) throw new Error('Missing outfit: ' + outfits[id]);
  const source = await response.arrayBuffer();
  const { scene, parser } = await loader.parseAsync(source, '');
  let garment;
  scene.traverse((o) => { if (o.isSkinnedMesh) garment = o; });
  const primitive = parser.json.meshes[0].primitives[0];
  if (!garment || primitive.extras.outfit !== id) throw new Error('Invalid outfit: ' + outfits[id]);
  const maskIndex = primitive.extras.coveredIndex;
  const mask = maskIndex == null ? null : await parser.getDependency('accessor', maskIndex);
  return { source, geometry: garment.geometry, material: garment.material, mask, primitive };
}

export const tops = { original: 'Original tee', rust: 'Faded tee', torn: 'Ripped tee', tank: 'Ribbed tank', ash: 'Torn tank', bare: 'No shirt' };
export const allowsTop = (id) => ['crew', 'backwoods', 'road'].includes(id);
export const hasHat = (id) => garmentIds.includes(id) && id !== 'sunday';
export const separateTop = (id) => id !== 'original' && id !== 'bare';
export function layersFor(id, top, cap) {
  return {
    top: allowsTop(id) && Object.hasOwn(tops, top) ? top : 'original',
    cap: hasHat(id) && cap === 'off' ? 'off' : 'on',
  };
}

// The original shirt comes first, the hat may precede a pack and straps.
// Keep the other pieces on the same geometry and skeleton.
export function layerIndices(indices, extras, { top, cap }) {
  const start = top !== 'original' ? extras.topCount : 0;
  const omit = cap === 'off' && extras.hatRange;
  if (!start && !omit) return indices;
  const subset = omit
    ? new indices.constructor(indices.length - start - (omit[1] - omit[0]))
    : indices.subarray(start);
  if (omit) {
    subset.set(indices.subarray(start, omit[0]));
    subset.set(indices.subarray(omit[1]), omit[0] - start);
  }
  return subset;
}

export function layerGeometry(geometry, extras, layers) {
  const subset = layerIndices(geometry.index.array, extras, layers);
  if (subset === geometry.index.array) return geometry;
  const result = new geometry.constructor();
  result.setIndex(new geometry.index.constructor(subset, 1));
  result.attributes = geometry.attributes;
  result.morphAttributes = geometry.morphAttributes;
  result.morphTargetsRelative = geometry.morphTargetsRelative;
  result.userData = geometry.userData;
  return result;
}

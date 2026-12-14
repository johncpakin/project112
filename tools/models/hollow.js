import { loadGarment, garmentIds, outfitKey, layersFor, layerGeometry, layerIndices, separateTop } from '../../src/enemies/hollowWardrobe.js';
import { hollowChoice, optionsFor, slug } from '../../src/enemies/hollowOptions.js';
export { optionsFor, slug };

export async function loadHollow(loader, file, query) {
  const response = await fetch(file);
  if (!response.ok) throw new Error('Hollow model unavailable');
  const source = await response.arrayBuffer();
  const { scene, animations, parser } = await loader.parseAsync(source, '');
  const { options, groups, weights } = optionsFor(parser.json);
  const parts = {};
  scene.traverse((mesh) => {
    if (mesh.isSkinnedMesh) parts[mesh.material.name] = mesh;
  });
  const choice = hollowChoice(options, query);
  const body = parts.Body.geometry;
  const masked = body.index;
  const [bodyDef, , , , crew] = parser.json.meshes[0].primitives;
  const full = await parser.getDependency('accessor', bodyDef.extras.fullIndex);
  const upper = await parser.getDependency('accessor', bodyDef.extras.upperIndex);
  const clothes = parts['Trail crew'];
  const original = { geometry: clothes.geometry, material: clothes.material, primitive: crew };
  const library = new Map(), cuts = new Map();
  let outfit = 'crew', revision = 0, garment, cotton, shirt, layers;
  async function loadTops() {
    const response = await fetch('/models/characters/outfits/tops.glb');
    if (!response.ok) throw new Error('Shirt layer unavailable');
    const source = await response.arrayBuffer();
    const gltf = await loader.parseAsync(source, '');
    const table = gltf.parser.json.meshes[0].primitives[0].extras.tops;
    const materials = {};
    for (const [key, index] of Object.entries(table)) {
      materials[key] = await gltf.parser.getDependency('material', index);
    }
    let geometry;
    gltf.scene.traverse((o) => { if (o.isSkinnedMesh) geometry = o.geometry; });
    return { source, geometry, materials };
  }
  async function dress(value, top, cap) {
    const id = outfitKey(value);
    const ticket = ++revision;
    const options = layersFor(id, top, cap);
    let next = original;
    if (garmentIds.includes(id)) {
      if (!library.has(id)) library.set(id, loadGarment(loader, '/', id).catch((error) => {
        library.delete(id);
        throw error;
      }));
      next = await library.get(id);
    }
    if (separateTop(options.top)) {
      if (!library.has('tops')) library.set('tops', loadTops().catch((error) => {
        library.delete('tops');
        throw error;
      }));
      cotton = await library.get('tops');
    }
    if (ticket !== revision) return;
    garment = next.source;
    outfit = id;
    layers = options;
    const cut = [id, layers.top === 'original', layers.cap].join('/');
    if (!cuts.has(cut)) cuts.set(cut, layerGeometry(next.geometry, next.primitive.extras, layers));
    clothes.geometry = cuts.get(cut);
    clothes.material = next.material;
    clothes.visible = id !== 'study';
    body.setIndex(!clothes.visible ? full : layers.top !== 'original' ? upper : next.mask ?? masked);
    if (separateTop(layers.top)) {
      if (!shirt) {
        shirt = clothes.clone(false);
        shirt.name = 'Cotton';
        shirt.geometry = cotton.geometry;
        shirt.updateMorphTargets();
        clothes.parent.add(shirt);
        parts.Cotton = shirt;
      }
      shirt.material = cotton.materials[layers.top];
      shirt.visible = true;
      shirt.morphTargetInfluences.splice(0, shirt.morphTargetInfluences.length, ...weights(choice));
    } else if (shirt) shirt.visible = false;
    return outfit;
  }
  await dress(query.get('outfit'), query.get('top'), query.get('cap'));
  await Promise.all(groups.map(async (group) => {
    group.materials = await Promise.all(group.indices.map((i) => parser.getDependency('material', i)));
  }));
  function apply() {
    const values = weights(choice);
    for (const mesh of Object.values(parts)) {
      mesh.morphTargetInfluences.splice(0, values.length, ...values);
    }
    for (const { key, part, materials } of groups) {
      parts[part].material = materials[choice[key]];
      parser.assignFinalMaterial(parts[part]);
    }
  }
  function state() {
    return { outfit, ...layers, ...Object.fromEntries(Object.entries(options).map(([key, items]) => [key, slug(items[choice[key]])])) };
  }
  function filename() {
    const labels = Object.entries(state()).filter(([key]) => key === 'outfit' || (key === 'top' && layers.top !== 'original') || (key === 'cap' && layers.cap === 'off') || choice[key]).map(([, value]) => value);
    return ['hollow', ...labels.map((item) => item === 'off' ? 'hatless' : item)].join('-');
  }
  apply();
  function download() {
    return selectedGLB(source, choice, outfit, garment, layers, cotton?.source);
  }
  return { scene, animations, apply, options, choice, state, filename, dress, download };
}

// Keep the original buffer offsets intact. The chosen defaults also work in
// readers that ignore the optional material variants extension.
export function selectedGLB(source, choice, outfit = 'crew', garment, selection = {}, cotton) {
  const layers = layersFor(outfit, selection.top, selection.cap);
  if (outfit === 'crew' && layers.top === 'original' && !Object.values(choice).some(Boolean)) return source;
  const header = new DataView(source);
  const length = header.getUint32(12, true);
  const doc = JSON.parse(new TextDecoder().decode(new Uint8Array(source, 20, length)));
  const { mesh, groups, weights } = optionsFor(doc);
  mesh.weights = weights(choice);
  if (outfit === 'study') {
    mesh.primitives = mesh.primitives.filter((p) => !p.extras.pieces);
    const body = mesh.primitives.find((p) => p.extras.part === 'Body');
    body.indices = body.extras.fullIndex;
  }
  for (const { key, primitive, indices } of groups) primitive.material = indices[choice[key]];
  const chunks = [];
  if (garmentIds.includes(outfit)) chunks.push(attachGarment(doc, garment));
  if (layers.top !== 'original' || layers.cap === 'off') {
    const suit = mesh.primitives.find((p) => p.extras.pieces);
    const acc = doc.accessors[suit.indices], view = doc.bufferViews[acc.bufferView];
    const raw = chunks[0] || new Uint8Array(source, 28 + length);
    const offset = view.byteOffset + raw.length - doc.buffers[0].byteLength;
    const indices = new Uint16Array(raw.buffer, raw.byteOffset + offset, acc.count);
    const cut = layerIndices(indices, suit.extras, layers);
    const bytes = new Uint8Array(Math.ceil(cut.byteLength / 4) * 4);
    bytes.set(new Uint8Array(cut.buffer, cut.byteOffset, cut.byteLength));
    const bufferView = doc.bufferViews.length;
    doc.bufferViews.push({buffer: 0, byteOffset: doc.buffers[0].byteLength, byteLength: cut.byteLength});
    doc.buffers[0].byteLength += bytes.length;
    suit.extras.top = layers.top;
    suit.extras.headwear = layers.cap;
    delete suit.extras.hatRange;
    delete suit.extras.topCount;
    suit.indices = doc.accessors.length;
    doc.accessors.push({ ...acc, count: cut.length, bufferView });
    chunks.push(bytes);
    if (layers.top !== 'original') mesh.primitives[0].indices = mesh.primitives[0].extras.upperIndex;
    if (separateTop(layers.top)) chunks.push(attachGarment(doc, cotton, layers.top));
  }
  const json = new TextEncoder().encode(JSON.stringify(doc));
  const padded = Math.ceil(json.length / 4) * 4;
  const result = new Uint8Array(source.byteLength - length + padded + chunks.reduce((n, chunk) => n + chunk.length, 0));
  result.set(new Uint8Array(source, 0, 20));
  const updated = new DataView(result.buffer);
  updated.setUint32(8, result.byteLength, true);
  updated.setUint32(12, padded, true);
  result.set(json, 20);
  result.fill(32, 20 + json.length, 20 + padded);
  result.set(new Uint8Array(source, 20 + length), 20 + padded);
  if (chunks.length) {
    updated.setUint32(20 + padded, doc.buffers[0].byteLength, true);
    let cursor = source.byteLength + padded - length;
    for (const chunk of chunks) { result.set(chunk, cursor); cursor += chunk.length; }
  }
  return result.buffer;
}

// Append just the garment payload to the original binary chunk. The separate
// garment rig is discarded, so the exported character still has one skeleton.
function attachGarment(doc, source, top) {
  const length = new DataView(source).getUint32(12, true);
  const patch = JSON.parse(new TextDecoder().decode(new Uint8Array(source, 20, length)));
  const extra = new Uint8Array(source, 28 + length);
  const mesh = doc.meshes[0], suit = patch.meshes[0].primitives[0];
  const old = mesh.primitives.findIndex((p) => p.extras.pieces);
  const viewOffset = doc.bufferViews.length, accessorOffset = doc.accessors.length;
  for (const view of patch.bufferViews) {
    view.byteOffset = (view.byteOffset ?? 0) + doc.buffers[0].byteLength;
    doc.bufferViews.push(view);
  }
  doc.buffers[0].byteLength += extra.length;
  for (const a of patch.accessors) {
    if (a.bufferView != null) a.bufferView += viewOffset;
    if (a.sparse) {
      a.sparse.indices.bufferView += viewOffset;
      a.sparse.values.bufferView += viewOffset;
    }
    doc.accessors.push(a);
  }
  for (const attrs of [suit.attributes, ...suit.targets]) {
    for (const key in attrs) attrs[key] += accessorOffset;
  }
  suit.indices += accessorOffset;
  if (suit.extras.coveredIndex != null) {
    suit.extras.coveredIndex += accessorOffset;
    mesh.primitives.find((p) => p.extras.part === 'Body').indices = suit.extras.coveredIndex;
  }
  const material = patch.materials[top ? suit.extras.tops[top] : suit.material];
  material.pbrMetallicRoughness.baseColorTexture.index += doc.textures.length;
  if (material.normalTexture) material.normalTexture.index += doc.textures.length;
  for (const texture of patch.textures) {
    texture.extensions.EXT_texture_webp.source += doc.images.length;
    doc.textures.push(texture);
  }
  for (const image of patch.images) {
    image.bufferView += viewOffset;
    doc.images.push(image);
  }
  if (top) {
    suit.material = doc.materials.push(material) - 1;
    suit.extras = { part: 'Cotton', top };
    mesh.primitives.push(suit);
  } else {
    suit.material = mesh.primitives[old].material;
    doc.materials[suit.material] = material;
    mesh.primitives[old] = suit;
  }
  return extra;
}

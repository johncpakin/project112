import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { AnimationMixer, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { garmentIds, outfits } from '../../src/enemies/hollowWardrobe.js';
import { optionsFor, selectedGLB } from './hollow.js';

const root = new URL('../../public/models/characters/', import.meta.url);
async function read(path) {
  return Uint8Array.from(await readFile(new URL(path, root))).buffer;
}
function unpack(buffer) {
  const size = new DataView(buffer).getUint32(12, true);
  return JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 20, size)));
}
const source = await read('hollow.glb');
const original = unpack(source);
const joints = (doc) => doc.skins[0].joints.map((i) => doc.nodes[i].name);
for (const id of garmentIds) {
  test(id + ' fits every build, exports on the original skeleton and animates with it', async () => {
    const garment = await read('outfits/' + id + '.glb');
    const patch = unpack(garment);
    assert.deepEqual(joints(patch), joints(original));
    assert.deepEqual(patch.meshes[0].extras.targetNames, original.meshes[0].extras.targetNames);
    const buffer = selectedGLB(source, { build: 2, mouth: 1, injury: 1, skin: 1, eyes: 2 }, id, garment);
    const doc = unpack(buffer);
    const { mesh, options } = optionsFor(doc);
    const body = mesh.primitives[0];
    const piece = mesh.primitives.at(-1);
    assert.equal(mesh.primitives.length, 5);
    assert.equal(doc.skins.length, 1);
    assert.equal(doc.animations.length, 16);
    assert.equal(piece.extras.outfit, id);
    assert.equal(doc.materials[piece.material].name, outfits[id]);
    if (piece.extras.sleeves === 'long') assert.equal(body.indices, piece.extras.coveredIndex);
    for (const view of doc.bufferViews) {
      assert.ok(view.byteOffset + view.byteLength <= doc.buffers[0].byteLength);
    }
    // Keep the original skinned data and clips, skip DOM image decoding in Node.
    const end = 20 + new DataView(buffer).getUint32(12, true);
    doc.materials = doc.materials.map(({ name }) => ({ name }));
    const raw = new Uint8Array(buffer);
    raw.fill(32, 20, end);
    raw.set(new TextEncoder().encode(JSON.stringify(doc)), 20);
    const { scene, animations } = await new GLTFLoader().parseAsync(buffer, '');
    let outfit;
    scene.traverse((o) => { if (o.isSkinnedMesh && o.material.name === outfits[id]) outfit = o; });
    const { position, skinWeight, skinIndex } = outfit.geometry.attributes;
    const positions = outfit.geometry.morphAttributes.position;
    for (let i = 0; i < position.count; i++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) {
        const weight = skinWeight.getComponent(i, k);
        assert.ok(weight >= 0 && weight <= 1 && skinIndex.getComponent(i, k) < 65);
        sum += weight;
      }
      assert.ok(Math.abs(sum - 1) < 1e-5);
    }
    const mixer = new AnimationMixer(scene);
    const v = new Vector3();
    for (const build of options.build) {
      outfit.morphTargetInfluences.fill(0);
      if (build !== 'Lean') outfit.morphTargetInfluences[outfit.morphTargetDictionary[build]] = 1;
      for (const clip of animations) {
        mixer.clipAction(clip).play();
        mixer.setTime(clip.duration * 0.4);
        scene.updateMatrixWorld(true);
        for (let i = 0; i < position.count; i += 5) {
          outfit.getVertexPosition(i, v).applyMatrix4(outfit.matrixWorld);
          assert.ok(v.length() < 4, build + ' ' + clip.name);
        }
        mixer.stopAllAction();
      }
    }
    assert.equal(positions.length, mesh.weights.length);
  });
}

test('Layer exports omit only the chosen pieces, with the original rig and exposed torso', async () => {
  const cotton = await read('outfits/tops.glb');
  assert.deepEqual(joints(unpack(cotton)), joints(original));
  for (const id of ['crew', 'backwoods', 'road', 'patrol', 'medic', 'ranger', 'logger']) {
    const garment = id === 'crew' ? null : await read('outfits/' + id + '.glb');
    const file = garment ? unpack(garment) : original;
    const piece = file.meshes[0].primitives.at(-1);
    const { hatRange, topCount } = piece.extras;
    const size = file.accessors[piece.indices].count;
    const variants = topCount ? ['bare', 'torn', 'tank', 'ash', 'rust'] : ['original'];
    for (const top of variants) {
      const packed = selectedGLB(source, { build: 4, mouth: 2 }, id, garment, { top, cap: 'off' }, cotton);
      const doc = unpack(packed);
      const { primitives: parts, weights } = doc.meshes[0];
      const extra = top !== 'bare' && top !== 'original';
      assert.equal(parts.length, extra ? 6 : 5);
      assert.equal(doc.skins.length, 1);
      assert.equal(doc.animations.length, 16);
      assert.equal(doc.buffers[0].byteLength + 28 + new DataView(packed).getUint32(12, true), packed.byteLength);
      assert.equal(doc.accessors[parts[4].indices].count,
        size - (topCount ?? 0) - (hatRange ? hatRange[1] - hatRange[0] : 0));
      if (topCount) assert.equal(parts[0].indices, parts[0].extras.upperIndex);
      if (extra) {
        const shirt = parts[5];
        assert.equal(shirt.extras.top, top);
        assert.equal(shirt.targets.length, weights.length);
        const mat = doc.materials[shirt.material];
        assert.equal(mat.alphaMode, 'MASK');
        const texture = doc.textures[mat.pbrMetallicRoughness.baseColorTexture.index];
        assert.equal(doc.images[texture.extensions.EXT_texture_webp.source].name, mat.name);
      }
    }
  }
});

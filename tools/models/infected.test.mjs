import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { AnimationMixer, Box3, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

import { optionsFor, selectedGLB } from './hollow.js';

const file = await readFile(new URL('../../public/models/characters/hollow.glb', import.meta.url));
const end = file.readUInt32LE(12) + 20;
const doc = JSON.parse(file.subarray(20, end));
test('Hollow retains one full body, a single rig and the original animation set', () => {
  assert.equal(doc.skins.length, 1);
  assert.equal(doc.meshes.length, 1);
  const { mesh, options, groups } = optionsFor(doc);
  assert.deepEqual(options, {
    build: ['Lean', 'Gaunt', 'Medium', 'Stocky', 'Bloated'], mouth: ['Snarl', 'Clench', 'Gape'],
    skin: ['Original', 'Rime', 'Cinder'], eyes: ['Amber', 'Clouded', 'Bloodshot'],
    injury: ['Intact', 'Brow', 'Torn ear'],
  });
  assert.deepEqual(mesh.primitives.map((p) => doc.materials[p.material].name), ['Body', 'Head', 'Eyes', 'Teeth', 'Trail crew']);
  for (const p of mesh.primitives) assert.equal(p.targets.length, mesh.extras.targetNames.length);
  for (const { primitive, indices } of groups) {
    const textures = indices.map((i) => doc.materials[i].pbrMetallicRoughness.baseColorTexture.index);
    assert.equal(new Set(textures).size, 3);
    assert.equal(primitive.material, indices[0]);
  }
  const [skin, , , , gear] = mesh.primitives;
  const triangles = mesh.primitives.reduce((n, p) => n + doc.accessors[p.indices].count / 3, 0);
  assert.ok(triangles < 38000);
  const covered = doc.accessors[skin.extras.fullIndex].count - doc.accessors[skin.indices].count;
  assert.ok(covered > 0);
  assert.equal(triangles + (covered - doc.accessors[gear.indices].count) / 3, 34048);
  assert.equal(doc.materials[gear.material].alphaMode, 'MASK');
  assert.deepEqual(gear.extras.pieces, ['Shirt', 'Jeans', 'Lace-ups']);
  assert.equal(doc.animations.length, 16);
  for (const image of doc.images) {
    const view = doc.bufferViews[image.bufferView];
    const offset = end + 8 + view.byteOffset;
    assert.equal(file.toString('ascii', offset + 8, offset + 12), 'WEBP');
    assert.ok(offset + view.byteLength <= file.length);
  }
});

test('The five controls are independent in every combination', () => {
  const { options, weights } = optionsFor(doc);
  let combinations = [{}];
  for (const [key, labels] of Object.entries(options)) {
    combinations = combinations.flatMap((choice) => labels.map((_, i) => ({ ...choice, [key]: i })));
  }
  const results = new Set();
  for (const choice of combinations) {
    const row = weights(choice);
    let offset = 0;
    for (const key of ['build', 'mouth', 'injury']) {
      const expected = options[key].slice(1).map((_, i) => Number(i + 1 === choice[key]));
      assert.deepEqual(row.slice(offset, offset + expected.length), expected);
      offset += expected.length;
    }
    results.add([choice.skin, choice.eyes, ...row].join(','));
  }
  assert.equal(results.size, 405);
});

test('Selected GLBs retain their defaults, clips and original binary payload', () => {
  const source = Uint8Array.from(file).buffer;
  const { groups, weights } = optionsFor(doc);
  for (let i = 0; i < 15; i++) {
    const choice = { build: i % 5, skin: Math.floor(i / 5), eyes: (i + 1) % 3,
      mouth: Math.floor(i / 5), injury: (i + 2) % 3 };
    const packed = Buffer.from(selectedGLB(source, choice));
    const split = packed.readUInt32LE(12) + 20;
    assert.equal(packed.readUInt32LE(8), packed.length);
    assert.equal(split % 4, 0);
    const model = JSON.parse(packed.subarray(20, split));
    const result = optionsFor(model);
    assert.deepEqual(result.mesh.weights, weights(choice));
    for (const [j, group] of groups.entries()) {
      assert.equal(result.groups[j].primitive.material, group.indices[choice[group.key]]);
    }
    assert.equal(model.animations.length, 16);
    assert.ok(file.subarray(end).equals(packed.subarray(split)));
  }
});

test('Body-only export restores every covered face and omits the outfit', () => {
  const glb = Buffer.from(selectedGLB(Uint8Array.from(file).buffer, { build: 4 }, 'study'));
  const model = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)));
  const { mesh } = optionsFor(model);
  assert.equal(mesh.primitives.length, 4);
  assert.equal(mesh.weights[mesh.extras.targetNames.indexOf('Bloated')], 1);
  assert.equal(mesh.primitives.reduce((n, p) => n + model.accessors[p.indices].count / 3, 0), 34048);
});

test('Skin weights and animated bounds remain valid through all clips', async () => {
  // Use the real Three.js skinning path without a browser image decoder.
  const skeletonOnly = structuredClone(doc);
  skeletonOnly.materials = doc.materials.map(({ name }) => ({ name }));
  const binary = Uint8Array.from(file);
  binary.fill(32, 20, end);
  binary.set(new TextEncoder().encode(JSON.stringify(skeletonOnly)), 20);
  const { scene, animations } = await new GLTFLoader().parseAsync(binary.buffer, '');
  const meshes = [];
  scene.traverse((m) => {
    if (!m.isSkinnedMesh) return;
    meshes.push(m);
    const { skinIndex, skinWeight } = m.geometry.attributes;
    const used = new Set();
    for (let i = 0; i < skinWeight.count; i++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) {
        const bone = m.skeleton.bones[skinIndex.getComponent(i, k)];
        const weight = skinWeight.getComponent(i, k);
        assert.ok(bone && weight >= 0);
        if (weight > 0) used.add(bone.name);
        sum += weight;
      }
      assert.ok(Math.abs(1 - sum) < 1e-5);
    }
    if (m.material.name === 'Body') {
      assert.equal([...used].filter((n) => /Hand\w+[123]$/.test(n)).length, 30);
    }
  });
  assert.equal(meshes.length, 5);
  const body = meshes.find((m) => m.material.name === 'Body');
  for (const mesh of meshes) {
    const p = mesh.geometry.attributes.position;
    for (const [id, delta] of mesh.geometry.morphAttributes.position.entries()) {
      let max = 0;
      for (let i = 0; i < p.count; i++) {
        const d = new Vector3().fromBufferAttribute(delta, i);
        max = Math.max(max, d.length());
        const y = p.getY(i);
        if (id >= 4) {
          if (y < 1.46 || ['Eyes', 'Trail crew'].includes(mesh.material.name)) assert.equal(d.length(), 0);
          continue;
        }
        if (id === 3) {
          if (['Eyes', 'Teeth'].includes(mesh.material.name)) assert.equal(d.length(), 0);
          continue;
        }
        if ((mesh !== body && mesh.material.name !== 'Trail crew') ||
            (mesh === body && y >= 1.53) || Math.abs(p.getX(i)) >= 0.69 || y < 0.15) {
          assert.equal(d.length(), 0);
        }
        if (y < 0.9) assert.ok(Math.abs(d.y) < 1e-5);
      }
      if (mesh === body || mesh.material.name === 'Trail crew') {
        if (id < 3) assert.ok(max > 0.01 && max < 0.08);
        if (id === 3) assert.ok(max > 0.15 && max < 0.26);
      }
      if (mesh.material.name === 'Head' && id === 3) assert.ok(max > 0.025);
      if (mesh.material.name === 'Teeth' && [4, 5].includes(id)) assert.ok(max > 0.008);
      if (mesh.material.name === 'Head' && id >= 6) assert.ok(max > 0.002);
    }
  }
  const mixer = new AnimationMixer(scene);
  const bounds = new Box3();
  const point = new Vector3();
  const { weights } = optionsFor(doc);
  for (let i = 0; i < 5; i++) {
    const w = weights({ build: i, mouth: i % 3, injury: i % 3 });
    for (const mesh of meshes) mesh.morphTargetInfluences.splice(0, w.length, ...w);
    for (const clip of animations) {
      mixer.clipAction(clip).play();
      for (const t of [0, 0.25, 0.5, 0.75, 0.99]) {
        mixer.setTime(t * clip.duration);
        scene.updateMatrixWorld(true);
        bounds.makeEmpty();
        for (const mesh of meshes) {
          for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
            bounds.expandByPoint(mesh.getVertexPosition(i, point).applyMatrix4(mesh.matrixWorld));
          }
        }
        const span = bounds.getSize(point).length();
        assert.ok(span > 1 && span < 3, clip.name + ' at ' + t);
      }
      mixer.stopAllAction();
    }
  }
});

// Rebuild from the smaller GLBs in assets/raw/landmarks. Tools stay out of the game bundle.
// npm install --prefix /tmp/zf-landmark-tools @gltf-transform/{core,extensions,functions}@4.5.1 meshoptimizer@1.2.0 sharp@0.34.5
// NODE_PATH=/tmp/zf-landmark-tools/node_modules node tools/landmarks.mjs
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
const require = createRequire(import.meta.url);
const { NodeIO } = require('@gltf-transform/core');
const { ALL_EXTENSIONS } = require('@gltf-transform/extensions');
const { prune, dedup, weld, simplify, quantize, textureCompress, flatten, join } = require('@gltf-transform/functions');
const { MeshoptSimplifier } = require('meshoptimizer');
const sharp = require('sharp');
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const dest = 'public/models/landmarks';
await mkdir(dest, { recursive: true });
await MeshoptSimplifier.ready;
let credits = '# Forest landmarks\n\nAdapted from the following models under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).\n\n';
for (const [name, source] of [
  ['bunker', 'sci-fi_bunker (1)'],
  ['ash-house', 'town_house'],
  ['relay-station', 'abandoned_soviet_gas_station'],
  ['hornet', 'abandoned_car_-_hudson_hornet'],
]) {
  const doc = await io.read('assets/raw/landmarks/' + source + '.glb');
  const root = doc.getRoot();
  const { title, author, source: url } = root.getAsset().extras;
  credits += `- [${title}](${url}) by ${author}\n`;
  // A low railing spans the whole apron of the original wall section.
  if (name === 'bunker') {
    for (const m of root.listMeshes()) {
      if (/^(Line|Cylinder|Box(?!00[1-3]))/.test(m.getName())) m.dispose();
    }
  }
  for (const m of root.listMaterials()) {
    m.setMetallicRoughnessTexture(null).setNormalTexture(null).setOcclusionTexture(null)
      .setMetallicFactor(0.05).setRoughnessFactor(0.91);
    // A cutout keeps the car windows legible without sorting whole body panels.
    if (name === 'hornet') m.setAlphaMode('MASK').setAlphaCutoff(0.4);
  }
  await doc.transform(prune(), dedup(), flatten(), join(), weld());
  if (name === 'ash-house') await doc.transform(simplify({simplifier: MeshoptSimplifier, ratio: 0.24, error: 0.004}));
  const size = name === 'hornet' ? 1024 : 768;
  await doc.transform(quantize({ quantizePosition: 14, quantizeTexcoord: 14 }),
    textureCompress({encoder: sharp, targetFormat:'webp', resize:[size,size], quality:83}), prune());
  const out = await io.writeBinary(doc);
  await writeFile(dest + '/' + name + '.glb', out);
  console.log(name, out.length, 'bytes', root.listMeshes().flatMap(m => m.listPrimitives()).reduce((s,p)=>s+p.getIndices().getCount()/3,0), 'triangles');
}
await writeFile(dest + '/CREDITS.md', credits + '\nChanges include geometry optimization, simplified materials, WebP textures and in-game scaling. The townhouse also uses a reduced mesh. The bunker railings were removed to make room for the new sliding doors. The hangar is original game geometry and uses the existing [camp texture sets](../../textures/CREDITS.md).\n');

// usage: node tools/glbinfo.mjs file.glb  — quick structural summary of a GLB
import fs from 'fs';
const b = fs.readFileSync(process.argv[2]);
const j = JSON.parse(b.slice(20, 20 + b.readUInt32LE(12)).toString());
console.log('nodes', j.nodes?.length, 'meshes', j.meshes?.length, 'skins', j.skins?.length ?? 0, 'mats', j.materials?.length, 'images', j.images?.length, 'anims', (j.animations || []).map(a => a.name));
let tris = 0; for (const m of j.meshes || []) for (const p of m.primitives) tris += j.accessors[p.indices ?? p.attributes.POSITION].count / 3;
console.log('tris', Math.round(tris), '| materials:', j.materials?.map(m => m.name).join(', '));
console.log('mesh nodes:', j.nodes.filter(n => n.mesh !== undefined).map(n => n.name).slice(0, 120).join(' | '));

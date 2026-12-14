// Clip merge check: every pre-existing clip in the three zombie GLBs is unchanged (same tracks, times,
// values) vs a backup dir, the new set-2 clips are present on every character, manifest entries of the
// old clips are identical.   node tools/boss_sim/t_clips.mjs <backupDir>
import { ROOT } from './shim.mjs';
import fs from 'fs';
import { check, summary } from './harness.mjs';
const { GLTFLoader } = await import(ROOT + '/node_modules/three/examples/jsm/loaders/GLTFLoader.js');
const bak = process.argv[2];
const NEW = ['agonize', 'attack_2', 'stand_up', 'transition'];
async function load(f) {
  const b = fs.readFileSync(f);
  const w = console.warn; console.warn = () => {};
  const g = await new GLTFLoader().parseAsync(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), '');
  console.warn = w; return g;
}
for (const f of ['zombie.glb', 'zombie_deadman.glb', 'zombie_boss.glb']) {
  const now = await load(`${ROOT}/public/models/${f}`);
  const names = now.animations.map((c) => c.name);
  check(`${f}: has new clips`, NEW.every((n) => names.includes(n)), names.join(' '));
  if (!bak) continue;
  const old = await load(`${bak}/${f}`);
  let same = true, why = '';
  for (const oc of old.animations) {
    const nc = now.animations.find((c) => c.name === oc.name);
    if (!nc || nc.duration !== oc.duration || nc.tracks.length !== oc.tracks.length) { same = false; why = oc.name; continue; }
    for (let i = 0; i < oc.tracks.length; i++) {
      const a = oc.tracks[i], b = nc.tracks[i];
      if (a.name !== b.name || a.times.length !== b.times.length || a.values.some((v, j) => v !== b.values[j])) { same = false; why = `${oc.name} ${a.name}`; }
    }
  }
  check(`${f}: ${old.animations.length} old clips identical`, same, why);
  let meshSame = true;
  old.scene.traverse((o) => { if (o.isMesh) { const m = now.scene.getObjectByName(o.name); if (!m || m.geometry.attributes.position.count !== o.geometry.attributes.position.count) meshSame = false; } });
  check(`${f}: meshes unchanged`, meshSame);
  for (const n of NEW) { const c = now.animations.find((x) => x.name === n); console.log(`     ${n} ${c.duration.toFixed(3)} s, ${c.tracks.length} tracks`); }
  console.log(`     size ${(fs.statSync(`${bak}/${f}`).size / 1e6).toFixed(2)} -> ${(fs.statSync(`${ROOT}/public/models/${f}`).size / 1e6).toFixed(2)} MB`);
}
if (bak) {
  const mo = JSON.parse(fs.readFileSync(`${bak}/zombie.anims.json`)), mn = JSON.parse(fs.readFileSync(`${ROOT}/public/models/zombie.anims.json`));
  for (const k of Object.keys(mo.characters)) {
    const oldC = mo.characters[k].clips, newC = mn.characters[k].clips;
    check(`manifest ${k}: old clip entries identical`, oldC.every((c) => JSON.stringify(c) === JSON.stringify(newC.find((x) => x.name === c.name))));
    check(`manifest ${k}: new entries`, NEW.every((n) => newC.some((x) => x.name === n)));
    const { clips, ...restO } = mo.characters[k]; const { clips: c2, ...restN } = mn.characters[k];
    check(`manifest ${k}: non-clip fields identical`, JSON.stringify(restO) === JSON.stringify(restN));
  }
  check('manifest top-level clips = ch10', JSON.stringify(mn.clips) === JSON.stringify(mn.characters.ch10.clips));
}
summary();

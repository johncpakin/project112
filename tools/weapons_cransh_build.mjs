// Build the runtime GLBs for Cransh's first-person arms+gun packs (docs/WEAPONS.md §1b).
//
//   node tools/weapons_cransh_build.mjs [ak smg shotgun sniper fn502 ...]   (default: all)
//
// The raw downloads in assets/raw/weapons/cransh/ are only read (never executed / never cwd).
// Pipeline per pack (skeleton, skins, meshes and animation keys are not edited):
//  1. JSON-level patch (this script): normalise the root scale so the rig is in metres with the
//     eye at the arms' shoulder origin (like fps_pistol.glb), rename clips to the common
//     vocabulary, add Muzzle / Ejection marker nodes under the gun-body bone, detach the
//     authoring-only empties (Camera / Sun / Area), drop unused TEXCOORD_1/2 attributes, and name
//     every image `arms_*` or `gun_*` so the resize step can treat them differently.
//  2. @gltf-transform/cli: metalrough (spec/gloss packs only), resize arms <=1024 (AK <=2048) / gun <=2048,
//     resample (drops only redundant keys, lossless within 1e-5), prune (keeps leaf markers), webp.
// Output: public/models/weapons/<out>.glb. Intermediate files: assets/raw/weapons/cransh/_build/.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RAW = path.join(ROOT, 'assets/raw/weapons/cransh');
const TMP = path.join(RAW, '_build');
const OUT = path.join(ROOT, 'public/models/weapons');
fs.mkdirSync(TMP, { recursive: true });

// ---------------------------------------------------------------- per-pack specs
// rootScale: factor applied to the top Sketchfab_model node (normalises the whole rig).
// markers: gun-bone-local positions (metres after normalisation), measured with tools/weapons_lab.*.
export const PACKS = {
  ak: {
    src: fs.existsSync(path.join(RAW, 'ak74m/source-4k.glb')) ? 'ak74m/source-4k.glb' : 'ak74m/fps_ak-74m_animations.glb',
    out: 'ak74m.glb', armTex: 2048,
    rootScale: 1 / 1.9919506311416626,       // Sketchfab auto-normalised x1.99; back to the pistol rig's metres
    arms: ['arms'], gunBone: 'PBody_058',
    rename: {
      'Rig|AK_Idle': 'idle', 'Rig|AK_Draw': 'draw', 'Rig|AK_Walk': 'walk', 'Rig|AK_Run': 'run', 'Rig|AK_Shot': 'fire',
      'Rig|AK_Reload': 'reload', 'Rig|AK_Reload_var2': 'reload_alt', 'Rig|AK_Reload_full': 'reload_full',
    },
    markers: { Muzzle: [0, 0.7263, 0.0019], Ejection: [-0.016, -0.02, -0.03] }, // PBody: +Y muzzle, -Z up, -X right
  },
  smg: {
    src: 'smg/smg_fps_animations.glb', out: 'smg.glb',
    rootScale: 1 / 1.9801064729690552,
    arms: ['arms'], gunBone: 'PBody_058',
    rename: {
      'Rig|KDW_DPose_Idle': 'idle', 'Rig|KDW_Draw': 'draw', 'Rig|KDW_Ispect': 'inspect', 'Rig|KDW_Reload_fast': 'reload',
      'Rig|KDW_Reload_full': 'reload_full', 'Rig|KDW_Run': 'run', 'Rig|KDW_Shot': 'fire', 'Rig|KDW_Walk': 'walk',
    },
    markers: { Muzzle: [0, 0.1502, 0.3389], Ejection: [-0.016, 0.165, 0.03] },   // PBody: +Z muzzle, +Y up, -X right
  },
  shotgun: {
    src: 'benelli_m4/fps_benelli_m4_animations.glb', out: 'benelli_m4.glb',
    // Different arms (sleeve + glove) in odd units: upper arm 11.28 units. Normalised so the hand spacing
    // matches the AK rig (0.481 m at idle t=0) -> gun 1.04 m long, upper arm 0.32 m.
    rootScale: 0.0282,
    // The three meshes skinned to Main_054 store positions in cm while the skin is in m: x0.01 puts the
    // gun in the hands (verified in renders). Only vertex positions change; skin/IBMs/animation untouched.
    meshScale: { scale: 0.01, meshes: ['benelli_m4_TTI_Benelli_M4_0_TTI_Benelli_M4_0', 'benelli_m4_TTI_Benelli_M4_0_matchsaverz_0', 'benelli_m4_TTI_Benelli_M4_0_12gauge_0'] },
    arms: ['sleeve_st6_generalist', 'glove_hardknuckle'], gunBone: 'Main_054',
    rename: {
      'Rig|M4_Idle': 'idle', 'Rig|M4_Walk': 'walk', 'Rig|M4_Run': 'run', 'Rig|M4_Fire': 'fire',
      'Rig|M4_Fire_LastRoundCheck': 'fire_last', 'Rig|M4_ReloadOne_type1': 'reload_one', 'Rig|M4_ReloadFull_type1': 'reload_full',
      'Rig|M4_ReloadOne_type2': 'reload_one_alt',
    },
    markers: { Muzzle: [0, 1.535, -0.008], Ejection: [-0.05, 0.02, -0.03] },     // Main (x0.322 m/unit): +Y muzzle, -Z up, -X right
  },
  sniper: {
    src: 'sniper/fps_animations_sniper_rifle_1k.glb', out: 'sniper.glb',
    rootScale: 1,
    arms: ['arms'], gunBone: 'Body_057',
    rename: {
      'Rig|SRifle_Shot_nosight': 'fire', 'Rig|SRifle_Shot_sight': 'fire_scoped', 'Rig|SRifle_Walk': 'walk', 'Rig|SRifle_Idle': 'idle',
      'Rig|SRifle_Reload': 'reload', 'Rig|SRifle_Reload_Full': 'reload_full',
    },
    markers: { Muzzle: [0.0001, 0.6272, 0.3544], Ejection: [-0.015, 0.2, 0.03] }, // Body: tilted bone; muzzle found along the barrel's PCA axis
  },
  fn502: {
    src: 'fn502/fps_animations_fn_502_tactical_4k.glb', out: 'fn502.glb',
    rootScale: 1,
    arms: ['arms'], gunBone: 'Main_057', specGloss: true,
    rename: {
      'Armature|FN_Walk': 'walk', 'Armature|FN_Run': 'run', 'Armature|FN_Shot': 'fire', 'Armature|FN_Reload': 'reload', 'Armature|FN_ReloadFull': 'reload_full',
    },
    markers: { Muzzle: [0, -0.0646, 0.0265], Ejection: [-0.009, 0.03, 0.035] },  // Main: -Y muzzle, +Z up, -X right
  },
};
const DETACH = /^(Camera|Sun|Area)$/;

// ---------------------------------------------------------------- GLB io
function readGlb(p) {
  const raw = fs.readFileSync(p);
  if (raw.toString('ascii', 0, 4) !== 'glTF') throw new Error('not a GLB: ' + p);
  const jlen = raw.readUInt32LE(12);
  return { json: JSON.parse(raw.subarray(20, 20 + jlen).toString('utf8')), rest: raw.subarray(20 + jlen) };
}
function writeGlb(p, json, rest) {
  let js = Buffer.from(JSON.stringify(json), 'utf8');
  if (js.length % 4) js = Buffer.concat([js, Buffer.alloc(4 - (js.length % 4), 0x20)]);
  const head = Buffer.alloc(20);
  head.write('glTF', 0, 'ascii'); head.writeUInt32LE(2, 4); head.writeUInt32LE(20 + js.length + rest.length, 8);
  head.writeUInt32LE(js.length, 12); head.write('JSON', 16, 'ascii');
  fs.writeFileSync(p, Buffer.concat([head, js, rest]));
}

function patch(spec, inPath, outPath, { markers = true } = {}) {
  const { json: G, rest } = readGlb(inPath);
  const log = [];
  // 1. root scale
  if (spec.rootScale !== 1) {
    const n0 = G.nodes[G.scenes[G.scene ?? 0].nodes[0]];
    if (!n0.matrix) throw new Error('root has no matrix');
    for (let i = 0; i < 12; i++) if (i % 4 !== 3) n0.matrix[i] *= spec.rootScale;
    log.push(`root ${n0.name} scaled x${spec.rootScale.toFixed(5)}`);
  }
  // 1b. vertex-unit fix: meshes whose POSITION data is in a different unit than their skin's
  //     inverse bind matrices (Benelli pack: the gun meshes are in cm, x100 too big in three.js/spec)
  let bin = rest;
  if (spec.meshScale) {
    bin = Buffer.from(rest); // writable copy (chunk header stays at 0..7)
    const done = new Set();
    for (const m of G.meshes) {
      if (!spec.meshScale.meshes.includes(m.name)) continue;
      for (const pr of m.primitives) {
        const ai = pr.attributes.POSITION;
        if (done.has(ai)) continue;
        done.add(ai);
        const a = G.accessors[ai], bv = G.bufferViews[a.bufferView];
        if (a.componentType !== 5126 || a.sparse) throw new Error('unexpected POSITION accessor');
        const stride = bv.byteStride ?? 12, base = 8 + (bv.byteOffset ?? 0) + (a.byteOffset ?? 0);
        const k = spec.meshScale.scale;
        for (let i = 0; i < a.count; i++) for (let c = 0; c < 3; c++) {
          const o = base + i * stride + c * 4;
          bin.writeFloatLE(bin.readFloatLE(o) * k, o);
        }
        a.min = a.min.map((v) => v * k); a.max = a.max.map((v) => v * k);
      }
      log.push(`mesh ${m.name}: POSITION x${spec.meshScale.scale}`);
    }
    for (const n of spec.meshScale.meshes) if (!G.meshes.some((m) => m.name === n)) throw new Error('meshScale: no mesh ' + n);
  }
  // 2. clips
  for (const a of G.animations) {
    if (spec.rename[a.name]) a.name = spec.rename[a.name];
    else log.push('! unrenamed clip ' + a.name);
  }
  // 3. detach authoring empties
  for (const n of G.nodes) {
    if (!n.children) continue;
    const keep = n.children.filter((c) => !DETACH.test(G.nodes[c].name ?? ''));
    if (keep.length !== n.children.length) { log.push(`detached ${n.children.filter((c) => !keep.includes(c)).map((c) => G.nodes[c].name)}`); n.children = keep; }
  }
  // 4. drop TEXCOORD_1/2 when no material samples them
  const usesUv = (k) => JSON.stringify(G.materials).includes(`"texCoord":${k}`);
  for (const m of G.meshes) for (const pr of m.primitives) for (const k of [1, 2, 3]) {
    if (pr.attributes[`TEXCOORD_${k}`] !== undefined && !usesUv(k)) delete pr.attributes[`TEXCOORD_${k}`];
  }
  // 5. image names by material group
  const texOf = (o, acc = []) => { if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) { if (k.endsWith('Texture') && v && v.index !== undefined) acc.push([k, v.index]); else texOf(v, acc); } return acc; };
  const named = new Set();
  for (const m of G.materials) {
    const group = spec.arms.includes(m.name) ? 'arms' : 'gun';
    for (const [slot, ti] of texOf(m)) {
      const src = G.textures[ti].source;
      if (named.has(src)) continue;
      named.add(src);
      G.images[src].name = `${group}_${m.name.replace(/[^\w]+/g, '')}_${slot.replace('Texture', '')}`;
    }
  }
  // 6. markers
  if (markers && spec.markers) {
    const bi = G.nodes.findIndex((n) => n.name === spec.gunBone);
    if (bi < 0) throw new Error('gun bone not found ' + spec.gunBone);
    for (const [name, t] of Object.entries(spec.markers)) {
      G.nodes.push({ name, translation: t });
      (G.nodes[bi].children ??= []).push(G.nodes.length - 1);
      log.push(`marker ${name} -> ${spec.gunBone} (${t.join(', ')})`);
    }
  }
  G.asset.extras = { ...(G.asset.extras ?? {}), modified: 'zombieForest tools/weapons_cransh_build.mjs: root scale, clip names, markers, texture resize/WebP, metal-rough' };
  writeGlb(outPath, G, bin);
  return log;
}

function cli(...args) {
  const r = spawnSync('npx', ['-y', '@gltf-transform/cli', ...args], { cwd: ROOT, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`gltf-transform ${args[0]} failed:\n${r.stderr}\n${r.stdout}`);
}

const want = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const noMarkers = process.argv.includes('--no-markers');
for (const [id, spec] of Object.entries(PACKS)) {
  if (want.length && !want.includes(id)) continue;
  const src = path.join(RAW, spec.src);
  const t = (s) => path.join(TMP, `${id}_${s}.glb`);
  console.log(`== ${id}: ${spec.src}`);
  // spec/gloss -> metal/rough first, so the textures it generates get named by the patch below
  let input = src;
  if (spec.specGloss) { cli('metalrough', src, t('0mr')); input = t('0mr'); }
  for (const l of patch(spec, input, t('1patch'), { markers: !noMarkers })) console.log('  ' + l);
  let cur = t('1patch');
  const step = (name, ...args) => { const o = t(name); cli(args[0], cur, o, ...args.slice(1)); cur = o; };
  const gunMax = String(spec.gunTex ?? 2048);
  step('3rg', 'resize', '--pattern', 'gun_*', '--width', gunMax, '--height', gunMax);
  const armMax = String(spec.armTex ?? 1024);
  step('4ra', 'resize', '--pattern', 'arms_*', '--width', armMax, '--height', armMax);
  step('5rs', 'resample', '--tolerance', '0.00001');
  step('6pr', 'prune', '--keep-leaves', 'true', '--keep-attributes', 'true');
  const out = path.join(OUT, spec.out);
  cli('webp', cur, out, '--quality', '88');
  console.log(`  -> ${path.relative(ROOT, out)}  ${(fs.statSync(out).size / 1e6).toFixed(2)} MB`);
}

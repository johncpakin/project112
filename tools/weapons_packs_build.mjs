// Turn downloaded first-person packs (arms, gun and the animator's own clips) into game rigs.
//   node tools/weapons_packs_build.mjs [auto mp5 uzi ...]
// Raw files live in assets/raw/weapons/packs/<id>.glb and are only read. Output:
// public/models/weapons/packs/<id>.glb, in metres, with the player's eye at the origin looking down +Z.
//
// The motion is never re-posed: each clip is sampled and only bones that move a visible vertex are kept
// (the Uzi pack ships a 1,072 bone body). Bones stay parented to their nearest kept ancestor.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as T from 'three';
import { PACKS } from './weapons_packs.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RAW = path.join(ROOT, 'assets/raw/weapons/packs'), TMP = path.join(RAW, '_build'), OUT = path.join(ROOT, 'public/models/weapons/packs');
for (const d of [TMP, OUT]) fs.mkdirSync(d, { recursive: true });
const cli = (...args) => {
  const r = spawnSync('npx', ['-y', '@gltf-transform/cli', ...args], { cwd: ROOT, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`gltf-transform ${args[0]} failed:\n${r.stderr}\n${r.stdout}`);
};
const TYPES = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
const SIZE = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

export function read(file) {
  const raw = fs.readFileSync(file), n = raw.readUInt32LE(12), json = JSON.parse(raw.toString('utf8', 20, 20 + n));
  const bin = raw.subarray(28 + n);
  const get = (i) => {
    const a = json.accessors[i], v = json.bufferViews[a.bufferView], A = TYPES[a.componentType], w = SIZE[a.type], b = A.BYTES_PER_ELEMENT;
    const out = new A(a.count * w), stride = v.byteStride ?? w * b, view = new DataView(bin.buffer, bin.byteOffset + (v.byteOffset ?? 0) + (a.byteOffset ?? 0));
    const pull = { 5120: 'getInt8', 5121: 'getUint8', 5122: 'getInt16', 5123: 'getUint16', 5125: 'getUint32', 5126: 'getFloat32' }[a.componentType];
    for (let k = 0; k < a.count; k++) for (let c = 0; c < w; c++) out[k * w + c] = view[pull](k * stride + c * b, true);
    return { data: out, w, count: a.count, normalized: a.normalized, type: a.type, componentType: a.componentType };
  };
  return { json, bin, get };
}

/** Live node tree plus a sampler that poses it at any time of any clip. */
export function stage(g) {
  const { json } = g;
  const nodes = json.nodes.map((n, i) => {
    const o = new T.Object3D();
    o.name = n.name ?? 'node_' + i;
    o.userData.i = i;
    if (n.matrix) o.applyMatrix4(new T.Matrix4().fromArray(n.matrix));
    else {
      if (n.translation) o.position.fromArray(n.translation);
      if (n.rotation) o.quaternion.fromArray(n.rotation);
      if (n.scale) o.scale.fromArray(n.scale);
    }
    return o;
  });
  json.nodes.forEach((n, i) => n.children?.forEach((c) => nodes[i].add(nodes[c])));
  const top = new T.Group();
  json.scenes[json.scene ?? 0].nodes.forEach((i) => top.add(nodes[i]));
  const rest = nodes.map((o) => [o.position.clone(), o.quaternion.clone(), o.scale.clone()]);
  const clips = new Map(json.animations.map((a) => [a.name, a.channels.map((c) => {
    const s = a.samplers[c.sampler], t = g.get(s.input).data, v = g.get(s.output);
    return { node: c.target.node, path: c.target.path, t, v: v.data, w: v.w, mode: s.interpolation ?? 'LINEAR' };
  })]));
  const qa = new T.Quaternion(), qb = new T.Quaternion();
  function pose(name, time) {
    nodes.forEach((o, i) => { o.position.copy(rest[i][0]); o.quaternion.copy(rest[i][1]); o.scale.copy(rest[i][2]); });
    const tracks = clips.get(name);
    if (!tracks) throw new Error('no clip ' + name + ' in ' + [...clips.keys()]);
    for (const c of tracks) {
      let i = 0, hi = c.t.length - 1;
      while (i < hi && c.t[i + 1] <= time) i++;
      const j = Math.min(hi, i + 1), k = j === i || c.mode === 'STEP' ? 0 : T.MathUtils.clamp((time - c.t[i]) / (c.t[j] - c.t[i]), 0, 1);
      const cubic = c.mode === 'CUBICSPLINE' ? 3 : 1, at = (f, e) => c.v[(f * cubic + (cubic === 3 ? 1 : 0)) * c.w + e];
      const o = nodes[c.node];
      if (c.path === 'rotation') {
        qa.set(at(i, 0), at(i, 1), at(i, 2), at(i, 3)).normalize();
        o.quaternion.copy(qa.slerp(qb.set(at(j, 0), at(j, 1), at(j, 2), at(j, 3)).normalize(), k));
      } else if (c.path !== 'weights') {
        const p = c.path === 'translation' ? o.position : o.scale;
        p.set(...[0, 1, 2].map((e) => T.MathUtils.lerp(at(i, e), at(j, e), k)));
      }
    }
    top.updateMatrixWorld(true);
  }
  const duration = (name) => Math.max(...clips.get(name).map((c) => c.t[c.t.length - 1]));
  return { nodes, top, pose, duration, clips };
}

function build(id, spec) {
  let input = path.join(RAW, id + '.glb');
  if (JSON.stringify(read(input).json.extensionsUsed ?? []).includes('SpecularGlossiness')) {
    cli('metalrough', input, path.join(TMP, id + '_mr.glb'));
    input = path.join(TMP, id + '_mr.glb');
  }
  const g = read(input), { json } = g, S = stage(g);
  const chunks = [], views = [], accessors = [];
  let size = 0;
  const push = (data, type, extra = {}) => {
    const buf = Buffer.from(data.buffer, data.byteOffset, data.byteLength), pad = (4 - (size % 4)) % 4;
    if (pad) { chunks.push(Buffer.alloc(pad)); size += pad; }
    views.push({ buffer: 0, byteOffset: size, byteLength: buf.length });
    chunks.push(buf);
    size += buf.length;
    if (!type) return views.length - 1;
    const ct = Number(Object.keys(TYPES).find((k) => TYPES[k] === data.constructor));
    accessors.push({ bufferView: views.length - 1, componentType: ct, count: data.length / SIZE[type], type, ...extra });
    return accessors.length - 1;
  };
  const drop = spec.drop ?? /^$/, limb = /arm|hand|wrist|elbow|thumb|index|middle|ring|little|pink|point|palm|finger|(^|-)f_/i;

  // Which bones move something visible?
  const parts = [], used = new Set();
  json.nodes.forEach((n, i) => {
    if (n.mesh === undefined || drop.test(json.meshes[n.mesh].name) || drop.test(n.name ?? '')) return;
    for (const prim of json.meshes[n.mesh].primitives) {
      const skin = n.skin === undefined ? null : json.skins[n.skin];
      const attr = Object.fromEntries(Object.entries(prim.attributes).filter(([k]) => /^(POSITION|NORMAL|TANGENT|TEXCOORD_[01]|JOINTS_0|WEIGHTS_0|COLOR_0)$/.test(k)).map(([k, a]) => [k, g.get(a)]));
      let index = prim.indices === undefined ? Uint32Array.from({ length: attr.POSITION.count }, (_, k) => k) : Uint32Array.from(g.get(prim.indices).data);
      const material = json.materials[prim.material]?.name ?? '';
      const best = (v) => {
        let b = 0;
        for (let c = 1; c < 4; c++) if (attr.WEIGHTS_0.data[v * 4 + c] > attr.WEIGHTS_0.data[v * 4 + b]) b = c;
        return S.nodes[skin.joints[attr.JOINTS_0.data[v * 4 + b]]].name;
      };
      if (skin && spec.limbsOnly?.test(material)) {
        const keep = [];
        for (let k = 0; k < index.length; k += 3) if ([0, 1, 2].every((c) => limb.test(best(index[k + c])))) keep.push(index[k], index[k + 1], index[k + 2]);
        index = Uint32Array.from(keep);
      }
      // Leave out vertices no triangle uses any more.
      const map = new Map();
      index = index.map((v) => { if (!map.has(v)) map.set(v, map.size); return map.get(v); });
      const order = [...map.keys()];
      for (const a of Object.values(attr)) {
        const out = new a.data.constructor(order.length * a.w);
        order.forEach((v, k) => { for (let c = 0; c < a.w; c++) out[k * a.w + c] = a.data[v * a.w + c]; });
        a.data = out;
        a.count = order.length;
      }
      if (!index.length) continue;
      // Some exports store vertices in other units than the skeleton. `units` is the exact per-axis fix.
      const fix = spec.units?.find(([re]) => re.test(json.meshes[n.mesh].name))?.[1];
      if (fix) {
        attr.POSITION.data.forEach((v, k, d) => { d[k] = v * fix[k % 3]; });
        const N = attr.NORMAL?.data, v3 = new T.Vector3();
        for (let k = 0; N && k < N.length; k += 3) v3.set(N[k] * fix[0], N[k + 1] * fix[1], N[k + 2] * fix[2]).normalize().toArray(N, k);
      }
      if (skin) {
        const { JOINTS_0: J, WEIGHTS_0: W } = attr;
        for (let k = 0; k < J.data.length; k++) if (W.data[k] > 0) used.add(skin.joints[J.data[k]]);
      } else used.add(i);
      const name = json.meshes[n.mesh].name;
      if (spec.dress?.mesh.test(name)) {
        // Bare arms get a glove and a sleeve: same vertices, coloured by the bone that owns them.
        const glove = [], sleeve = [], owner = order.map((_, v) => /hand|thumb|index|middle|ring|little/i.test(best(v)));
        for (let k = 0; k < index.length; k += 3) ([0, 1, 2].filter((c) => owner[index[k + c]]).length > 1 ? glove : sleeve).push(index[k], index[k + 1], index[k + 2]);
        for (const [kind, tris] of Object.entries({ glove, sleeve })) {
          const id = json.materials.push({ name: kind, pbrMetallicRoughness: { metallicFactor: 0, ...spec.dress[kind] } }) - 1;
          parts.push({ node: i, skin, prim: { material: id }, attr, index: Uint32Array.from(tris), name: name + '_' + kind });
        }
        continue;
      }
      parts.push({ node: i, skin, prim, attr, index, name });
    }
  });
  const byName = (re) => S.nodes.findIndex((o) => re instanceof RegExp ? re.test(o.name) : o.name === re);
  for (const b of [spec.gun, ...(spec.keep ?? [])]) {
    const i = byName(b);
    if (i < 0) throw new Error(id + ': no bone ' + b);
    used.add(i);
  }
  const bones = [...used].sort((a, b) => a - b);
  const depth = (o) => (o.parent ? 1 + depth(o.parent) : 0);
  bones.sort((a, b) => depth(S.nodes[a]) - depth(S.nodes[b]));
  const parentOf = new Map(bones.map((i) => {
    let p = S.nodes[i].parent;
    while (p && !used.has(p.userData.i)) p = p.parent;
    return [i, p ? p.userData.i : null];
  }));

  // New node list: 0 = root that puts the eye at the origin.
  const nodes = [{ name: 'Rig', children: [] }], slot = new Map();
  const norm = new T.Matrix4().makeRotationY(spec.yaw ?? 0).scale(new T.Vector3().setScalar(spec.scale))
    .multiply(new T.Matrix4().makeTranslation(...spec.eye.map((v) => -v)));
  nodes[0].matrix = norm.toArray();
  for (const i of bones) {
    slot.set(i, nodes.length);
    nodes.push({ name: S.nodes[i].name });
    const p = parentOf.get(i);
    (nodes[p === null ? 0 : slot.get(p)].children ??= []).push(slot.get(i));
  }
  const local = new T.Matrix4(), p = new T.Vector3(), q = new T.Quaternion(), s = new T.Vector3(), back = new T.Matrix4(), a = new T.Vector3(), b = new T.Vector3();
  let shear = 0;
  const sample = (i) => {
    const up = parentOf.get(i);
    if (up === null) local.copy(S.nodes[i].matrixWorld);
    else local.copy(S.nodes[up].matrixWorld).invert().multiply(S.nodes[i].matrixWorld);
    local.decompose(p, q, s);
    back.compose(p, q, s);
    for (const e of [[1, 0, 0], [0, 1, 0], [0, 0, 1]]) shear = Math.max(shear, a.set(...e).applyMatrix4(local).distanceTo(b.set(...e).applyMatrix4(back)) / Math.max(1e-6, s.length()));
    return [p.toArray(), q.toArray(), s.toArray()];
  };
  const first = Object.values(spec.clips)[0];
  S.pose(first[0], first[1] ?? 0);
  for (const i of bones) {
    const [t, r, k] = sample(i);
    Object.assign(nodes[slot.get(i)], { translation: t, rotation: r, scale: k });
  }
  // A collapsed parent has no inverse: hide parts by moving them, never by scaling to nothing.
  const animations = [];
  for (const [name, [src, from = 0, to = S.duration(src), rate = 1]] of Object.entries(spec.clips)) {
    const n = Math.max(2, Math.round((to - from) * 60) + 1), times = Float32Array.from({ length: n }, (_, k) => (k * (to - from)) / (n - 1) / rate);
    const tracks = bones.map(() => [new Float32Array(n * 3), new Float32Array(n * 4), new Float32Array(n * 3)]);
    for (let k = 0; k < n; k++) {
      S.pose(src, from + (k * (to - from)) / (n - 1));
      bones.forEach((i, e) => {
        const [t, r, z] = sample(i), T3 = tracks[e];
        T3[0].set(t, k * 3);
        if (k && T3[1].slice(k * 4 - 4, k * 4).reduce((d, v, c) => d + v * r[c], 0) < 0) r.forEach((v, c) => (r[c] = -v));
        T3[1].set(r, k * 4);
        T3[2].set(z, k * 3);
      });
    }
    const input = push(times, 'SCALAR', { min: [0], max: [times[n - 1]] }), channels = [], samplers = [];
    bones.forEach((i, e) => ['translation', 'rotation', 'scale'].forEach((kind, c) => {
      samplers.push({ input, output: push(tracks[e][c], c === 1 ? 'VEC4' : 'VEC3'), interpolation: 'LINEAR' });
      channels.push({ sampler: samplers.length - 1, target: { node: slot.get(i), path: kind } });
    }));
    animations.push({ name, channels, samplers });
  }

  // Geometry, unchanged apart from the joint numbers.
  const meshes = [], skins = [], scene = [0], materials = structuredClone(json.materials);
  for (const part of parts) {
    const attributes = {};
    for (const [k, v] of Object.entries(part.attr)) {
      let data = v.data;
      if (k === 'JOINTS_0') {
        const ids = new Map(bones.map((i, e) => [i, e]));
        data = Uint16Array.from(data, (j, e) => (part.attr.WEIGHTS_0.data[e] > 0 ? ids.get(part.skin.joints[j]) : 0));
      }
      const extra = v.normalized ? { normalized: true } : {};
      if (k === 'POSITION') {
        const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
        data.forEach((x, e) => { lo[e % 3] = Math.min(lo[e % 3], x); hi[e % 3] = Math.max(hi[e % 3], x); });
        Object.assign(extra, { min: lo, max: hi });
      }
      attributes[k] = push(data, v.type, extra);
    }
    meshes.push({ name: part.name, primitives: [{ attributes, indices: push(part.index, 'SCALAR'), material: part.prim.material }] });
    const n = { name: part.name + '_mesh', mesh: meshes.length - 1 };
    if (part.skin) {
      const ibm = part.skin.inverseBindMatrices === undefined ? null : g.get(part.skin.inverseBindMatrices).data;
      const m = new Float32Array(bones.length * 16);
      bones.forEach((i, e) => {
        const j = part.skin.joints.indexOf(i);
        m.set(j < 0 || !ibm ? new T.Matrix4().toArray() : ibm.slice(j * 16, j * 16 + 16), e * 16);
      });
      skins.push({ joints: bones.map((i) => slot.get(i)), inverseBindMatrices: push(m, 'MAT4') });
      n.skin = skins.length - 1;
      nodes.push(n);
      scene.push(nodes.length - 1);
    } else {
      nodes.push(n);
      (nodes[slot.get(part.node)].children ??= []).push(nodes.length - 1);
    }
  }
  const gun = slot.get(byName(spec.gun));
  for (const [name, t] of Object.entries(spec.markers ?? { Muzzle: [0, 0, 0], Ejection: [0, 0, 0] })) {
    nodes.push({ name, translation: t });
    (nodes[gun].children ??= []).push(nodes.length - 1);
  }
  for (const m of materials) {
    m.doubleSided ??= false;
    if (spec.tint?.[m.name]) Object.assign((m.pbrMetallicRoughness ??= {}), spec.tint[m.name]);
  }
  const images = (json.images ?? []).map((im) => {
    const v = json.bufferViews[im.bufferView], o = v.byteOffset ?? 0;
    return { name: im.name, mimeType: im.mimeType, bufferView: push(new Uint8Array(g.bin.subarray(o, o + v.byteLength))) };
  });
  const { asset, textures, samplers, extensionsUsed, extensionsRequired } = json;
  const out = {
    asset: { ...asset, extras: { ...asset.extras, modified: 'zombieForest tools/weapons_packs_build.mjs: unused bones and props removed, clips cut and renamed, eye at origin, markers, WebP textures' } },
    scene: 0, scenes: [{ nodes: scene }], nodes, meshes, skins, materials, animations, accessors, bufferViews: views,
    images, textures, samplers, extensionsUsed, extensionsRequired,
  };
  for (const k of Object.keys(out)) if (out[k] === undefined || (Array.isArray(out[k]) && !out[k].length)) delete out[k];
  if (size % 4) { chunks.push(Buffer.alloc(4 - (size % 4))); size += 4 - (size % 4); }
  out.buffers = [{ byteLength: size }];
  let js = Buffer.from(JSON.stringify(out));
  js = Buffer.concat([js, Buffer.alloc((4 - (js.length % 4)) % 4, 0x20)]);
  const u32 = (...v) => { const x = Buffer.alloc(v.length * 4); v.forEach((n, i) => x.writeUInt32LE(n, i * 4)); return x; };
  const t = (n) => path.join(TMP, `${id}_${n}.glb`), dest = path.join(OUT, id + '.glb');
  fs.writeFileSync(t(1), Buffer.concat([u32(0x46546c67, 2, 28 + js.length + size, js.length, 0x4e4f534a), js, u32(size, 0x004e4942), ...chunks]));
  cli('resample', t(1), t(2), '--tolerance', '0.00002');
  cli('prune', t(2), t(3), '--keep-leaves', 'true');
  cli('resize', t(3), t(4), '--width', String(spec.tex ?? 1024), '--height', String(spec.tex ?? 1024));
  cli('webp', t(4), dest, '--quality', '88');
  console.log(id, bones.length + ' bones', animations.map((x) => x.name).join(' '), 'shear', shear.toFixed(4), (fs.statSync(dest).size / 1e6).toFixed(2) + ' MB');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const want = process.argv.slice(2);
  for (const [id, spec] of Object.entries(PACKS)) if (!want.length || want.includes(id)) build(id, spec);
}

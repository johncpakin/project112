// Guns, shared hands and movement files must agree: every clip, joint and cue is checked against the GLBs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as T from 'three';
import { ANIMATED, animated } from '../src/weapons/defs/animated.js';
import { BLACKWOOD } from '../src/weapons/defs/blackwood.js';
import { gameLoadout } from '../src/weapons/defs/index.js';
import { read, stage } from './weapons_packs_build.mjs';

const glb = (url) => {
  const raw = readFileSync(new URL('../public/' + url, import.meta.url));
  return JSON.parse(raw.toString('utf8', 20, 20 + raw.readUInt32LE(12)));
};
const clean = (name = '') => name.replace(/\s/g, '_').replace(/[[\].:/]/g, '');

const length = (file) => Object.fromEntries(file.animations.map((a) => [a.name, Math.max(...a.samplers.map((s) => file.accessors[s.input].max[0]))]));
const hands = glb('models/weapons/hands/hands.glb'), joints = hands.skins[0].joints.map((j) => clean(hands.nodes[j].name));

test('every campaign gun keeps its own model and shares one pair of hands', () => {
  for (const def of gameLoadout()) {
    const base = BLACKWOOD.find((d) => d.id === def.id);
    assert.equal(def.kind, 'acted', def.id);
    for (const key of ['url', 'name', 'magSize', 'damage', 'fireMode']) assert.equal(def[key], base[key], def.id + ' ' + key);
  }
  assert.deepEqual(Object.keys(ANIMATED).sort(), BLACKWOOD.map((d) => d.id).sort());
  assert.ok(gameLoadout(null, 'blackwood').every((d) => d.kind === 'shared'));
  assert.equal(joints.length, 38);
});

for (const def of BLACKWOOD.map(animated)) {
  test(def.id + ' plays clips that exist, with cues inside them', () => {
    const file = glb(def.motion), clips = length(file), nodes = new Set(file.nodes.map((n) => clean(n.name)));
    for (const j of [...joints, 'Gun', 'Rack', 'Mag', 'Mag2']) assert.ok(nodes.has(j), j);
    for (const name of ['idle', 'walk', 'fire']) assert.ok(name in clips, name);
    if (def.rig.hold) assert.ok(def.rig.hold.clip in clips);
    const R = def.reload, takes = [R.tactical, R.empty, R.full, R.single, R.one].flat().filter(Boolean);
    assert.ok(takes.length);
    for (const take of takes) {
      const end = take.lastDuration ?? take.duration;
      assert.ok(Math.abs(end - clips[take.clip]) < 0.03, `${take.clip} is ${clips[take.clip]} s, not ${end}`);
      const cues = take.events.map((e) => e[0]);
      assert.deepEqual(cues, [...cues].sort((a, b) => a - b));
      for (const at of [...cues, take.ammoAt ?? 0, take.insertAt ?? 0, ...(take.inserts ?? [])]) assert.ok(at >= 0 && at < end);
      for (const [, sound] of take.events) assert.ok(def.sounds[sound], `${def.id} has no ${sound} sound`);
    }
    if (R.full) assert.ok(R.full.inserts.length >= def.magSize, 'an empty reload fills the gun');
  });
}

// The magazine must be back in the gun when the round counter goes up, and nothing may jump.
for (const id of ['mp5', 'ak', 'm4a1', 'uzi', 'auto', 'sniper', 'p90', 'garand', 'pistol', 'ember']) {
  test(id + ' seats its magazine on the cue and moves smoothly', () => {
    const def = animated(BLACKWOOD.find((d) => d.id === id)), g = read(fileURLToPath(new URL('../public/' + def.motion, import.meta.url))), S = stage(g);
    const node = (n) => S.nodes.find((o) => o.name === n), at = (n) => node(n).position.length();
    for (const take of [def.reload.tactical, def.reload.empty].flat()) {
      S.pose(take.clip, Math.min(take.duration, take.ammoAt + 0.12));
      assert.ok(Math.min(at('Mag'), at('Mag2')) < 0.02, `${take.clip} magazine is ${Math.min(at('Mag'), at('Mag2')).toFixed(3)} m out`);
      let far = 0, last = null;
      for (let t = 0; t <= take.duration; t += 1 / 60) {
        S.pose(take.clip, t);
        far = Math.max(far, at('Mag'));
        const p = node('L_wrist').getWorldPosition(new T.Vector3());
        // Animators cut while the hand is out of sight. Only a jump the player could see counts.
        const seen = [p, last].some((v) => v && v.z < -0.05 && Math.abs((v.y + def.view.hipNudge[1]) / v.z) < 0.8);
        if (last && seen) assert.ok(p.distanceTo(last) < 0.09, `${take.clip} hand jumps ${p.distanceTo(last).toFixed(3)} m at ${t.toFixed(2)}`);
        last = p;
      }
      assert.ok(far > 0.1, 'the magazine leaves the gun');
    }
  });
}

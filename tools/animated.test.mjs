// The animated guns must match the files they play: every clip, bone and cue is checked against the GLB.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ANIMATED, animated } from '../src/weapons/defs/animated.js';
import { BLACKWOOD } from '../src/weapons/defs/blackwood.js';
import { gameLoadout } from '../src/weapons/defs/index.js';

const glb = (url) => {
  const raw = readFileSync(new URL('../public/' + url, import.meta.url));
  return JSON.parse(raw.toString('utf8', 20, 20 + raw.readUInt32LE(12)));
};
const clean = (name = '') => name.replace(/\s/g, '_').replace(/[[\].:/]/g, '');

test('every campaign gun has animator-made hands', () => {
  for (const def of gameLoadout()) assert.equal(def.kind, 'rigged', def.id);
  assert.deepEqual(Object.keys(ANIMATED).sort(), BLACKWOOD.map((d) => d.id).sort());
  assert.ok(gameLoadout(null, 'blackwood').every((d) => d.kind === 'shared'));
});

for (const def of BLACKWOOD.map(animated)) {
  test(def.id + ' plays clips that exist, with cues inside them', () => {
    const file = glb(def.url), nodes = new Set(file.nodes.map((n) => clean(n.name)));
    const length = Object.fromEntries(file.animations.map((a) => [a.name, Math.max(...a.samplers.map((s) => file.accessors[s.input].max[0]))]));
    for (const name of ['idle', 'walk', 'fire']) assert.ok(name in length, name);
    for (const bone of [def.rig?.gunBone ?? 'PBody', def.rig?.hold?.bone, 'Muzzle', 'Ejection']) if (bone) assert.ok([...nodes].some((n) => n.startsWith(bone)), bone);
    if (def.rig?.hold) assert.ok(def.rig.hold.clip in length);
    const R = def.reload, takes = [R.tactical, R.empty, R.full, R.single, R.one].flat().filter(Boolean);
    assert.ok(takes.length);
    for (const take of takes) {
      const end = take.lastDuration ?? take.duration;
      assert.ok(Math.abs(end - length[take.clip]) < 0.02, `${take.clip} is ${length[take.clip]} s, not ${end}`);
      const cues = take.events.map((e) => e[0]);
      assert.deepEqual(cues, [...cues].sort((a, b) => a - b));
      for (const at of [...cues, take.ammoAt ?? 0, take.insertAt ?? 0, ...(take.inserts ?? [])]) assert.ok(at >= 0 && at < end);
      for (const [, sound] of take.events) assert.ok(def.sounds[sound], `${def.id} has no ${sound} sound`);
    }
    if (R.full) assert.ok(R.full.inserts.length >= def.magSize, 'an empty reload fills the gun');
  });
}

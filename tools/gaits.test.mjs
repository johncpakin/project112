// The twenty walks (src/enemies/gaits.js): how far apart they look, foot slide, who gets which, and when they let go.
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { difference, lab, JOINTS } from './game_sim/gaitLab.mjs';
import { THREE as T } from './game_sim/harness.mjs';
import { GAITS, WALKS, WALK_IDS, GaitLayer, createGaitDeck } from '../src/enemies/gaits.js';
import { captureEnemy, createHorde } from '../src/net/horde.js';

const L = await lab(), { zombies, player } = L;
after(() => setTimeout(() => process.exit(), 50));

const seconds = 14;
const runs = kind => GAITS.map((_, i) => L.record({ walkId: i * 2 + WALKS * 4, ...kind }, seconds));
const walking = { speed: 1.4 }, running = { speed: 4.2, gait: 'run' };
const bare = { walk: L.record({ walkId: -1, ...walking }, 14), run: L.record({ walkId: -1, ...running }, 14) };

for (const [label, kind] of [['walks', walking], ['runs', running]]) {
  test(`twenty ${label} differ in silhouette and slide no more than the bare clips`, () => {
    const all = runs(kind), pairs = [];
    all.forEach((a, i) => all.forEach((b, j) => { if (j > i) pairs.push([difference(a, b), GAITS[i].name + ' / ' + GAITS[j].name]); }));
    pairs.sort((a, b) => a[0] - b[0]);
    const slide = all.map(r => r.slide), limit = Math.max(bare.walk.slide, bare.run.slide);
    const mean = slide.reduce((a, b) => a + b) / slide.length;
    console.log(`${label}: closest pair ${pairs[0][0].toFixed(3)} m (${pairs[0][1]}), median ${pairs[pairs.length >> 1][0].toFixed(3)} m. ` +
      `Slide per metre: bare ${bare.walk.slide.toFixed(3)} walk, ${bare.run.slide.toFixed(3)} run; mean ${mean.toFixed(3)}, worst ${Math.max(...slide).toFixed(3)} (${GAITS[slide.indexOf(Math.max(...slide))].name})`);
    // Average over ten joints. Two recordings of one walk differ by about 0.01 m.
    assert(pairs[0][0] > 0.07, pairs[0].join(' '));
    assert(mean <= limit);
    assert(Math.max(...slide) <= limit * 1.12);
  });
}

test('mirrored walks lean to the other side', () => {
  const id = GAITS.findIndex(g => g.name === 'slumped') * 2;
  const x = r => r.frames.reduce((s, f) => s + f[JOINTS.indexOf('Head') * 3], 0) / r.frames.length;
  assert(x(L.record({ walkId: id, ...walking })) * x(L.record({ walkId: id + 1, ...walking })) < 0);
});

test('no two of a full horde share a walk, and a seed always deals the same ones', () => {
  const deal = seed => {
    const deck = createGaitDeck(), horde = [];
    deck.reset(seed);
    const order = [];
    for (let i = 0; i < 400; i++) {
      if (horde.length === 36) horde.splice((i * 7) % 36, 1);
      const walkId = deck.next(horde);
      assert(walkId >= 0 && walkId < WALK_IDS);
      assert(!horde.some(z => z.walkId % WALKS === walkId % WALKS), 'shared walk');
      horde.push({ isAlive: true, walkId });
      order.push(walkId);
    }
    // Small packs do not even see a mirror image.
    assert.equal(new Set(order.slice(0, 20).map(w => (w % WALKS) >> 1)).size, 20);
    return order;
  };
  for (let seed = 1; seed < 40; seed++) deal(seed * 7919);
  assert.deepEqual(deal(12), deal(12));
  assert.notDeepEqual(deal(12).slice(0, 10), deal(13).slice(0, 10));
});

// The pose with the layer minus the pose without it, in radians summed over the bones it touches.
function offset(z) {
  const layer = z.gaits;
  if (!layer?.applied) return 0;
  return layer.nodes.reduce((s, n) => s + (n.touched ? n.bone.quaternion.angleTo(n.base) : 0), 0);
}
const spawn = o => {
  zombies.despawnAll();
  player.teleport(0, 100);
  const z = zombies.spawn(0, 0, { type: 'shambler', character: 'ch10', personality: 'relentless', aggro: true, rise: false, force: true, scale: 1, heading: 0, walkId: 6, ...o });
  step(1.5);
  return z;
};
const step = s => { for (let i = 0; i < s * 60; i++) zombies.update(1 / 60, 0); };

test('posture leaves for attacks, falls, get-ups, crawls and corpses, and comes back', () => {
  let z = spawn();
  assert(offset(z) > 0.8, 'walking pose');
  player.teleport(z.position.x, z.position.z + 1.1);
  for (let i = 0; i < 200 && z.state !== 'attack'; i++) step(1 / 60);
  assert.equal(z.state, 'attack');
  step(0.4);
  assert.equal(offset(z), 0, 'attack before the hit frame');
  assert(!z.hitDone);

  z = spawn();
  z.knockdown('debug', { lie: 1 });
  step(0.5);
  assert.equal(offset(z), 0, 'fall');
  const states = new Set();
  for (let i = 0; i < 600 && z.state !== 'chase'; i++) {
    step(1 / 60);
    states.add(z.state);
    if (z.state !== 'chase') assert.equal(offset(z), 0, z.state);
  }
  assert(states.has('down') && states.has('getup'));
  step(1);
  if (z.state === 'chase') assert(offset(z) > 0.8, 'posture returns');

  z = spawn();
  z.cripple();
  step(1);
  assert.equal(offset(z), 0, 'crawl');
  z = spawn({ rise: true });
  step(0.2);
  z = spawn();
  z.kill();
  step(0.5);
  assert.equal(offset(z), 0, 'death');
});

test('offsets never pile up on a held pose, and pooled bodies come back clean', () => {
  const z = spawn();
  const first = offset(z);
  z.current.timeScale = 0;
  z.playLocomotion = () => {};
  for (let i = 0; i < 300; i++) z.animate(1 / 60, i);
  assert(Math.abs(offset(z) - first) < 0.6);
  delete z.playLocomotion;
  const layer = z.gaits, posed = layer.nodes.find(n => n.name === 'Spine1');
  const base = posed.base.clone();
  zombies.despawnAll();
  assert(posed.bone.quaternion.angleTo(base) < 1.5);
  assert(!layer.applied);
});

test('guests are told the walk and pose it from the clip alone', () => {
  const z = spawn({ walkId: 87 });
  const row = JSON.parse(JSON.stringify(captureEnemy(z)));
  assert.equal(row.walk, 87);
  zombies.settings.maxAlive = 24;
  const horde = createHorde({ zombies, game: { encounters: new Map([['survivor', {}]]) } });
  horde.receive([{ ...row, id: 9001 }, { ...row, id: 9002, walk: 'x' }]);
  zombies.update(1 / 60, 0);
  const [copy, stray] = zombies.list.slice(-2);
  assert.equal(copy.walkId, 87);
  assert(stray.walkId >= 0 && stray.walkId < WALK_IDS, 'bad data falls back to a dealt walk');
  // No AI on the copy: same clip, time and rate must give the same bones.
  for (const b of [z, copy]) {
    b.gaits.restore();
    b.mixer.stopAllAction(); b.current = null; b.currentName = null;
    b.play('walk', { fade: 0, at: 1.3 });
    b.gaits.ease = 1;
    b.mixer.update(0); b.gaits.apply(b);
  }
  for (const n of z.gaits.nodes) {
    const m = copy.gaits.nodes.find(o => o.name === n.name);
    assert(n.bone.quaternion.angleTo(m.bone.quaternion) < 1e-3, n.name);
  }
});

test('the layer is cheap at full horde size and leaves no objects behind', () => {
  const z = spawn();
  for (let i = 0; i < 400 && offset(z) < 0.8; i++) step(1 / 60);
  const layer = z.gaits;
  assert(offset(z) > 0.5);
  assert(layer instanceof GaitLayer);
  for (let i = 0; i < 4000; i++) { layer.restore(); layer.apply(z); }
  globalThis.gc?.();
  const heap = process.memoryUsage().heapUsed, t = performance.now(), n = 36 * 200;
  for (let i = 0; i < n; i++) { layer.restore(); layer.apply(z); }
  const ms = (performance.now() - t) / 200, bytes = (process.memoryUsage().heapUsed - heap) / n;
  console.log(`36 zombies: ${ms.toFixed(3)} ms a frame, ${bytes.toFixed(0)} bytes per pose`);
  assert(ms < 1.5);
  // Boxed numbers inside three's own quaternion setters. Sampling the clip itself costs about 4 kB.
  if (globalThis.gc) assert(bytes < 3000, bytes + ' bytes');
});

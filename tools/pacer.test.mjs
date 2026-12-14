// node --test tools/pacer.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createPacer } from '../src/core/pacer.js';

function display(hz = 144) {
  const pacer = createPacer();
  pacer.setMode('auto');
  let now = 0;
  const tick = (slots = 1, paused = false) => pacer.shouldRender(now += slots * 1000 / hz, paused);
  for (let i = 0; i < 120; i++) tick(1, true);
  assert.equal(pacer.hz, hz);
  assert.equal(tick(), true);
  return { pacer, tick };
}

test('a missed callback at half rate does not cost a third refresh', () => {
  const { pacer, tick } = display();
  pacer.setMode('half');
  assert.equal(tick(), true);
  assert.equal(tick(), false);
  assert.equal(tick(), true);
  assert.equal(tick(2), true);
  assert.equal(tick(), false);
  assert.equal(tick(2), true);
  pacer.setMode('third');
  assert.equal(tick(), true);
  assert.equal(tick(2), false);
  assert.equal(tick(), true);
  assert.equal(tick(3), true);
});

test('a burst of two late frames in three does not lock Auto to half rate', () => {
  const { pacer, tick } = display();
  // The pattern in the Dec 12 21:30 F4 capture leading up to "overloaded".
  for (let i = 0; i < 60; i++) tick(i % 3 ? 2 : 1);
  for (let i = 0; i < 300; i++) { tick(); assert.equal(pacer.divisor, 1); }
});

test('sustained load steps down, then probes and recovers within seven clean seconds', () => {
  const { pacer, tick } = display();
  for (let i = 0; i < 180; i++) tick(2);
  assert.equal(pacer.divisor, 2);
  for (let i = 0; i < 144 * 7; i++) tick();
  assert.equal(pacer.divisor, 1);
  assert.equal(pacer.probing, false);
});

test('idle frames are limited and play starts immediately, including after a long gap', () => {
  for (const hz of [60, 120, 144, 165, 240]) {
    const { pacer, tick } = display(hz);
    let renders = 0;
    for (let i = 0; i < hz; i++) if (tick(1, true)) renders++;
    assert.ok(renders <= 24 && renders >= 20);
    assert.equal(tick(), true);
    assert.equal(pacer.info().target, hz);
    assert.equal(tick(hz), true);
    assert.equal(tick(), true);
  }
});

test('High FPS stays at full cadence under load and restores native resolution on exit', () => {
  const { pacer, tick } = display();
  pacer.setMode('fast');
  assert.equal(pacer.renderScale, 0.8);
  for (let i = 0; i < 360; i++) assert.equal(tick(i % 2 ? 1 : 2), true);
  assert.equal(pacer.info().target, 144);
  pacer.setMode('auto');
  assert.equal(pacer.renderScale, 1);
});

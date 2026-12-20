import test from 'node:test';
import assert from 'node:assert/strict';
import { createController } from '../src/player/controller.js';
import { PLAYER } from '../src/player/config.js';

function runner(colliders = [], hz = 60) {
  const ctl = createController({ colliders, getHeightAt: () => 0 }, { emit() {} });
  ctl.reset();
  const step = (extra = {}) => ctl.step(1 / hz, { yaw: 0, x: 0, y: 1, sprint: true, ...extra });
  return { ...ctl, step };
}

test('sprint slide carries momentum, charges once and recovers into held crouch', () => {
  for (const hz of [20, 60, 120]) {
    const c = runner([], hz);
    for (let i = 0; i < hz / 2; i++) c.step();
    const { stamina } = c.state;
    const start = c.position.z;
    c.step({ crouchPressed: true });
    assert.equal(c.state.stamina, stamina - PLAYER.slide.cost);
    assert.ok(c.state.slideTime && !c.state.sprinting && c.state.crouching);
    while (c.state.slideTime) c.step({ crouch: true, y: 0, yaw: 1.5 });
    assert.ok(start - c.position.z > 3.9 && start - c.position.z < 4.5);
    assert.equal(c.position.x, 0);
    assert.ok(c.state.crouching);
    c.step();
    assert.ok(c.state.sprinting);
  }
});

test('no standing, exhausted, airborne or locked slides, and jump cancels the slide', () => {
  const c = runner();
  const tap = { crouchPressed: true, crouch: true };
  c.step(tap);
  assert.equal(c.state.slideTime, 0);
  for (let i = 0; i < 24; i++) c.step();
  c.state.stamina = 4;
  c.step(tap);
  assert.equal(c.state.slideTime, 0);
  c.state.stamina = 100;
  for (let i = 0; i < 24; i++) c.step();
  c.step(tap);
  assert.ok(c.state.slideTime > 0);
  c.step({ jump: true });
  assert.ok(!c.state.grounded && !c.state.slideTime);
  c.step(tap);
  assert.equal(c.state.slideTime, 0);
  for (let i = 0; i < 60; i++) c.step();
  c.step(tap);
  c.step({ locked: true, y: 0 });
  assert.equal(c.state.slideTime, 0);
});

test('a slide stops at a wall even at the lowest frame rate', () => {
  const c = runner([{ x: 0, z: -4, radius: 0.3 }], 20);
  for (let i = 0; i < 8; i++) c.step();
  c.step({ crouchPressed: true });
  assert.ok(c.state.slideTime);
  for (let i = 0; i < 5; i++) c.step();
  assert.equal(c.state.slideTime, 0);
  assert.ok(c.position.z >= -3.35 && c.velocity.z === 0);
});

test('step over low rocks, jump onto larger ones, keep tall obstacles solid', () => {
  for (const hz of [20, 60, 120]) {
    function cross(walkTop, jump) {
      const c = runner([{ x: 0, z: -3, radius: 1, base: 0, walkTop }], hz);
      let peak = 0;
      for (let i = 0; i < hz * 2; i++) {
        c.step({ jump: jump && i === Math.round(hz * 0.18) });
        peak = Math.max(peak, c.position.y);
      }
      assert.equal(c.position.y, 0);
      return { peak, crossed: c.position.z < -5 };
    }
    const low = cross(0.6, false);
    assert.ok(low.crossed && low.peak > 0.56);
    assert.ok(!cross(1.05, false).crossed);
    const high = cross(1.05, true);
    assert.ok(high.crossed && high.peak > 1);
    assert.ok(!cross(1.8, true).crossed);
    assert.ok(!cross(undefined, true).crossed);
  }
});

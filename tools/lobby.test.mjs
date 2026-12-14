// node --test tools/lobby.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { WebSocket } from 'ws';
import { lobby } from '../server/lobby.js';
import { createSession } from '../src/net/session.js';

async function until(condition) {
  const deadline = Date.now() + 2000;
  while (!condition()) {
    if (Date.now() > deadline) assert.fail('Timed out waiting for ' + condition);
    await delay(5);
  }
}

async function fixture(t, hook = 'configureServer') {
  const httpServer = createServer();
  const lanUrl = 'http://192.168.1.5:5173/';
  lobby[hook]({ httpServer, resolvedUrls: { network: [lanUrl] } });
  httpServer.listen(0, '127.0.0.1');
  await once(httpServer, 'listening');
  const url = 'ws://127.0.0.1:' + httpServer.address().port + '/__lobby';
  const sessions = [];
  function create() {
    const session = createSession(url);
    sessions.push(session);
    return session;
  }
  t.after(async () => {
    for (const session of sessions) session.leave();
    await new Promise(resolve => httpServer.close(resolve));
  });
  const host = create();
  host.host();
  await until(() => host.state.phase === 'lobby');
  const { code } = host.state;
  assert.match(code, /^\d{6}$/);
  assert.equal(host.state.lanUrl, lanUrl);
  async function join() {
    const guest = create();
    guest.join(code);
    await until(() => guest.state.phase === 'lobby');
    return guest;
  }
  return { host, code, join, create, url };
}

test('host starts only with ready guests, rejects late joins, host exit closes the room', async t => {
  const { host, create, code } = await fixture(t);
  host.start();
  await until(() => host.state.error);
  const guest = create();
  guest.join('abc');
  assert.match(guest.state.error, /six-digit/);
  guest.join('000000');
  await until(() => guest.state.phase === 'idle');
  assert.match(guest.state.error, /not found/);
  guest.join(code.slice(0, 3) + '-' + code.slice(3));
  await until(() => host.state.players.length === 2 && guest.state.id === 2);
  assert.deepEqual(host.state.players, [
    { id: 1, name: 'Survivor 01', ready: true },
    { id: 2, name: 'Survivor 02', ready: false },
  ]);
  guest.ready(true);
  await until(() => host.state.players[1].ready);
  guest.start();
  guest.ready(false);
  await until(() => !host.state.players[1].ready);
  host.start();
  await until(() => host.state.error);
  guest.ready(true);
  await until(() => host.state.players[1].ready);
  host.start();
  await until(() => [host, guest].every(s => s.state.phase === 'playing'));
  const late = create();
  late.join(code);
  await until(() => late.state.error);
  assert.match(late.state.error, /already started/);
  host.leave();
  await until(() => guest.state.phase === 'idle');
  assert.match(guest.state.error, /host left/);
  guest.join(code);
  await until(() => guest.state.error);
  assert.match(guest.state.error, /not found/);
});

test('preview also enforces four slots and reuses vacancies without renumbering', async t => {
  const { host, join, code, create } = await fixture(t, 'configurePreviewServer');
  const a = await join(), b = await join(), c = await join();
  const d = create();
  d.join(code);
  await until(() => d.state.error);
  assert.match(d.state.error, /full/);
  a.leave();
  await until(() => host.state.players.length === 3);
  d.join(code);
  await until(() => d.state.phase === 'lobby');
  assert.deepEqual([host, d, b, c].map(s => s.state.id), [1, 2, 3, 4]);
  assert.deepEqual(d.state.players.map(p => p.id), [1, 2, 3, 4]);
});

test('gameplay respects room boundaries, sender roles, and event direction', async t => {
  const { host, join, create } = await fixture(t);
  const a = await join(), b = await join(), outsider = create();
  outsider.host();
  const log = [host, a, b, outsider].map(s => {
    const received = [];
    s.onMessage((type, data, id) => received.push([type, data, id]));
    return received;
  });
  host.send('world', { premature: true });
  a.ready(true);
  b.ready(true);
  await until(() => host.state.players.every(p => p.ready));
  host.start();
  await until(() => [host, a, b].every(s => s.state.phase === 'playing'));
  host.send('hit', {});
  host.send('world', { n: 1 });
  host.send('damage', { id: 3 });
  a.send('world', {});
  a.send('damage', {});
  a.send('hit', { n: 2 });
  a.send('pose', { x: 1 });
  await until(() => log[0].length >= 2 && log[1].length >= 2 && log[2].length >= 3);
  assert.deepEqual(log[0], [['hit', { n: 2 }, 2], ['pose', { x: 1 }, 2]]);
  assert.deepEqual(log[1], [['world', { n: 1 }, 1], ['damage', { id: 3 }, 1]]);
  assert.deepEqual(log[2].filter(([type]) => type !== 'pose'), log[1]);
  assert.deepEqual(log[2].filter(([type]) => type === 'pose'), [log[0][1]]);
  assert.deepEqual(log[3], []);
  b.leave();
  await until(() => host.state.players.length === 2);
  assert.equal(host.state.phase, 'playing');
});

test('cancelled connection cannot overwrite a new session, bad packets stay isolated', async t => {
  const { host, code, create, url } = await fixture(t);
  const a = create();
  a.host();
  a.leave();
  a.join(code);
  await until(() => a.state.phase === 'lobby');
  assert.equal(a.state.id, 2);
  const badOrigin = new WebSocket(url, { origin: 'http://example.com' });
  await once(badOrigin, 'error');
  for (const packet of ['{', JSON.stringify({ type: 'pose', data: 'x'.repeat(4097) })]) {
    const ws = new WebSocket(url);
    await once(ws, 'open');
    ws.send(packet);
    const [status] = await once(ws, 'close');
    assert.equal(status, 4000);
  }
  assert.equal(host.state.players.length, 2);
});

test('teammate effects reach everyone while only the host receives camp requests', async t => {
  const { host, join } = await fixture(t);
  const a = await join(), b = await join();
  const logs = [host, a, b].map(session => {
    const log = [];
    session.onMessage((type, data, from) => log.push([type, from]));
    return log;
  });
  a.ready(true);
  b.ready(true);
  await until(() => host.state.players.every(p => p.ready));
  host.start();
  await until(() => [host, a, b].every(s => s.state.phase === 'playing'));
  host.send('camp', { camp: 'watchtower' });
  a.send('camp', { camp: 'generator', action: { state: 'power' } });
  a.send('shot', { weapon: 'pistol' });
  host.send('shot', { weapon: 'pistol' });
  await until(() => logs[0].length === 2 && logs[1].length && logs[2].length === 2);
  assert.deepEqual(logs[0], [['camp', 2], ['shot', 2]]);
  assert.deepEqual(logs[1], [['shot', 1]]);
  assert.deepEqual(logs[2].sort(), [['shot', 1], ['shot', 2]]);
});

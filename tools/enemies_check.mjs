// The real game in headless Chrome: a wave closing in through the Survivor Camp tents, filmed as stills.
// SHOTS=dir node tools/enemies_check.mjs [URL]     (needs a running Vite server)
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import assert from 'node:assert/strict';

const base = process.argv[2] ?? 'http://127.0.0.1:5173/', out = process.env.SHOTS;
const chrome = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
if (out) mkdirSync(out, { recursive: true });
const dir = mkdtempSync(join(tmpdir(), 'zf-enemies-')), port = 9100 + Math.floor(Math.random() * 250);
const proc = spawn(chrome, ['--headless=new', '--enable-gpu', '--mute-audio', '--no-first-run', '--window-size=1600,900',
  ...(process.platform === 'darwin' ? ['--use-angle=metal'] : []), '--user-data-dir=' + dir, '--remote-debugging-port=' + port, 'about:blank'], { stdio: 'ignore' });
const errors = [];
try {
  let tab;
  for (let i = 0; i < 80 && !tab; i++) {
    try { tab = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(t => t.type === 'page'); } catch { await sleep(200); }
  }
  const ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise(r => { ws.onopen = r; });
  let serial = 0;
  const calls = new Map();
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.id) calls.get(m.id)?.(m);
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description);
  };
  const send = (method, params) => new Promise(r => { calls.set(++serial, r); ws.send(JSON.stringify({ id: serial, method, params })); });
  const run = async expression => {
    const { result } = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description);
    return result.result.value;
  };
  const shot = async name => {
    if (!out) return;
    const { result } = await send('Page.captureScreenshot', { format: 'jpeg', quality: 90 });
    writeFileSync(join(out, name + '.jpg'), Buffer.from(result.data, 'base64'));
  };
  await send('Runtime.enable');
  await send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: base });
  for (let i = 0; i < 300 && !await run("window.game?.mainMenu?.mode === 'title'"); i++) await sleep(200);
  // Emulate pointer lock, which a headless window refuses, then press Play.
  await run(`(() => { let locked; Object.defineProperty(document, 'pointerLockElement', { get: () => locked });
    const set = v => { locked = v; document.dispatchEvent(new Event('pointerlockchange')); };
    document.exitPointerLock = () => set(null); game.canvas.requestPointerLock = async () => set(game.canvas); })()`);
  const at = await run(`(() => { const r = document.querySelector('.cm-nav__item').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { ...at, type, button: 'left', clickCount: 1 });
  for (let i = 0; i < 100 && !await run('game.player.enabled'); i++) await sleep(200);
  assert(await run('game.player.enabled'), 'game did not start');

  // Freeze the campaign and stage a wave: everyone starts on the far side of the tents.
  const staged = await run(`(() => {
    const { zombies, player, world } = game, camp = world.campById('survivor').position;
    game.game.update = () => {};
    zombies.despawnAll();
    zombies.reseed(20);
    player.god = true;
    player.takeDamage = () => 0;
    player.teleport(camp.x, camp.z + 2.2, 0, -0.06);
    window.crowd = [];
    for (let a = 0, i = 0; crowd.length < 20 && i < 400; a += 0.37, i++) {
      const r = 12.5 + (i % 5) * 1.3, x = camp.x + Math.sin(a) * r, z = camp.z + Math.cos(a) * r;
      if (!zombies.canSpawn(x, z) || crowd.some(c => c.position.distanceTo({ x, y: c.position.y, z }) < 2)) continue;
      const zb = zombies.spawn(x, z, { type: 'shambler', rise: false, aggro: true, force: true, personality: 'relentless' });
      if (zb) { zb.reached = false; crowd.push(zb); }
    }
    return crowd.length;
  })()`);
  assert.equal(staged, 20);
  const walks = await run('crowd.map(z => z.walkId % 40)');
  assert.equal(new Set(walks).size, 20, 'shared walk');
  const look = () => run(`(() => { const p = game.player.position; let x = 0, z = 0;
    for (const c of crowd) { const d = c.position.distanceTo(p); if (d > 2 && d < 14) { x += (c.position.x - p.x) / d; z += (c.position.z - p.z) / d; } }
    game.player.setLook?.(Math.atan2(-x, -z), -0.05); })()`);
  await run('game.player.flashlight && (game.player.flashlight.on = true); void 0');
  for (const [name, wait] of [['camp-wave-1', 1800], ['camp-wave-2', 3000], ['camp-wave-3', 4000]]) {
    await look(); await sleep(wait); await look(); await sleep(120); await shot(name);
  }
  const start = Date.now();
  let left = 20;
  while (left && Date.now() - start < 45000) {
    left = await run('crowd.reduce((n, z) => n + !(z.reached ||= z.distToPlayer() < 3 || !z.isAlive), 0)');
    await sleep(200);
  }
  const stats = await run('({ ...game.zombies.stats(), nav: game.zombies.nav.stats() })');
  console.log(`${20 - left}/20 reached the defender. Zombie update ${stats.updateMs} ms, ${stats.nav.fields} field`);
  assert.equal(left, 0, await run('JSON.stringify(crowd.filter(z => !z.reached).map(z => [z.position, z.state]))'));

  // A walker going over a log, from the side.
  const log = await run(`(() => {
    const { zombies, player, world } = game;
    zombies.despawnAll();
    const logs = world.colliders.filter(c => c.walkTop - c.base > 0.3 && c.walkTop - c.base < 0.6);
    for (const c of logs) {
      const line = logs.filter(o => o !== c && o.radius === c.radius && Math.hypot(o.x - c.x, o.z - c.z) < 1.4);
      if (line.length !== 2) continue;
      const dx = line[0].x - line[1].x, dz = line[0].z - line[1].z, l = Math.hypot(dx, dz), nx = dz / l, nz = -dx / l;
      const s = { x: c.x + nx * 2.2, z: c.z + nz * 2.2 }, e = { x: c.x - nx * 4, z: c.z - nz * 4 };
      if (zombies.isBlocked(s.x, s.z, 0.6) || zombies.isBlocked(e.x, e.z, 0.6)) continue;
      player.teleport(e.x + dx / l * 2.4, e.z + dz / l * 2.4, 0, -0.12);
      const z = window.climber = zombies.spawn(s.x, s.z, { type: 'shambler', rise: false, aggro: true, force: true, personality: 'relentless' });
      window.crowd = [z];
      return { x: c.x, z: c.z, height: c.walkTop - c.base };
    }
  })()`);
  assert(log, 'no log to test');
  let top = 0;
  for (let i = 0; i < 80; i++) {
    const y = await run('climber.lift');
    if (y > top + 0.02) { await look(); top = y; if (y > log.height * 0.5) { await shot('log-step'); break; } }
    await sleep(60);
  }
  console.log(`Stepped ${top.toFixed(2)} m up a ${log.height.toFixed(2)} m log`);
  assert(top > 0.15);
  assert.deepEqual(errors, []);
  console.log('Enemy check passed');
  ws.close();
} finally {
  proc.kill();
  await sleep(400);
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}

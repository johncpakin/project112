// Every camp's boss in the real game, on the real map, in headless Chrome.
// node tools/boss_check.mjs [url] [camp ...]     SHOTS=<dir> also saves a screenshot of each boss
//
// Plays each last wave through the live systems at high speed: earlier waves, the boss's walk to its
// target, a death and retry, then the kill and the clear. Input, pointer lock and damage are scripted.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import assert from 'node:assert/strict';

const [, , url = 'http://127.0.0.1:5173/', ...only] = process.argv;
const chrome = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const port = 9400 + Math.floor(Math.random() * 500);
const dir = mkdtempSync(join(tmpdir(), 'zf-boss-'));
const browser = spawn(chrome, ['--headless=new', '--enable-gpu', '--mute-audio', '--no-first-run',
  '--autoplay-policy=no-user-gesture-required', '--user-data-dir=' + dir, '--remote-debugging-port=' + port,
  ...(process.platform === 'darwin' ? ['--use-angle=metal'] : []), 'about:blank'], { stdio: 'ignore' });

// Runs inside the page.
const helpers = () => {
  const { player, zombies, game: flow, world } = window.game;
  const T = window.bossTest = { log: [] };
  T.step = (seconds, fn) => {
    for (let i = 0; i < seconds * 30; i++) {
      zombies.update(1 / 30, 0);
      flow.update(1 / 30, 0);
      if (fn?.()) return true;
    }
    return false;
  };
  T.press = t => { flow.interact.debug.press(); T.step(t); flow.interact.debug.release(); };
  T.clear = () => { for (const z of zombies.list) if (z.isAlive && !z.isBoss) z.kill({ part: 'body' }); };
  zombies.on('attack', e => { if (e.boss && e.phase === 'hit') T.log.push('hit-' + e.target); });
  zombies.on('bossCharge', e => { if (e.phase !== 'end') T.log.push('charge-' + e.phase); });
  zombies.on('bossDive', e => T.log.push('dive-' + e.phase));
  T.begin = id => {
    const f = world.campById(id).features;
    if (id === 'generator') {
      player.teleport(f.generator.interactPoint.x, f.generator.interactPoint.z);
      T.press(3.4);
    } else if (id === 'watchtower') {
      player.teleport(f.tower.buildPoint.x, f.tower.buildPoint.z);
      T.step(0.1); T.press(4.4);
      player.teleport(f.tower.stairs.bottom.x, f.tower.stairs.bottom.z);
      T.press(14.6);
    } else if (id === 'lodge') player.teleport(f.lodge.entry.x, f.lodge.entry.z);
  };
  T.home = id => {
    const c = world.campById(id), f = c.features;
    return f.lodge?.entry ?? (id === 'military' ? f.gun.position : id === 'survivor'
      ? { x: c.position.x + 3, z: c.position.z + 3 } : c.position);
  };
  T.arrive = (id, t) => T.step(t, () => {
    T.clear();
    const enc = flow.encounter;
    if (id === 'generator' && enc.st.dark && !zombies.boss) enc.restart('debug');
    return !!zombies.boss;
  });
  T.touched = id => id === 'watchtower' ? flow.encounter.st.integrity < 85
    : T.log.some(e => ['hit-player', 'charge-hit', 'dive-erupt'].includes(e));
};

try {
  let tab;
  for (let i = 0; i < 80 && !tab; i++) {
    try { tab = (await (await fetch('http://127.0.0.1:' + port + '/json')).json()).find(t => t.type === 'page'); }
    catch { await sleep(200); }
  }
  assert.ok(tab, 'Chrome did not start');
  const ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise(resolve => { ws.onopen = resolve; });
  let serial = 0;
  const calls = new Map(), errors = [];
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.id) { calls.get(m.id)(m); calls.delete(m.id); }
    if (m.method === 'Runtime.exceptionThrown' || (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error'))
      errors.push(m.params.exceptionDetails?.exception?.description ?? m.params.args.map(a => a.description ?? a.value).join(' '));
  };
  const send = (method, params) => new Promise(resolve => {
    calls.set(++serial, resolve);
    ws.send(JSON.stringify({ id: serial, method, params }));
  });
  const run = async expression => {
    const { result, error } = await send('Runtime.evaluate', { expression, userGesture: true, returnByValue: true, awaitPromise: true });
    if (error || result.exceptionDetails) throw new Error(error?.message ?? result.exceptionDetails.exception?.description);
    return result.result.value;
  };
  const wait = async (test, ms = 60000) => {
    const until = Date.now() + ms;
    while (!(await run(test))) { assert.ok(Date.now() < until, 'Timeout ' + test); await sleep(150); }
  };
  await send('Runtime.enable');
  await send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 810, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url });
  await wait("window.game?.mainMenu?.mode === 'title'");
  await run(`(() => {
    let locked;
    Object.defineProperty(document, 'pointerLockElement', { get: () => locked });
    const change = v => { locked = v; document.dispatchEvent(new Event('pointerlockchange')); };
    document.exitPointerLock = () => change(null);
    game.canvas.requestPointerLock = async () => change(game.canvas);
  })()`);
  await sleep(500);
  const p = await run("(() => { const r = document.querySelector('.cm-nav__item').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()");
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased'])
    await send('Input.dispatchMouseEvent', { ...p, type, button: 'left', clickCount: 1 });
  await wait('game.player.enabled');
  await run(`(${helpers})()`);
  const retired = await run("[...game.zombieVoices.debug.bank.files.keys()].filter(u => /brain|hungry/i.test(u))");
  assert.deepEqual(retired, []);

  const ids = only.length ? only : await run('game.world.camps.map(c => c.id)');
  for (const id of ids) {
    await run(`game.game.restart(); game.player.setInvulnerable(true); bossTest.log.length = 0;
      game.game.debug.goto('${id}'); (() => { const h = bossTest.home('${id}'); game.player.teleport(h.x, h.z); })();
      bossTest.step(0.1); bossTest.begin('${id}'); void 0`);
    let here = false;
    for (let i = 0; i < 60 && !here; i++) here = await run(`bossTest.arrive('${id}', 8)`);
    assert.ok(here, id + ' boss arrives');
    const first = await run(`(() => { const b = game.zombies.boss, p = b.position; return {
      name: b.displayName, hp: b.maxHealth, wave: game.zombies.waveNumber, total: game.zombies.director.totalWaves,
      out: p.distanceTo(game.world.campById('${id}').position), bar: document.querySelector('.bossbar__name').textContent,
      shown: document.querySelector('.bossbar').classList.contains('is-visible'), tall: b.template.height * b.scale }; })()`);
    assert.equal(first.wave, first.total);
    assert.equal(first.bar, first.name);
    assert.ok(first.shown);
    let took = 0;
    for (; took < 90 && !(await run(`bossTest.step(1, () => { bossTest.clear(); return bossTest.touched('${id}'); })`)); took++);
    const at = await run('(() => { const b = game.zombies.boss; return b ? [b.state, b.siege ? "siege" : "player", b.position.distanceTo(game.player.position).toFixed(1), bossTest.log.join()] : "gone"; })()');
    assert.ok(took < 90, `${id}: never reached its target: ${at}`);

    // Look at it from in front, in real time.
    if (process.env.SHOTS) {
      await run(`(() => {
        bossTest.step(1.5, () => { bossTest.clear(); return ['chase', 'recover'].includes(game.zombies.boss.state); });
        const b = game.zombies.boss.position, z = game.zombies, me = game.player;
        let best;
        for (let i = 0; i < 48; i++) {
          const a = i * Math.PI / 12, r = i < 24 ? 5.8 : 4.4, x = b.x + Math.sin(a) * r, y = b.z + Math.cos(a) * r;
          if (z.isBlocked(x, y, 0.4) || !z.pathClear(x, y, b.x + Math.sin(a), b.z + Math.cos(a), 0.25)) continue;
          const lit = Math.hypot(x - game.world.campById('${id}').position.x, y - game.world.campById('${id}').position.z);
          if (!best || lit < best.lit) best = { x, z: y, lit };
        }
        best ??= { x: b.x + 5, z: b.z };
        me.setSurface?.(null);
        me.teleport(best.x, best.z, Math.atan2(best.x - b.x, best.z - b.z));
        window.aimer = setInterval(() => {
          const t = game.zombies.boss?.position;
          if (t) me.setLook(Math.atan2(me.position.x - t.x, me.position.z - t.z), 0.08);
        }, 16);
      })()`);
      await sleep(900);
      const { result } = await send('Page.captureScreenshot', { format: 'jpeg', quality: 90 });
      writeFileSync(join(process.env.SHOTS, `boss-${id}.jpg`), Buffer.from(result.data, 'base64'));
      if (id === 'lakeside') {
        await run("game.zombies.boss.enterChase(); game.zombies.boss.diveCd = 0; void 0");
        await wait('!!game.zombies.boss.mark');
        await run("clearInterval(aimer); (() => { const m = game.zombies.boss.mark, p = game.player; p.teleport(m.x, m.z + 6, 0); p.setLook(0, -0.32); })()");
        await sleep(350);
        const { result } = await send('Page.captureScreenshot', { format: 'jpeg', quality: 90 });
        writeFileSync(join(process.env.SHOTS, 'boss-lakeside-ring.jpg'), Buffer.from(result.data, 'base64'));
      }
      await run('clearInterval(window.aimer)');
    }

    await run('game.player.setInvulnerable(false); game.player.takeDamage(1000); void 0');
    await wait('game.player.isDead');
    // Solo retries wait for a click once the fall has played.
    await sleep(3000);
    await run("document.querySelector('#overlay').click()");
    await wait('!game.player.isDead && game.player.enabled', 20000);
    await run(`game.player.setInvulnerable(true); bossTest.begin('${id}'); void 0`);
    here = false;
    for (let i = 0; i < 12 && !here; i++) here = await run(`bossTest.arrive('${id}', 8)`);
    assert.ok(here, id + ' boss returns after a death');
    assert.equal(await run('game.zombies.waveNumber'), first.total);
    // Wait out the arrival, then hold steady fire. No shot takes more than its share.
    const secured = await run(`(() => {
      let n = 0;
      return bossTest.step(240, () => {
        const b = game.zombies.boss, enc = game.game.encounter;
        if ('${id}' === 'generator' && enc.st.dark) enc.restart('debug');
        if ('${id}' === 'watchtower' && enc.st.integrity < 40) enc.st.integrity = 80;
        if (b && ++n % 10 === 0) b.takeDamage(40, { part: 'body', weapon: 'mg' });
        if ('${id}' === 'lodge' && !b) { const e = bossTest.home('lodge'); game.player.teleport(e.x, e.z); }
        return game.game.phase === 'cleared';
      });
    })()`);
    assert.ok(secured, id + ' secured');
    assert.ok(await run(`game.game.cleared.includes('${id}')`));
    console.log(`${id}: ${first.name}, ${first.hp} hp, ${first.tall.toFixed(1)} m tall, from ${first.out.toFixed(0)} m, on target in ${took + 1} s (${at[3].split(',').slice(0, 5)}), retry and clear ok`);
  }
  assert.deepEqual([...new Set(errors)], []);
  console.log('Every boss appeared, reached its target, came back after a death and could be killed. No console errors.');
} finally {
  browser.kill();
  await sleep(500);
  rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
}

// Two full, independent Chrome windows against an already running Vite server.
// node tools/multiplayer_check.mjs [host URL] [guest URL]
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import assert from 'node:assert/strict';

const [, , hostURL = 'http://127.0.0.1:5173/', guestURL = hostURL] = process.argv;
const chrome = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const profiles = [], errors = [];

async function browser(url) {
  const port = 9400 + 250 * profiles.length + Math.floor(Math.random() * 250);
  const dir = mkdtempSync(join(tmpdir(), 'zf-lobby-'));
  const processHandle = spawn(chrome, ['--headless=new', '--enable-gpu', '--window-size=1100,760',
    '--mute-audio', '--no-first-run', '--no-default-browser-check', '--autoplay-policy=no-user-gesture-required',
    '--user-data-dir=' + dir, '--remote-debugging-port=' + port,
    ...(process.platform === 'darwin' ? ['--use-angle=metal'] : []), 'about:blank'], { stdio: 'ignore' });
  profiles.push({ processHandle, dir });
  let tab;
  for (let i = 0; i < 80 && !tab; i++) {
    try { tab = (await (await fetch('http://127.0.0.1:' + port + '/json')).json()).find(t => t.type === 'page'); }
    catch { await sleep(200); }
  }
  assert.ok(tab, 'Chrome did not start');
  const ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise(resolve => { ws.onopen = resolve; });
  const calls = new Map();
  let serial = 0;
  const send = (method, params) => new Promise((resolve, reject) => {
    const id = ++serial;
    calls.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
  ws.onmessage = ({ data }) => {
    const { id, method, params, result, error } = JSON.parse(data);
    if (id && calls.has(id)) {
      const c = calls.get(id);
      if (error) c.reject(new Error(error.message)); else c.resolve(result);
      calls.delete(id);
    }
    if (method === 'Runtime.exceptionThrown' || (method === 'Runtime.consoleAPICalled' && params.type === 'error')) {
      const e = params.exceptionDetails?.exception?.description ?? params.args?.map(a => a.description ?? a.value).join(' ');
      if (!errors.includes(e)) console.error(e);
      errors.push(e);
    }
  };
  await send('Runtime.enable');
  await send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await send('Page.navigate', { url });
  async function run(expression) {
    const r = await send('Runtime.evaluate', { expression, userGesture: true, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description);
    return r.result.value;
  }
  async function wait(test, timeout = 15000) {
    const until = Date.now() + timeout;
    while (!(await run(test))) {
      if (Date.now() > until) throw new Error('Timeout ' + test + ': ' + await run('document.body.innerText.slice(0,400)'));
      await sleep(120);
    }
  }
  async function shot(name) {
    if (!process.env.SHOTS) return;
    const shot = await send('Page.captureScreenshot', { format: 'jpeg', quality: 93 });
    writeFileSync(join(process.env.SHOTS, name + '.jpg'), Buffer.from(shot.data, 'base64'));
  }
  async function click(selector) {
    const pos = await run(`(() => {const r = document.querySelector('${selector}').getBoundingClientRect();return { x:r.x+r.width/2, y:r.y+r.height/2 }})()`);
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
      await send('Input.dispatchMouseEvent', { ...pos, type, button: 'left', clickCount: 1 });
    }
  }
  const key = (code, down) => send('Input.dispatchKeyEvent', { type: down ? 'keyDown' : 'keyUp', code });
  const resize = (width, height) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  return { run, wait, shot, click, key, resize };
}

try {
  const clients = await Promise.all([browser(hostURL), browser(guestURL)]);
  const [a, b] = clients;
  const both = fn => Promise.all(clients.map(fn));
  await both(c => c.wait("window.game?.mainMenu?.mode === 'title'", 90000));
  console.log('Both games loaded');
  await both(c => c.click('.cm-nav__item:nth-child(2)'));
  await sleep(600);
  await a.click('#cm-host');
  await a.wait('!!document.querySelector("#cm-start")');
  const code = await a.run('document.querySelector("#cm-room-code").value');
  await b.run(`document.querySelector("#cm-room-code").value="${code}"`);
  await b.click('#cm-join');
  await b.wait('!!document.querySelector("#cm-ready")');
  await b.click('#cm-ready');
  await a.wait('!document.querySelector("#cm-start").disabled');
  await sleep(500);
  await a.shot('squad-lobby');
  await a.click('#cm-start');
  await both(c => c.wait('game.multiplayer.remotes.size === 1'));
  await sleep(600);
  await both(c => c.click('.cm-nav__item'));
  await sleep(700);
  // Headless Chrome on macOS may refuse mouse capture without an active OS window.
  for (const client of clients) {
    if (!await client.run('game.player.enabled')) {
      console.log('Emulating pointer lock for an unfocused headless window');
      await client.run(`(() => {
        let locked;
        Object.defineProperty(document, 'pointerLockElement', { get: () => locked });
        const change = value => { locked = value; document.dispatchEvent(new Event('pointerlockchange')); };
        document.exitPointerLock = () => change(null);
        game.canvas.requestPointerLock = async () => change(game.canvas);
      })()`);
      await client.click('.cm-nav__item');
    }
  }
  await both(c => c.wait('game.player.enabled'));
  await both(c => c.wait('!![...game.multiplayer.remotes.values()][0].body.root.getObjectByName("CitySoldier")'));
  await both(c => c.resize(1440, 810));
  await both(c => c.wait('document.querySelectorAll(".hud-mate").length === 1'));
  await b.run('game.player.takeDamage(65)');
  await a.wait('!!document.querySelector(".hud-mate.hurt")');
  await b.run('game.player.heal(65)');
  await a.wait('!document.querySelector(".hud-mate.hurt")');
  await sleep(900);
  await a.shot('squad-host');
  await b.shot('squad-guest');
  console.log('Both players entered', await both(c => c.run('[game.player.position,game.zombies.list.length, game.game.objective]')));
  await both(c => c.wait('game.game.phase === "choose" && game.game.destinations.length === 7'));
  await b.key('KeyJ', true); await b.key('KeyJ', false);
  await b.wait('game.trailMap.open');
  await b.shot('squad-map');
  await b.key('KeyJ', true); await b.key('KeyJ', false);
  await a.run(`(() => {
    window.remoteShots = 0;
    const audio = game.weapons.services.audio;
    const play = audio.play.bind(audio);
    audio.play = (name, o) => { if (o?.group === 'squad-shot') window.remoteShots++; return play(name, o); };
  })()`);
  await b.run('document.dispatchEvent(new MouseEvent("mousedown",{button:0})); document.dispatchEvent(new MouseEvent("mouseup",{button:0}))');
  await a.wait('window.remoteShots > 0');
  console.log('Teammate shot received and audio dispatched');
  const p = await b.run('game.player.position');
  await b.key('KeyS', true);
  await a.wait(`Math.abs(game.multiplayer.remotes.get(2).body.root.position.z - ${p.z}) > 1`);
  await b.key('KeyS', false);
  await b.key('KeyC', true);
  await a.wait('game.multiplayer.remotes.get(2).isCrouching');
  await b.key('KeyC', false);
  await a.wait('!game.multiplayer.remotes.get(2).isCrouching');
  await a.run('game.zombies.despawnAll(); game.zombies.spawnAhead(6,{rise:false,force:true,type:"shambler"}); void 0');
  await b.wait('game.zombies.list.length === 1 && game.zombies.list[0].health === 100');
  await b.run('game.zombies.list[0].takeDamage(25,{part:"body"})');
  await both(c => c.wait('game.zombies.list[0].health === 75'));
  await b.run('game.zombies.list[0].takeDamage(100,{part:"body"})');
  await both(c => c.wait('game.zombies.list[0].isDead'));
  console.log('Movement and guest hits replicated');
  // Every zombie must walk the same way on both screens (src/enemies/gaits.js).
  await a.run(`(() => { game.zombies.despawnAll(); for (let i = 0; i < 6; i++) game.zombies.spawn(-10 + 4 * i, -26,
    { type: i % 3 ? 'shambler' : 'runner', rise: false, aggro: true, force: true, personality: 'relentless' }); })()`);
  await b.wait('game.zombies.list.length === 6 && game.zombies.list.every(z => z.gaits?.applied)');
  const walks = c => c.run('game.zombies.list.filter(z => z.isAlive).map(z => z.walkId).sort((x, y) => x - y).join()');
  const dealt = await walks(a);
  assert.equal(new Set(dealt.split(',').map(w => w % 40)).size, 6);
  assert.equal(await walks(b), dealt);
  console.log('Six different walks, the same on both screens', dealt);
  await a.run(`(() => {
    const p = game.multiplayer.remotes.get(2).position;
    game.zombies.spawn(p.x, p.z - 1, { type: 'runner', rise: false, aggro: true, heading: 0, force: true });
  })()`);
  await b.wait('game.player.health < 100');
  assert.equal(await a.run('game.player.health'), 100);
  await a.run('game.zombies.despawnAll();game.multiplayer.remotes.get(2).takeDamage(110,game.player.position)');
  await b.wait('game.player.isDead');
  await a.wait('game.multiplayer.remotes.get(2).isDead');
  await b.wait('!game.player.isDead && game.player.health === 100');
  await a.run('game.player.takeDamage(110)');
  await b.wait('game.multiplayer.remotes.get(1).isDead');
  await both(c => c.wait('!game.player.isDead && game.game.phase === "choose"'));
  const moveTo = (client, expression) => client.run(`(() => { const p = ${expression}; game.player.teleport(p.x,p.z); })()`);
  const use = async (client, id, done) => {
    await client.wait(`game.game.interact.focus?.id === "${id}"`);
    await client.key('KeyE', true);
    await client.wait(done);
    await client.key('KeyE', false);
  };
  const site = async id => {
    await a.run(`game.game.debug.goto('${id}')`);
    await moveTo(a, `game.world.campById('${id}').position`);
    await both(c => c.wait(`game.game.phase === 'camp' && game.game.encounter?.id === '${id}'`));
  };
  await both(c => c.wait("game.weapons.list.length === 1 && game.inventory.loadout.secondary === 'pistol'"));
  await moveTo(b, 'game.world.network.spider.routes[0].stops[0]');
  await b.wait("game.game.interact.focus?.id === 'A1'");
  assert.equal(await b.run("game.inventory.pickups.find(p => p.stop === 'A1').mesh.visible"), false);
  await use(b, 'A1', "game.game.visitedStops.includes('A1')");
  await a.wait("game.game.visitedStops.includes('A1')");
  await b.wait("game.inventory.pickups.find(p => p.stop === 'A1').mesh.visible");
  await b.key('KeyE', true); await b.key('KeyE', false);
  await b.wait("game.weapons.current.id === 'mp5' && game.inventory.loadout.primary === 'mp5'");
  assert.equal(await a.run("game.inventory.pickups.find(p => p.stop === 'A1').taken"), false);
  await b.run('game.player.setLook(0)');
  await b.key('ShiftLeft', true); await b.key('KeyW', true);
  await b.wait('game.player.isSprinting && game.player.velocity.length() > 6');
  await b.key('Digit2', true); await b.key('Digit2', false);
  await b.wait("game.weapons.current.id === 'pistol' && game.player.isSprinting");
  await b.run('document.dispatchEvent(new WheelEvent("wheel", {deltaX: -1, shiftKey: true}))');
  await b.wait("game.weapons.current.id === 'mp5' && game.player.isSprinting");
  await b.key('KeyC', true); await b.key('KeyC', false);
  await a.wait('game.multiplayer.remotes.get(2).isSliding');
  await b.key('KeyW', false); await b.key('ShiftLeft', false);
  await a.wait('!game.multiplayer.remotes.get(2).isSliding');
  console.log('Personal radio cases, sprint swaps and teammate slide passed');
  await moveTo(a, 'game.world.trails[0].sample(28)');
  await both(c => c.wait("game.game.destinations[0] === 'survivor' && game.game.phase === 'trail'"));
  await both(c => c.wait('game.hud_api.waypoints.markers.some(m => m.active && m.key === "trail")'));
  const distances = await both(c => c.run('document.querySelector(".hud-objective__sub").textContent'));
  assert.notEqual(distances[0], distances[1]);
  await both(c => c.resize(2560, 1080));
  await sleep(600);
  await a.shot('trail-host');
  await b.shot('trail-guest');
  await b.key('KeyI', true); await b.key('KeyI', false);
  await b.wait('game.inventory.open && !game.mainMenu.active');
  await b.shot('pack-guest');
  await b.key('KeyI', true); await b.key('KeyI', false);
  await b.wait('game.player.enabled');
  await both(c => c.resize(1440, 810));
  await moveTo(a, 'game.world.network.spider.routes[1].stops[1]');
  await a.wait("game.game.destinations[0] === 'generator' && game.zombies.list.some(z=>z.scale>1.3)");
  await a.run('game.zombies.list.find(z=>z.scale>1.3).kill()');
  await b.wait("game.game.visitedStops.includes('B2')");
  console.log('Radio, route switch and patrol reward synced');
  await both(c => c.run('game.player.setInvulnerable(true)'));
  await site('generator');
  await moveTo(b, "game.world.campById('generator').features.generator.interactPoint");
  await use(b, 'generator', "game.game.encounter.st.state === 'waves'");
  await a.run("game.game.encounter.fail('test')");
  await b.wait('game.game.encounter.st.dark');
  await use(b, 'generator', '!game.game.encounter.st.dark');
  await a.wait('!game.game.encounter.st.dark && game.game.encounter.st.restarts === 1');
  await a.run('game.player.setInvulnerable(false);game.player.takeDamage(110)');
  await a.wait('!game.player.isDead');
  await a.run('game.player.setInvulnerable(true)');
  await both(c => c.wait("game.game.encounter.st.state === 'waves' && game.world.campById('generator').features.generator.running"));
  console.log('Guest generator start and restart, host respawn without reset');
  await site('military');
  await moveTo(b, "game.game.encounter.gunFeature.position");
  await use(b, 'gun', 'game.game.encounter.mg.mounted');
  await a.wait('game.game.encounter.st.owner === 2');
  await b.key('KeyE', true); await b.key('KeyE', false);
  await a.wait('game.game.encounter.st.owner === 0');
  console.log('Guest mount and release synced');
  await site('watchtower');
  const tower = "game.world.campById('watchtower').features.tower";
  await moveTo(b, tower + '.buildPoint');
  await use(b, 'buildTower', "game.game.encounter.st.state === 'ready'");
  await moveTo(b, tower + '.ladders[0].bottom');
  await use(b, 'climbTower', 'game.game.encounter.climbing');
  await both(c => c.wait("game.game.encounter.st.state === 'waves'", 30000));
  await a.run('game.game.encounter.st.integrity = 60');
  await b.run(`game.player.position.copy(${tower}.repairPoint)`);
  await use(b, 'repairTower', 'game.game.encounter.st.repaired');
  await a.wait('game.game.encounter.st.repaired && game.game.encounter.st.integrity === 90');
  await moveTo(a, tower + '.stairs.bottom');
  await use(a, 'climbTower', 'game.game.encounter.climbing');
  console.log('Guest built, climbed first and repaired. Host could still take stairs.');
  // Each camp's boss: same name and health on both screens, guest damage, a guest death mid-fight.
  for (const [id, name] of [['generator', 'The Blackout'], ['military', 'Ironhide'], ['lakeside', 'The Drowned'],
    ['bridge', 'The Toll Taker'], ['lodge', 'The Houndmaster'], ['watchtower', 'The Feller']]) {
    await site(id);
    if (id === 'lodge') await both(c => moveTo(c, "game.world.campById('lodge').features.lodge.entry"));
    await a.run('game.game.debug.jumpToBoss()');
    await both(c => c.wait('!!game.zombies.boss && document.querySelector(".bossbar").classList.contains("is-visible")', 20000));
    await both(async c => assert.equal(await c.run('document.querySelector(".bossbar__name").textContent'), name));
    assert.equal(await b.run('game.zombies.boss.kind'), await a.run('game.zombies.boss.kind'));
    assert.ok(Math.abs(await b.run('game.zombies.boss.scale') - await a.run('game.zombies.boss.scale')) < 0.01);
    const max = await a.run('game.zombies.boss.maxHealth');
    await b.wait(`game.zombies.boss.maxHealth === ${max}`);
    await b.run('game.zombies.boss.takeDamage(100, { part: "body", weapon: "mg" })');
    const loss = id === 'generator' ? 40 : 100;
    await both(c => c.wait(`game.zombies.boss.health <= ${max - loss}`));
    if (id === 'military') {
      await b.run('game.zombies.boss.takeDamage(100, { part: "body" })');
      await both(c => c.wait(`game.zombies.boss.health === ${max - 135}`));
      await b.wait('document.querySelector(".bossbar__state").textContent === "Armoured"');
    }
    if (id === 'lakeside') {
      await a.run('game.zombies.boss.diveCd = 0');
      await b.wait('document.querySelector(".bossbar__state").textContent === "Submerged"');
      await b.wait('game.zombies.boss.wave.mesh.visible && game.zombies.boss.marked', 15000);
      await b.shot('boss-ring-guest');
    }
    if (id === 'bridge') {
      await b.run('game.player.setInvulnerable(false); game.player.takeDamage(110)');
      await a.wait('game.multiplayer.remotes.get(2).isDead');
      await b.wait('!game.player.isDead');
      await b.run('game.player.setInvulnerable(true)');
      assert.ok(await a.run('game.zombies.boss?.isAlive && game.zombies.waveNumber === 3'));
      await b.wait('game.game.encounter.st.hits.includes(0)', 30000);
    }
    await b.shot('boss-guest-' + id);
    await a.run('game.zombies.boss.kill()');
    await b.wait('document.querySelector(".bossbar__state").textContent === "Slain"');
    if (id === 'lodge') await moveTo(a, "game.world.campById('lodge').features.lodge.entry");
    await both(c => c.wait("game.game.phase === 'cleared'", 25000));
  }
  // Reopen those routes so the run isn't over.
  await a.run('game.game.debug.st.cleared.clear(); game.game.debug.st.order.length = 0');
  console.log('Six camp bosses synced: name, health, guest damage, plates, dive ring, guest death and clears');
  await a.run('game.game.debug.goto("survivor")');
  await a.run('game.game.debug.jumpToBoss()');
  await both(c => c.wait("game.game.phase === 'camp' && !!game.zombies.boss"));
  await b.wait('game.zombies.waveNumber === 5 && game.game.objective.text === "Kill the monster"');
  console.log('Enemy aggression, both respawns and camp boss synced');
  await a.run('game.zombies.resetAll();game.game.debug.enterCleared()');
  await both(c => c.wait("game.game.gate.id === 'survivor'"));
  await both(c => c.wait('game.inventory.keyring[0].recovered'));
  const bunker = "game.world.landmarks.exits.get('survivor')";
  await moveTo(b, bunker + '.position');
  await b.run(`(() => { const n = ${bunker}.normal; game.player.setLook(Math.atan2(n.x, n.z), 0); })()`);
  await use(b, 'bunker', 'game.game.gate.progress > 0');
  await both(c => c.wait('game.game.gate.progress === 1'));
  await b.shot('squad-bunker');
  const clip = await b.run('game.weapons.current.clip');
  await b.run('document.dispatchEvent(new MouseEvent("mousedown",{button:0})); document.dispatchEvent(new MouseEvent("mouseup",{button:0}))');
  await b.wait("game.game.phase === 'choose'");
  assert.equal(await b.run('game.weapons.current.clip'), clip);
  console.log('Guest opened and clicked the shared bunker without firing');
  await both(c => c.wait("game.game.phase === 'choose' && game.game.cleared.includes('survivor') && game.player.position.length() < 8"));
  await both(c => c.wait('game.inventory.keyring[0].recovered'));
  const lodge = "game.world.campById('lodge').features";
  const porch = lodge + '.assault.lanes[1]';
  await moveTo(b, porch + '.spawn');
  await both(c => c.wait("game.game.encounter?.id === 'lodge' && game.game.encounter.st.state === 'waiting'"));
  await moveTo(a, porch + '.barrier.clone().lerp(' + porch + '.spawn, 0.12)');
  await moveTo(b, lodge + '.lodge.entry');
  await both(c => c.wait(`game.zombies.wavePhase === 'countdown' && ${lodge}.assault.lanes.every(
    l => game.zombies.isBlocked(l.barrier.x, l.barrier.z, 0.35))`));
  await use(a, 'lodge-enter', lodge + '.lodge.inside(game.player.position)');
  await a.wait('game.zombies.list.some(z => z.huntTarget?.id === "lodge-1")', 30000);
  await a.run(`(() => {
    const target = game.zombies.list.find(z => z.huntTarget?.id === 'lodge-1').huntTarget;
    for (let i = 0; i < 6; i++) target.takeDamage();
  })()`);
  await b.wait('game.game.encounter.st.hits[1] === 0');
  await use(b, 'lodge-repair-1', 'game.game.encounter.st.hits[1] === 1');
  await a.wait('game.game.encounter.st.hits[1] === 1');
  await a.run('game.game.debug.skipWave()');
  await both(c => c.wait("game.zombies.wavePhase === 'breather' && game.game.encounter.st.hits.every(n => n === 6)"));
  console.log('Shared return, guest lodge entry, late host entry, guest repair and wave reset passed');
  await a.run('game.session.leave()');
  await both(c => c.wait("game.mainMenu.mode === 'title' && game.multiplayer.remotes.size === 0 && !game.player.enabled"));
  assert.match(await b.run('game.session.state.error'), /host left/i);
  await b.key('Escape', true);
  await b.key('Escape', false);
  await b.wait('!document.querySelector(".cm-drawer").classList.contains("is-open")');
  await sleep(600);
  await both(c => c.click('.cm-nav__item'));
  await both(c => c.wait("game.player.enabled && game.game.phase === 'choose'"));
  await both(c => c.wait('document.querySelector(".hud-objective__text").textContent === "Choose a trail"'));
  assert.equal(await a.run('document.querySelector(".hud-lives").childElementCount'), 3);
  await both(c => c.wait('!game.inventory.keyring.some(k => k.recovered) && document.querySelector(".hud-squad").hidden'));
  assert.deepEqual([...new Set(errors)], []);
  console.log('Clean exit, guest disconnect notice and solo restart passed');
} finally {
  for (const { processHandle } of profiles) processHandle.kill();
  await sleep(500);
  for (const { dir } of profiles) rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
}

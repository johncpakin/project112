// Play every gun in the real shooting range: hold, aim, reload with rounds left, reload empty.
//   node tools/weapons_live.mjs OUTDIR [ids, comma separated] [frames per reload]
// Writes one contact sheet source folder per gun and checks ammo, clip names and console errors.
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
const [, , out, ids = 'pistol,ember,uzi,mp5,p90,ak,m4a1,garand,double,pump,auto,sniper', frames = '9'] = process.argv;
const base = process.env.BASE ?? 'http://localhost:5173', extra = process.env.QUERY ?? '';
const chrome = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const dir = mkdtempSync(join(tmpdir(), 'zf-live-')), port = 9100 + Math.floor(Math.random() * 280);
const proc = spawn(chrome, ['--headless=new', '--enable-gpu', '--use-angle=' + (process.platform === 'darwin' ? 'metal' : 'default'), '--window-size=1280,720', '--mute-audio',
  '--autoplay-policy=no-user-gesture-required', '--no-first-run', '--user-data-dir=' + dir, '--remote-debugging-port=' + port, 'about:blank'], { stdio: 'ignore' });
let bad = 0;
try {
  let tab;
  for (let i = 0; i < 80 && !tab; i++) { try { tab = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page'); } catch { await sleep(150); } }
  const ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  let serial = 0;
  const calls = new Map(), errors = [];
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.id) calls.get(m.id)?.(m.result ?? m);
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description);
    if (m.method === 'Runtime.consoleAPICalled' && (m.params.type === 'error' || /\[weapons\]/.test(m.params.args[0]?.value))) errors.push(m.params.args.map((a) => a.value ?? a.description).join(' '));
  };
  const send = (method, params) => new Promise((r) => { calls.set(++serial, r); ws.send(JSON.stringify({ id: serial, method, params })); });
  const run = async (expression) => { const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description); return r.result?.value; };
  const until = async (test, what, ms = 60000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(60)) if (await run(test)) return; throw new Error('timed out: ' + what); };
  const shot = async (file) => { const s = await send('Page.captureScreenshot', { format: 'jpeg', quality: 84 }); writeFileSync(file, Buffer.from(s.data, 'base64')); };
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: `${base}/?range=1${extra}` });
  await until('!!window.game?.weapons?.debug && !!window.game.range?.active', 'range');
  await run('game.weapons.debug.loadAll().then(() => 1)');
  await run('game.weapons.debug.enable(), 1');
  // The pause menu needs a real mouse lock to go away.
  await run(`document.head.append(Object.assign(document.createElement('style'), { textContent: '#overlay,.menu,.mm,.main-menu{display:none!important}' })), 1`);
  if (process.env.DOM) console.log(await run(`[...document.elementsFromPoint(60,370)].map(e => e.tagName + '#' + e.id + '.' + e.className).join(' < ')`));
  for (const id of ids.split(',')) {
    const W = 'game.weapons', folder = join(out, id);
    mkdirSync(folder, { recursive: true });
    await run(`${W}.debug.setAds(false), ${W}.switchTo('${id}'), 1`);
    await until(`${W}.current.id === '${id}' && ${W}.debug.st.phase === 'ready' && !${W}.debug.st.drawClip`, id + ' ready', 9000);
    await sleep(250);
    await shot(join(folder, 'hold.jpg'));
    // Where the muzzle flash will appear, in pixels.
    const tip = await run(`(() => { const s = ${W}.debug.vmUniforms.uVmFovScale.value, p = ${W}.debug.cur.vm.muzzle.getWorldPosition(game.camera.position.clone()).project(game.camera); return [640 + p.x * s * 640, 360 - p.y * s * 360].map(Math.round); })()`);
    await run(`${W}.debug.setAds(true), 1`);
    await sleep(700);
    await shot(join(folder, 'aim.jpg'));
    const sight = await run(`${W}.debug.sightPx()`);
    await run(`${W}.debug.setAds(false), 1`);
    await sleep(400);
    for (const empty of [false, true]) {
      const kind = empty ? 'empty' : 'part';
      const want = await run(`(() => { const c = ${W}.debug.cur; c.clip = ${empty ? 0 : 'Math.max(1, c.def.magSize - 2)'}; c.reserve = Math.max(c.reserve, 60); c.vm.setEmpty?.(c.clip === 0); return c.def.magSize; })()`);
      await sleep(80);
      await run(`${W}.debug.reload()`);
      let n = 0, seen = new Set();
      const t0 = Date.now(), gap = Number(process.env.GAP ?? (empty ? 330 : 230)); // ms between pictures
      while (await run(`${W}.isReloading`)) {
        if (n < Number(frames)) { await shot(join(folder, `${kind}-${String(n).padStart(3, '0')}.jpg`)); n++; }
        seen.add(await run(`(${W}.debug.cur.vm.debug.actions ? [...${W}.debug.cur.vm.debug.actions].filter(([, a]) => a.getEffectiveWeight() > 0.5 && a.isRunning()).map(([k]) => k)[0] : 'shared') ?? '-'`));
        if (Date.now() - t0 > 20000) throw new Error(id + ' reload never ended');
        await sleep(Math.max(0, n * gap - (Date.now() - t0)));
      }
      const clip = await run(`${W}.current.clip`);
      if (clip !== want) bad++;
      console.log(id.padEnd(7), kind.padEnd(5), `${clip}/${want}`, clip === want ? 'ok ' : 'BAD', ((Date.now() - t0) / 1000).toFixed(1) + 's', [...seen].join(' '), empty ? '' : `muzzle ${tip} sights rear ${sight?.rear.map((v) => v.toFixed(0))} front ${sight?.front.map((v) => v.toFixed(0))}`);
      await sleep(350);
    }
  }
  if (errors.length) { bad++; console.log('console:', [...new Set(errors)].slice(0, 8).join('\n')); } else console.log('no console errors');
  ws.close();
} finally {
  proc.kill();
  await sleep(400);
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
process.exitCode = bad ? 1 : 0;

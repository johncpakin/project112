// node tools/models/shoot-sheets.mjs OUTDIR "name|prop=auto&view=eye" ...
// PAGE=gait-sheet picks another sheet page in this folder.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
const [, , out, ...jobs] = process.argv;
const base = process.env.BASE ?? 'http://localhost:5173';
const chrome = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
mkdirSync(out, { recursive: true });
const dir = mkdtempSync(join(tmpdir(), 'zf-sheet-')), port = 9700 + Math.floor(Math.random() * 250);
const proc = spawn(chrome, ['--headless=new', '--enable-gpu', '--use-angle=' + (process.platform === 'darwin' ? 'metal' : 'default'),
  '--no-first-run', '--user-data-dir=' + dir, '--remote-debugging-port=' + port, 'about:blank'], { stdio: 'ignore' });
try {
  let tab;
  for (let i = 0; i < 80 && !tab; i++) {
    try { tab = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page'); } catch { await sleep(150); }
  }
  const ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  let serial = 0;
  const calls = new Map();
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.id) calls.get(m.id)?.(m.result ?? m);
    if (m.method === 'Runtime.exceptionThrown') console.error(m.params.exceptionDetails.exception?.description);
  };
  const send = (method, params) => new Promise((r) => { calls.set(++serial, r); ws.send(JSON.stringify({ id: serial, method, params })); });
  const run = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result?.value;
  await send('Runtime.enable');
  for (const job of jobs) {
    const [name, query] = job.split('|');
    await send('Page.navigate', { url: base + '/tools/models/' + (process.env.PAGE ?? 'reload-sheet') + '.html?' + query });
    let title = '';
    for (let i = 0; i < 200 && !title?.startsWith('ready'); i++) { await sleep(100); title = await run('document.title'); }
    // A page can hand over finished pictures instead of being photographed.
    const files = await run('window.files');
    if (files) {
      for (const [file, data] of Object.entries(files)) writeFileSync(join(out, file), Buffer.from(data.split(',')[1], 'base64'));
      console.log(name, Object.keys(files).join(' '));
      continue;
    }
    const [width, height] = (await run('[document.querySelector("canvas").clientWidth, document.querySelector("canvas").clientHeight]')) ?? [800, 600];
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await sleep(120);
    const shot = await send('Page.captureScreenshot', { format: 'jpeg', quality: 88 });
    writeFileSync(join(out, name + '.jpg'), Buffer.from(shot.data, 'base64'));
    console.log(name, title);
  }
  ws.close();
} finally {
  proc.kill();
  await sleep(400);
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}

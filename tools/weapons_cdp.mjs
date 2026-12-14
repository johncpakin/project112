// Scripted headless-Chrome session over the DevTools protocol (one browser, many steps).
// Used for the weapon lab measurements/renders and the in-game weapon checks.
//
// usage: node tools/weapons_cdp.mjs <url> <steps.json | -> [--size 1600x900]
// steps: [{ "wait": ms }, { "eval": "js expr (awaited)" , "label": "..." }, { "shot": "out.jpg" }, { "waitFor": "js expr", "timeout": ms }]
// Eval results are printed as JSON (truncated to 4000 chars); console errors/warnings are printed at the end.
import { spawn } from 'child_process'; import fs from 'fs'; import os from 'os'; import path from 'path';

const args = process.argv.slice(2);
const sizeArg = args.indexOf('--size');
const size = sizeArg >= 0 ? args.splice(sizeArg, 2)[1] : '1600x900';
const [url, stepsPath] = args;
const steps = JSON.parse(stepsPath === '-' ? fs.readFileSync(0, 'utf8') : fs.readFileSync(stepsPath, 'utf8'));
const port = 9400 + Math.floor(Math.random() * 500);
const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'zf-chrome-'));
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', [
  '--headless=new', '--enable-gpu', '--use-angle=metal', `--window-size=${size.replace('x', ',')}`,
  `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`, '--autoplay-policy=no-user-gesture-required', '--mute-audio', 'about:blank',
], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  let tabs; for (let i = 0; i < 80; i++) { try { tabs = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); break; } catch { await sleep(250); } }
  const ws = new WebSocket(tabs.find((t) => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  let id = 0; const pending = new Map(); const logs = [];
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id && pending.has(d.id)) { pending.get(d.id)(d.result ?? d.error); pending.delete(d.id); }
    if (d.method === 'Runtime.consoleAPICalled') {
      const line = d.params.type + ': ' + d.params.args.map((a) => a.value ?? a.description).join(' ').slice(0, 400);
      if (['error', 'warning'].includes(d.params.type)) logs.push(line);
      else if (process.env.CDP_LOG) console.log('  [page]', line);
    }
    if (d.method === 'Runtime.exceptionThrown') logs.push('EXC: ' + (d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text).slice(0, 500));
  };
  const send = (method, params = {}) => new Promise((r) => { pending.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
  await send('Runtime.enable'); await send('Page.enable');
  const t0 = Date.now();
  await send('Page.navigate', { url });
  for (const s of steps) {
    if (s.wait) await sleep(s.wait);
    if (s.waitFor) {
      const until = Date.now() + (s.timeout ?? 30000);
      for (;;) {
        const r = await send('Runtime.evaluate', { expression: s.waitFor, returnByValue: true });
        if (r.result?.value) { console.log(`waitFor ok after ${((Date.now() - t0) / 1000).toFixed(2)} s: ${s.waitFor.slice(0, 60)}`); break; }
        if (Date.now() > until) { console.log('waitFor TIMEOUT:', s.waitFor); break; }
        await sleep(100);
      }
    }
    if (s.eval) {
      const r = await send('Runtime.evaluate', { expression: s.eval, awaitPromise: true, returnByValue: true });
      const v = r.exceptionDetails ? 'EXC ' + (r.exceptionDetails.exception?.description ?? r.exceptionDetails.text) : JSON.stringify(r.result?.value ?? r.result);
      console.log(`${s.label ?? 'eval'}: ${String(v).slice(0, s.max ?? 4000)}`);
    }
    if (s.shot) {
      const shot = await send('Page.captureScreenshot', { format: 'jpeg', quality: 88 });
      fs.mkdirSync(path.dirname(s.shot), { recursive: true });
      fs.writeFileSync(s.shot, Buffer.from(shot.data, 'base64'));
      console.log('shot', s.shot);
    }
  }
  console.log([...new Set(logs)].slice(0, 20).join('\n') || 'no console errors');
} finally { chrome.kill(); await sleep(400); try { fs.rmSync(prof, { recursive: true, force: true }); } catch { /* */ } }

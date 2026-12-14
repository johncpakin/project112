// Headless-Chrome screenshot + eval over the DevTools protocol.
// usage: node tools/shot.mjs <url> <out.jpg> <waitMs> [jsExpr] [settleMs]
import { spawn } from 'child_process'; import fs from 'fs'; import os from 'os'; import path from 'path';
const [url, out, waitMs = '8000', expr, settle = '1500'] = process.argv.slice(2);
const port = 9400 + Math.floor(Math.random() * 500);
const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'zf-chrome-'));
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', '--enable-gpu', '--use-angle=metal', `--window-size=${process.env.WINDOW || '1600,900'}`, `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`, '--autoplay-policy=no-user-gesture-required', '--mute-audio', ...(process.env.CHROME_FLAGS ? process.env.CHROME_FLAGS.split(' ') : []), 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
try {
  let tabs; for (let i = 0; i < 60; i++) { try { tabs = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); break; } catch { await sleep(250); } }
  const ws = new WebSocket(tabs.find(t => t.type === 'page').webSocketDebuggerUrl);
  await new Promise(r => ws.onopen = r);
  let id = 0; const pending = new Map(); const logs = [];
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) { pending.get(d.id)(d.result ?? d.error); pending.delete(d.id); }
    if (d.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(d.params.type)) logs.push(d.params.type + ': ' + d.params.args.map(a => a.value ?? a.description).join(' ').slice(0, 300));
    if (d.method === 'Runtime.exceptionThrown') logs.push('EXC: ' + (d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text).slice(0, 400)); };
  const send = (method, params = {}) => new Promise(r => { pending.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
  await send('Runtime.enable'); await send('Page.enable');
  await send('Page.navigate', { url });
  await sleep(+waitMs);
  if (expr) { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); console.log('eval:', JSON.stringify(r.result?.value ?? r).slice(0, 1500)); await sleep(+settle); }
  const shot = await send('Page.captureScreenshot', { format: 'jpeg', quality: 85 });
  fs.writeFileSync(out, Buffer.from(shot.data, 'base64'));
  console.log([...new Set(logs)].slice(0, 12).join('\n') || 'no console errors');
} finally { chrome.kill(); await sleep(400); try { fs.rmSync(prof, { recursive: true, force: true }); } catch {} }

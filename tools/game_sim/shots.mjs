// Lane C2 headless screenshot runner: one Chrome page, a sequence of steps.
//   node tools/game_sim/shots.mjs <url> <outDir> <steps.json>
//   steps: [{ eval?: "js", wait?: ms, shot?: "name.jpg", log?: "js returning value to print" }]
import { spawn } from 'child_process'; import fs from 'fs'; import os from 'os'; import path from 'path';
const [url, outDir, stepsFile] = process.argv.slice(2);
const steps = JSON.parse(fs.readFileSync(stepsFile, 'utf8'));
fs.mkdirSync(outDir, { recursive: true });
const port = 9400 + Math.floor(Math.random() * 500);
const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'zf-c2-'));
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', '--enable-gpu', '--use-angle=metal', '--window-size=1600,900', `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`, '--autoplay-policy=no-user-gesture-required', '--mute-audio', 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  let tabs; for (let i = 0; i < 60; i++) { try { tabs = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); break; } catch { await sleep(250); } }
  const ws = new WebSocket(tabs.find((t) => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  let id = 0; const pending = new Map(); const logs = [];
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) { pending.get(d.id)(d.result ?? d.error); pending.delete(d.id); }
    if (d.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(d.params.type)) logs.push(d.params.type + ': ' + d.params.args.map((a) => a.value ?? a.description).join(' ').slice(0, 300));
    if (d.method === 'Runtime.exceptionThrown') logs.push('EXC: ' + (d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text).slice(0, 400)); };
  const send = (method, params = {}) => new Promise((r) => { pending.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
  await send('Runtime.enable'); await send('Page.enable');
  await send('Page.navigate', { url });
  for (const s of steps) {
    if (s.wait) await sleep(s.wait);
    if (s.eval) { const r = await send('Runtime.evaluate', { expression: s.eval, awaitPromise: true, returnByValue: true }); if (r?.exceptionDetails) console.log('eval EXC:', JSON.stringify(r.exceptionDetails).slice(0, 400)); else if (s.print !== false && r?.result?.value !== undefined) console.log(`eval${s.name ? ' ' + s.name : ''}:`, JSON.stringify(r.result.value).slice(0, 900)); }
    if (s.after) await sleep(s.after);
    if (s.shot) { const shot = await send('Page.captureScreenshot', { format: 'jpeg', quality: 85 }); fs.writeFileSync(path.join(outDir, s.shot), Buffer.from(shot.data, 'base64')); console.log('shot', s.shot); }
  }
  console.log([...new Set(logs)].slice(0, 20).join('\n') || 'no console errors');
} finally { chrome.kill(); await sleep(400); try { fs.rmSync(prof, { recursive: true, force: true }); } catch {} }

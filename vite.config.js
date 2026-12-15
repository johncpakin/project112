import { defineConfig } from 'vite';
import fs from 'node:fs';
import path from 'node:path';
import { lobby } from './server/lobby.js';

// Dev only: the in-game look-tuning panel (src/ui/tuning.js) POSTs its values here; they are
// written to tuning.json in the project root so they can be reviewed and locked in as defaults.
const tuningSink = () => ({
  name: 'zf-tuning-sink',
  configureServer(server) {
    // perf monitor recordings (F4 in game) -> perf-logs/<time>.json
    server.middlewares.use('/__perflog', (req, res) => {
      if (req.method !== 'POST') { res.statusCode = 405; return res.end(); }
      const chunks = []; let size = 0;
      req.on('data', (c) => { chunks.push(c); size += c.length; if (size > 64e6) req.destroy(); });
      req.on('end', () => {
        try {
          const body = Buffer.concat(chunks).toString(); JSON.parse(body);
          const dir = path.resolve(server.config.root, 'perf-logs'); fs.mkdirSync(dir, { recursive: true });
          const name = 'perf-' + new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19) + '.json';
          fs.writeFileSync(path.join(dir, name), body); res.statusCode = 200; res.end('perf-logs/' + name);
        } catch { res.statusCode = 400; res.end(); }
      });
    });
    server.middlewares.use('/__tuning', (req, res) => {
      if (req.method !== 'POST') { res.statusCode = 405; return res.end(); }
      let body = '';
      req.on('data', (c) => { body += c; if (body.length > 1e5) req.destroy(); });
      req.on('end', () => {
        try { JSON.parse(body); fs.writeFileSync(path.resolve(server.config.root, 'tuning.json'), body + '\n'); res.statusCode = 204; }
        catch { res.statusCode = 400; }
        res.end();
      });
    });
  },
});

// Development serves the whole art library. The browser build needs only
// game assets, with previews and the Codex-only character collection omitted.
const gameAssets = {
  name: 'zf-game-assets',
  apply: 'build',
  writeBundle({ dir }) {
    const source = path.resolve(import.meta.dirname, 'public');
    const workFiles = new Set([
      'characters.json', 'hooded_woman.glb', 'soldier_mutation.glb',
      'hollow.glb', // hollow-runtime.glb still references hollow-jaw.bin
    ]);
    for (const folder of ['audio', 'models', 'textures', 'ui', 'favicon.svg']) {
      fs.cpSync(path.join(source, folder), path.join(dir, folder), {
        recursive: true,
        filter(file) {
          const name = path.basename(file);
          return name !== '_preview' && !name.startsWith('.') && !workFiles.has(name);
        },
      });
    }
  },
};

export default defineConfig({
  plugins: [tuningSink(), lobby, gameAssets],
  // host: true binds to all interfaces so other computers on the LAN can load the game for testing
  // (http://<this-mac's-ip>:5173 or http://<mac-name>.local:5173). '.local' allows the Bonjour hostname.
  server: { host: true, allowedHosts: ['.local'], port: 5173, open: false, watch: { ignored: ['**/tuning.json', '**/perf-logs/**', '**/assets/raw/**', '**/codex/**', '**/studio/**'] } },
  preview: { host: true, allowedHosts: ['.local'] },
  build: { target: 'es2022', copyPublicDir: false },
});

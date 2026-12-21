import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createBank, RETIRED_LINES } from '../src/audio/bank.js';
import { VOICE_SETTINGS } from '../src/audio/config.js';

const root = new URL('../public/audio/zombies/', import.meta.url);

test('retired zombie lines are never fetched, in any category or creature', async t => {
  const manifest = { creatures: { shambler: { gameType: 'shambler', sounds: {
    idle: ['idle_hungry_01.mp3', 'idle_help_01.mp3'], chase: ['chase_brains_01.mp3', 'chase_Hungry_02.wav'], hungry: ['hungry_01.wav'],
  } } } };
  const fetched = [];
  const saved = globalThis.fetch;
  t.after(() => { globalThis.fetch = saved; });
  globalThis.fetch = async url => {
    fetched.push(String(url));
    return new Response(String(url).endsWith('manifest.json') ? JSON.stringify(manifest) : new Uint8Array(8));
  };
  const buffer = { numberOfChannels: 1, length: 1, getChannelData: () => new Float32Array(1) };
  const bank = createBank({ decodeAudioData: async () => buffer }, VOICE_SETTINGS, '/v/');
  await bank.refresh();
  assert.deepEqual(fetched, ['/v/manifest.json', '/v/shambler/idle_help_01.mp3']);
  assert.equal(bank.sounds('shambler', 'chase').length, 0);
  assert.equal(bank.sounds('shambler', 'idle').length, 1);
});

test('the shipped manifest lists only files that exist and no retired line', () => {
  const { creatures } = JSON.parse(readFileSync(new URL('manifest.json', root)));
  for (const [id, { sounds }] of Object.entries(creatures)) {
    for (const file of Object.values(sounds).flat()) {
      assert.ok(!RETIRED_LINES.test(file), file);
      assert.ok(existsSync(new URL(`${id}/${file}`, root)), file);
    }
  }
});

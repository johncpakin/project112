import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseNotes } from './patch-notes.mjs';

const entry = [
  '## 2026-12-13 · First change',
  '- **Fixed** An issue.',
  '- **Added** A feature.',
  '- **Files** [Game](src/game/index.js)',
  '- **Checks** Playtested.',
  '- **Codex** none',
].join('\n');

test('same-day updates have distinct IDs and preserve multiple changes', () => {
  const notes = parseNotes(entry + '\n\n' + entry.replace('First', 'Second'));
  assert.equal(notes.length, 2);
  assert.notEqual(notes[0].id, notes[1].id);
  assert.deepEqual(notes[0].changes.map(c => c.kind), ['fixed', 'added']);
  assert.equal(notes[1].codex, 'none');
});

test('rejects ambiguous or incomplete patch notes', () => {
  assert.throws(() => parseNotes(entry + '\n' + entry), /Duplicate heading/);
  assert.throws(() => parseNotes(entry.replace('12-13', '02-30')), /Invalid date/);
  assert.throws(() => parseNotes(entry.split('\n').slice(0, -1).join('\n')), /needs codex/);
  assert.throws(() => parseNotes(entry.replace('Fixed', 'Planned')), /Unknown label/);
});

test('the project changelog can be read as patch notes', () => {
  parseNotes(readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8'));
});

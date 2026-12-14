// Read-only input for a future Codex review. No Git, network or SQLite required.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const required = ['files', 'checks', 'codex'];
const kinds = ['added', 'changed', 'fixed', 'removed'];

export function parseNotes(markdown) {
  const notes = [], ids = new Set();
  let note;
  for (const [i, line] of markdown.split(/\r?\n/).entries()) {
    const fail = message => { throw new Error('CHANGELOG.md line ' + (i + 1) + ' — ' + message); };
    if (line.startsWith('## ')) {
      const heading = /^## (\d{4}-\d{2}-\d{2}) · (.+)$/.exec(line.trimEnd());
      if (!heading) fail('Expected a date, middle dot and title');
      const [, date, title] = heading;
      const day = new Date(date + 'T00:00:00Z');
      if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== date) fail('Invalid date');
      const id = date + ' · ' + title;
      if (ids.has(id)) fail('Duplicate heading ' + id);
      ids.add(id);
      note = { id, date, title, changes: [] };
      notes.push(note);
    } else if (note && line.trim()) {
      const bullet = /^- \*\*([A-Za-z]+)\*\* (\S.*)$/.exec(line.trimEnd());
      if (!bullet) fail('Expected a labeled patch bullet');
      const key = bullet[1].toLowerCase(), text = bullet[2];
      if (kinds.includes(key)) note.changes.push({ kind: key, text });
      else if (required.includes(key) || key === 'limits') {
        if (Object.hasOwn(note, key)) fail('Duplicate field ' + key);
        note[key] = text;
      } else fail('Unknown label ' + key);
    }
  }
  if (!notes.length) throw new Error('No patch entries in CHANGELOG.md');
  for (const entry of notes) {
    if (!entry.changes.length) throw new Error(entry.id + ' needs a change bullet');
    for (const key of required) if (!entry[key]) throw new Error(entry.id + ' needs ' + key);
  }
  return notes;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const notes = parseNotes(readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8'));
    if (process.argv[2] === '--check') console.log('Validated ' + notes.length + ' patch notes.');
    else if (process.argv.length === 2) console.log(JSON.stringify(notes, null, 2));
    else throw new Error('Usage: node tools/patch-notes.mjs [--check]');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

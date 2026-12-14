// Preserve local map credits and stable entry IDs without publishing family names.
import { existsSync, readFileSync } from 'node:fs';

const file = new URL('../data/sketch.json', import.meta.url);
export const sketch = existsSync(file)
  ? JSON.parse(readFileSync(file, 'utf8'))
  : { author: null, asset: 'asset-original-map', question: 'q-original-map' };

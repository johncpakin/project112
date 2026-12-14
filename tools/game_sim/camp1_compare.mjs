// Camp-1 regression: record the seeded trace with the pre-refactor snapshot (tools/game_sim/snap/before) and with
// the current src/game, both on the frozen enemies snapshot (so Lane A's concurrent src/enemies work can't move it),
// and require identical traces apart from the intentional in-camp respawn coordinates (main flow up to 'campCleared', restart, ?skip=camp, ?skip=boss).
// Also runs both against the LIVE src/enemies as a sanity pass (reported, not required identical across time).
import { execFileSync } from 'child_process';
import fs from 'fs';
const dir = new URL('./out/', import.meta.url).pathname;
fs.mkdirSync(dir, { recursive: true });
const run = (which, out, en = 'snap') => execFileSync(process.execPath, [new URL('./camp1_trace.mjs', import.meta.url).pathname, which, out, en], { stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();
let bad = 0;
for (const en of ['snap', 'src']) {
  const a = `${dir}camp1_before_${en}.json`, b = `${dir}camp1_after_${en}.json`;
  console.log(`[${en} enemies] before:`, run('before', a, en).split('\n').pop());
  console.log(`[${en} enemies] after: `, run('src', b, en).split('\n').pop());
  const A = JSON.parse(fs.readFileSync(a)), B = JSON.parse(fs.readFileSync(b));
  // Compare the exact frame of every respawn. The new camp position is
  // checked in camp1_trace before moving both simulations to the same pose.
  for (const data of [A, B]) {
    let trailDeath = true;
    for (const event of data.main.trace) {
      if (event[1] !== 'p.respawn') continue;
      if (!trailDeath) event.splice(2);
      trailDeath = false;
    }
  }
  for (const k of Object.keys(A)) {
    const ta = JSON.stringify(A[k]), tb = JSON.stringify(B[k]);
    if (ta === tb) { console.log(`  ${k}: IDENTICAL (${(A[k].trace ?? A[k]).length} lines)`); continue; }
    bad++;
    const la = A[k].trace ?? A[k], lb = B[k].trace ?? B[k];
    let i = 0; while (i < la.length && JSON.stringify(la[i]) === JSON.stringify(lb[i])) i++;
    console.log(`  ${k}: DIFFERS at line ${i}:\n    before ${JSON.stringify(la[i])}\n    after  ${JSON.stringify(lb[i])}`);
    if (A[k].pos) console.log(`    pos before ${A[k].pos} after ${B[k].pos}; phase ${A[k].phase} / ${B[k].phase}`);
  }
}
console.log(bad ? `\n${bad} section(s) differ` : '\ncamp-1 flow matches with in-camp checkpoints');
process.exitCode = bad ? 1 : 0;

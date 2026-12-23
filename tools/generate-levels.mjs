// NYOKOBAN tight-level generator (parallel).
//   node tools/generate-levels.mjs [--seconds 480] [--count 1000] [--seed 2026]
//
// Every candidate is solvable by construction (exhaustive reverse search from the solved
// position) and is accepted only if an independent forward solver finds a solution with
// the same optimal push count AND that solution solves the level in the game engine.
// Output (dev only, not served): dataset/generated/levels.json
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { tryLevel, mulberry32 } from './lib/gen-core.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Room recipes. All are deliberately cramped: few open 2x2 areas, ~4.5-7 floor cells per crate.
// share = fraction of CPU time spent on the recipe (larger rooms are slower but yield harder puzzles)
const SPECS = [
  { share: 0.06, room: 'walk', boxes: [3, 3], size: [6, 8], floorPerBox: [5.5, 7], extraFloor: [0, 3], turnProb: 0.4, targetTries: 25 },
  { share: 0.08, room: 'blocks', boxes: [4, 4], size: [5, 6], floorPerBox: [5.5, 7], extraFloor: [0, 3], targetTries: 25 },
  { share: 0.08, room: 'walk', boxes: [4, 4], size: [6, 8], floorPerBox: [4.5, 7], extraFloor: [0, 3], turnProb: 0.4, targetTries: 25 },
  { share: 0.18, room: 'blocks', boxes: [5, 5], size: [5, 6], floorPerBox: [4.5, 7], extraFloor: [0, 3], targetTries: 25 },
  { share: 0.14, room: 'walk', boxes: [5, 5], size: [6, 8], floorPerBox: [4.5, 6.5], extraFloor: [0, 3], turnProb: 0.4, targetTries: 12, cap: 700_000 },
  { share: 0.24, room: 'blocks', boxes: [6, 6], size: [6, 7], floorPerBox: [4.5, 6], extraFloor: [0, 3], targetTries: 8 },
  { share: 0.22, room: 'walk', boxes: [6, 6], size: [7, 8], floorPerBox: [4.5, 6], extraFloor: [0, 3], turnProb: 0.4, targetTries: 8 },
].map((s) => ({ maxOpenBlocks: 99, minPushes: 15, minRisk: 0.3, cap: 1_200_000, ...s }));

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  return i > 0 ? Number(process.argv[i + 1]) : def;
}

if (isMainThread) {
  const seconds = arg('seconds', 480);
  const count = arg('count', 1000);
  const seed = arg('seed', 2026);
  const n = Math.max(1, os.cpus().length);
  console.log(`generating with ${n} workers for ${seconds}s (seed ${seed}) ...`);
  const pool = new Map(); // rows-key -> level
  let tries = 0, done = 0;
  const t0 = Date.now();
  const tick = setInterval(() => console.log(`  ${((Date.now() - t0) / 1000) | 0}s: ${pool.size} candidates, ${tries} rooms tried`), 30000);
  await new Promise((resolve) => {
    for (let w = 0; w < n; w++) {
      const worker = new Worker(fileURLToPath(import.meta.url), { workerData: { seed: seed * 1000 + w, seconds, specOffset: w } });
      worker.on('message', (m) => {
        if (m.level) { const key = m.level.rows.join('\n'); if (!pool.has(key)) pool.set(key, m.level); }
        if (m.tries) tries += m.tries;
      });
      worker.on('error', (e) => { console.error(e); });
      worker.on('exit', () => { if (++done === n) resolve(); });
    }
  });
  clearInterval(tick);
  const all = [...pool.values()];
  console.log(`pool: ${all.length} unique solvable candidates from ${tries} rooms`);
  // keep the hardest `count` levels, then order them easiest -> hardest
  all.sort((a, b) => b.score - a.score);
  const chosen = all.slice(0, count).sort((a, b) => a.score - b.score || a.pushes - b.pushes);
  const out = path.join(ROOT, 'dataset', 'generated');
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'levels.json'), JSON.stringify({ generator: 'NYOKOBAN tight generator v1', seed, seconds, candidates: all.length, levels: chosen }, null, 0));
  const q = (k, p) => { const a = chosen.map((l) => l[k]).sort((x, y) => x - y); return a[Math.floor(p * (a.length - 1))]; };
  console.log(`selected ${chosen.length}: pushes ${q('pushes', 0)}..${q('pushes', 1)} (median ${q('pushes', 0.5)}), risk median ${q('risk', 0.5)}, floor/box median ${q('floorPerBox', 0.5)}, boxes ${q('b', 0)}..${q('b', 1)}`);
  process.exit(0);
} else {
  const { seed, seconds, specOffset } = workerData;
  const rng = mulberry32(seed);
  const end = Date.now() + seconds * 1000;
  const spent = SPECS.map(() => 0);
  let tries = 0;
  spent[specOffset % SPECS.length] = -1; // workers start on different recipes
  while (Date.now() < end) {
    // fair CPU-time scheduling: run the recipe furthest below its time share
    let si = 0;
    for (let j = 1; j < SPECS.length; j++) if (spent[j] / SPECS[j].share < spent[si] / SPECS[si].share) si = j;
    const spec = SPECS[si];
    tries++;
    let lv = null;
    const t = Date.now();
    try { lv = tryLevel(rng, spec); } catch (e) { /* a broken candidate is simply skipped */ }
    spent[si] += Date.now() - t + 1;
    if (lv) parentPort.postMessage({ level: lv });
    if (tries % 200 === 0) { parentPort.postMessage({ tries }); tries = 0; }
  }
  parentPort.postMessage({ tries });
}

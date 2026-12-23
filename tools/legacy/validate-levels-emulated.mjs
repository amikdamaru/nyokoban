// Validate the generated level JSON against the raw dataset and the published solutions.
//   - ids unique, one player, boxes == targets, known chars, consistent widths
//   - rows survive parse -> serialize unchanged (spaces preserved, positions untouched)
//   - every training level is solved by replaying its reference solution in OUR engine
//   - held-out levels load and pass structural checks (no solutions are published)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateGrid, parseGrid, serializeGrid, parseBoxobanFile } from '../../src/core/level.js';
import { SokobanGame } from '../../src/core/engine.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const LV = path.join(ROOT, 'dataset', 'emulated-json');
const RAW = path.join(ROOT, 'dataset', 'raw');

const solutions = new Map();
for (const line of fs.readFileSync(path.join(RAW, 'train', 'solutions.txt'), 'utf8').split(/\r?\n/)) {
  const m = /^(\S+)\s+([udlrUDLR]*)\s*$/.exec(line);
  if (m) solutions.set(m[1], m[2]);
}

const index = JSON.parse(fs.readFileSync(path.join(LV, 'index.json'), 'utf8'));
const stats = { total: 0, train: 0, heldout: 0, structuralFail: 0, roundTripFail: 0, rawMismatch: 0,
  solved: 0, unsolved: 0, noSolution: 0, dupKeys: 0, sizes: {}, boxRange: [Infinity, 0] };
const keys = new Set();
const failures = [];

for (const t of index.tiers) {
  const data = JSON.parse(fs.readFileSync(path.join(LV, t.file), 'utf8'));
  // compare against raw files: every raw level present and rows byte-identical
  const raw = new Map();
  for (const split of ['train', 'heldout']) {
    const f = path.join(RAW, split, `${t.stem}.txt`);
    if (fs.existsSync(f)) for (const l of parseBoxobanFile(fs.readFileSync(f, 'utf8'), t.stem)) raw.set(`${split}:${l.id}`, l.rows);
  }
  if (raw.size !== data.levels.length) failures.push(`tier ${t.tier}: raw ${raw.size} levels vs json ${data.levels.length}`);

  for (const lv of data.levels) {
    stats.total++; stats[lv.split]++;
    if (keys.has(lv.key)) stats.dupKeys++;
    keys.add(lv.key);
    const r = raw.get(lv.key);
    if (!r || r.join('\n') !== lv.rows.join('\n')) { stats.rawMismatch++; failures.push(`${lv.key}: differs from raw`); }
    const errs = validateGrid(lv.rows);
    if (errs.length) { stats.structuralFail++; failures.push(`${lv.key}: ${errs.join('; ')}`); continue; }
    const g = parseGrid(lv.rows);
    const sz = `${g.width}x${g.height}`; stats.sizes[sz] = (stats.sizes[sz] || 0) + 1;
    stats.boxRange[0] = Math.min(stats.boxRange[0], g.boxes.length);
    stats.boxRange[1] = Math.max(stats.boxRange[1], g.boxes.length);
    if (serializeGrid(g, g.player, g.boxes).join('\n') !== lv.rows.join('\n')) { stats.roundTripFail++; failures.push(`${lv.key}: round-trip mismatch`); }

    if (lv.split === 'train') {
      const sol = solutions.get(lv.id);
      if (!sol) { stats.noSolution++; failures.push(`${lv.key}: no solution`); continue; }
      const game = new SokobanGame(lv.rows);
      const ok = game.replay(sol) && game.isSolved();
      if (ok) stats.solved++; else { stats.unsolved++; failures.push(`${lv.key}: solution does not solve level in engine`); }
      // sanity: the reference solution path must never pass a "provable deadlock" state
      if (ok) {
        game.reset();
        for (const ch of sol) {
          game.move({ u: 'up', d: 'down', l: 'left', r: 'right' }[ch.toLowerCase()]);
          if (game.deadlockedBoxes().length) { failures.push(`${lv.key}: deadlock detector false positive`); stats.unsolved++; break; }
        }
      }
    }
  }
}

console.log(JSON.stringify({ ...stats, solutionsInFile: solutions.size }, null, 2));
if (failures.length) {
  console.log(`FAILURES (${failures.length}):`);
  failures.slice(0, 40).forEach((f) => console.log('  ' + f));
  process.exitCode = 1;
} else {
  console.log('ALL LEVEL CHECKS PASSED');
}

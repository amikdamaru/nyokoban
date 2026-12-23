// Validate every shipped stage. A stage passes only if ALL of these hold:
//   1. structure: one player, boxes == targets, known chars, rectangular rows
//   2. the stored reference solution, replayed under the real game rules (src/core/engine.js),
//      ends with every crate on a target
//   3. a fresh, independent forward search from the shipped map finds a solution again,
//      with exactly the stored optimal push count, and that solution also solves it in the engine
//   4. the in-game deadlock warning never fires along the solution (no false alarms)
//   5. no duplicate maps; maps files carry no solutions
//   6. the shipped answer key (public/levels/solutions-<n>.json) is identical to the verified solution
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateGrid } from '../src/core/level.js';
import { SokobanGame } from '../src/core/engine.js';
import { compile, Searcher } from './lib/search.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LV = path.join(ROOT, 'public', 'levels');
const sols = new Map(fs.readFileSync(path.join(ROOT, 'dataset', 'generated', 'solutions.txt'), 'utf8')
  .split(/\r?\n/).filter(Boolean).map((l) => { const [id, pushes, moves] = l.split(' '); return [id, { pushes: Number(pushes), moves }]; }));
const index = JSON.parse(fs.readFileSync(path.join(LV, 'index.json'), 'utf8'));
const DIR = { u: 'up', d: 'down', l: 'left', r: 'right' };

const st = { total: 0, structural: 0, replayOk: 0, resolvedOk: 0, optimalMatch: 0, deadlockFalseAlarm: 0, duplicates: 0,
  boxes: {}, pushes: [], floorPerBox: [], size: [Infinity, 0] };
const failures = [];
const maps = new Set();
const t0 = Date.now();

for (const t of index.tiers) {
  const data = JSON.parse(fs.readFileSync(path.join(LV, t.file), 'utf8'));
  const shippedKey = JSON.parse(fs.readFileSync(path.join(LV, `solutions-${t.tier}.json`), 'utf8')).solutions;
  for (const lv of data.levels) {
    st.total++;
    if ('solution' in lv || 'moves' in lv) failures.push(`${lv.id}: solution leaked into public data`);
    const mk = lv.rows.join('\n');
    if (maps.has(mk)) { st.duplicates++; failures.push(`${lv.id}: duplicate map`); }
    maps.add(mk);
    const errs = validateGrid(lv.rows);
    if (errs.length) { failures.push(`${lv.id}: ${errs.join('; ')}`); continue; }
    st.structural++;

    // 2. stored solution in the real engine
    const ref = sols.get(lv.id);
    const g = new SokobanGame(lv.rows);
    if (shippedKey[lv.id] !== ref?.moves) failures.push(`${lv.id}: shipped answer key differs from the verified solution`);
    else st.keyOk = (st.keyOk || 0) + 1;
    if (ref && g.replay(ref.moves) && g.isSolved()) st.replayOk++;
    else { failures.push(`${lv.id}: stored solution does not solve the level`); continue; }

    // 3. fresh independent search from the shipped map
    const room = compile(lv.rows);
    const res = new Searcher(room).forwardSolve(room.boxes, room.player, 5_000_000);
    const g2 = new SokobanGame(lv.rows);
    if (res && g2.replay(res.moves) && g2.isSolved()) st.resolvedOk++;
    else { failures.push(`${lv.id}: independent search found no solution`); continue; }
    if (res.pushes === ref.pushes && res.pushes === lv.opt) st.optimalMatch++;
    else failures.push(`${lv.id}: optimal push mismatch ${res.pushes} vs ${ref.pushes}/${lv.opt}`);

    // 4. deadlock detector must stay quiet on a winning line
    const g3 = new SokobanGame(lv.rows);
    for (const ch of ref.moves) {
      g3.move(DIR[ch.toLowerCase()]);
      if (g3.deadlockedBoxes().length) { st.deadlockFalseAlarm++; failures.push(`${lv.id}: deadlock false alarm`); break; }
    }
    st.boxes[g.boxes.length] = (st.boxes[g.boxes.length] || 0) + 1;
    st.pushes.push(ref.pushes);
    const floor = lv.rows.join('').replace(/#/g, '').length;
    st.floorPerBox.push(floor / g.boxes.length);
    st.size[0] = Math.min(st.size[0], Math.max(g.width, g.height));
    st.size[1] = Math.max(st.size[1], Math.max(g.width, g.height));
  }
}
const q = (a, p) => { const s = a.slice().sort((x, y) => x - y); return +s[Math.floor(p * (s.length - 1))].toFixed(2); };
console.log(JSON.stringify({
  total: st.total, structural: st.structural, storedSolutionSolves: st.replayOk, independentSearchSolves: st.resolvedOk,
  optimalPushesMatch: st.optimalMatch, shippedAnswerKeyMatches: st.keyOk || 0, deadlockFalseAlarms: st.deadlockFalseAlarm, duplicates: st.duplicates,
  boxesPerLevel: st.boxes, optimalPushes: { min: q(st.pushes, 0), median: q(st.pushes, 0.5), max: q(st.pushes, 1) },
  floorPerBox: { min: q(st.floorPerBox, 0), median: q(st.floorPerBox, 0.5), max: q(st.floorPerBox, 1) },
  mapSide: st.size, seconds: (Date.now() - t0) / 1000,
}, null, 2));
if (failures.length || st.total === 0) {
  console.log(`FAILURES (${failures.length}):`); failures.slice(0, 40).forEach((f) => console.log('  ' + f));
  process.exitCode = 1;
} else console.log('ALL LEVEL CHECKS PASSED');

// Parse the locally downloaded Emulated "sokoban-solving" dataset into game JSON.
//   input : dataset/raw/{train,heldout}/sXXbYY.txt   (downloaded once from Hugging Face)
//   output: public/levels/index.json + public/levels/tier-<n>.json
// Level rows are copied verbatim (no trim); original ids are kept.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseBoxobanFile, validateGrid, parseGrid } from '../../src/core/level.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const RAW = path.join(ROOT, 'dataset', 'raw');
const OUT = path.join(ROOT, 'dataset', 'emulated-json'); // legacy: no longer shipped in the game

const SPLITS = ['train', 'heldout']; // training set first: it is the primary, solution-verified source
const stems = fs.readdirSync(path.join(RAW, 'train'))
  .filter((f) => /^s\d+b\d+\.txt$/.test(f))
  .map((f) => f.replace(/\.txt$/, ''));
// complexity order: board size, then box count (s12b06 < s14b08 < ... < s24b18)
stems.sort((a, b) => {
  const [, sa, ba] = /^s(\d+)b(\d+)$/.exec(a).map(Number);
  const [, sb, bb] = /^s(\d+)b(\d+)$/.exec(b).map(Number);
  return sa - sb || ba - bb;
});

fs.mkdirSync(OUT, { recursive: true });
const index = { source: 'Emulated-Inc/sokoban-solving (Hugging Face)', license: 'CC BY 4.0',
  attribution: 'Sokoban solving levels by Emulated, licensed under CC BY 4.0.', tiers: [], total: 0 };
let stage = 1;
let problems = 0;

stems.forEach((stem, t) => {
  const tier = t + 1;
  const [, size, boxes] = /^s(\d+)b(\d+)$/.exec(stem).map(Number);
  const levels = [];
  const counts = {};
  for (const split of SPLITS) {
    const file = path.join(RAW, split, `${stem}.txt`);
    if (!fs.existsSync(file)) { console.warn(`missing ${split}/${stem}.txt`); counts[split] = 0; continue; }
    const parsed = parseBoxobanFile(fs.readFileSync(file, 'utf8'), stem).sort((a, b) => a.n - b.n);
    counts[split] = parsed.length;
    for (const lv of parsed) {
      const errs = validateGrid(lv.rows);
      if (errs.length) { problems++; console.error(`INVALID ${split}/${lv.id}: ${errs.join('; ')}`); continue; }
      const g = parseGrid(lv.rows);
      levels.push({ key: `${split}:${lv.id}`, id: lv.id, split, w: g.width, h: g.height, b: g.boxes.length, rows: lv.rows });
    }
  }
  const fileName = `tier-${tier}.json`;
  fs.writeFileSync(path.join(OUT, fileName), JSON.stringify({ tier, stem, size, boxes, levels }));
  index.tiers.push({ tier, stem, size, boxes, file: fileName, count: levels.length,
    train: counts.train || 0, heldout: counts.heldout || 0, firstStage: stage });
  stage += levels.length;
  console.log(`tier ${tier} ${stem}: train=${counts.train} heldout=${counts.heldout} -> ${levels.length} stages (from #${index.tiers[t].firstStage})`);
});

index.total = stage - 1;
fs.writeFileSync(path.join(OUT, 'index.json'), JSON.stringify(index, null, 2));
console.log(`total stages: ${index.total}, invalid levels skipped: ${problems}`);
if (problems) process.exitCode = 1;

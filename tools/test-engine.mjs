// Unit tests for engine, deadlock detection, parser and progress storage.  node tools/test-engine.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SokobanGame } from '../src/core/engine.js';
import { parseGrid, serializeGrid, validateGrid, parseBoxobanFile } from '../src/core/level.js';
import { ProgressStore, STORAGE_KEY } from '../src/storage.js';
import { computeViewport, classifyWalls } from '../src/render.js';
import { compile, Searcher } from './lib/search.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); pass++; console.log('  ok   ' + name); } catch (e) { fail++; console.log('  FAIL ' + name + '\n       ' + e.message); }
};
const eq = (a, b, msg = '') => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${msg} expected ${JSON.stringify(b)} got ${JSON.stringify(a)}`); };
const ok = (v, msg) => { if (!v) throw new Error(msg || 'assertion failed'); };
const grid = (g) => serializeGrid(g, g.player, g.boxes);

const L1 = [
  '#######',
  '#     #',
  '# $ . #',
  '#  @  #',
  '# $$  #',
  '#.  . #',
  '#######',
];

console.log('Gameplay');
t('player moves in all four directions', () => {
  const g = new SokobanGame(L1);
  ok(g.move('right')); ok(g.move('up')); ok(g.move('left')); ok(g.move('down'));
  eq(g.player, g.initialPlayer); eq(g.moves, 4);
});
t('cannot walk through walls; invalid move changes nothing', () => {
  const g = new SokobanGame(['####', '#@ #', '#$.#', '####']);
  const before = grid(g);
  eq(g.move('up'), null); eq(g.move('left'), null);
  eq(grid(g), before); eq(g.moves, 0);
});
t('push box onto empty floor', () => {
  const g = new SokobanGame(L1);
  g.move('left'); // player to (2,3)
  const r = g.move('up'); // pushes box (2,2) to (2,1)
  ok(r && r.boxId !== -1, 'should push');
  eq(grid(g)[1], '# $   #'); eq(grid(g)[2], '# @ . #'); eq(g.moves, 2);
});
t('cannot push box into wall', () => {
  const g = new SokobanGame(['#####', '#$@ #', '#.  #', '#####']);
  const before = grid(g);
  eq(g.move('left'), null); eq(grid(g), before); eq(g.moves, 0);
});
t('cannot push box into another box', () => {
  const g = new SokobanGame(L1);
  g.move('down'); // (3,4) is a box: push down to (3,5)? (3,5) floor -> valid
  g.undo();
  // set up: player left of two boxes in a row at row 4: '# $$  #'
  const h = new SokobanGame(['#######', '#@$$ .#', '#    .#', '#######']);
  const before = grid(h);
  eq(h.move('right'), null, 'double push refused'); eq(grid(h), before);
});
t('cannot pull a box (walking away leaves it)', () => {
  const g = new SokobanGame(['######', '# @$ #', '#   .#', '######']);
  g.move('left');
  eq(grid(g)[1], '#@ $ #');
});
t('box on target is shown as box-on-target state, target layer persists', () => {
  const g = new SokobanGame(['######', '#@$. #', '######']);
  g.move('right');
  ok(g.targetMask[g.boxes[0]], 'box should be on target'); eq(grid(g)[1], '# @* #');
  g.move('right'); // push further off the target
  eq(grid(g)[1], '#  +$#', 'target stays under player');
  ok(g.targets.length === 1);
});
t('victory when all boxes on targets', () => {
  const g = new SokobanGame(['######', '#@$. #', '######']);
  ok(!g.isSolved()); g.move('right'); ok(g.isSolved());
});
t('player-on-target and box-on-target parse correctly', () => {
  const g = parseGrid(['#####', '#+*$#', '#. @#', '#####']);
  eq(g.players, 2);
  eq(validateGrid(['#####', '#+*$#', '#   #', '#####']), [], 'valid');
  const p = parseGrid(['#####', '#+*$#', '#   #', '#####']);
  eq(p.targets.length, 2); eq(p.boxes.length, 2); eq(p.player, 6);
  ok(validateGrid(['#####', '#+*$#', '#.  #', '#####']).length === 1, 'mismatch detected');
  ok(validateGrid(['#####', '#+*$#', '#. $#', '#####']).length === 0);
});

console.log('Move counter & undo');
t('valid moves count, invalid do not', () => {
  const g = new SokobanGame(L1);
  g.move('right'); g.move('right'); g.move('right'); // third hits wall? (4,3)->(5,3) ok -> (6,3) wall
  eq(g.moves, 2);
});
t('undo reverts a walk and the counter', () => {
  const g = new SokobanGame(L1);
  const start = grid(g);
  g.move('right'); eq(g.moves, 1); ok(g.undo()); eq(g.moves, 0); eq(grid(g), start);
});
t('undo reverts a push (player, box, target state)', () => {
  const g = new SokobanGame(['######', '#@$. #', '######']);
  const start = grid(g);
  g.move('right'); ok(g.isSolved());
  g.undo(); eq(grid(g), start); ok(!g.isSolved()); eq(g.moves, 0);
});
t('unlimited undo back to the start', () => {
  const g = new SokobanGame(L1);
  const start = grid(g);
  const seq = ['left', 'up', 'right', 'right', 'down', 'down', 'left', 'up', 'up', 'left', 'down'];
  for (const d of seq) g.move(d);
  let n = 0; while (g.undo()) n++;
  eq(grid(g), start); eq(g.moves, 0); ok(n > 5); eq(g.undo(), null);
});
t('history string round-trips through restore()', () => {
  const g = new SokobanGame(L1);
  for (const d of ['left', 'up', 'right', 'right', 'down']) g.move(d);
  const s = g.historyString(), snap = grid(g);
  const h = new SokobanGame(L1); ok(h.restore(s)); eq(grid(h), snap); eq(h.moves, g.moves);
  const bad = new SokobanGame(L1); ok(!bad.restore('uuuuuuuuuuuuuuu')); eq(bad.moves, 0, 'invalid history falls back to reset');
});

console.log('Reset');
t('reset restores player, boxes, targets, clears history', () => {
  const g = new SokobanGame(L1);
  const start = grid(g);
  for (const d of ['left', 'up', 'right', 'down', 'down']) g.move(d);
  g.reset();
  eq(grid(g), start); eq(g.moves, 0); eq(g.undo(), null); eq(g.targets.length, 3);
});

console.log('Deadlock (provable static only)');
t('box in non-target corner is a deadlock', () => {
  const g = new SokobanGame(['#####', '#   #', '# $@#', '#  .#', '#####']);
  g.move('left'); g.move('up'); g.move('left'); // not needed; build directly instead
  const h = new SokobanGame(['#####', '#$  #', '#  @#', '#  .#', '#####']);
  eq(h.deadlockedBoxes(), [0]);
});
t('box in corner ON target is not a deadlock', () => {
  const h = new SokobanGame(['#####', '#*  #', '# @ #', '#$ .#', '#####']);
  // box 0 at (1,1) on target: fine; box 1 at (1,3) corner, not on target -> deadlock
  eq(h.deadlockedBoxes(), [1]);
});
t('box against a wall is NOT automatically a deadlock', () => {
  const h = new SokobanGame(['######', '#    #', '# $  #', '#@  .#', '######']);
  // box along the left side can still be pushed right/up/down
  const g2 = new SokobanGame(['#######', '#     #', '#$ @ .#', '#     #', '#######']);
  // (1,2) is on the left wall: the target at (5,2) is unreachable from there -> dead square, correct
  eq(g2.deadlockedBoxes(), [0]);
  const g3 = new SokobanGame(['#######', '#.    #', '#$ @  #', '#     #', '#######']);
  // target on the same wall line: box can slide up along the wall -> not deadlock
  eq(g3.deadlockedBoxes(), []);
  eq(h.deadlockedBoxes(), []);
});
t('2x2 freeze block with an unplaced box is a deadlock', () => {
  const h = new SokobanGame(['#######', '#     #', '# $$  #', '# $$ @#', '#....  #'.slice(0, 7), '#######']);
  ok(h.deadlockedBoxes().length === 4);
});

console.log('Parser');
t('leading/trailing spaces preserved (no trim)', () => {
  const lv = parseBoxobanFile('; 7\n  #####\n  #@$.#\n  #####  \n\n', 'x');
  eq(lv[0].rows, ['  #####', '  #@$.#', '  #####  ']); eq(lv[0].id, 'x-0007');
});
t('unknown characters are rejected', () => {
  ok(validateGrid(['####', '#@X#', '####']).length > 0);
});
t('box/target mismatch and multiple players are rejected', () => {
  ok(validateGrid(['#####', '#@$$#', '#.  #', '#####']).length > 0);
  ok(validateGrid(['#####', '#@@$#', '#.  #', '#####']).length > 0);
});

console.log('Renderer helpers');
t('viewport crops wall padding but keeps one wall ring', () => {
  const g = new SokobanGame(['########', '########', '###@$.##', '########', '########']);
  eq(computeViewport(g), { x0: 2, y0: 1, cols: 5, rows: 3 });
});
t('wall variants: horizontal / vertical / plate', () => {
  const g = new SokobanGame(['#####', '#@$.#', '#####']);
  const k = classifyWalls(g);
  eq(k[0 * 5 + 2], 'h', 'top middle'); eq(k[0], 'p', 'corner');
  const v = new SokobanGame(['###', '#@#', '#$#', '#.#', '###']);
  eq(classifyWalls(v)[2 * 3 + 0], 'v', 'left middle');
});

console.log('Progress & crowns (localStorage)');
const mem = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), m }; };
t('first completion adds a crown and unlocks next stage', () => {
  const s = new ProgressStore(mem(), 4200);
  eq(s.crowns, 0); ok(!s.isUnlocked(2));
  const r = s.complete(1, 'train:s12b06-0000');
  ok(r.firstTime); eq(r.crowns, 1); ok(s.isUnlocked(2)); ok(!s.isUnlocked(3));
});
t('replaying a completed stage gives no extra crown', () => {
  const s = new ProgressStore(mem(), 4200);
  s.complete(1, 'train:s12b06-0000');
  const r = s.complete(1, 'train:s12b06-0000');
  ok(!r.firstTime); eq(r.crowns, 1);
});
t('replaying an old stage does not lower the unlocked stage', () => {
  const s = new ProgressStore(mem(), 4200);
  s.complete(1, 'a'); s.complete(2, 'b'); s.complete(3, 'c');
  s.complete(1, 'a'); eq(s.data.highestUnlocked, 4);
});
t('progress persists across sessions (reload)', () => {
  const st = mem();
  const s = new ProgressStore(st, 4200);
  s.complete(1, 'a'); s.complete(2, 'b'); s.setLastPlayed(3); s.saveInProgress('c', 'lluR');
  const s2 = new ProgressStore(st, 4200);
  eq(s2.crowns, 2); eq(s2.data.highestUnlocked, 3); eq(s2.data.lastPlayed, 3); eq(s2.inProgressFor('c'), 'lluR');
});
t('corrupt storage falls back safely', () => {
  const st = mem(); st.setItem(STORAGE_KEY, '{not json');
  const s = new ProgressStore(st, 4200); eq(s.crowns, 0); eq(s.data.highestUnlocked, 1);
  st.setItem(STORAGE_KEY, JSON.stringify({ v: 1, completed: [1, 'a', 'a', null], highestUnlocked: -5, lastPlayed: 'x', inProgress: { key: 'a', history: 'hack<script>' } }));
  const s2 = new ProgressStore(st, 4200);
  eq(s2.data.completed, ['a']); eq(s2.data.highestUnlocked, 1); eq(s2.data.lastPlayed, 1); eq(s2.data.inProgress, null);
  const s3 = new ProgressStore({ getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } }, 4200);
  eq(s3.crowns, 0); s3.complete(1, 'z'); eq(s3.crowns, 1);
});
t('undo/reset never touch crowns (engine has no access to the store)', () => {
  const s = new ProgressStore(mem(), 4200);
  s.complete(1, 'a');
  const g = new SokobanGame(['######', '#@$. #', '######']);
  g.move('right'); g.undo(); g.reset(); eq(s.crowns, 1);
});

console.log('Dataset smoke test (real levels)');
t('first level of every tier solves with its verified solution', () => {
  const idx = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/levels/index.json'), 'utf8'));
  const sols = new Map(fs.readFileSync(path.join(ROOT, 'dataset/generated/solutions.txt'), 'utf8').split(/\r?\n/).filter(Boolean).map((l) => { const p = l.split(' '); return [p[0], p[2]]; }));
  for (const tier of idx.tiers) {
    const lv = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/levels', tier.file), 'utf8')).levels[0];
    const g = new SokobanGame(lv.rows);
    ok(g.replay(sols.get(lv.id)) && g.isSolved(), lv.id);
  }
});
console.log('Solver (generator / validator search)');
const solvable = ['#######', '#  .  #', '# $$  #', '#. @  #', '#######'];
t('forward solver solves and its move string replays in the engine', () => {
  const room = compile(solvable);
  const r = new Searcher(room).forwardSolve(room.boxes, room.player);
  ok(r, 'no solution'); const g = new SokobanGame(solvable); ok(g.replay(r.moves) && g.isSolved(), 'replay failed');
});
t('reverse exhaustive search: start state is solvable with the same optimal push count', () => {
  const room = compile(solvable); const S = new Searcher(room);
  const rev = S.reverseExhaustive(); ok(rev.exhaustive);
  const d = rev.dist.get(S.key(room.boxes, S.norm(room.boxes, room.player)));
  const f = new Searcher(room).forwardSolve(room.boxes, room.player);
  eq(d, f.pushes, 'optimal pushes');
});
t('unsolvable position: forward solver fails and reverse search does not contain it', () => {
  const dead = ['######', '#$  .#', '#  @ #', '######'];
  const room = compile(dead); const S = new Searcher(room);
  eq(new Searcher(room).forwardSolve(room.boxes, room.player), null);
  const rev = S.reverseExhaustive(); ok(rev.exhaustive);
  ok(!rev.dist.has(S.key(room.boxes, S.norm(room.boxes, room.player))), 'dead state marked solvable');
});

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exitCode = 1;

// NYOKOBAN game engine — pure logic, no DOM. Runs in the browser and in Node tests.
//
// State separation:
//   static : width, height, walls, targets (target layer never changes)
//   dynamic: player cell, box cells (box ids are stable so sprites can animate)
//   history: one entry per valid move -> unlimited, exact undo
import { parseGrid } from './level.js';

export const DIRS = {
  up: { dx: 0, dy: -1, ch: 'u', angle: 0 },
  right: { dx: 1, dy: 0, ch: 'r', angle: 90 },
  down: { dx: 0, dy: 1, ch: 'd', angle: 180 },
  left: { dx: -1, dy: 0, ch: 'l', angle: 270 },
};
const BY_CH = { u: 'up', d: 'down', l: 'left', r: 'right' };

export class SokobanGame {
  constructor(rows) {
    const g = parseGrid(rows);
    this.width = g.width;
    this.height = g.height;
    this.walls = g.walls;
    this.targets = g.targets;
    this.targetMask = new Uint8Array(g.width * g.height);
    for (const t of g.targets) this.targetMask[t] = 1;
    this.initialPlayer = g.player;
    this.initialBoxes = g.boxes.slice();
    this.deadSquares = computeDeadSquares(this);
    this.reset();
  }

  reset() {
    this.player = this.initialPlayer;
    this.boxes = this.initialBoxes.slice();
    this.boxAt = new Int16Array(this.width * this.height).fill(-1);
    this.boxes.forEach((c, id) => { this.boxAt[c] = id; });
    this.history = []; // entries: { dir, push: boxId | -1 }
    this.facing = 'down';
  }

  get moves() { return this.history.length; }

  inBounds(x, y) { return x >= 0 && y >= 0 && x < this.width && y < this.height; }

  /** Cell index after stepping from `cell` in direction d, or -1 when out of bounds. */
  step(cell, d) {
    const x = (cell % this.width) + d.dx;
    const y = Math.floor(cell / this.width) + d.dy;
    return this.inBounds(x, y) ? y * this.width + x : -1;
  }

  isFree(cell) { return cell >= 0 && !this.walls[cell] && this.boxAt[cell] === -1; }

  /**
   * Try to move. Returns null for an invalid move (state untouched, counter unchanged),
   * otherwise a description of what changed.
   */
  move(dirName) {
    const d = DIRS[dirName];
    if (!d) return null;
    const to = this.step(this.player, d);
    if (to < 0 || this.walls[to]) return null;
    const boxId = this.boxAt[to];
    let boxTo = -1;
    if (boxId !== -1) {
      boxTo = this.step(to, d);
      if (!this.isFree(boxTo)) return null; // wall, another box, or edge: push refused
      this.boxAt[to] = -1;
      this.boxAt[boxTo] = boxId;
      this.boxes[boxId] = boxTo;
    }
    const from = this.player;
    this.player = to;
    this.facing = dirName;
    this.history.push({ dir: dirName, push: boxId });
    return { dir: dirName, from, to, boxId, boxFrom: boxId !== -1 ? to : -1, boxTo };
  }

  /** Undo one move. Returns description or null when there is nothing to undo. */
  undo() {
    const last = this.history.pop();
    if (!last) return null;
    const d = DIRS[last.dir];
    const cur = this.player;
    const back = cur - (d.dy * this.width + d.dx);
    let boxFrom = -1, boxTo = -1;
    if (last.push !== -1) {
      boxFrom = this.boxes[last.push];
      boxTo = cur;
      this.boxAt[boxFrom] = -1;
      this.boxAt[boxTo] = last.push;
      this.boxes[last.push] = boxTo;
    }
    this.player = back;
    const prev = this.history[this.history.length - 1];
    this.facing = last.dir; // bulldozer keeps facing the way it was driving (reverses out)
    return { dir: last.dir, from: cur, to: back, boxId: last.push, boxFrom, boxTo, prevDir: prev ? prev.dir : null };
  }

  boxesOnTarget() {
    let n = 0;
    for (const c of this.boxes) if (this.targetMask[c]) n++;
    return n;
  }

  isSolved() { return this.boxesOnTarget() === this.targets.length; }

  /** Compact history: lowercase = walk, uppercase = push (LURD notation). */
  historyString() {
    return this.history.map((h) => (h.push !== -1 ? DIRS[h.dir].ch.toUpperCase() : DIRS[h.dir].ch)).join('');
  }

  /** Replay a move string from the initial position. Returns false if any move is invalid. */
  replay(str) {
    this.reset();
    for (const ch of str) {
      const name = BY_CH[ch.toLowerCase()];
      if (!name) return false;
      const r = this.move(name);
      if (!r) return false;
      // if the string marks pushes (uppercase), they must match what actually happened
      if (ch !== ch.toLowerCase() && r.boxId === -1) return false;
    }
    return true;
  }

  /**
   * Provable static deadlocks only (information for the player, never auto-corrected):
   *  1. a box (not on a target) on a "dead square" — a cell from which no box can ever
   *     be pushed to any target, even with every other box removed (corners included);
   *  2. a 2x2 block made only of walls/boxes containing a box that is not on a target —
   *     none of those boxes can ever move again.
   * Returns the list of box ids involved (empty = no deadlock detected).
   */
  deadlockedBoxes() {
    const out = new Set();
    this.boxes.forEach((c, id) => {
      if (!this.targetMask[c] && this.deadSquares[c]) out.add(id);
    });
    const W = this.width;
    const solid = (x, y) => !this.inBounds(x, y) || this.walls[y * W + x] || this.boxAt[y * W + x] !== -1;
    for (const c of this.boxes) {
      const bx = c % W, by = Math.floor(c / W);
      for (const [ox, oy] of [[0, 0], [-1, 0], [0, -1], [-1, -1]]) {
        const x0 = bx + ox, y0 = by + oy;
        if (!(solid(x0, y0) && solid(x0 + 1, y0) && solid(x0, y0 + 1) && solid(x0 + 1, y0 + 1))) continue;
        const ids = [];
        let unplaced = false;
        for (const [x, y] of [[x0, y0], [x0 + 1, y0], [x0, y0 + 1], [x0 + 1, y0 + 1]]) {
          if (!this.inBounds(x, y)) continue;
          const id = this.boxAt[y * W + x];
          if (id !== -1) { ids.push(id); if (!this.targetMask[y * W + x]) unplaced = true; }
        }
        if (unplaced) ids.forEach((id) => out.add(id));
      }
    }
    return [...out];
  }

  /** Restore an in-progress game from a saved history string. */
  restore(historyStr) {
    if (typeof historyStr !== 'string' || !this.replay(historyStr)) { this.reset(); return false; }
    return true;
  }
}

/**
 * Dead squares: run reverse "pulls" from every target. A box can be pulled from c to c-d
 * when c-d and c-2d are both non-wall. Any non-wall cell never reached is dead.
 */
export function computeDeadSquares(g) {
  const N = g.width * g.height;
  const live = new Uint8Array(N);
  const queue = [];
  for (const t of g.targets) { if (!live[t]) { live[t] = 1; queue.push(t); } }
  const open = (c) => c >= 0 && !g.walls[c];
  while (queue.length) {
    const c = queue.pop();
    for (const d of Object.values(DIRS)) {
      const back = { dx: -d.dx, dy: -d.dy };
      const p1 = g.step(c, back);
      const p2 = p1 >= 0 ? g.step(p1, back) : -1;
      if (open(p1) && open(p2) && !live[p1]) { live[p1] = 1; queue.push(p1); }
    }
  }
  const dead = new Uint8Array(N);
  for (let i = 0; i < N; i++) if (!g.walls[i] && !live[i]) dead[i] = 1;
  return dead;
}

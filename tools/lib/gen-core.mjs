// Candidate level generation: tight random room -> targets -> exhaustive reverse search ->
// farthest solvable start -> independent forward solve -> engine replay -> metrics.
import { compile, Searcher } from './search.mjs';
import { SokobanGame } from '../../src/core/engine.js';

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const ri = (rng, a, b) => a + Math.floor(rng() * (b - a + 1));

/** Random-walk digger in a w x h interior: narrow, twisting rooms with few open areas. */
export function genRoom(rng, w, h, floorTarget, turnProb = 0.35) {
  const W = w + 2, H = h + 2;
  const g = Array.from({ length: H }, () => Array(W).fill('#'));
  let x = ri(rng, 1, w), y = ri(rng, 1, h), d = ri(rng, 0, 3), floor = 0;
  const DX = [0, 1, 0, -1], DY = [-1, 0, 1, 0];
  for (let it = 0; it < 4000 && floor < floorTarget; it++) {
    if (g[y][x] === '#') { g[y][x] = ' '; floor++; }
    if (rng() < turnProb) d = ri(rng, 0, 3);
    const nx = x + DX[d], ny = y + DY[d];
    if (nx < 1 || ny < 1 || nx > w || ny > h) { d = ri(rng, 0, 3); continue; }
    x = nx; y = ny;
  }
  return floor >= floorTarget ? g : null;
}

/**
 * "Warehouse" room: start from an open w x h rectangle and drop wall blocks (1x1 / 1x2 / 2x1)
 * at random while the floor stays connected, until only floorTarget cells remain.
 * Gives compact rooms with pillars, loops and narrow passages.
 */
export function genBlockRoom(rng, w, h, floorTarget) {
  const W = w + 2, H = h + 2;
  const g = Array.from({ length: H }, (_, y) => Array.from({ length: W }, (_, x) => (x === 0 || y === 0 || x === W - 1 || y === H - 1 ? '#' : ' ')));
  let floor = w * h;
  const connected = () => {
    let start = null, total = 0;
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) if (g[y][x] !== '#') { total++; if (!start) start = [x, y]; }
    if (!start) return false;
    const seen = new Set([start[1] * W + start[0]]); const st = [start];
    while (st.length) {
      const [x, y] = st.pop();
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const xx = x + dx, yy = y + dy, k = yy * W + xx;
        if (g[yy][xx] !== '#' && !seen.has(k)) { seen.add(k); st.push([xx, yy]); }
      }
    }
    return seen.size === total;
  };
  for (let it = 0; it < 600 && floor > floorTarget; it++) {
    const shape = rng() < 0.5 ? [[0, 0]] : rng() < 0.5 ? [[0, 0], [1, 0]] : [[0, 0], [0, 1]];
    const x = ri(rng, 1, w), y = ri(rng, 1, h);
    const cells = shape.map(([dx, dy]) => [x + dx, y + dy]).filter(([cx, cy]) => cx < W - 1 && cy < H - 1 && g[cy][cx] !== '#');
    if (!cells.length || floor - cells.length < floorTarget - 1) continue;
    cells.forEach(([cx, cy]) => { g[cy][cx] = '#'; });
    if (connected()) floor -= cells.length;
    else cells.forEach(([cx, cy]) => { g[cy][cx] = ' '; });
  }
  return Math.abs(floor - floorTarget) <= 1 ? g : null;
}

/** Crop to the floor bounding box plus one ring of wall. */
function crop(g) {
  let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1;
  g.forEach((row, y) => row.forEach((c, x) => { if (c !== '#') { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); } }));
  return g.slice(y0 - 1, y1 + 2).map((r) => r.slice(x0 - 1, x1 + 2).join(''));
}

function openness(g) {
  // share of floor cells with 4 floor neighbours, and count of open 2x2 blocks
  let floor = 0, open4 = 0, blocks = 0;
  for (let y = 1; y < g.length - 1; y++) for (let x = 1; x < g[0].length - 1; x++) {
    if (g[y][x] === '#') continue;
    floor++;
    if (g[y - 1][x] !== '#' && g[y + 1][x] !== '#' && g[y][x - 1] !== '#' && g[y][x + 1] !== '#') open4++;
    if (g[y + 1][x] !== '#' && g[y][x + 1] !== '#' && g[y + 1][x + 1] !== '#') blocks++;
  }
  return { floor, open4: open4 / floor, blocks };
}

/**
 * Try to make one level from a spec. Returns a level record or null.
 * spec: { boxes:[min,max], size:[min,max], floorPerBox:[min,max], extraFloor:[min,max], minPushes, cap }
 */
export function tryLevel(rng, spec) {
  const k = ri(rng, spec.boxes[0], spec.boxes[1]);
  const w = ri(rng, spec.size[0], spec.size[1]), h = ri(rng, spec.size[0], spec.size[1]);
  const floorTarget = Math.round(k * (spec.floorPerBox[0] + rng() * (spec.floorPerBox[1] - spec.floorPerBox[0])) + ri(rng, spec.extraFloor[0], spec.extraFloor[1]));
  if (floorTarget > w * h * 0.8) return null;
  const g = spec.room === 'blocks' ? genBlockRoom(rng, w, h, floorTarget) : genRoom(rng, w, h, floorTarget, spec.turnProb ?? 0.35);
  if (!g) return null;
  const op = openness(g);
  if (op.blocks > spec.maxOpenBlocks) return null; // reject roomy layouts early

  // targets: try several placements in this room, keep the one with the longest optimal solution
  const floorCells = [];
  g.forEach((row, y) => row.forEach((c, x) => { if (c === ' ') floorCells.push([x, y]); }));
  let best = null;
  for (let attempt = 0; attempt < (spec.targetTries ?? 1); attempt++) {
    for (let i = floorCells.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [floorCells[i], floorCells[j]] = [floorCells[j], floorCells[i]]; }
    const tg = g.map((r) => r.slice());
    for (let i = 0; i < k; i++) { const [x, y] = floorCells[i]; tg[y][x] = '.'; }
    const rowsT0 = crop(tg);
    // exhaustive reverse search: every solvable state with its optimal push count
    const room0 = compile(rowsT0);
    const S0 = new Searcher(room0);
    const rev0 = S0.reverseExhaustive(spec.cap);
    if (!rev0.exhaustive) continue;
    let m = 0;
    for (const v of rev0.dist.values()) if (v > m) m = v;
    if (!best || m > best.maxD) best = { rowsT: rowsT0, room: room0, S: S0, rev: rev0, maxD: m };
  }
  if (!best || best.maxD < spec.minPushes) return null;
  const { rowsT, room, S, rev, maxD } = best;

  // pick a random farthest state (requires the most pushes to solve)
  const far = [];
  const K = rev.k;
  for (let i = 0; i < rev.count; i++) {
    const o = i * (K + 1);
    const boxes = Array.from(rev.queue.subarray(o, o + K));
    const p = rev.queue[o + K];
    if (rev.dist.get(S.key(boxes, p)) === maxD) far.push({ boxes, p });
  }
  const pick = far[Math.floor(rng() * far.length)];
  // player: any cell of the region (choose randomly among reachable cells)
  S.setOcc(pick.boxes, 1); S.reach(pick.p); const st = S.stamp; S.setOcc(pick.boxes, 0);
  const region = []; for (let f = 0; f < room.F; f++) if (S.mark[f] === st && !pick.boxes.includes(f)) region.push(f);
  const player = region[Math.floor(rng() * region.length)];

  // build the final rows
  const rows = rowsT.map((r) => r.split(''));
  const put = (f, ch) => { const c = room.cells[f]; const x = c % room.W, y = (c / room.W) | 0; rows[y][x] = ch; };
  const tset = new Set(room.targets);
  for (const b of pick.boxes) put(b, tset.has(b) ? '*' : '$');
  put(player, tset.has(player) ? '+' : '@');
  const finalRows = rows.map((r) => r.join(''));

  // independent check 1: forward solver from the actual start
  const room2 = compile(finalRows);
  const S2 = new Searcher(room2);
  const sol = S2.forwardSolve(room2.boxes, room2.player, spec.cap * 2);
  if (!sol) return null;                       // should never happen; reject if it does
  if (sol.pushes !== maxD) return null;        // optimality cross-check between both searches

  // independent check 2: replay in the real game engine
  const game = new SokobanGame(finalRows);
  if (!game.replay(sol.moves) || !game.isSolved()) return null;

  // risk: along the optimal line, share of available pushes that make the level unsolvable
  let riskSum = 0, riskN = 0, startFatal = 0, startLegal = 0;
  {
    const DIR = { u: 0, r: 1, d: 2, l: 3 };
    let boxes = room2.boxes.slice(), p = room2.player;
    for (let i = 0; i < sol.moves.length; i++) {
      const ch = sol.moves[i];
      const d = DIR[ch.toLowerCase()];
      const isPush = ch !== ch.toLowerCase();
      if (isPush) {
        let legal = 0, fatal = 0;
        S2.forEachPush(boxes, p, (nb, np) => {
          legal++;
          // translate to room (same layout, same floor indexing) and test solvability
          if (!rev.dist.has(S.key(nb, S.norm(nb, np)))) fatal++;
        });
        if (riskN === 0) { startFatal = fatal; startLegal = legal; }
        if (legal) { riskSum += fatal / legal; riskN++; }
        const to = room2.nbr[p * 4 + d];
        const nxt = room2.nbr[to * 4 + d];
        boxes[boxes.indexOf(to)] = nxt; boxes.sort((a, b) => a - b);
        p = to;
      } else {
        p = room2.nbr[p * 4 + d];
      }
    }
  }
  const risk = riskN ? riskSum / riskN : 0;
  if (risk < spec.minRisk) return null;

  const deadFrac = game.deadSquares.reduce((s, v) => s + v, 0) / op.floor;
  const score = sol.pushes * (0.6 + risk) + 2.5 * sol.boxChanges;
  return {
    rows: finalRows, w: finalRows[0].length, h: finalRows.length, b: k,
    pushes: sol.pushes, moves: sol.moves.length, boxChanges: sol.boxChanges,
    risk: +risk.toFixed(3), startRisk: startLegal ? +(startFatal / startLegal).toFixed(3) : 0,
    floor: op.floor, floorPerBox: +(op.floor / k).toFixed(2), open4: +op.open4.toFixed(3), deadFrac: +deadFrac.toFixed(3),
    states: rev.dist.size, score: +score.toFixed(1), solution: sol.moves,
  };
}

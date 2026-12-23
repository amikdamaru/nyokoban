// Exact Sokoban state-space search used by the level generator and the validator.
//
// State = (set of box cells, normalised player region). The player region is represented
// by the smallest floor index the player can reach without pushing, so two positions
// in the same region are the same state.
//
//  - reverseExhaustive(): BFS over PULLS from every solved position. If it finishes
//    without hitting the cap, the visited set is EXACTLY the set of solvable states, and
//    each state's depth is its optimal push count.
//  - forwardSolve(): an independent BFS over PUSHES from the start position. It returns a
//    push-optimal solution as a full move string (udlr, uppercase = push).

const DX = [0, 1, 0, -1];
const DY = [-1, 0, 1, 0];
const CH = ['u', 'r', 'd', 'l'];

/** Compile rows into a compact floor graph. */
export function compile(rows) {
  const H = rows.length, W = Math.max(...rows.map((r) => r.length));
  const fidx = new Int16Array(W * H).fill(-1);
  const cells = [];
  let player = -1;
  const boxes = [], targets = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const ch = rows[y][x] ?? '#';
    if (ch === '#') continue;
    const f = cells.length;
    fidx[y * W + x] = f;
    cells.push(y * W + x);
    if (ch === '@' || ch === '+') player = f;
    if (ch === '$' || ch === '*') boxes.push(f);
    if (ch === '.' || ch === '*' || ch === '+') targets.push(f);
  }
  const F = cells.length;
  const nbr = new Int16Array(F * 4).fill(-1);
  for (let f = 0; f < F; f++) {
    const x = cells[f] % W, y = (cells[f] / W) | 0;
    for (let d = 0; d < 4; d++) {
      const xx = x + DX[d], yy = y + DY[d];
      if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
      nbr[f * 4 + d] = fidx[yy * W + xx];
    }
  }
  return { W, H, F, cells, fidx, nbr, player, boxes: boxes.sort((a, b) => a - b), targets: targets.sort((a, b) => a - b) };
}

export class Searcher {
  constructor(room) {
    this.r = room;
    const F = room.F;
    this.occ = new Uint8Array(F);
    this.mark = new Int32Array(F);
    this.stamp = 0;
    this.stack = new Int16Array(F);
    this.tgt = new Uint8Array(F);
    for (const t of room.targets) this.tgt[t] = 1;
  }

  key(boxes, p) {
    const F = this.r.F;
    let k = 0;
    for (let i = 0; i < boxes.length; i++) k = k * F + boxes[i];
    return k * F + p;
  }

  /** Flood fill player reach (boxes must already be marked in occ). Returns min index; marks reach with current stamp. */
  reach(p) {
    const { nbr } = this.r;
    const st = this.stack, mark = this.mark, occ = this.occ;
    const s = ++this.stamp;
    let sp = 0, min = p;
    st[sp++] = p; mark[p] = s;
    while (sp) {
      const c = st[--sp];
      if (c < min) min = c;
      for (let d = 0; d < 4; d++) {
        const n = nbr[c * 4 + d];
        if (n >= 0 && mark[n] !== s && !occ[n]) { mark[n] = s; st[sp++] = n; }
      }
    }
    return min;
  }

  setOcc(boxes, v) { for (let i = 0; i < boxes.length; i++) this.occ[boxes[i]] = v; }

  /** Enumerate forward pushes from (boxes, player cell). cb(newBoxes, newPlayerCell, boxIndex, dir). */
  forEachPush(boxes, p, cb) {
    const { nbr } = this.r;
    this.setOcc(boxes, 1);
    this.reach(p);
    const s = this.stamp;
    const out = [];
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i];
      for (let d = 0; d < 4; d++) {
        const behind = nbr[b * 4 + ((d + 2) & 3)];
        const to = nbr[b * 4 + d];
        if (behind < 0 || to < 0 || this.mark[behind] !== s || this.occ[to]) continue;
        out.push([i, d, to, b]);
      }
    }
    this.setOcc(boxes, 0);
    for (const [i, d, to, b] of out) {
      const nb = boxes.slice(); nb[i] = to; nb.sort((x, y) => x - y);
      cb(nb, b, i, d, to);
    }
  }

  /** Normalised key of (boxes, player cell). */
  norm(boxes, p) {
    this.setOcc(boxes, 1);
    const m = this.reach(p);
    this.setOcc(boxes, 0);
    return m;
  }

  isSolved(boxes) { for (const b of boxes) if (!this.tgt[b]) return false; return true; }

  /**
   * Reverse BFS (pulls) from every solved configuration.
   * Returns { exhaustive, states: Map<key, depth>, list: [{boxes, p, depth}] (only when keepList) }.
   */
  reverseExhaustive(cap = 2_000_000) {
    const { nbr, F, targets } = this.r;
    const k = targets.length;
    const dist = new Map();
    // queue of states as flat array: k boxes + normalised player
    let q = new Int16Array(Math.min(cap + 16, 1 << 16) * (k + 1));
    let qh = 0, qt = 0;
    const push = (boxes, p, depth) => {
      const key = this.key(boxes, p);
      if (dist.has(key)) return;
      dist.set(key, depth);
      if ((qt + 1) * (k + 1) > q.length) { const nq = new Int16Array(q.length * 2); nq.set(q); q = nq; }
      q.set(boxes, qt * (k + 1)); q[qt * (k + 1) + k] = p; qt++;
    };
    // start: boxes on targets, player in every distinct region
    const start = targets.slice();
    this.setOcc(start, 1);
    const seenRegion = new Set();
    for (let f = 0; f < F; f++) {
      if (this.occ[f]) continue;
      const m = this.reach(f);
      if (!seenRegion.has(m)) { seenRegion.add(m); }
    }
    this.setOcc(start, 0);
    for (const m of seenRegion) push(start, m, 0);

    let exhaustive = true;
    const boxes = new Int16Array(k);
    while (qh < qt) {
      if (dist.size > cap) { exhaustive = false; break; }
      const o = qh * (k + 1);
      for (let i = 0; i < k; i++) boxes[i] = q[o + i];
      const p = q[o + k];
      const depth = dist.get(this.key(boxes, p));
      qh++;
      this.setOcc(boxes, 1);
      this.reach(p);
      const s = this.stamp;
      const pulls = [];
      for (let i = 0; i < k; i++) {
        const b = boxes[i];
        for (let d = 0; d < 4; d++) {
          const P = nbr[b * 4 + d];            // player stands next to the box
          if (P < 0 || this.mark[P] !== s) continue;
          const Q = nbr[P * 4 + d];            // player steps back into Q
          if (Q < 0 || this.occ[Q]) continue;
          pulls.push(i, P, Q);
        }
      }
      this.setOcc(boxes, 0);
      for (let j = 0; j < pulls.length; j += 3) {
        const nb = Array.from(boxes); nb[pulls[j]] = pulls[j + 1]; nb.sort((x, y) => x - y);
        push(nb, this.norm(nb, pulls[j + 2]), depth + 1);
      }
    }
    return { exhaustive, dist, queue: q, count: qt, k };
  }

  /**
   * Forward BFS over pushes from (boxes, player). Returns null if unsolvable/over cap,
   * otherwise { pushes, moves (string), boxChanges }.
   */
  forwardSolve(startBoxes, startPlayer, cap = 3_000_000) {
    const { nbr } = this.r;
    const k = startBoxes.length;
    const sb = startBoxes.slice().sort((a, b) => a - b);
    const seen = new Map(); // key -> index
    const nodes = [];       // { boxes, p (actual player cell after push), parent, box from, dir }
    const add = (boxes, p, parent, from, dir) => {
      const key = this.key(boxes, this.norm(boxes, p));
      if (seen.has(key)) return -1;
      seen.set(key, nodes.length);
      nodes.push({ boxes, p, parent, from, dir });
      return nodes.length - 1;
    };
    add(sb, startPlayer, -1, -1, -1);
    let goal = this.isSolved(sb) ? 0 : -1;
    for (let h = 0; h < nodes.length && goal < 0; h++) {
      if (nodes.length > cap) return null;
      const n = nodes[h];
      this.forEachPush(n.boxes, n.p, (nb, newP, _i, d, _to) => {
        if (goal >= 0) return;
        const id = add(nb, newP, h, newP, d);
        if (id >= 0 && this.isSolved(nb)) goal = id;
      });
    }
    if (goal < 0) return null;
    // reconstruct pushes
    const chain = [];
    for (let i = goal; nodes[i].parent >= 0; i = nodes[i].parent) chain.push(nodes[i]);
    chain.reverse();
    // expand into full move string with walking paths
    let moves = '';
    let p = startPlayer;
    let boxes = sb.slice();
    let lastBox = -1, boxChanges = 0;
    for (const step of chain) {
      const boxCell = step.from;                  // box position before the push = player position after
      const behind = nbr[boxCell * 4 + ((step.dir + 2) & 3)];
      const path = this.walk(boxes, p, behind);
      if (path === null) throw new Error('reconstruction failed');
      moves += path + CH[step.dir].toUpperCase();
      const bi = boxes.indexOf(boxCell);
      const to = nbr[boxCell * 4 + step.dir];
      boxes[bi] = to;
      p = boxCell;
      // track box identity for "box changes" (how often the player switches crates)
      if (lastBox !== boxCell) boxChanges++;
      lastBox = to;
    }
    return { pushes: chain.length, moves, boxChanges };
  }

  /** Shortest walking path (no pushes) from a to b avoiding boxes, as a udlr string. */
  walk(boxes, a, b) {
    if (a === b) return '';
    const { nbr, F } = this.r;
    this.setOcc(boxes, 1);
    const prev = new Int16Array(F).fill(-1), pd = new Int8Array(F);
    const q = [a]; prev[a] = a;
    for (let h = 0; h < q.length; h++) {
      const c = q[h];
      if (c === b) break;
      for (let d = 0; d < 4; d++) {
        const n = nbr[c * 4 + d];
        if (n >= 0 && prev[n] < 0 && !this.occ[n]) { prev[n] = c; pd[n] = d; q.push(n); }
      }
    }
    this.setOcc(boxes, 0);
    if (prev[b] < 0) return null;
    let s = '';
    for (let c = b; c !== a; c = prev[c]) s = CH[pd[c]] + s;
    return s;
  }
}

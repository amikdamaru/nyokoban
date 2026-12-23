// Board renderer.
//  - static layer (canvas): floor -> dashed grid -> targets -> walls. Drawn once per level/resize.
//  - dynamic layer (DOM sprites): boxes and the bulldozer, moved with CSS transforms so
//    movement animates smoothly. Logic never reads sprite positions: the engine is the truth.

const ASSET = {
  target: 'public/assets/targets/target.png',
  wallPlate: 'public/assets/walls/wall-plate.png',
  wallH: 'public/assets/walls/wall-horizontal.png',
  wallV: 'public/assets/walls/wall-vertical.png',
  crate: 'public/assets/boxes/crate.png',
  crateOn: 'public/assets/boxes/crate-on-target.png',
  player: 'public/assets/player/bulldozer-north.png',
};
const FLOOR = '#A4A6B0';
const SEAM = '#2A1E1E';
const MAX_CELL = 64; // base asset size (logical px)

const images = {};
export function preloadImages() {
  return Promise.all(Object.entries(ASSET).map(([k, src]) => new Promise((res) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => res();
    img.onerror = () => { console.warn('asset failed', src); res(); };
    img.src = src;
    images[k] = img;
  })));
}

export class BoardRenderer {
  constructor({ arena, board, canvas, sprites }) {
    Object.assign(this, { arena, board, canvas, sprites });
    this.ctx = canvas.getContext('2d');
    this.game = null;
    this.cell = 32;
    this.boxEls = [];
    this.playerEl = null;
    this.playerAngle = 180;
  }

  /** Attach a new game (new stage). */
  setGame(game) {
    this.game = game;
    this.view = computeViewport(game);
    this.wallKinds = classifyWalls(game);
    this.sprites.textContent = '';
    this.boxEls = game.boxes.map((_, id) => {
      const el = document.createElement('div');
      el.className = 'sprite box';
      el.dataset.id = id;
      el.appendChild(document.createElement('i'));
      this.sprites.appendChild(el);
      return el;
    });
    this.playerEl = document.createElement('div');
    this.playerEl.className = 'sprite player';
    this.playerEl.appendChild(document.createElement('i'));
    this.sprites.appendChild(this.playerEl);
    this.playerAngle = angleFor(game.facing);
    this.layout(true);
  }

  /** Fit the visible part of the map into the arena, keeping square cells. */
  layout(instant = false) {
    const g = this.game;
    if (!g) return;
    const { cols, rows } = this.view;
    const aw = this.arena.clientWidth - 6; // room for the board outline
    const ah = this.arena.clientHeight - 10;
    const cell = Math.max(6, Math.min(MAX_CELL, Math.floor(Math.min(aw / cols, ah / rows))));
    this.cell = cell;
    const W = cols * cell, H = rows * cell;
    this.board.style.width = W + 'px';
    this.board.style.height = H + 'px';
    const actions = document.getElementById('boardActions');
    if (actions) actions.style.width = W + 'px'; // align Undo/Reset with the board edges
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    this.canvas.width = Math.round(W * dpr);
    this.canvas.height = Math.round(H * dpr);
    this.canvas.style.width = W + 'px';
    this.canvas.style.height = H + 'px';
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.drawStatic();
    // tell the arena where the board starts so the deadlock notice can sit just above it
    const top = this.board.offsetTop;
    this.arena.style.setProperty('--board-top', top + 'px');
    this.arena.style.setProperty('--toast-shift', top >= 64 ? '-100%' : '0px');
    for (const el of [...this.boxEls, this.playerEl]) {
      el.style.width = cell + 'px';
      el.style.height = cell + 'px';
    }
    this.sync({ instant });
  }

  drawStatic() {
    const g = this.game, ctx = this.ctx, c = this.cell;
    const { x0, y0, cols, rows } = this.view;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.fillStyle = SEAM;
    ctx.fillRect(0, 0, cols * c, rows * c);
    const isFloor = (x, y) => g.inBounds(x, y) && !g.walls[y * g.width + x];

    // 1. floor
    ctx.fillStyle = FLOOR;
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
      if (isFloor(x + x0, y + y0)) ctx.fillRect(x * c, y * c, c, c);
    }
    // 2. dashed grid on every floor cell edge (visual only, not collision)
    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,0.55)';
    ctx.lineWidth = Math.max(1, c / 36);
    const dash = Math.max(2, c / 10);
    ctx.setLineDash([dash, dash * 0.9]);
    ctx.beginPath();
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
      const gx = x + x0, gy = y + y0;
      if (!isFloor(gx, gy)) continue;
      const px = x * c, py = y * c;
      ctx.moveTo(px, py + 0.5); ctx.lineTo(px + c, py + 0.5);           // top
      ctx.moveTo(px + 0.5, py); ctx.lineTo(px + 0.5, py + c);           // left
      if (!isFloor(gx + 1, gy)) { ctx.moveTo(px + c - 0.5, py); ctx.lineTo(px + c - 0.5, py + c); }
      if (!isFloor(gx, gy + 1)) { ctx.moveTo(px, py + c - 0.5); ctx.lineTo(px + c, py + c - 0.5); }
    }
    ctx.stroke();
    ctx.restore();
    // 3. targets (static layer: never removed when objects move)
    for (const t of g.targets) {
      const x = (t % g.width) - x0, y = Math.floor(t / g.width) - y0;
      if (images.target?.complete) ctx.drawImage(images.target, x * c, y * c, c, c);
    }
    // 4. walls: modular tiles on edges, solid seam colour for deep fill
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
      const i = (y + y0) * g.width + (x + x0);
      const kind = this.wallKinds[i];
      if (!kind) continue;
      const img = kind === 'h' ? images.wallH : kind === 'v' ? images.wallV : kind === 'p' ? images.wallPlate : null;
      if (img?.complete) ctx.drawImage(img, x * c, y * c, c, c);
    }
  }

  pos(cell) {
    const g = this.game;
    return [((cell % g.width) - this.view.x0) * this.cell, (Math.floor(cell / g.width) - this.view.y0) * this.cell];
  }

  /** Move all sprites to the engine state. */
  sync({ instant = false, placedBox = -1, deadBoxes = [] } = {}) {
    const g = this.game;
    if (!g) return;
    if (instant) this.sprites.classList.add('no-anim');
    g.boxes.forEach((cell, id) => {
      const el = this.boxEls[id];
      const [x, y] = this.pos(cell);
      el.style.transform = `translate(${x}px, ${y}px)`;
      const on = !!g.targetMask[cell];
      el.classList.toggle('on-target', on);
      if (id === placedBox && on) { el.classList.remove('placed'); void el.offsetWidth; el.classList.add('placed'); }
    });
    const dead = new Set(deadBoxes);
    this.boxEls.forEach((el, id) => el.classList.toggle('dead', dead.has(id)));
    const [px, py] = this.pos(g.player);
    this.playerEl.style.transform = `translate(${px}px, ${py}px)`;
    // rotate the shortest way round
    const target = angleFor(g.facing);
    let delta = ((target - this.playerAngle) % 360 + 540) % 360 - 180;
    this.playerAngle += delta;
    this.playerEl.firstChild.style.transform = `rotate(${this.playerAngle}deg)`;
    if (instant) { void this.sprites.offsetWidth; this.sprites.classList.remove('no-anim'); }
  }

  animateEnter() { this.board.classList.remove('enter'); void this.board.offsetWidth; this.board.classList.add('enter'); }
  animateFlash() { this.board.classList.remove('flash'); void this.board.offsetWidth; this.board.classList.add('flash'); }
}

function angleFor(dir) { return { up: 0, right: 90, down: 180, left: 270 }[dir] ?? 180; }

/**
 * Visible window: bounding box of all non-wall cells plus one ring of wall.
 * Only the view is cropped; logical coordinates and object positions are untouched.
 */
export function computeViewport(g) {
  let x0 = g.width, y0 = g.height, x1 = -1, y1 = -1;
  for (let y = 0; y < g.height; y++) for (let x = 0; x < g.width; x++) {
    if (!g.walls[y * g.width + x]) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  }
  x0 = Math.max(0, x0 - 1); y0 = Math.max(0, y0 - 1);
  x1 = Math.min(g.width - 1, x1 + 1); y1 = Math.min(g.height - 1, y1 + 1);
  return { x0, y0, cols: x1 - x0 + 1, rows: y1 - y0 + 1 };
}

/**
 * Wall tile variants. Edge walls (touching floor, incl. diagonally) get a tile:
 *  'h' horizontal run, 'v' vertical run, 'p' plate for corners / junctions / isolated / thick walls.
 * Deep walls (fully enclosed by wall) get no tile: the dark seam colour shows through.
 */
export function classifyWalls(g) {
  const W = g.width, H = g.height;
  const wall = (x, y) => x < 0 || y < 0 || x >= W || y >= H || g.walls[y * W + x] === 1;
  const edge = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (!wall(x, y)) continue;
    for (let dy = -1; dy <= 1 && !edge[y * W + x]; dy++) for (let dx = -1; dx <= 1; dx++) {
      if ((dx || dy) && !wall(x + dx, y + dy)) { edge[y * W + x] = 1; break; }
    }
  }
  const isEdge = (x, y) => x >= 0 && y >= 0 && x < W && y < H && edge[y * W + x] === 1;
  const kinds = new Array(W * H).fill(null);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (!edge[y * W + x]) continue;
    const hz = isEdge(x - 1, y) || isEdge(x + 1, y);
    const vt = isEdge(x, y - 1) || isEdge(x, y + 1);
    kinds[y * W + x] = hz && !vt ? 'h' : vt && !hz ? 'v' : 'p';
  }
  return kinds;
}

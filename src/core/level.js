// Level parsing for the Boxoban text format used by the Emulated dataset.
// Shared by the browser game and the Node build/validation tools.
//
//  #  wall      ' ' floor     .  target     $  box
//  @  player    *  box on target            +  player on target

export const VALID_CHARS = new Set(['#', ' ', '.', '$', '@', '*', '+']);

/**
 * Parse grid rows (NOT trimmed — leading/trailing spaces are significant).
 * Returns a static map (walls, targets) plus the initial dynamic state (player, boxes).
 * Cells are addressed by index = y * width + x.
 */
export function parseGrid(rows) {
  if (!Array.isArray(rows) || rows.length === 0) throw new Error('empty level');
  const height = rows.length;
  const width = Math.max(...rows.map((r) => r.length));
  const walls = new Uint8Array(width * height);
  const targets = [];
  const boxes = [];
  let player = -1;
  let players = 0;
  for (let y = 0; y < height; y++) {
    const row = rows[y];
    for (let x = 0; x < width; x++) {
      // a short row is padded with floor only for robustness; validateGrid reports it
      const ch = x < row.length ? row[x] : ' ';
      const i = y * width + x;
      if (!VALID_CHARS.has(ch)) throw new Error(`unknown character ${JSON.stringify(ch)} at ${x},${y}`);
      if (ch === '#') walls[i] = 1;
      if (ch === '.' || ch === '*' || ch === '+') targets.push(i);
      if (ch === '$' || ch === '*') boxes.push(i);
      if (ch === '@' || ch === '+') { player = i; players++; }
    }
  }
  return { width, height, walls, targets, boxes, player, players };
}

/** Structural validation. Returns a list of problems (empty = valid). */
export function validateGrid(rows) {
  const problems = [];
  const widths = new Set(rows.map((r) => r.length));
  if (widths.size !== 1) problems.push(`inconsistent row widths: ${[...widths].join(',')}`);
  for (let y = 0; y < rows.length; y++) {
    for (const ch of rows[y]) if (!VALID_CHARS.has(ch)) problems.push(`unknown char ${JSON.stringify(ch)} in row ${y}`);
  }
  if (problems.length) return problems;
  const g = parseGrid(rows);
  if (g.players !== 1) problems.push(`expected exactly 1 player, found ${g.players}`);
  if (g.boxes.length !== g.targets.length) problems.push(`boxes ${g.boxes.length} != targets ${g.targets.length}`);
  if (g.boxes.length === 0) problems.push('no boxes');
  return problems;
}

/** Rebuild the textual grid from a static map + dynamic state (used by tests). */
export function serializeGrid(map, player, boxes) {
  const boxSet = new Set(boxes);
  const tgtSet = new Set(map.targets);
  const rows = [];
  for (let y = 0; y < map.height; y++) {
    let s = '';
    for (let x = 0; x < map.width; x++) {
      const i = y * map.width + x;
      if (map.walls[i]) s += '#';
      else if (i === player) s += tgtSet.has(i) ? '+' : '@';
      else if (boxSet.has(i)) s += tgtSet.has(i) ? '*' : '$';
      else s += tgtSet.has(i) ? '.' : ' ';
    }
    rows.push(s);
  }
  return rows;
}

/** Parse a raw Boxoban file: blocks of "; <n>" followed by grid rows, blank-line separated. */
export function parseBoxobanFile(text, stem) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const levels = [];
  let cur = null;
  for (const line of lines) {
    const m = /^;\s*(\d+)\s*$/.exec(line);
    if (m) {
      if (cur) levels.push(cur);
      cur = { n: Number(m[1]), rows: [] };
    } else if (cur) {
      if (line === '') { // blank line ends the grid block (map rows are never empty: they contain walls)
        if (cur.rows.length) { levels.push(cur); cur = null; }
      } else {
        cur.rows.push(line); // no trim(): spaces are part of the map
      }
    }
  }
  if (cur && cur.rows.length) levels.push(cur);
  return levels.map((l) => ({ id: `${stem}-${String(l.n).padStart(4, '0')}`, n: l.n, rows: l.rows }));
}

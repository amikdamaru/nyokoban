// NYOKOBAN asset pipeline.
// Reads the untouched reference images in /reference and writes processed,
// game-ready PNG sprites into /public/assets. Reference files are never modified.
//
//   node tools/process-assets.mjs
//
// Steps per sprite: background removal (border flood-fill bounded by the dark
// outline) -> anti-aliased edge alpha -> tight crop on measured alpha bounds ->
// fit into a square tile without distortion -> optimised PNG.

import sharp from 'sharp';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REF = path.join(ROOT, 'reference');
const OUT = path.join(ROOT, 'public', 'assets');
const TILE = 128; // 64x64 logical tile rendered @2x for high-DPI phones
const OUTLINE = { r: 52, g: 36, b: 34 }; // charcoal / dark-brown outline from references

const lum = (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b;

async function loadRGB(file) {
  const { data, info } = await sharp(file).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, W: info.width, H: info.height };
}

/** Remove a flat background that surrounds an outlined object. Returns RGBA buffer. */
function removeBackground({ data, W, H }, { threshold, edgeRadius = 2 }) {
  const N = W * H;
  const L = new Float32Array(N);
  for (let i = 0; i < N; i++) L[i] = lum(data[i * 3], data[i * 3 + 1], data[i * 3 + 2]);

  // background luminance = median of border pixels
  const border = [];
  for (let x = 0; x < W; x++) { border.push(L[x], L[(H - 1) * W + x]); }
  for (let y = 0; y < H; y++) { border.push(L[y * W], L[y * W + W - 1]); }
  border.sort((a, b) => a - b);
  const bgLum = border[border.length >> 1];

  // flood-fill from every border pixel through "light" pixels; the dark outline stops it
  const bg = new Uint8Array(N);
  const stack = [];
  const seed = (i) => { if (!bg[i] && L[i] > threshold) { bg[i] = 1; stack.push(i); } };
  for (let x = 0; x < W; x++) { seed(x); seed((H - 1) * W + x); }
  for (let y = 0; y < H; y++) { seed(y * W); seed(y * W + W - 1); }
  while (stack.length) {
    const i = stack.pop();
    const x = i % W, y = (i / W) | 0;
    if (x > 0) seed(i - 1);
    if (x < W - 1) seed(i + 1);
    if (y > 0) seed(i - W);
    if (y < H - 1) seed(i + W);
  }

  // distance (chebyshev, capped) from object for soft edge alpha
  const near = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    if (!bg[i]) continue;
    const x = i % W, y = (i / W) | 0;
    let hit = false;
    for (let dy = -edgeRadius; dy <= edgeRadius && !hit; dy++) {
      for (let dx = -edgeRadius; dx <= edgeRadius && !hit; dx++) {
        const xx = x + dx, yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
        if (!bg[yy * W + xx]) hit = true;
      }
    }
    near[i] = hit ? 1 : 0;
  }

  const outLum = lum(OUTLINE.r, OUTLINE.g, OUTLINE.b);
  const rgba = Buffer.alloc(N * 4);
  for (let i = 0; i < N; i++) {
    const o = i * 4;
    if (!bg[i]) {
      rgba[o] = data[i * 3]; rgba[o + 1] = data[i * 3 + 1]; rgba[o + 2] = data[i * 3 + 2]; rgba[o + 3] = 255;
    } else if (near[i]) {
      // anti-aliased fringe: darkness relative to background becomes outline alpha
      const a = Math.max(0, Math.min(1, (bgLum - L[i]) / (bgLum - outLum)));
      rgba[o] = OUTLINE.r; rgba[o + 1] = OUTLINE.g; rgba[o + 2] = OUTLINE.b;
      rgba[o + 3] = a < 0.08 ? 0 : Math.round(a * 255);
    } // else fully transparent
  }
  return { rgba, W, H, bgLum };
}

function alphaBounds(rgba, W, H, minAlpha = 8) {
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (rgba[(y * W + x) * 4 + 3] >= minAlpha) {
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
  }
  return { left: x0, top: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
}

/** Crop to alpha bounds and fit inside a TILE square, keeping aspect ratio. */
async function fitSprite({ rgba, W, H }, { fill = 0.9, rotate = 0 }) {
  const b = alphaBounds(rgba, W, H);
  let img = sharp(rgba, { raw: { width: W, height: H, channels: 4 } }).extract(b);
  let bw = b.width, bh = b.height;
  if (rotate) {
    img = sharp(await img.png().toBuffer()).rotate(rotate, { background: { r: 0, g: 0, b: 0, alpha: 0 } });
    if (rotate % 180 !== 0) [bw, bh] = [bh, bw];
  }
  const box = Math.round(TILE * fill);
  const scale = box / Math.max(bw, bh);
  const w = Math.max(1, Math.round(bw * scale)), h = Math.max(1, Math.round(bh * scale));
  const resized = await sharp(await img.png().toBuffer()).resize(w, h, { kernel: 'lanczos3' }).png().toBuffer();
  return sharp({ create: { width: TILE, height: TILE, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: resized, left: Math.round((TILE - w) / 2), top: Math.round((TILE - h) / 2) }])
    .png({ compressionLevel: 9, adaptiveFiltering: true });
}

/** Wall tile: measured panel crop from the board reference, placed on the charcoal seam colour. */
async function wallTile(rect, seam = 5) {
  const inner = TILE - seam * 2;
  const panel = await sharp(path.join(REF, 'ref-board-walls.png')).extract(rect)
    .resize(inner, inner, { fit: 'fill', kernel: 'lanczos3' }).png().toBuffer();
  return sharp({ create: { width: TILE, height: TILE, channels: 4, background: { ...SEAM, alpha: 1 } } })
    .composite([{ input: panel, left: seam, top: seam }])
    .png({ compressionLevel: 9, adaptiveFiltering: true });
}
let SEAM = { r: 41, g: 30, b: 30 };

/** Measure the dark seam runs of the board reference to locate wall panels precisely. */
async function measureWallPanels() {
  const { data, W, H } = await loadRGB(path.join(REF, 'ref-board-walls.png'));
  const L = (x, y) => lum(data[(y * W + x) * 3], data[(y * W + x) * 3 + 1], data[(y * W + x) * 3 + 2]);
  const runs = (len, f) => { const out = []; let s = null; for (let i = 0; i < len; i++) { const d = f(i) < 60; if (d && s === null) s = i; if (!d && s !== null) { out.push([s, i - 1]); s = null; } } if (s !== null) out.push([s, len - 1]); return out; };
  // gaps between dark runs = panels
  const gaps = (r) => r.slice(0, -1).map((a, i) => [a[1] + 1, r[i + 1][0] - 1]);
  const rowTop = gaps(runs(W, (x) => L(x, 100)));          // along the top wall band
  const colLeft = gaps(runs(H, (y) => L(90, y)));          // along the left wall band
  const colAtH = gaps(runs(H, (y) => L(Math.round((rowTop[1][0] + rowTop[1][1]) / 2), y)));
  // seam colour sample (centre of the first vertical dark run on the top band)
  const sx = Math.round((runs(W, (x) => L(x, 100))[1][0] + runs(W, (x) => L(x, 100))[1][1]) / 2);
  const si = (100 * W + sx) * 3; SEAM = { r: data[si], g: data[si + 1], b: data[si + 2] };
  const vRow = runs(W, (x) => L(x, Math.round((colLeft[1][0] + colLeft[1][1]) / 2)));
  const vGap = gaps(vRow)[0];
  const r = (x0, x1, y0, y1) => ({ left: x0, top: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 });
  return {
    plate: r(rowTop[0][0], rowTop[0][1], colLeft[0][0], colLeft[0][1]),
    horizontal: r(rowTop[1][0], rowTop[1][1], colAtH[0][0], colAtH[0][1]),
    vertical: r(vGap[0], vGap[1], colLeft[1][0], colLeft[1][1]),
  };
}

async function write(pipeline, rel) {
  const file = path.join(OUT, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  await pipeline.toFile(file);
  const m = await sharp(file).metadata();
  const size = fs.statSync(file).size;
  console.log(`  ${rel.padEnd(34)} ${m.width}x${m.height}  alpha=${m.hasAlpha}  ${(size / 1024).toFixed(1)} KB`);
  return { rel, width: m.width, height: m.height, size };
}

async function main() {
  console.log('Processing NYOKOBAN assets ->', OUT);
  const report = [];

  // Player: reference faces SOUTH (blade + red triangle at the bottom). Base sprite must face NORTH -> rotate 180.
  const doz = removeBackground(await loadRGB(path.join(REF, 'ref-bulldozer.png')), { threshold: 150 });
  report.push(await write(await fitSprite(doz, { fill: 0.86, rotate: 180 }), 'player/bulldozer-north.png'));

  const box = removeBackground(await loadRGB(path.join(REF, 'ref-box.png')), { threshold: 150 });
  report.push(await write(await fitSprite(box, { fill: 0.86 }), 'boxes/crate.png'));

  const boxT = removeBackground(await loadRGB(path.join(REF, 'ref-box-on-target.png')), { threshold: 150, edgeRadius: 3 });
  report.push(await write(await fitSprite(boxT, { fill: 0.86 }), 'boxes/crate-on-target.png'));

  const tgt = removeBackground(await loadRGB(path.join(REF, 'ref-target.png')), { threshold: 130, edgeRadius: 3 });
  report.push(await write(await fitSprite(tgt, { fill: 0.74 }), 'targets/target.png'));

  const panels = await measureWallPanels();
  console.log('  wall panels measured:', JSON.stringify(panels), 'seam', JSON.stringify(SEAM));
  report.push(await write(await wallTile(panels.plate), 'walls/wall-plate.png'));
  report.push(await write(await wallTile(panels.horizontal), 'walls/wall-horizontal.png'));
  report.push(await write(await wallTile(panels.vertical), 'walls/wall-vertical.png'));

  // App icons: bulldozer (north) on industrial floor tile with hazard band.
  const dozN = await (await fitSprite(doz, { fill: 1, rotate: 180 })).toBuffer();
  const iconSvg = (size, maskable) => {
    const r = maskable ? 0 : size * 0.18;
    const stripeH = size * 0.13;
    const stripes = Array.from({ length: 14 }, (_, i) => `<polygon points="${i * size / 7 - size * 0.1},${size} ${i * size / 7 + size * 0.0},${size - stripeH} ${i * size / 7 + size * 0.07},${size - stripeH} ${i * size / 7 - size * 0.03},${size}" fill="#F5C518"/>`).join('');
    return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">
      <defs><clipPath id="c"><rect width="${size}" height="${size}" rx="${r}"/></clipPath></defs>
      <g clip-path="url(#c)">
        <rect width="${size}" height="${size}" fill="#A4A6B0"/>
        <rect y="${size - stripeH}" width="${size}" height="${stripeH}" fill="#4A4A55"/>${stripes}
        <rect y="0" width="${size}" height="${stripeH}" fill="#4A4A55"/>
        ${stripes.replace(/points="([^"]+)"/g, (m, p) => `points="${p.split(' ').map((pt) => { const [x, y] = pt.split(',').map(Number); return `${x},${size - y}`; }).join(' ')}"`)}
      </g>
      ${maskable ? '' : `<rect x="${size * 0.012}" y="${size * 0.012}" width="${size * 0.976}" height="${size * 0.976}" rx="${r}" fill="none" stroke="#2E2626" stroke-width="${size * 0.024}"/>`}
    </svg>`);
  };
  const icon = async (size, maskable, rel) => {
    const dozSize = Math.round(size * (maskable ? 0.56 : 0.66));
    const d = await sharp(dozN).resize(dozSize, dozSize).png().toBuffer();
    return write(sharp(iconSvg(size, maskable)).composite([{ input: d, left: Math.round((size - dozSize) / 2), top: Math.round((size - dozSize) / 2) }]).png({ compressionLevel: 9 }), rel);
  };
  report.push(await icon(192, false, 'ui/icon-192.png'));
  report.push(await icon(512, false, 'ui/icon-512.png'));
  report.push(await icon(512, true, 'ui/icon-maskable-512.png'));
  report.push(await icon(180, true, 'ui/apple-touch-icon.png'));
  report.push(await icon(48, false, 'ui/favicon-48.png'));

  fs.writeFileSync(path.join(ROOT, 'tools', '.asset-report.json'), JSON.stringify({ panels, seam: SEAM, files: report }, null, 2));
  console.log('Done.');
}

main().catch((e) => { console.error(e); process.exit(1); });

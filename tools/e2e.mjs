// End-to-end browser test with real Chrome (puppeteer-core).
//   node tools/e2e.mjs [baseUrl] [screenshotDir]
// Default base URL: http://localhost/nyokoban/  (XAMPP). Uses installed Chrome/Edge.
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = process.argv[2] || 'http://localhost/nyokoban/';
const SHOTS = process.argv[3] || path.join(ROOT, 'tools', 'screenshots');
fs.mkdirSync(SHOTS, { recursive: true });
const CHROME = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find((p) => fs.existsSync(p));
const sols = new Map(fs.readFileSync(path.join(ROOT, 'dataset/generated/solutions.txt'), 'utf8').split(/\r?\n/).filter(Boolean).map((l) => { const p = l.split(' '); return [p[0], p[2]]; }));
const LEVEL_INDEX = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/levels/index.json'), 'utf8'));
const KEY = { u: 'ArrowUp', d: 'ArrowDown', l: 'ArrowLeft', r: 'ArrowRight', U: 'ArrowUp', D: 'ArrowDown', L: 'ArrowLeft', R: 'ArrowRight' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0, fail = 0;
const results = [];
async function t(name, fn) {
  try { await fn(); pass++; results.push(['ok', name]); console.log('  ok   ' + name); }
  catch (e) { fail++; results.push(['FAIL', name, e.message]); console.log('  FAIL ' + name + '\n       ' + e.message); }
}
const ok = (v, m) => { if (!v) throw new Error(m || 'assertion failed'); };

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-first-run', '--disable-extensions'] });
const page = await browser.newPage();
await page.emulate({ viewport: { width: 390, height: 844, deviceScaleFactor: 3, isMobile: true, hasTouch: true },
  userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36' });
const errors = [], external = [], failed = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(e.message));
page.on('request', (r) => { if (!r.url().startsWith(new URL(BASE).origin) && !r.url().startsWith('data:')) external.push(r.url()); });
page.on('requestfailed', (r) => failed.push(r.url() + ' ' + r.failure()?.errorText));

const app = (fn, ...a) => page.evaluate(fn, ...a);
const state = () => app(() => { const n = window.nyokoban; return { stage: n.current?.stage, moves: n.game?.moves, player: n.game?.player,
  boxes: n.game?.boxes.slice(), won: n.won, crowns: n.store.crowns, unlocked: n.store.data.highestUnlocked, key: n.current?.level.key,
  busy: n.busy, onTarget: n.game?.boxesOnTarget() }; });
const ready = async () => { await page.waitForFunction(() => document.getElementById('app').getAttribute('aria-busy') === 'false' && window.nyokoban?.game, { timeout: 15000 }); await sleep(150); };
const idle = () => page.waitForFunction(() => !window.nyokoban.busy && !window.nyokoban.loading, { timeout: 5000 });
const press = async (key, opts) => { await page.keyboard.press(key, opts); await sleep(30); await idle(); };
const playSolution = async (id, delay = 0) => { for (const ch of sols.get(id)) { await page.keyboard.press(KEY[ch]); if (delay) await sleep(delay); await idle(); } };

console.log(`E2E against ${BASE} with ${path.basename(CHROME)}`);
await page.goto(BASE, { waitUntil: 'load' });
await app(() => localStorage.clear());
await page.reload({ waitUntil: 'load' });
await ready();

console.log('Load & layout');
await t('app boots on stage 1 with 0 moves and 0 crowns', async () => {
  const s = await state(); ok(s.stage === 1 && s.moves === 0 && s.crowns === 0, JSON.stringify(s));
  ok((await page.$eval('#stageNum', (e) => e.textContent)) === '1');
});
await t('no horizontal scrolling on 390px portrait', async () => {
  const r = await app(() => ({ sw: document.documentElement.scrollWidth, iw: innerWidth, bh: document.body.scrollHeight, ih: innerHeight }));
  ok(r.sw <= r.iw, JSON.stringify(r)); ok(r.bh <= r.ih + 1, 'vertical overflow ' + JSON.stringify(r));
});
await t('all sprite/tile assets load (no broken images)', async () => {
  const bad = await app(() => Promise.all(['public/assets/player/bulldozer-north.png', 'public/assets/boxes/crate.png', 'public/assets/boxes/crate-on-target.png',
    'public/assets/targets/target.png', 'public/assets/walls/wall-plate.png', 'public/assets/walls/wall-horizontal.png', 'public/assets/walls/wall-vertical.png',
    'public/assets/ui/crown.svg', 'public/assets/effects/sparkle.svg', 'public/assets/decorations/hazard-stripe.svg', 'public/assets/ui/icon-192.png', 'public/assets/ui/icon-512.png', 'public/assets/ui/icon-maskable-512.png']
    .map((src) => new Promise((res) => { const i = new Image(); i.onload = () => res(i.naturalWidth ? null : src); i.onerror = () => res(src); i.src = src; }))).then((a) => a.filter(Boolean)));
  ok(bad.length === 0, 'broken: ' + bad.join(', '));
});
await t('board fits inside arena; grid cells are square and sized to the map', async () => {
  const r = await app(() => { const a = document.getElementById('arena').getBoundingClientRect(), bd = document.getElementById('board'), b = { width: bd.offsetWidth, height: bd.offsetHeight }, n = window.nyokoban.renderer;
    return { a: [a.width, a.height], b: [b.width, b.height], cell: n.cell, cols: n.view.cols, rows: n.view.rows }; });
  ok(r.b[0] <= r.a[0] && r.b[1] <= r.a[1], JSON.stringify(r));
  ok(Math.abs(r.b[0] - r.cols * r.cell) < 1 && Math.abs(r.b[1] - r.rows * r.cell) < 1, JSON.stringify(r));
});

await t('layout: centred title, crowns + "Stage 1" row, no D-pad / info bar / nav; board uses the screen width', async () => {
  const r = await app(() => ({ gone: ['infobar', 'stagenav', 'dpad', 'controls'].every((c) => !document.querySelector('.' + c)) && !document.getElementById('aboutBtn') && !document.getElementById('nextBtn') && !document.getElementById('dpad'),
    centred: Math.abs((() => { const b = document.querySelector('.logo').getBoundingClientRect(); return b.x + b.width / 2; })() - innerWidth / 2) < 3,
    row: (() => { const c = document.getElementById('crownChip').getBoundingClientRect(), s = document.getElementById('stageBtn').getBoundingClientRect(); return Math.abs(c.y - s.y) < 4 && c.x < s.x; })(),
    label: document.getElementById('stageBtn').textContent.replace(/\s+/g, ' ').trim(),
    bw: document.getElementById('board').offsetWidth, bh: document.getElementById('board').offsetHeight, iw: innerWidth }));
  ok(r.gone, 'old elements still present'); ok(r.label.startsWith('Stage 1'), r.label); ok(r.centred, 'title not centred'); ok(r.row, 'crown/stage row wrong');
  ok(r.bw >= r.iw - 20 || r.bh >= 400, 'board not using available space ' + JSON.stringify(r));
});
await page.screenshot({ path: path.join(SHOTS, 'mobile-stage1.png') });

console.log('Gameplay via keyboard');
const lvl1 = await app(() => window.nyokoban.current.level.rows);
await t('arrow / WASD keys move the bulldozer and count moves; invalid moves do not count', async () => {
  // find a direction that is valid and one that is a wall from the start position
  const s0 = await state();
  const tries = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];
  let moved = 0, refused = 0;
  for (const k of tries) {
    const before = await state();
    await press(k);
    const after = await state();
    if (after.moves === before.moves + 1) { moved++; await press('KeyZ'); }
    else { refused++; ok(after.player === before.player && JSON.stringify(after.boxes) === JSON.stringify(before.boxes), 'invalid move changed state'); }
  }
  ok(moved >= 1, 'no valid move found');
  const s1 = await state(); ok(s1.moves === 0 && s1.player === s0.player, 'undo did not restore');
  // WASD
  for (const k of ['KeyW', 'KeyA', 'KeyS', 'KeyD']) { const b = await state(); await press(k); const a = await state(); if (a.moves > b.moves) await press('KeyZ'); }
  ok((await state()).moves === 0);
});
await t('arrow keys do not scroll the page', async () => {
  await press('ArrowDown'); await press('ArrowDown');
  ok((await app(() => scrollY)) === 0);
  while ((await state()).moves) await press('KeyZ');
});
await t('Ctrl+Z undoes a push (player, box and counter restored)', async () => {
  const sol = sols.get('NYK-0001');
  const before = await state();
  let pushedAt = -1;
  for (let i = 0; i < sol.length; i++) {
    const b = await state(); await press(KEY[sol[i]]); const a = await state();
    if (JSON.stringify(a.boxes) !== JSON.stringify(b.boxes)) { pushedAt = i; break; }
  }
  ok(pushedAt >= 0, 'no push in solution prefix');
  const mid = await state();
  await page.keyboard.down('Control'); await page.keyboard.press('KeyZ'); await page.keyboard.up('Control'); await sleep(40); await idle();
  const after = await state();
  ok(after.moves === mid.moves - 1, 'counter'); ok(JSON.stringify(after.boxes) !== JSON.stringify(mid.boxes), 'box not restored');
  while ((await state()).moves) await press('KeyZ');
  const back = await state(); ok(JSON.stringify(back.boxes) === JSON.stringify(before.boxes) && back.player === before.player, 'full undo mismatch');
});
await t('box on target uses the dedicated crate-on-target sprite', async () => {
  // replay the full solution except the final move and inspect sprites with a box on a target
  const sol = sols.get('NYK-0001');
  for (const ch of sol.slice(0, -1)) { await page.keyboard.press(KEY[ch]); await idle(); }
  const r = await app(() => [...document.querySelectorAll('.sprite.box')].map((e) => ({ on: e.classList.contains('on-target'), bg: getComputedStyle(e.firstChild).backgroundImage })));
  const on = r.filter((x) => x.on);
  ok(on.length >= 1, 'no box on target');
  ok(on.every((x) => x.bg.includes('crate-on-target.png')) && r.filter((x) => !x.on).every((x) => x.bg.includes('crate.png') && !x.bg.includes('on-target')), JSON.stringify(r));
  await page.screenshot({ path: path.join(SHOTS, 'mobile-almost-solved.png') });
});
await t('completing stage 1: victory once, +1 crown, stage 2 unlocked, input locked', async () => {
  const sol = sols.get('NYK-0001');
  await page.keyboard.press(KEY[sol[sol.length - 1]]);
  await page.waitForSelector('#victory:not([hidden])', { timeout: 3000 });
  const s = await state();
  ok(s.won && s.crowns === 1 && s.unlocked === 2, JSON.stringify(s));
  ok((await page.$eval('#victoryTitle', (e) => e.textContent)) === 'STAGE COMPLETED!');
  ok((await page.$eval('#victoryMoves', (e) => e.textContent)) === String(sol.length));
  ok((await page.$eval('#victoryCrowns', (e) => e.textContent)) === '1');
  ok((await page.$eval('#crownCount', (e) => e.textContent)) === '1');
  await sleep(900);
  await page.screenshot({ path: path.join(SHOTS, 'mobile-victory.png') });
  const m = s.moves; await page.keyboard.press('ArrowLeft'); await sleep(50);
  ok((await state()).moves === m, 'input not locked after victory');
  await app(() => window.nyokoban.victory()); // a second call must be ignored
  ok((await state()).crowns === 1, 'victory processed twice');
});
await t('Next Stage loads stage 2', async () => {
  await page.click('#nextStageBtn'); await ready(); await idle();
  const s = await state(); ok(s.stage === 2 && s.moves === 0 && !s.won, JSON.stringify(s));
});
await t('locked stage 3 cannot be opened (stage picker via header Stage button, loadStage refuses)', async () => {
  const r = await app(() => window.nyokoban.loadStage(3)); ok(r === false);
  await page.click('#stageBtn'); await page.waitForSelector('#stageSelect:not([hidden])'); await sleep(200);
  const cells = await app(() => [...document.querySelectorAll('.stage-cell')].slice(0, 4).map((c) => ({ n: c.textContent, cls: c.className, dis: c.disabled })));
  ok(cells[0].cls.includes('done') && !cells[0].dis && cells[1].cls.includes('current') && cells[2].dis && cells[2].cls.includes('locked'), JSON.stringify(cells));
  await page.screenshot({ path: path.join(SHOTS, 'mobile-stage-select.png') });
  await page.click('.stage-cell[data-stage="1"]'); await ready(); await idle();
  ok((await state()).stage === 1);
});
await t('replaying a completed stage does not add a crown', async () => {
  await playSolution('NYK-0001');
  await page.waitForSelector('#victory:not([hidden])', { timeout: 3000 });
  const s = await state(); ok(s.crowns === 1, 'crowns ' + s.crowns);
  ok((await page.$eval('#victoryNote', (e) => e.textContent)).includes('no new crown'));
  await page.click('#replayBtn'); await ready();
  ok((await state()).moves === 0);
});
await t('reset: confirm dialog, cancel keeps state, confirm restores start and keeps crowns', async () => {
  const start = await state();
  await press('ArrowLeft'); await press('ArrowDown'); await press('ArrowRight');
  const moved = await state(); ok(moved.moves > 0);
  await page.click('#resetBtn'); ok(await page.$eval('#confirmReset', (e) => !e.hidden));
  await page.click('#resetCancel'); const c = await state(); ok(c.moves === moved.moves && c.player === moved.player, 'cancel changed state');
  await page.click('#resetBtn'); await page.click('#resetConfirm'); await sleep(50);
  const r = await state(); ok(r.moves === 0 && r.player === start.player && JSON.stringify(r.boxes) === JSON.stringify(start.boxes) && r.crowns === 1, JSON.stringify(r));
  ok(await page.$eval('#undoBtn', (e) => e.disabled), 'undo history should be empty');
});

await t('deadlock warning appears for a provable deadlock and clears after undo', async () => {
  // breadth-first search (in the page, on a copy of the engine) for a short move sequence that causes a deadlock
  const seq = await app(async () => {
    const { SokobanGame } = await import('./src/core/engine.js');
    const rows = window.nyokoban.current.level.rows;
    const dirs = ['up', 'down', 'left', 'right'];
    let frontier = [[]];
    for (let depth = 0; depth < 7; depth++) {
      const next = [];
      for (const path of frontier) for (const d of dirs) {
        const g = new SokobanGame(rows); let okp = true;
        for (const p of [...path, d]) if (!g.move(p)) { okp = false; break; }
        if (!okp) continue;
        if (g.deadlockedBoxes().length) return [...path, d];
        next.push([...path, d]);
      }
      frontier = next.slice(0, 4000);
    }
    return null;
  });
  ok(seq, 'no deadlock reachable in 7 moves');
  const K = { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight' };
  for (const d of seq) await press(K[d]);
  ok(await page.$eval('#deadlockToast', (e) => !e.hidden), 'toast hidden');
  const tg = await app(() => ({ dead: document.getElementById('statusPanel').classList.contains('dead'),
    infoHidden: getComputedStyle(document.getElementById('statusInfo')).display === 'none',
    h: document.getElementById('statusPanel').offsetHeight, boardTop: document.getElementById('board').getBoundingClientRect().top }));
  ok(tg.dead && tg.infoHidden, 'status panel did not switch to the deadlock warning ' + JSON.stringify(tg));
  ok((await app(() => document.querySelectorAll('.sprite.box.dead').length)) >= 1, 'no box highlighted');
  await page.screenshot({ path: path.join(SHOTS, 'mobile-deadlock.png') });
  await press('KeyZ');
  ok(await page.$eval('#deadlockToast', (e) => e.hidden), 'toast should clear after undo');
  const ng = await app(() => ({ dead: document.getElementById('statusPanel').classList.contains('dead'), h: document.getElementById('statusPanel').offsetHeight, boardTop: document.getElementById('board').getBoundingClientRect().top }));
  ok(!ng.dead && ng.h === tg.h && Math.abs(ng.boardTop - tg.boardTop) < 1, 'layout moved between normal and deadlock ' + JSON.stringify({ tg, ng }));
  while ((await state()).moves) await press('KeyZ');
});

console.log('Audio & answer key');
await t('sound effects fire for each event (walk, push, push-on-target, undo, reset, deadlock, win)', async () => {
  // record calls to the audio manager
  await app(() => { const a = window.nyokoban.audio; window.__sfx = []; for (const k of ['move', 'push', 'pushTarget', 'win', 'deadlock', 'reset', 'undo']) { const f = a[k].bind(a); a[k] = () => { window.__sfx.push(k); f(); }; } });
  await app(() => window.nyokoban.loadStage(1)); await idle();
  const sol = sols.get('NYK-0001');
  for (const ch of sol) { await page.keyboard.press(KEY[ch]); await idle(); }
  await page.waitForSelector('#victory:not([hidden])', { timeout: 3000 });
  let ev = await app(() => window.__sfx.splice(0));
  const walks = [...sol].filter((c) => c === c.toLowerCase()).length;
  // a plain push deliberately plays the same sound as walking (push() -> move())
  const plainPushes = ev.filter((x) => x === 'push').length;
  ok(ev.filter((x) => x === 'move').length === walks + plainPushes, 'walk sounds ' + ev.filter((x) => x === 'move').length + ' vs ' + (walks + plainPushes));
  ok(ev.includes('push') && ev.includes('pushTarget') && ev.at(-1) === 'win', 'push/target/win: ' + ev.slice(-5).join(','));
  ok(ev.filter((x) => x === 'push').length + ev.filter((x) => x === 'pushTarget').length === sol.length - walks, 'push count');
  await page.click('#replayBtn'); await ready(); await idle();
  for (const k of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']) { await press(k); if ((await state()).moves) break; }
  ok((await state()).moves === 1, 'no valid move for undo test');
  await press('KeyZ');
  await page.click('#resetBtn'); await page.click('#resetConfirm'); await sleep(50);
  ev = await app(() => window.__sfx.splice(0));
  ok(ev.includes('undo') && ev.includes('reset'), 'undo/reset: ' + ev.join(','));
});
await t('background music file is served and plays after a user gesture; sound toggle mutes it', async () => {
  const r = await app(async () => { const res = await fetch('public/assets/audio/bgm.mp3'); return { ok: res.ok, size: (await res.arrayBuffer()).byteLength }; });
  ok(r.ok && r.size > 1e6, JSON.stringify(r));
  await page.tap('#arena'); await sleep(600); await idle();
  const playing = await app(() => !window.nyokoban.audio.bgm.paused);
  ok(playing, 'bgm not playing after gesture');
  await page.click('#soundBtn'); await sleep(100);
  ok(await app(() => window.nyokoban.audio.bgm.paused && !window.nyokoban.audio.enabled), 'mute did not pause');
  await page.click('#soundBtn'); await sleep(300);
  ok(await app(() => window.nyokoban.audio.enabled), 'unmute failed');
  while ((await state()).moves) await press('KeyZ');
});
await t('answer key: confirm + reset before reveal, bold follows the player, wrong move turns red, layout never moves', async () => {
  const s0 = await state();
  const sol = sols.get(s0.key.split(':')[1]);
  await page.waitForFunction((x) => document.getElementById('answerText').textContent === x, { timeout: 3000 }, sol);
  const K = { u: 'ArrowUp', d: 'ArrowDown', l: 'ArrowLeft', r: 'ArrowRight' };
  const geo = () => app(() => { const box = document.getElementById('answerKey'), spans = [...document.getElementById('answerText').children];
    return { vis: getComputedStyle(document.getElementById('answerText')).visibility, wrong: box.classList.contains('wrong'),
      next: spans.findIndex((x) => x.classList.contains('next')), done: spans.filter((x) => x.classList.contains('done')).length,
      boxH: box.offsetHeight, boardTop: document.getElementById('board').getBoundingClientRect().top, btn: document.getElementById('showKeyBtn').textContent,
      sw: document.documentElement.scrollWidth, iw: innerWidth }; });
  const g0 = await geo();
  ok(g0.vis === 'hidden' && g0.btn === 'Lihat Kunci Jawaban', 'initial ' + JSON.stringify(g0));
  ok(!(await page.$('#stageSelect #showKeyBtn')), 'answer key should live under the board, not in the modal');
  // make some progress, then ask for the key: confirmation appears, cancel keeps everything
  for (const k of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']) { await press(k); if ((await state()).moves) break; }
  ok((await state()).moves === 1, 'setup move');
  await page.click('#showKeyBtn');
  ok(await page.$eval('#confirmKey', (x) => !x.hidden), 'confirm dialog missing');
  ok((await page.$eval('#confirmKey p', (x) => x.textContent)).includes('me-reset stage ini'), 'dialog text');
  await page.click('#keyCancel'); await sleep(50);
  ok((await state()).moves === 1 && (await geo()).vis === 'hidden', 'cancel must change nothing');
  // confirm: stage resets and the key is revealed with the first letter bold
  await page.click('#showKeyBtn'); await page.click('#keyConfirm'); await sleep(100);
  let g = await geo();
  ok((await state()).moves === 0, 'stage not reset'); ok(g.vis === 'visible' && g.next === 0 && g.done === 0 && !g.wrong, 'reveal ' + JSON.stringify(g));
  ok((await page.$eval('#answerText', (x) => x.textContent)) === sol, 'text must be the bare solution');
  ok(g.boxH === g0.boxH && Math.abs(g.boardTop - g0.boardTop) < 1, 'layout moved on reveal');
  // follow three instructions: the bold letter advances
  for (let i = 0; i < 3; i++) { await press(K[sol[i].toLowerCase()]); g = await geo(); ok(g.next === i + 1 && g.done === i + 1, `step ${i} ` + JSON.stringify(g)); }
  await page.screenshot({ path: path.join(SHOTS, 'mobile-answer-key.png') });
  // undo moves the highlight back
  await press('KeyZ'); g = await geo(); ok(g.next === 2 && g.done === 2, 'undo ' + JSON.stringify(g));
  // a move that differs from the instruction turns everything red, no bold
  const want = sol[2].toLowerCase();
  let deviated = false;
  for (const d of ['u', 'd', 'l', 'r'].filter((x) => x !== want)) {
    const m = (await state()).moves; await press(K[d]);
    if ((await state()).moves > m) { deviated = true; break; }
  }
  ok(deviated, 'no deviating move possible');
  g = await geo(); ok(g.wrong && g.next === -1, 'wrong state ' + JSON.stringify(g));
  await page.screenshot({ path: path.join(SHOTS, 'mobile-answer-key-wrong.png') });
  // stays red even after undo, until the key is closed and reopened
  await press('KeyZ'); g = await geo(); ok(g.wrong && g.next === -1, 'should stay red after undo');
  await page.click('#showKeyBtn'); g = await geo(); ok(g.vis === 'hidden' && (await page.$eval('#confirmKey', (x) => x.hidden)), 'hide must not ask');
  await page.click('#showKeyBtn'); await page.click('#keyConfirm'); await sleep(100);
  g = await geo(); ok(!g.wrong && g.next === 0 && (await state()).moves === 0, 'reopen should reset + clear red ' + JSON.stringify(g));
  ok(g.boxH === g0.boxH && Math.abs(g.boardTop - g0.boardTop) < 1 && g.sw <= g.iw, 'layout moved');
  ok((await app(() => document.getElementById('undoBtn').getBoundingClientRect().height)) >= 30, 'buttons unstyled');
  // RESET always returns to the initial state, answer key hidden
  await press(K[sol[0].toLowerCase()]);
  await page.click('#resetBtn'); await page.click('#resetConfirm'); await sleep(100);
  g = await geo();
  ok(g.vis === 'hidden' && g.btn === 'Lihat Kunci Jawaban' && (await state()).moves === 0, 'reset should hide the key ' + JSON.stringify(g));
  ok(g.boxH === g0.boxH && Math.abs(g.boardTop - g0.boardTop) < 1, 'layout moved on reset');
});



await t('status panel shows MOVES, TIER · KOTAK and a running timer (in that order)', async () => {
  await app(() => window.nyokoban.loadStage(1)); await idle();
  const txt = () => app(() => document.getElementById('statusInfo').textContent.replace(/\s+/g, ' ').trim());
  const t0 = await txt();
  ok(/^MOVES 0 TIER 1 · 5 KOTAK ⏱ 00:0\d$/.test(t0), t0);
  for (const k of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']) { await press(k); if ((await state()).moves) break; }
  ok((await txt()).startsWith('MOVES 1 '), await txt());
  await sleep(2300);
  const secs = await app(() => document.getElementById('timer').textContent);
  ok(secs >= '00:02', 'timer not running: ' + secs);
  await page.click('#resetBtn'); await page.click('#resetConfirm'); await sleep(100);
  ok((await txt()).startsWith('MOVES 0 ') && (await app(() => document.getElementById('timer').textContent)) === '00:00', 'reset did not clear moves/timer ' + await txt());
});

console.log('Touch input');

await t('long swipe on the board = exactly one move', async () => {
  const box = await page.$eval('#arena', (e) => { const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
  const tried = [[0, -1], [0, 1], [-1, 0], [1, 0]];
  let found = false;
  for (const [dx, dy] of tried) {
    const b = await state();
    await page.touchscreen.touchStart(box.x, box.y);
    for (let i = 1; i <= 12; i++) { await page.touchscreen.touchMove(box.x + dx * i * 15, box.y + dy * i * 15); await sleep(16); }
    await page.touchscreen.touchEnd(); await sleep(250); await idle();
    const a = await state();
    ok(a.moves - b.moves <= 1, `swipe produced ${a.moves - b.moves} moves`);
    if (a.moves === b.moves + 1) { found = true; break; }
  }
  ok(found, 'no swipe move happened');
});

console.log('Persistence');
await t('progress and in-progress game survive a reload', async () => {
  const before = await state();
  await page.reload({ waitUntil: 'load' }); await ready();
  const after = await state();
  ok(after.crowns === 1 && after.unlocked === 2 && after.stage === before.stage && after.moves === before.moves && after.player === before.player, JSON.stringify({ before, after }));
});
await t('corrupt localStorage does not break the app', async () => {
  const saved = await app(() => localStorage.getItem('nyokoban.save.v2'));
  await app(() => localStorage.setItem('nyokoban.save.v2', '{{{garbage'));
  await page.reload({ waitUntil: 'load' }); await ready();
  const s = await state(); ok(s.stage === 1 && s.crowns === 0, JSON.stringify(s));
  await app((v) => localStorage.setItem('nyokoban.save.v2', v), saved);
  await page.reload({ waitUntil: 'load' }); await ready();
  ok((await state()).crowns === 1);
});

console.log('PWA');
await t('manifest is valid and installable-shaped', async () => {
  const m = await app(async () => { const href = document.querySelector('link[rel=manifest]').href; const r = await fetch(href); return { ct: r.headers.get('content-type'), j: await r.json() }; });
  ok(m.j.name === 'NYOKOBAN' && m.j.short_name === 'NYOKOBAN' && m.j.display === 'standalone' && m.j.start_url, JSON.stringify(m.j));
  ok(m.j.icons.some((i) => i.sizes === '192x192') && m.j.icons.some((i) => i.sizes === '512x512') && m.j.icons.some((i) => i.purpose === 'maskable'));
});
await t('service worker registered, controlling, and has precached all levels and answer keys', async () => {
  await page.waitForFunction(() => navigator.serviceWorker.controller || false, { timeout: 15000 }).catch(() => {});
  if (!(await app(() => !!navigator.serviceWorker.controller))) { await page.reload({ waitUntil: 'load' }); await ready(); }
  const r = await app(async () => {
    const reg = await navigator.serviceWorker.ready;
    const keys = await caches.keys();
    const c = await caches.open(keys.find((k) => k.startsWith('nyokoban-')));
    const reqs = (await c.keys()).map((q) => new URL(q.url).pathname);
    return { active: !!reg.active, controlled: !!navigator.serviceWorker.controller, n: reqs.length, levels: reqs.filter((p) => p.includes('/public/levels/')).length };
  });
  ok(r.active && r.controlled && true && r.levels === LEVEL_INDEX.tiers.length * 2 + 1 && r.n > 30, JSON.stringify(r));
});
await t('installability: Chrome reports no manifest errors', async () => {
  const cdp = await page.createCDPSession();
  const res = await cdp.send('Page.getAppManifest');
  ok(res.errors.length === 0, JSON.stringify(res.errors));
  const inst = await cdp.send('Page.getInstallabilityErrors').catch(() => ({ installabilityErrors: [] }));
  ok(inst.installabilityErrors.length === 0, JSON.stringify(inst.installabilityErrors));
});
await t('works fully offline after first load (reload + last-tier levels + assets)', async () => {
  await page.setOfflineMode(true);
  await page.reload({ waitUntil: 'load' }); await ready();
  const s = await state(); ok(s.stage >= 1, 'did not boot offline');
  const nT = LEVEL_INDEX.tiers.length;
  const okT = await app(async (n) => { const d = await window.nyokoban.lib.loadTier(n); return d.levels.length; }, nT);
  ok(okT === LEVEL_INDEX.tiers[nT - 1].count, 'last tier not available offline: ' + okT);
  await press('ArrowUp'); await press('KeyZ');
  await page.setOfflineMode(false);
});

console.log('Large maps');
await t('largest stage fits a 360x640 phone without overflow', async () => {
  await page.setViewport({ width: 360, height: 640, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
  // pick the stage with the largest map
  let big = 1, area = 0;
  for (const t of LEVEL_INDEX.tiers) { const d = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/levels', t.file), 'utf8')); d.levels.forEach((l, i) => { if (l.w * l.h > area) { area = l.w * l.h; big = t.firstStage + i; } }); }
  await app((n) => { window.nyokoban.store.data.highestUnlocked = n; }, LEVEL_INDEX.total);
  await app((s) => window.nyokoban.loadStage(s), big); await idle(); await sleep(400);
  const r = await app(() => { const a = document.getElementById('arena').getBoundingClientRect(), b = document.getElementById('board').getBoundingClientRect();
    return { a: [a.width, a.height], b: [b.width, b.height], cell: window.nyokoban.renderer.cell, sw: document.documentElement.scrollWidth, iw: innerWidth, view: window.nyokoban.renderer.view, tier: window.nyokoban.current.tier.tier }; });
  ok(r.b[0] <= r.a[0] && r.b[1] <= r.a[1] && r.sw <= r.iw && r.cell >= 10, JSON.stringify(r));
  await page.screenshot({ path: path.join(SHOTS, 'small-phone-largest.png') });
});
await t('desktop: board centred, keyboard play works', async () => {
  await page.setViewport({ width: 1366, height: 800, deviceScaleFactor: 1, isMobile: false, hasTouch: false });
  await sleep(300);
  const r = await app(() => { const b = document.getElementById('board').getBoundingClientRect(); return { cx: b.x + b.width / 2, iw: innerWidth }; });
  ok(Math.abs(r.cx - r.iw / 2) < 4, JSON.stringify(r));
  await page.screenshot({ path: path.join(SHOTS, 'desktop.png') });
});

await t('no console errors, no failed requests, no external requests', async () => {
  const realFailed = failed.filter((f) => !f.includes('net::ERR_INTERNET_DISCONNECTED'));
  ok(errors.length === 0, 'errors: ' + errors.join(' | '));
  ok(realFailed.length === 0, 'failed: ' + realFailed.join(' | '));
  ok(external.length === 0, 'external: ' + external.join(' | '));
});

// restore a clean save for the user
await app(() => localStorage.clear());
await browser.close();
fs.writeFileSync(path.join(ROOT, 'tools', '.e2e-report.json'), JSON.stringify({ base: BASE, pass, fail, results }, null, 2));
console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exitCode = 1;

// NYOKOBAN app controller: wires engine, renderer, input, storage and UI together.
import { SokobanGame } from './core/engine.js';
import { BoardRenderer, preloadImages } from './render.js';
import { bindInput } from './input.js';
import { ProgressStore } from './storage.js';
import { LevelLibrary } from './levels.js';
import { AudioManager } from './audio.js';
import { DIRS } from './core/engine.js';

const $ = (id) => document.getElementById(id);
const PAGE = 100; // stages per page in the stage selector

export class NyokobanApp {
  constructor() {
    this.lib = new LevelLibrary();
    this.store = null;
    this.game = null;
    this.current = null; // { stage, tier, level }
    this.busy = false;   // input lock while a move animates
    this.queued = null;  // one buffered move pressed during an animation
    this.won = false;    // victory is processed exactly once per attempt
    this.loading = false;
    this.overlays = new Set();
    this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    this.sel = { tier: 1, page: 0 };
    this.audio = new AudioManager();
    this.wasDeadlocked = false; // play the deadlock sound only when a deadlock first appears
    this.clock = { elapsed: 0, since: 0, running: false }; // stage timer (ms)
    setInterval(() => this.renderTimer(), 500);
    document.addEventListener('visibilitychange', () => (document.hidden ? this.pauseTimer() : this.resumeTimer()));
  }

  get moveMs() { return this.reducedMotion.matches ? 0 : 120; }

  async start() {
    await Promise.all([this.lib.init(), preloadImages()]);
    this.store = new ProgressStore(window.localStorage, this.lib.total);
    this.renderer = new BoardRenderer({ arena: $('arena'), board: $('board'), canvas: $('staticLayer'), sprites: $('sprites') });
    this.bindUi();
    // audio may only start after a user gesture (autoplay policy)
    const unlock = () => this.audio.unlock();
    window.addEventListener('pointerdown', unlock, { passive: true });
    window.addEventListener('keydown', unlock);
    this.updateSoundBtn();
    bindInput({
      arena: $('arena'),
      onMove: (dir, o) => this.onMove(dir, o),
      onUndo: () => this.undo(),
      isActive: () => this.isActive(),
    });
    new ResizeObserver(() => this.renderer.layout(true)).observe($('arena'));
    this.updateCrowns(false);
    const start = Math.min(this.store.data.lastPlayed, this.store.data.highestUnlocked);
    await this.loadStage(start, { restore: true });
    $('loading').hidden = true;
    $('app').setAttribute('aria-busy', 'false');
  }

  isActive() { return !!this.game && !this.won && !this.loading && this.overlays.size === 0; }

  // ------------------------------------------------------------------ stages
  async loadStage(stage, { restore = false } = {}) {
    if (!this.store.isUnlocked(stage)) return false; // locked stages cannot be played
    this.loading = true;
    try {
      const rec = await this.lib.get(stage);
      const game = new SokobanGame(rec.level.rows);
      if (restore) {
        const hist = this.store.inProgressFor(rec.level.key);
        if (hist && (!game.restore(hist) || game.isSolved())) game.reset();
      }
      this.current = rec;
      this.game = game;
      this.won = false;
      this.busy = false;
      this.queued = null;
      if (!restore || !this.store.inProgressFor(rec.level.key)) this.store.saveInProgress(rec.level.key, '');
      this.store.setLastPlayed(stage);
      this.renderer.setGame(game);
      this.wasDeadlocked = game.deadlockedBoxes().length > 0;
      this.renderer.sync({ instant: true, deadBoxes: game.deadlockedBoxes() });
      this.renderer.animateEnter();
      this.loadAnswerKey(); // filled now but kept hidden; revealing it never changes the layout
      this.restartTimer();
      this.updateHud();
      return true;
    } catch (e) {
      console.error(e);
      $('loading').hidden = false;
      $('loading').textContent = 'Could not load stage data.';
      return false;
    } finally {
      this.loading = false;
    }
  }

  // ------------------------------------------------------------------ gameplay
  onMove(dir, { repeat = false } = {}) {
    if (!this.isActive()) return;
    if (this.busy) { if (!repeat) this.queued = dir; return; }
    const r = this.game.move(dir);
    if (!r) return; // invalid move: no state change, no move count
    const onTarget = r.boxId !== -1 && this.game.targetMask[r.boxTo];
    if (r.boxId === -1) this.audio.move();
    else if (onTarget) this.audio.pushTarget();
    else this.audio.push();
    this.trackKey('move', r.dir);
    this.afterChange(onTarget ? r.boxId : -1);
  }

  undo() {
    if (!this.isActive() || this.busy) return;
    const r = this.game.undo();
    if (!r) return;
    this.queued = null;
    this.audio.undo();
    this.trackKey('undo');
    this.afterChange(-1);
  }

  afterChange(placedBox) {
    this.busy = true;
    const dead = this.game.deadlockedBoxes();
    if (dead.length && !this.wasDeadlocked) this.audio.deadlock();
    this.wasDeadlocked = dead.length > 0;
    this.renderer.sync({ placedBox, deadBoxes: dead });
    this.store.saveInProgress(this.current.level.key, this.game.historyString());
    this.updateHud(dead);
    setTimeout(() => {
      this.busy = false;
      if (this.game.isSolved()) { this.queued = null; this.victory(); return; }
      const q = this.queued;
      this.queued = null;
      if (q) this.onMove(q);
    }, this.moveMs);
  }

  askReset() {
    if (!this.game || this.loading) return;
    this.openOverlay($('confirmReset'));
    $('resetCancel').focus();
  }

  doReset() {
    this.restartTimer();
    this.closeOverlay($('confirmReset'));
    this.game.reset();
    this.won = false;
    this.busy = false;
    this.queued = null;
    this.store.saveInProgress(this.current.level.key, '');
    this.audio.reset();
    this.wasDeadlocked = this.game.deadlockedBoxes().length > 0;
    this.renderer.sync({ instant: true, deadBoxes: [] });
    this.renderer.animateFlash();
    this.updateHud();
    this.hideAnswerKey(); // a reset always returns to the initial state: answer key hidden
  }

  victory() {
    if (this.won) return; // processed exactly once
    this.won = true;
    this.pauseTimer(); // the clock stops at the winning move
    const { stage, level } = this.current;
    const res = this.store.complete(stage, level.key);
    this.audio.win();
    this.updateCrowns(res.firstTime);
    this.updateHud();
    const last = stage >= this.lib.total;
    $('victoryStage').textContent = `Stage ${stage} · ${level.id}`;
    $('victoryMoves').textContent = this.game.moves;
    $('victoryCrowns').textContent = res.crowns;
    const plus = $('plusOne');
    plus.classList.remove('show');
    if (res.firstTime) { void plus.offsetWidth; plus.classList.add('show'); }
    $('victoryNote').textContent = last
      ? 'Incredible — every stage in the warehouse is complete!'
      : res.firstTime ? 'New crown earned!' : 'Already completed before — no new crown.';
    $('nextStageBtn').hidden = last;
    // restart the crown animations
    const burst = $('crownBurst');
    burst.querySelectorAll('img').forEach((img) => { img.style.animation = 'none'; void img.offsetWidth; img.style.animation = ''; });
    setTimeout(() => {
      this.openOverlay($('victory'));
      ($('nextStageBtn').hidden ? $('replayBtn') : $('nextStageBtn')).focus();
    }, this.reducedMotion.matches ? 0 : 260);
  }

  // ------------------------------------------------------------------ HUD
  updateHud(dead = this.game ? this.game.deadlockedBoxes() : []) {
    const g = this.game, c = this.current;
    if (!g || !c) return;
    $('stageNum').textContent = c.stage;
    $('stageBtn').classList.toggle('done', this.store.isCompleted(c.level.key));
    $('undoBtn').disabled = g.moves === 0;
    $('moveCount').textContent = g.moves;
    $('tierNum').textContent = c.tier.tier;
    $('crateCount').textContent = g.boxes.length;
    const isDead = dead.length > 0 && !this.won;
    $('deadlockToast').hidden = !isDead;
    $('statusPanel').classList.toggle('dead', isDead);
  }

  // ------------------------------------------------------------------ stage timer
  restartTimer() { this.clock = { elapsed: 0, since: performance.now(), running: !document.hidden }; this.renderTimer(); }
  pauseTimer() {
    if (!this.clock.running) return;
    this.clock.elapsed += performance.now() - this.clock.since;
    this.clock.running = false;
    this.renderTimer();
  }
  resumeTimer() {
    if (this.clock.running || this.won || !this.game) return;
    this.clock.since = performance.now();
    this.clock.running = true;
  }
  timerMs() { return this.clock.elapsed + (this.clock.running ? performance.now() - this.clock.since : 0); }
  renderTimer() {
    const s = Math.floor(this.timerMs() / 1000);
    const txt = s >= 3600
      ? `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
      : `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
    const el = document.getElementById('timer');
    if (el && el.textContent !== txt) el.textContent = txt;
  }

  updateSoundBtn() {
    const b = $('soundBtn');
    b.classList.toggle('off', !this.audio.enabled);
    b.setAttribute('aria-label', this.audio.enabled ? 'Sound on (tap to mute)' : 'Sound off (tap to unmute)');
    b.setAttribute('aria-pressed', String(this.audio.enabled));
  }

  /**
   * Answer key of the stage being played. The box is always on screen with the solution
   * already inside (so its height never changes); the button only toggles the text's visibility.
   */
  async loadAnswerKey() {
    const { level, tier } = this.current;
    this.key = { moves: '', pos: 0, wrong: false };
    $('answerKey').classList.remove('revealed', 'wrong');
    $('showKeyBtn').textContent = 'Lihat Kunci Jawaban';
    $('answerText').textContent = '';
    let moves = null;
    try { moves = await this.lib.solution(tier.tier, level.id); } catch { /* shown as unavailable */ }
    if (this.current.level.id !== level.id) return;
    if (!moves) { $('answerText').textContent = 'Kunci jawaban tidak tersedia.'; return; }
    this.key.moves = moves;
    // one span per instruction so the next one can be highlighted
    const frag = document.createDocumentFragment();
    for (const ch of moves) { const sp = document.createElement('span'); sp.textContent = ch; frag.appendChild(sp); }
    $('answerText').appendChild(frag);
    this.renderKeyProgress();
  }

  hideAnswerKey() {
    if (this.key) { this.key.pos = 0; this.key.wrong = false; }
    $('answerKey').classList.remove('revealed');
    $('showKeyBtn').textContent = 'Lihat Kunci Jawaban';
    this.renderKeyProgress();
  }

  /** Revealing the key resets the stage (after confirmation); hiding it needs no confirmation. */
  toggleAnswerKey() {
    if ($('answerKey').classList.contains('revealed')) { this.hideAnswerKey(); return; }
    if (!this.game || this.loading || !this.key?.moves) return;
    this.openOverlay($('confirmKey'));
    $('keyCancel').focus();
  }

  revealAnswerKey() {
    this.closeOverlay($('confirmKey'));
    this.doReset();
    this.key.pos = 0;
    this.key.wrong = false;
    $('answerKey').classList.add('revealed');
    $('showKeyBtn').textContent = 'Sembunyikan Kunci Jawaban';
    this.renderKeyProgress();
  }

  /** Follow the player along the revealed key: called after every valid move / undo / reset. */
  trackKey(kind, dir) {
    const k = this.key;
    if (!k || !k.moves || !$('answerKey').classList.contains('revealed') || k.wrong) return;
    if (kind === 'move') {
      const expected = k.moves[k.pos];
      if (expected && expected.toLowerCase() === DIRS[dir].ch) k.pos++;
      else k.wrong = true; // any deviation: everything turns red until the key is closed and reopened
    } else if (kind === 'undo') {
      k.pos = Math.max(0, k.pos - 1);
    }
    this.renderKeyProgress();
  }

  renderKeyProgress() {
    const k = this.key, box = $('answerKey');
    if (!k || !k.moves) return;
    box.classList.toggle('wrong', k.wrong);
    const spans = $('answerText').children;
    for (let i = 0; i < spans.length; i++) {
      spans[i].className = k.wrong ? '' : i < k.pos ? 'done' : i === k.pos ? 'next' : '';
    }
  }


  updateCrowns(animate) {
    $('crownCount').textContent = this.store.crowns;
    $('crownChip').setAttribute('aria-label', `${this.store.crowns} crowns earned`);
    if (animate) { const el = $('crownChip'); el.classList.remove('bump'); void el.offsetWidth; el.classList.add('bump'); }
  }

  // ------------------------------------------------------------------ overlays
  openOverlay(el) { el.hidden = false; this.overlays.add(el); }
  closeOverlay(el) { el.hidden = true; this.overlays.delete(el); }

  async openStageSelect() {
    const t = this.current?.tier.tier || 1;
    this.sel.tier = t;
    this.sel.page = Math.floor((this.current.stage - this.current.tier.firstStage) / PAGE);
    this.openOverlay($('stageSelect'));
    await this.renderStageSelect();
    $('stageGrid').querySelector('.current')?.scrollIntoView({ block: 'center' });
  }

  async renderStageSelect() {
    const idx = this.lib.index;
    const done = new Set(this.store.data.completed);
    const doneByTier = {};
    for (const k of done) {
      const n = parseInt(k.split('-')[1], 10); // nyk:NYK-0042 -> stage 42
      const t = Number.isFinite(n) ? this.lib.tierOf(n) : null;
      if (t) doneByTier[t.tier] = (doneByTier[t.tier] || 0) + 1;
    }
    $('totalProgress').textContent = `${done.size} / ${idx.total} completed`;
    $('totalBar').style.width = `${(done.size / idx.total) * 100}%`;

    const tabs = $('tierTabs');
    tabs.textContent = '';
    for (const t of idx.tiers) {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'tier-tab'; b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(t.tier === this.sel.tier));
      const crates = t.boxes[0] === t.boxes[1] ? t.boxes[0] : `${t.boxes[0]}–${t.boxes[1]}`;
      b.innerHTML = `Tier ${t.tier}<small>${crates} crates · ${doneByTier[t.tier] || 0}/${t.count}</small>`;
      b.onclick = () => { this.sel.tier = t.tier; this.sel.page = 0; this.renderStageSelect(); };
      tabs.appendChild(b);
    }
    const tier = idx.tiers[this.sel.tier - 1];
    const pages = Math.ceil(tier.count / PAGE);
    const pt = $('pageTabs');
    pt.textContent = '';
    for (let p = 0; p < pages; p++) {
      const b = document.createElement('button');
      const a = tier.firstStage + p * PAGE;
      b.type = 'button'; b.className = 'page-tab';
      b.setAttribute('aria-selected', String(p === this.sel.page));
      b.textContent = `${a}–${Math.min(a + PAGE - 1, tier.firstStage + tier.count - 1)}`;
      b.onclick = () => { this.sel.page = p; this.renderStageSelect(); };
      pt.appendChild(b);
    }
    const keys = await this.lib.keysOfTier(tier.tier);
    const grid = $('stageGrid');
    grid.textContent = '';
    const frag = document.createDocumentFragment();
    const from = this.sel.page * PAGE;
    for (let i = from; i < Math.min(from + PAGE, tier.count); i++) {
      const stage = tier.firstStage + i;
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'stage-cell'; b.textContent = stage;
      const unlocked = this.store.isUnlocked(stage);
      if (done.has(keys[i])) b.classList.add('done');
      if (!unlocked) { b.classList.add('locked'); b.disabled = true; b.setAttribute('aria-label', `Stage ${stage} locked`); }
      if (stage === this.current?.stage) b.classList.add('current');
      b.title = keys[i].replace(':', ' · ');
      b.dataset.stage = stage;
      frag.appendChild(b);
    }
    grid.appendChild(frag);
  }

  // ------------------------------------------------------------------ UI wiring
  bindUi() {
    $('undoBtn').addEventListener('click', () => this.undo());
    $('resetBtn').addEventListener('click', () => this.askReset());
    $('resetCancel').addEventListener('click', () => this.closeOverlay($('confirmReset')));
    $('keyCancel').addEventListener('click', () => this.closeOverlay($('confirmKey')));
    $('keyConfirm').addEventListener('click', () => this.revealAnswerKey());
    $('resetConfirm').addEventListener('click', () => this.doReset());
    $('stageBtn').addEventListener('click', () => this.current && this.openStageSelect());
    $('stageClose').addEventListener('click', () => this.closeOverlay($('stageSelect')));
    $('stageGrid').addEventListener('click', async (e) => {
      const b = e.target.closest('.stage-cell');
      if (!b || b.disabled) return;
      this.closeOverlay($('stageSelect'));
      await this.loadStage(Number(b.dataset.stage));
    });
    $('showKeyBtn').addEventListener('click', () => this.toggleAnswerKey());
    $('soundBtn').addEventListener('click', () => { this.audio.setEnabled(!this.audio.enabled); this.updateSoundBtn(); });
    $('replayBtn').addEventListener('click', async () => {
      this.closeOverlay($('victory'));
      await this.loadStage(this.current.stage);
    });
    $('nextStageBtn').addEventListener('click', async () => {
      this.closeOverlay($('victory'));
      await this.loadStage(this.current.stage + 1, { restore: true });
    });
    $('crownChip').addEventListener('click', () => this.openOverlay($('about')));
    $('aboutClose').addEventListener('click', () => this.closeOverlay($('about')));
    // close dismissible overlays by tapping the backdrop or pressing Escape
    for (const id of ['stageSelect', 'about', 'confirmReset', 'confirmKey']) {
      $(id).addEventListener('click', (e) => { if (e.target === $(id)) this.closeOverlay($(id)); });
    }
    window.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      for (const id of ['confirmKey', 'confirmReset', 'stageSelect', 'about']) if (!$(id).hidden) { this.closeOverlay($(id)); return; }
    });
  }
}

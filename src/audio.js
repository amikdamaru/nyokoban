// NYOKOBAN audio: looping background music + synthesised sound effects (Web Audio, no files).
// Browsers block autoplay, so everything starts on the first tap / key press (unlock()).
const BGM_SRC = 'public/assets/audio/bgm.mp3';
const SETTINGS_KEY = 'nyokoban.settings.v1';
// Mix: music stays in the background, effects sit clearly on top of it.
const BGM_VOLUME = 0.16;
const SFX_VOLUME = 2.2; // master gain for synthesised effects (a compressor keeps peaks clean)

export class AudioManager {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.unlocked = false;
    this.enabled = this.loadEnabled();
    this.bgm = new Audio(BGM_SRC);
    this.bgm.loop = true;
    this.bgm.preload = 'auto';
    this.bgm.volume = BGM_VOLUME;
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.bgm.pause();
      else this.playBgm();
    });
  }

  loadEnabled() {
    try { return JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}').sound !== false; } catch { return true; }
  }

  setEnabled(on) {
    this.enabled = on;
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify({ sound: on })); } catch { /* ignore */ }
    if (on) { this.unlock(); this.playBgm(); } else this.bgm.pause();
  }

  /** Call from a user gesture. Creates the AudioContext and starts the music. */
  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = SFX_VOLUME;
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -14; comp.knee.value = 8; comp.ratio.value = 6;
      comp.attack.value = 0.002; comp.release.value = 0.12;
      this.master.connect(comp);
      comp.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    this.unlocked = true;
    this.playBgm();
  }

  playBgm() {
    if (!this.enabled || !this.unlocked || document.hidden) return;
    this.bgm.play().catch(() => { /* will retry on next gesture */ });
  }

  // ------------------------------------------------------------ synth helpers
  ready() { return this.enabled && this.ctx && this.ctx.state === 'running'; }

  tone({ freq, to = freq, dur = 0.1, type = 'sine', gain = 0.2, delay = 0, attack = 0.005, filter = 0 }) {
    const c = this.ctx, t = c.currentTime + delay;
    const o = c.createOscillator(), g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (to !== freq) o.frequency.exponentialRampToValueAtTime(Math.max(20, to), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    let node = o;
    if (filter) { const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = filter; o.connect(f); node = f; }
    node.connect(g); g.connect(this.master);
    o.start(t); o.stop(t + dur + 0.02);
  }

  noise({ dur = 0.15, gain = 0.15, type = 'bandpass', freq = 800, to = freq, q = 1, delay = 0 }) {
    const c = this.ctx, t = c.currentTime + delay;
    const len = Math.ceil(c.sampleRate * dur);
    const buf = c.createBuffer(1, len, c.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    const src = c.createBufferSource(); src.buffer = buf;
    const f = c.createBiquadFilter(); f.type = type; f.Q.value = q;
    f.frequency.setValueAtTime(freq, t);
    if (to !== freq) f.frequency.exponentialRampToValueAtTime(to, t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f); f.connect(g); g.connect(this.master);
    src.start(t); src.stop(t + dur + 0.02);
  }

  // ------------------------------------------------------------ game events
  /** Bulldozer drives one cell without a crate: short low engine "putt". */
  move() {
    if (!this.ready()) return;
    this.tone({ freq: 110, to: 75, dur: 0.08, type: 'square', gain: 0.09, filter: 900 });
    this.noise({ dur: 0.06, gain: 0.05, type: 'lowpass', freq: 500 });
  }

  /** Crate pushed onto plain floor: wooden scrape + thud. */
  push() {
    if (!this.ready()) return;
    this.noise({ dur: 0.13, gain: 0.12, type: 'bandpass', freq: 520, to: 380, q: 2.5 });
    this.tone({ freq: 120, to: 65, dur: 0.12, type: 'triangle', gain: 0.18 });
  }

  /** Crate lands on a target: thud + bright two-note "clink". */
  pushTarget() {
    if (!this.ready()) return;
    this.noise({ dur: 0.1, gain: 0.1, type: 'bandpass', freq: 520, to: 400, q: 2.5 });
    this.tone({ freq: 120, to: 70, dur: 0.1, type: 'triangle', gain: 0.16 });
    this.tone({ freq: 880, dur: 0.16, type: 'sine', gain: 0.16, delay: 0.05 });
    this.tone({ freq: 1320, dur: 0.24, type: 'sine', gain: 0.14, delay: 0.12 });
  }

  /** Stage completed: rising major arpeggio + sparkle. */
  win() {
    if (!this.ready()) return;
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((f, i) => this.tone({ freq: f, dur: 0.22, type: 'triangle', gain: 0.18, delay: i * 0.11 }));
    this.tone({ freq: 1046.5, dur: 0.6, type: 'triangle', gain: 0.16, delay: 0.46 });
    this.tone({ freq: 1567.98, dur: 0.6, type: 'sine', gain: 0.1, delay: 0.46 });
    [0.5, 0.62, 0.74].forEach((d) => this.noise({ dur: 0.08, gain: 0.04, type: 'highpass', freq: 6000, delay: d }));
  }

  /** A provable deadlock just appeared: low descending "uh-oh". */
  deadlock() {
    if (!this.ready()) return;
    this.tone({ freq: 392, to: 370, dur: 0.18, type: 'sawtooth', gain: 0.08, filter: 1400, delay: 0.08 });
    this.tone({ freq: 294, to: 196, dur: 0.38, type: 'sawtooth', gain: 0.09, filter: 1200, delay: 0.27 });
  }

  /** Reset: downward whoosh. */
  reset() {
    if (!this.ready()) return;
    this.noise({ dur: 0.35, gain: 0.12, type: 'bandpass', freq: 2400, to: 300, q: 0.8 });
    this.tone({ freq: 640, to: 160, dur: 0.32, type: 'triangle', gain: 0.1 });
  }

  /** Undo: quick reverse "blip" upward. */
  undo() {
    if (!this.ready()) return;
    this.tone({ freq: 330, to: 560, dur: 0.09, type: 'sine', gain: 0.13 });
    this.noise({ dur: 0.05, gain: 0.03, type: 'highpass', freq: 2500 });
  }
}

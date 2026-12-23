// Local progress (localStorage only — no backend).
// Versioned key so the format can evolve; corrupt data falls back to a fresh save.
export const STORAGE_KEY = 'nyokoban.save.v2'; // v2: generated tight level set (v1 keys referred to the old Emulated stages)
const VERSION = 1;

export function defaultSave() {
  return { v: VERSION, completed: [], highestUnlocked: 1, lastPlayed: 1, inProgress: null };
}

/** Sanitise anything read from storage into a valid save object. */
export function sanitize(raw, totalStages = Infinity) {
  const s = defaultSave();
  if (!raw || typeof raw !== 'object' || raw.v !== VERSION) return s;
  const clampStage = (n) => (Number.isInteger(n) && n >= 1 ? Math.min(n, totalStages) : 1);
  if (Array.isArray(raw.completed)) {
    s.completed = [...new Set(raw.completed.filter((k) => typeof k === 'string' && k.length < 64))];
  }
  s.highestUnlocked = clampStage(raw.highestUnlocked);
  s.lastPlayed = Math.min(clampStage(raw.lastPlayed), s.highestUnlocked);
  const ip = raw.inProgress;
  if (ip && typeof ip === 'object' && typeof ip.key === 'string' && typeof ip.history === 'string'
      && /^[udlrUDLR]*$/.test(ip.history) && ip.history.length < 200000) {
    s.inProgress = { key: ip.key, history: ip.history };
  }
  return s;
}

export class ProgressStore {
  constructor(storage = globalThis.localStorage, totalStages = Infinity) {
    this.storage = storage;
    this.total = totalStages;
    this.data = this.load();
    try { this.storage?.removeItem?.('nyokoban.save.v1'); } catch { /* old save of the previous level set */ }
  }

  load() {
    try {
      const txt = this.storage?.getItem(STORAGE_KEY);
      return sanitize(txt ? JSON.parse(txt) : null, this.total);
    } catch {
      return defaultSave(); // corrupt JSON / storage disabled: never block the app
    }
  }

  save() {
    try { this.storage?.setItem(STORAGE_KEY, JSON.stringify(this.data)); return true; } catch { return false; }
  }

  /** Crowns = number of unique completed stage ids. */
  get crowns() { return this.data.completed.length; }
  isCompleted(key) { return this.data.completed.includes(key); }
  isUnlocked(stage) { return stage >= 1 && stage <= this.data.highestUnlocked; }

  /**
   * Record a victory. Returns { firstTime, crowns }.
   * A crown is only added the first time a given stage id is completed.
   */
  complete(stage, key) {
    const firstTime = !this.isCompleted(key);
    if (firstTime) this.data.completed.push(key);
    this.data.highestUnlocked = Math.min(this.total, Math.max(this.data.highestUnlocked, stage + 1));
    if (this.data.inProgress?.key === key) this.data.inProgress = null;
    this.save();
    return { firstTime, crowns: this.crowns };
  }

  setLastPlayed(stage) { this.data.lastPlayed = stage; this.save(); }

  saveInProgress(key, history) {
    this.data.inProgress = history ? { key, history } : null;
    this.save();
  }

  inProgressFor(key) { return this.data.inProgress?.key === key ? this.data.inProgress.history : null; }
}

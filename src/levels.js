// Loads the locally bundled Emulated levels (public/levels). No network calls to Hugging Face.
const BASE = 'public/levels/';

export class LevelLibrary {
  constructor() { this.index = null; this.tiers = new Map(); }

  async init() {
    const res = await fetch(BASE + 'index.json');
    if (!res.ok) throw new Error('level index missing');
    this.index = await res.json();
    return this.index;
  }

  get total() { return this.index.total; }

  tierOf(stage) {
    return this.index.tiers.find((t) => stage >= t.firstStage && stage < t.firstStage + t.count);
  }

  async loadTier(tierNo) {
    if (this.tiers.has(tierNo)) return this.tiers.get(tierNo);
    const t = this.index.tiers[tierNo - 1];
    const p = fetch(BASE + t.file).then((r) => { if (!r.ok) throw new Error('tier load failed'); return r.json(); });
    this.tiers.set(tierNo, p);
    try { return await p; } catch (e) { this.tiers.delete(tierNo); throw e; }
  }

  /** Stage number (1-based, global) -> level record + tier meta. */
  async get(stage) {
    const t = this.tierOf(stage);
    if (!t) throw new Error(`stage ${stage} out of range`);
    const data = await this.loadTier(t.tier);
    const level = data.levels[stage - t.firstStage];
    return { stage, tier: t, level };
  }

  /** Stage keys for a tier (for stage-select completion marks). */
  async keysOfTier(tierNo) {
    const data = await this.loadTier(tierNo);
    return data.levels.map((l) => l.key);
  }
}

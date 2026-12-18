// Frame-budget governor shared by smoke, shadows and other adjustable-cost effects. It steps to a cheaper
// tier after one slow window and back up only after several fast ones, and only when the estimated cost
// of the better tier (scaled from what was measured) would still fit.
export class TierGovernor {
  constructor(tiers, { budgetMs = 6, window = 30, upAfter = 3, start, cost = () => 1 } = {}) {
    if (!Array.isArray(tiers) || tiers.length < 2) throw Error('Need at least two tiers.');
    if (!(budgetMs > 0) || !Number.isInteger(window) || window < 5 || !Number.isInteger(upAfter) || upAfter < 1) throw Error('Invalid governor settings.');
    this.tiers = tiers; this.budget = budgetMs; this.window = window; this.upAfter = upAfter; this.cost = cost;
    this.tier = tiers.findIndex(t => t.name === start);
    if (this.tier < 0) throw Error('Unknown tier.');
    this.samples = []; this.good = 0;
  }
  get current() { return this.tiers[this.tier]; }
  set(name) {
    const i = this.tiers.findIndex(t => t.name === name);
    if (i < 0) throw Error('Unknown tier.');
    this.tier = i; this.samples = []; this.good = 0;
  }
  // Returns the new tier when it changes, otherwise null.
  record(ms) {
    if (!Number.isFinite(ms) || ms < 0) throw Error('Invalid frame time.');
    this.samples.push(ms);
    if (this.samples.length < this.window) return null;
    const sorted = [...this.samples].sort((a, b) => a - b), p95 = sorted[Math.floor(sorted.length * .95)];
    this.samples = [];
    if (p95 > this.budget && this.tier < this.tiers.length - 1) { this.tier++; this.good = 0; return this.current; }
    const up = this.tiers[this.tier - 1], cur = this.current;
    const ratio = up && this.cost(cur) > 0 ? this.cost(up) / this.cost(cur) : 1;
    if (up && p95 * ratio < this.budget * .8) {
      if (++this.good >= this.upAfter) { this.tier--; this.good = 0; return this.current; }
    } else this.good = 0;
    return null;
  }
}

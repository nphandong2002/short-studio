// Per-video progress made of weighted steps. Steps with real % (STT, download, render) report it;
// steps with no measurable progress (Gemini) creep along an estimate so the bar never freezes or lies about 100%.
class Tracker {
  constructor(v, emit, steps) {
    this.v = v;
    this.emit = emit;
    this.timers = new Map();
    v.steps = steps.map(([id, label, weight]) => ({ id, label, weight, pct: 0, state: 'pending', note: '' }));
    v.progress = 0;
    this.compute();
  }
  get(id) { return this.v.steps.find((s) => s.id === id); }
  begin(id, note = '') {
    const s = this.get(id);
    if (!s) return;
    if (s.state !== 'active') { s.state = 'active'; s.startedAt = Date.now(); }
    if (note !== undefined) s.note = note;
    this.v.stage = s.label + (note ? ` · ${note}` : '');
    this.compute(); this.emit();
  }
  set(id, pct, note) {
    const s = this.get(id);
    if (!s || s.state === 'done' || s.state === 'skip') return;
    if (s.state !== 'active') { s.state = 'active'; s.startedAt = Date.now(); }
    s.pct = Math.max(s.pct, Math.min(100, pct || 0)); // never go backwards
    if (note !== undefined) s.note = note;
    this.v.stage = s.label + (s.note ? ` · ${s.note}` : '');
    this.compute(); this.emit();
  }
  // No real progress available: approach 95% with time constant ~= expected seconds.
  estimate(id, expectedSec, note = '') {
    this.begin(id, note);
    const s = this.get(id);
    s.estimated = true;
    clearInterval(this.timers.get(id));
    this.timers.set(id, setInterval(() => {
      const el = (Date.now() - s.startedAt) / 1000;
      s.pct = Math.min(95, 95 * (1 - Math.exp(-el / Math.max(1, expectedSec))));
      this.compute(); this.emit();
    }, 500));
  }
  done(id, note) {
    const s = this.get(id);
    if (!s) return;
    clearInterval(this.timers.get(id));
    if (!s.startedAt) s.startedAt = Date.now();
    s.state = 'done'; s.pct = 100; s.endedAt = Date.now(); s.estimated = false;
    if (note !== undefined) s.note = note;
    this.compute(); this.emit();
  }
  skip(id, note = '') {
    const s = this.get(id);
    if (!s) return;
    clearInterval(this.timers.get(id));
    s.state = 'skip'; s.note = note;
    this.compute(); this.emit();
  }
  stop() { for (const t of this.timers.values()) clearInterval(t); this.timers.clear(); }
  finish() {
    this.stop();
    for (const s of this.v.steps) if (s.state !== 'skip') { s.state = 'done'; s.pct = 100; }
    this.v.progress = 100;
  }
  compute() {
    const live = this.v.steps.filter((s) => s.state !== 'skip');
    const total = live.reduce((a, s) => a + s.weight, 0) || 1;
    this.v.progress = Math.min(100, live.reduce((a, s) => a + s.weight * (s.pct / 100), 0) / total * 100);
  }
}

module.exports = { Tracker };

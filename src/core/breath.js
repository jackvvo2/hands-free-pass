/* Hands-Free Pass — breath. Apache-2.0. Works in Node (CommonJS) and the browser. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else { root.HFP = root.HFP || {}; root.HFP.breath = factory(); }
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // Detects ONE deliberate slow breath from the SmartSpectra chest breathing
  // waveform (breathing.upperTrace, arbitrary units). A slow breath = the trace
  // rises to a turning point and falls back (or the reverse) over a long,
  // sustained span, clearly larger than ordinary breathing.
  //
  //   ...turn A -> opposite turn B -> opposite turn C (back near A's level)
  //   slow if (tC - tA) is within [minCycleMs, maxCycleMs] AND both legs
  //   swing by >= minSwing * rolling amplitude.
  //
  // The first warmupMs of each session are ignored while the trace settles.
  // The per-sample `stable` flag on the breathing trace is NOT used: in a real
  // SDK 3.5.0 run (useFile, 60 s clip) it was false on every trace sample.
  // Capture-quality hints come from the SDK validationStatus events in the UI.
  const DEFAULTS = {
    smoothMs: 700,          // moving-average window
    reversalFrac: 0.28,     // reversal must retrace this fraction of rolling amplitude
    minReversalAbs: 1e-6,
    minCycleMs: 6000,       // ~10 breaths/min or slower
    maxCycleMs: 16000,      // ~3.75 breaths/min or faster
    minLegMs: 2200,         // each half (in / out) must itself be slow
    minSwing: 0.55,         // each leg >= 55% of rolling peak-to-peak amplitude
    ampWindowMs: 30000,
    warmupMs: 8000,
    refractoryMs: 4000,
  };

  function median(arr) {
    if (!arr.length) return 0;
    const s = arr.slice().sort((a, b) => a - b);
    const m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }

  class SlowBreathDetector {
    constructor(opts) { this.opts = Object.assign({}, DEFAULTS, opts || {}); this.reset(); }
    reset(t0) {
      this.raw = [];
      this.smooth = [];
      this.turns = [];       // { t, v, kind: 'peak'|'trough' }
      this.dir = 0;          // +1 rising, -1 falling, 0 unknown
      this.ext = null;       // running extreme { t, v }
      this.startT = t0 == null ? null : t0;
      this.lastFireT = -Infinity;
            this.progress = 0;     // 0..1 visual meter
      this.phase = 'idle';
    }
    amplitude() {
      const vals = this.smooth.map((p) => p.v);
      if (vals.length < 4) return 0;
      const s = vals.slice().sort((a, b) => a - b);
      const lo = s[Math.floor(s.length * 0.05)];
      const hi = s[Math.min(s.length - 1, Math.floor(s.length * 0.95))];
      return hi - lo;
    }
    // Push one waveform sample. Returns an event object when a slow breath completes, else null.
    push(t, v, stable) {
      const o = this.opts;
      if (!Number.isFinite(t) || !Number.isFinite(v)) return null;
      if (this.startT == null) this.startT = t;
      this.raw.push({ t, v });
      while (this.raw.length && this.raw[0].t < t - Math.max(o.ampWindowMs, o.maxCycleMs * 2)) this.raw.shift();
      const win = this.raw.filter((p) => p.t > t - o.smoothMs);
      const sv = win.reduce((a, p) => a + p.v, 0) / win.length;
      this.smooth.push({ t, v: sv });
      while (this.smooth.length && this.smooth[0].t < t - o.ampWindowMs) this.smooth.shift();

      const amp = this.amplitude();
      const rev = Math.max(o.minReversalAbs, o.reversalFrac * amp);
      let turn = null;
      if (!this.ext) { this.ext = { t, v: sv }; return null; }
      if (this.dir >= 0 && sv > this.ext.v) { this.ext = { t, v: sv }; if (this.dir === 0) this.dir = 1; }
      else if (this.dir <= 0 && sv < this.ext.v) { this.ext = { t, v: sv }; if (this.dir === 0) this.dir = -1; }

      if (this.dir >= 0 && this.ext.v - sv >= rev) {          // was rising, now fell back -> peak
        turn = { t: this.ext.t, v: this.ext.v, kind: 'peak' };
        this.dir = -1; this.ext = { t, v: sv };
      } else if (this.dir <= 0 && sv - this.ext.v >= rev) {   // was falling, now rose -> trough
        turn = { t: this.ext.t, v: this.ext.v, kind: 'trough' };
        this.dir = 1; this.ext = { t, v: sv };
      } else if (this.dir === 0) {
        if (sv > this.smooth[0].v + rev) this.dir = 1;
        else if (sv < this.smooth[0].v - rev) this.dir = -1;
      }
      this._updateProgress(t, amp);
      if (!turn) return null;
      const last = this.turns[this.turns.length - 1];
      if (last && last.kind === turn.kind) { if ((turn.kind === 'peak') === (turn.v > last.v)) this.turns[this.turns.length - 1] = turn; }
      else this.turns.push(turn);
      if (this.turns.length > 6) this.turns.shift();
      return this._check(t, amp);
    }
    _updateProgress(t, amp) {
      // Meter: how far into a candidate slow breath we are (based on the last turn).
      const last = this.turns[this.turns.length - 1];
      if (!last || !amp) { this.progress = 0; return; }
      const swing = Math.abs(this.ext.v - last.v) / amp;
      const elapsed = t - last.t;
      this.progress = Math.max(0, Math.min(1, Math.min(swing / this.opts.minSwing, elapsed / this.opts.minLegMs)));
    }
    _check(t, amp) {
      const o = this.opts;
      const n = this.turns.length;
      if (n < 3 || !amp) return null;
      const [A, B, C] = this.turns.slice(n - 3);
      const cycle = C.t - A.t;
      const leg1 = B.t - A.t, leg2 = C.t - B.t;
      const swing1 = Math.abs(B.v - A.v) / amp, swing2 = Math.abs(C.v - B.v) / amp;
      const warmedUp = A.t - this.startT >= o.warmupMs;
      const slow = cycle >= o.minCycleMs && cycle <= o.maxCycleMs && leg1 >= o.minLegMs && leg2 >= o.minLegMs
        && swing1 >= o.minSwing && swing2 >= o.minSwing;
      if (!slow || !warmedUp) return null;
      if (C.t - this.lastFireT < o.refractoryMs) return null;
      this.lastFireT = t;
      this.progress = 1;
      return { type: 'slow-breath', at: t, cycleMs: cycle, legMs: [leg1, leg2], swing: [swing1, swing2], shape: A.kind === 'trough' ? 'rise-fall' : 'fall-rise' };
    }
    snapshot() { return { progress: this.progress, turns: this.turns.length, amplitude: this.amplitude() }; }
  }
  return { SlowBreathDetector, DEFAULTS, median };

}));

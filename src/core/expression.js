/* Hands-Free Pass — expression. Apache-2.0. Works in Node (CommonJS) and the browser. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else { root.HFP = root.HFP || {}; root.HFP.expression = factory(); }
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // Deliberate facial-expression confirm. SmartSpectra reports a confidence
  // distribution over expression types (ANGRY, CONTEMPT, DISGUST, FEAR, HAPPY,
  // NEUTRAL, SAD, SURPRISE; confidence 0..100). We use a held smile (HAPPY) as
  // the confirm gesture because it is easy to do on purpose and easy to release.
  //
  // Fires once when the target expression stays >= threshold for holdMs, but only
  // if the face was NOT showing it just before (armed by a neutral/released
  // period). It re-arms only after the expression is released for releaseMs.
  const DEFAULTS = {
    target: 'HAPPY',
    threshold: 60,
    holdMs: 900,
    armMs: 500,
    releaseMs: 400,
    releaseBelow: 35,
    refractoryMs: 2500,
  };
  function scoreOf(scores, type) {
    if (!scores) return 0;
    for (const s of scores) {
      const t = typeof s.type === 'number' ? NUM_TO_NAME[s.type] : String(s.type || '').toUpperCase();
      if (t === type) return Number(s.confidence) || 0;
    }
    return 0;
  }
  const NUM_TO_NAME = { 0: 'UNSPECIFIED', 1: 'ANGRY', 2: 'CONTEMPT', 3: 'DISGUST', 4: 'FEAR', 5: 'HAPPY', 6: 'NEUTRAL', 7: 'SAD', 8: 'SURPRISE' };

  class ExpressionConfirmDetector {
    constructor(opts) { this.opts = Object.assign({}, DEFAULTS, opts || {}); this.reset(); }
    reset() {
      this.armed = false; this.lowSince = null; this.highSince = null; this.releaseSince = null;
      this.latched = false; this.lastFireT = -Infinity; this.level = 0; this.holdProgress = 0;
    }
    push(t, scores) {
      const o = this.opts;
      const s = scoreOf(scores, o.target);
      this.level = s;
      if (!this.armed) {
        if (s < o.releaseBelow) { if (this.lowSince == null) this.lowSince = t; if (t - this.lowSince >= o.armMs) this.armed = true; }
        else this.lowSince = null;
      }
      if (this.latched) {
        if (s < o.releaseBelow) { if (this.releaseSince == null) this.releaseSince = t; if (t - this.releaseSince >= o.releaseMs) { this.latched = false; this.armed = true; this.highSince = null; this.releaseSince = null; } }
        else this.releaseSince = null;
        this.holdProgress = 0;
        return null;
      }
      if (s >= o.threshold) {
        if (this.highSince == null) this.highSince = t;
        const held = t - this.highSince;
        this.holdProgress = this.armed ? Math.min(1, held / o.holdMs) : 0;
        if (this.armed && held >= o.holdMs && t - this.lastFireT >= o.refractoryMs) {
          this.lastFireT = t; this.latched = true; this.armed = false; this.lowSince = null;
          return { type: 'expression-confirm', at: t, expression: o.target, confidence: s, heldMs: held };
        }
      } else {
        this.highSince = null; this.holdProgress = 0;
      }
      return null;
    }
    snapshot() { return { level: this.level, holdProgress: this.holdProgress, armed: this.armed, latched: this.latched }; }
  }
  return { ExpressionConfirmDetector, DEFAULTS, scoreOf };

}));

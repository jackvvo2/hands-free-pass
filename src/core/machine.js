/* Hands-Free Pass — machine. Apache-2.0. Works in Node (CommonJS) and the browser. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else { root.HFP = root.HFP || {}; root.HFP.machine = factory(); }
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // Signal -> action state machine.
  //   sustained slow breath      -> NEXT ticket
  //   deliberate held expression -> CONFIRM / BUMP ticket
  // Hands-free actions are ignored while the camera is off, while the SDK reports
  // talking (speech moves the chest), and during a short global lockout after any
  // action so one gesture never triggers twice.
  const DEFAULTS = { lockoutMs: 1500, talkingHoldMs: 1200 };

  class SignalMachine {
    constructor(queue, deps, opts) {
      this.queue = queue;
      this.breath = deps.breath;
      this.expression = deps.expression;
      this.opts = Object.assign({}, DEFAULTS, opts || {});
      this.cameraOn = false;
      this.lastGestureT = -Infinity;
      this.talkingUntil = -Infinity;
      this.events = [];
      this.listeners = [];
    }
    onEvent(fn) { this.listeners.push(fn); }
    _emit(e) { this.events.push(e); if (this.events.length > 200) this.events.shift(); for (const fn of this.listeners) fn(e); return e; }
    setCameraOn(on) {
      this.cameraOn = !!on;
      if (!on) { this.breath.reset(); this.expression.reset(); }
    }
    _blocked(t, opts) {
      if (!this.cameraOn) return 'camera-off';
      if (!(opts && opts.ignoreTalking) && t < this.talkingUntil) return 'talking';
      if (t - this.lastGestureT < this.opts.lockoutMs) return 'lockout';
      return null;
    }
    // Keyboard / touch actions always work (fallback), camera or not.
    manual(action, t, source) {
      const now = t == null ? Date.now() : t;
      let result = null;
      if (action === 'next') result = this.queue.next(source || 'keyboard');
      else if (action === 'bump') result = this.queue.bump(source || 'keyboard');
      else if (action === 'recall') result = this.queue.recall(source || 'keyboard');
      else return null;
      return this._emit({ type: 'action', action, source: source || 'keyboard', at: now, ok: !!result });
    }
    pushTalking(t, detected) { if (detected) this.talkingUntil = t + this.opts.talkingHoldMs; }
    pushBreath(t, v, stable) {
      const ev = this.breath.push(t, v, stable);
      if (!ev) return null;
      const why = this._blocked(t);
      if (why) return this._emit({ type: 'ignored', gesture: 'slow-breath', reason: why, at: t });
      this.queue.next('slow-breath');
      this.lastGestureT = t;
      return this._emit({ type: 'action', action: 'next', source: 'slow-breath', at: t, detail: ev, ok: true });
    }
    pushExpression(t, scores) {
      const ev = this.expression.push(t, scores);
      if (!ev) return null;
      // Talking only gates the breathing gesture (speech moves the chest); a held
      // smile is a face gesture and stays available while the cook talks.
      const why = this._blocked(t, { ignoreTalking: true });
      if (why) return this._emit({ type: 'ignored', gesture: 'expression-confirm', reason: why, at: t });
      const bumped = this.queue.bump('expression');
      this.lastGestureT = t;
      return this._emit({ type: 'action', action: 'bump', source: 'expression', at: t, detail: ev, ok: !!bumped });
    }
    meters() { return { breath: this.breath.snapshot(), expression: this.expression.snapshot() }; }
  }
  return { SignalMachine, DEFAULTS };

}));

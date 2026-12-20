/* Hands-Free Pass — consent. Apache-2.0. Works in Node (CommonJS) and the browser. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else { root.HFP = root.HFP || {}; root.HFP.consent = factory(); }
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // Explicit camera consent gate. In-memory only: nothing is persisted, so every
  // launch starts at the gate. The camera can only be requested after "allow".
  class ConsentGate {
    constructor() { this.state = 'pending'; this.decidedAt = null; this.history = []; }
    _set(state, now) { this.state = state; this.decidedAt = now == null ? Date.now() : now; this.history.push({ state, at: this.decidedAt }); return this.state; }
    allow(now) { return this._set('granted', now); }
    decline(now) { return this._set('declined', now); }
    revoke(now) { return this._set('revoked', now); }
    isGranted() { return this.state === 'granted'; }
    // Guard used by every camera start path.
    assertCanStartCamera() {
      if (!this.isGranted()) { const e = new Error('Camera consent not granted (' + this.state + ')'); e.code = 'CONSENT_REQUIRED'; throw e; }
      return true;
    }
  }

  // Camera indicator state: ON only while a live camera stream is actually running.
  class CameraIndicator {
    constructor() { this.on = false; this.source = null; }
    setLive(on, source) { this.on = !!on; this.source = this.on ? (source || 'camera') : null; return this.label(); }
    label() { return this.on ? 'CAMERA ON' : 'CAMERA OFF'; }
  }
  return { ConsentGate, CameraIndicator };

}));

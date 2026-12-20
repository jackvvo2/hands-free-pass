/* Hands-Free Pass — normalize. Apache-2.0. Works in Node (CommonJS) and the browser. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else { root.HFP = root.HFP || {}; root.HFP.normalize = factory(); }
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // Converts a decoded SmartSpectra Metrics protobuf (from
  // @smartspectra/node-sdk/messages decodeMetrics) into flat, plain samples.
  // Field names follow the SDK's generated protobufjs classes (camelCase):
  //   breathing.upperTrace[] / breathing.lowerTrace[] : { value, stable, timestamp(us) }
  //   breathing.rate[]                               : { value, confidence, stable, timestamp }
  //   face.expression[]                              : { timestamp, scores[{ type, confidence }] }
  //   face.talking[]                                 : { detected, timestamp }
  // Each metrics event carries the samples accumulated so far, so callers
  // de-duplicate by timestamp (see SampleDeduper).
  function toNum(x) {
    if (x == null) return 0;
    if (typeof x === 'number') return x;
    if (typeof x === 'bigint') return Number(x);
    if (typeof x === 'string') return Number(x);
    if (typeof x.toNumber === 'function') return x.toNumber();
    if (typeof x.low === 'number') return x.high * 4294967296 + (x.low >>> 0);
    return Number(x);
  }
  const usToMs = (ts) => toNum(ts) / 1000;

  function normalizeMetrics(m) {
    const out = { breath: [], breathLower: [], rate: [], expression: [], talking: [] };
    if (!m || typeof m !== 'object') return out;
    const b = m.breathing || {};
    for (const s of b.upperTrace || []) out.breath.push({ t: usToMs(s.timestamp), v: Number(s.value), stable: s.stable !== false });
    for (const s of b.lowerTrace || []) out.breathLower.push({ t: usToMs(s.timestamp), v: Number(s.value), stable: s.stable !== false });
    for (const s of b.rate || []) out.rate.push({ t: usToMs(s.timestamp), v: Number(s.value), confidence: Number(s.confidence) || 0, stable: s.stable !== false });
    const f = m.face || {};
    for (const e of f.expression || []) out.expression.push({ t: usToMs(e.timestamp), scores: (e.scores || []).map((s) => ({ type: s.type, confidence: Number(s.confidence) || 0 })) });
    for (const s of f.talking || []) out.talking.push({ t: usToMs(s.timestamp), detected: !!s.detected });
    return out;
  }

  class SampleDeduper {
    constructor() { this.last = {}; }
    reset() { this.last = {}; }
    fresh(kind, samples) {
      const prev = this.last[kind];
      const out = prev == null ? samples.slice() : samples.filter((s) => s.t > prev);
      if (out.length) this.last[kind] = out[out.length - 1].t;
      return out;
    }
  }
  return { normalizeMetrics, SampleDeduper, toNum };

}));

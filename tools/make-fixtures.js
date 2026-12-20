#!/usr/bin/env node
// Generates SYNTHETIC SmartSpectra-shaped traces for tests and threshold tuning.
// These are simulated waveforms (not real SDK output) in the decoded Metrics shape.
// Apache-2.0.
'use strict';
const fs = require('fs');
const path = require('path');

// Deterministic pseudo-noise.
function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296 - 0.5; }; }

// Build a breathing waveform: list of segments { durS, periodS, amp }.
function breathWave(segments, hz, seed) {
  const noise = rng(seed || 7);
  const out = [];
  let t = 0, phase = 0;
  for (const seg of segments) {
    const end = t + seg.durS;
    while (t < end - 1e-9) {
      const v = seg.amp * Math.sin(phase) + 0.03 * noise() + 0.05 * Math.sin(t * 0.37);
      out.push({ t: Math.round(t * 1000), v: Number(v.toFixed(4)), stable: true });
      const dt = 1 / hz;
      phase += (2 * Math.PI * dt) / seg.periodS;
      t += dt;
    }
  }
  return out;
}

function exprSeries(segments, hz) {
  // segments: { durS, happy }
  const out = [];
  let t = 0;
  for (const seg of segments) {
    const end = t + seg.durS;
    while (t < end - 1e-9) {
      const happy = seg.happy;
      out.push({ t: Math.round(t * 1000), scores: [
        { type: 'NEUTRAL', confidence: Math.max(0, 95 - happy) },
        { type: 'HAPPY', confidence: happy },
        { type: 'SURPRISE', confidence: 3 },
      ] });
      t += 1 / hz;
    }
  }
  return out;
}

function toMetrics(breath, expr, talking) {
  // Emit cumulative packets once per second, like the SDK does.
  const packets = [];
  const endT = Math.max(breath.length ? breath[breath.length - 1].t : 0, expr.length ? expr[expr.length - 1].t : 0);
  for (let cut = 1000; cut <= endT + 1000; cut += 1000) {
    packets.push({
      breathing: { upperTrace: breath.filter((s) => s.t < cut).map((s) => ({ value: s.v, stable: s.stable, timestamp: String(s.t * 1000) })) },
      face: {
        expression: expr.filter((s) => s.t < cut).map((s) => ({ timestamp: String(s.t * 1000), scores: s.scores })),
        talking: (talking || []).filter((s) => s.t < cut).map((s) => ({ detected: s.detected, timestamp: String(s.t * 1000) })),
      },
    });
  }
  return packets;
}

const fixtures = {
  // 12 s normal (~15/min), one deliberate slow breath (~7.5 s cycle), normal, held smile, normal.
  'replay-slow-breath-smile.json': () => {
    const breath = breathWave([
      { durS: 14, periodS: 4.0, amp: 1.0 },
      { durS: 8.0, periodS: 8.0, amp: 1.25 },
      { durS: 12, periodS: 4.0, amp: 1.0 },
      { durS: 8, periodS: 4.2, amp: 1.0 },
    ], 15, 11);
    const expr = exprSeries([
      { durS: 28, happy: 5 },
      { durS: 2.0, happy: 92 },
      { durS: 12, happy: 6 },
    ], 10);
    return { source: 'SYNTHETIC — simulated SmartSpectra-shaped trace, not real SDK output', metrics: toMetrics(breath, expr) };
  },
  // Ordinary breathing only: must never advance.
  'replay-normal-breathing.json': () => {
    const breath = breathWave([{ durS: 60, periodS: 4.0, amp: 1.0 }], 15, 3);
    const expr = exprSeries([{ durS: 60, happy: 8 }], 10);
    return { source: 'SYNTHETIC — simulated SmartSpectra-shaped trace, not real SDK output', metrics: toMetrics(breath, expr) };
  },
  // Two slow breaths close together: debounce/refractory must collapse to one advance per breath, no double fire.
  'replay-two-slow-breaths.json': () => {
    const breath = breathWave([
      { durS: 12, periodS: 4.0, amp: 1.0 },
      { durS: 7.0, periodS: 7.0, amp: 1.3 },
      { durS: 6, periodS: 4.0, amp: 1.0 },
      { durS: 9.0, periodS: 9.0, amp: 1.3 },
      { durS: 8, periodS: 4.0, amp: 1.0 },
    ], 15, 5);
    return { source: 'SYNTHETIC — simulated SmartSpectra-shaped trace, not real SDK output', metrics: toMetrics(breath, []) };
  },
};

const dir = path.join(__dirname, '..', 'fixtures');
fs.mkdirSync(dir, { recursive: true });
for (const [name, fn] of Object.entries(fixtures)) {
  fs.writeFileSync(path.join(dir, name), JSON.stringify(fn()) + '\n');
  console.log('wrote fixtures/' + name);
}

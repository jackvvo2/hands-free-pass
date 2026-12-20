#!/usr/bin/env node
// Hands-Free Pass — offline replay harness. Apache-2.0.
//
// Replays a recorded SmartSpectra signal trace (JSON) through the exact same
// normalize -> state machine path the live app uses, without a camera, SDK
// runtime or API key. Used by unit tests and for tuning thresholds.
//
//   node tools/replay.js fixtures/replay-slow-breath-smile.json [--json]
//
// Trace format:
//   { "source": "...", "metrics": [ <decoded Metrics objects, in arrival order> ] }
// or a flat form:
//   { "samples": [ { "kind": "breath"|"expression"|"talking", "t": ms, ... } ] }
'use strict';

const fs = require('fs');
const path = require('path');
const { TicketQueue } = require('../src/core/tickets');
const { SlowBreathDetector } = require('../src/core/breath');
const { ExpressionConfirmDetector } = require('../src/core/expression');
const { SignalMachine } = require('../src/core/machine');
const { normalizeMetrics, SampleDeduper } = require('../src/smartspectra/normalize');

function traceToSamples(trace) {
  const out = [];
  if (Array.isArray(trace.samples)) {
    for (const s of trace.samples) out.push(s);
  } else if (Array.isArray(trace.metrics)) {
    const dd = new SampleDeduper();
    for (const m of trace.metrics) {
      const n = normalizeMetrics(m);
      for (const kind of ['breath', 'expression', 'talking']) {
        for (const s of dd.fresh(kind, n[kind])) out.push({ kind, ...s });
      }
    }
  }
  return out.sort((a, b) => a.t - b.t);
}

function replay(trace, opts) {
  const o = opts || {};
  const queue = new TicketQueue(undefined, () => 0);
  const machine = new SignalMachine(queue, { breath: new SlowBreathDetector(o.breath), expression: new ExpressionConfirmDetector(o.expression) });
  machine.setCameraOn(o.cameraOn !== false);
  const samples = traceToSamples(trace);
  const log = [];
  machine.onEvent((e) => log.push(e));
  for (const s of samples) {
    if (s.kind === 'breath') machine.pushBreath(s.t, s.v, s.stable);
    else if (s.kind === 'expression') machine.pushExpression(s.t, s.scores);
    else if (s.kind === 'talking') machine.pushTalking(s.t, s.detected);
  }
  const actions = log.filter((e) => e.type === 'action');
  return { samples: samples.length, log, actions, queue, machine };
}

if (require.main === module) {
  const file = process.argv[2];
  if (!file) { console.error('usage: node tools/replay.js <trace.json> [--json]'); process.exit(2); }
  const trace = JSON.parse(fs.readFileSync(path.resolve(file), 'utf8'));
  const r = replay(trace);
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify({ samples: r.samples, log: r.log, selected: r.queue.current() && r.queue.current().id, counts: r.queue.counts() }, null, 2));
  } else {
    console.log(`Replayed ${r.samples} samples from ${path.basename(file)}`);
    for (const e of r.log) {
      const t = (e.at / 1000).toFixed(2).padStart(7) + 's';
      if (e.type === 'action') console.log(`${t}  ${e.action.toUpperCase().padEnd(6)} via ${e.source}${e.detail && e.detail.cycleMs ? '  (breath cycle ' + (e.detail.cycleMs / 1000).toFixed(1) + 's)' : ''}`);
      else console.log(`${t}  ignored ${e.gesture} (${e.reason})`);
    }
    console.log(`Selected: ${r.queue.current() ? r.queue.current().id : '-'}  counts: ${JSON.stringify(r.queue.counts())}`);
  }
}

module.exports = { replay, traceToSamples };

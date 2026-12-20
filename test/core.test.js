'use strict';
// Core unit tests: tickets, consent gate, camera indicator, keyboard fallback,
// slow-breath advance, expression confirm, debounce, replay harness.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs');

const { TicketQueue } = require('../src/core/tickets');
const { ConsentGate, CameraIndicator } = require('../src/core/consent');
const { actionForKey } = require('../src/core/keyboard');
const { SlowBreathDetector } = require('../src/core/breath');
const { ExpressionConfirmDetector } = require('../src/core/expression');
const { SignalMachine } = require('../src/core/machine');
const { normalizeMetrics, SampleDeduper } = require('../src/smartspectra/normalize');
const { replay } = require('../tools/replay');

const fixture = (n) => JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'fixtures', n), 'utf8'));
const mk = () => {
  const q = new TicketQueue(undefined, () => 0);
  const m = new SignalMachine(q, { breath: new SlowBreathDetector(), expression: new ExpressionConfirmDetector() });
  return { q, m };
};
const HAPPY = (c) => [{ type: 'NEUTRAL', confidence: 95 - c }, { type: 'HAPPY', confidence: c }];

test('ticket queue: next wraps over open tickets, bump marks done, recall restores', () => {
  const q = new TicketQueue(undefined, () => 0);
  assert.equal(q.current().id, 'A-101');
  q.next('t'); assert.equal(q.current().id, 'A-102');
  const b = q.bump('t'); assert.equal(b.id, 'A-102'); assert.equal(b.state, 'bumped');
  assert.equal(q.current().id, 'A-103');
  assert.deepEqual(q.counts(), { open: 6, bumped: 1, total: 7 });
  const r = q.recall('t'); assert.equal(r.id, 'A-102'); assert.equal(q.current().id, 'A-102');
  assert.equal(q.recall('t'), null);
  for (let i = 0; i < 7; i++) q.next('t');
  assert.ok(q.current());
});

test('consent gate: camera blocked until explicit allow; decline/revoke block again', () => {
  const g = new ConsentGate();
  assert.equal(g.state, 'pending');
  assert.throws(() => g.assertCanStartCamera(), { code: 'CONSENT_REQUIRED' });
  g.decline();
  assert.throws(() => g.assertCanStartCamera(), { code: 'CONSENT_REQUIRED' });
  g.allow();
  assert.equal(g.assertCanStartCamera(), true);
  g.revoke();
  assert.throws(() => g.assertCanStartCamera(), { code: 'CONSENT_REQUIRED' });
});

test('camera indicator labels CAMERA ON / CAMERA OFF', () => {
  const c = new CameraIndicator();
  assert.equal(c.label(), 'CAMERA OFF');
  assert.equal(c.setLive(true), 'CAMERA ON');
  assert.equal(c.setLive(false), 'CAMERA OFF');
});

test('keyboard fallback mapping: Space=next, Enter=bump, R=recall, Esc=stop camera', () => {
  assert.equal(actionForKey({ key: ' ' }), 'next');
  assert.equal(actionForKey({ key: 'ArrowRight' }), 'next');
  assert.equal(actionForKey({ key: 'Enter' }), 'bump');
  assert.equal(actionForKey({ key: 'r' }), 'recall');
  assert.equal(actionForKey({ key: 'R' }), 'recall');
  assert.equal(actionForKey({ key: 'Escape' }), 'stop-camera');
  assert.equal(actionForKey({ key: 'r', ctrlKey: true }), null);
  assert.equal(actionForKey({ key: 'x' }), null);
});

test('keyboard works with camera off (fallback is always available)', () => {
  const { q, m } = mk();
  m.setCameraOn(false);
  m.manual('next', 1000);
  assert.equal(q.current().id, 'A-102');
  m.manual('bump', 2000);
  assert.equal(q.tickets[1].state, 'bumped');
  m.manual('recall', 3000);
  assert.equal(q.tickets[1].state, 'open');
});

test('replay: synthetic slow breath advances, held smile bumps', () => {
  const r = replay(fixture('replay-slow-breath-smile.json'));
  const acts = r.actions.map((a) => a.action + ':' + a.source);
  assert.deepEqual(acts, ['next:slow-breath', 'bump:expression']);
  assert.equal(r.queue.tickets[1].state, 'bumped');
  assert.equal(r.queue.current().id, 'A-103');
});

test('replay: ordinary breathing never advances a ticket', () => {
  const r = replay(fixture('replay-normal-breathing.json'));
  assert.equal(r.actions.length, 0);
  assert.equal(r.queue.current().id, 'A-101');
});

test('replay: two separate slow breaths give exactly two advances (no double fire)', () => {
  const r = replay(fixture('replay-two-slow-breaths.json'));
  assert.deepEqual(r.actions.map((a) => a.source), ['slow-breath', 'slow-breath']);
  assert.equal(r.queue.current().id, 'A-103');
});

test('hands-free gestures are ignored while the camera is off', () => {
  const r = replay(fixture('replay-slow-breath-smile.json'), { cameraOn: false });
  assert.equal(r.actions.length, 0);
});

test('slow-breath detector ignores the warm-up period', () => {
  const d = new SlowBreathDetector({ warmupMs: 60000 });
  const f = fixture('replay-two-slow-breaths.json');
  const r = replay(f, { breath: { warmupMs: 60000 } });
  assert.equal(r.actions.length, 0);
  assert.ok(d);
});

test('expression confirm: needs neutral first, a hold, and release before re-arming', () => {
  const d = new ExpressionConfirmDetector();
  const fires = [];
  // Smile already present from the start: must not fire (never armed).
  for (let t = 0; t <= 3000; t += 100) { const e = d.push(t, HAPPY(90)); if (e) fires.push(t); }
  assert.equal(fires.length, 0);
  // Release to neutral, then brief smile (< hold) -> no fire.
  for (let t = 3100; t <= 4000; t += 100) d.push(t, HAPPY(5));
  for (let t = 4100; t <= 4600; t += 100) { const e = d.push(t, HAPPY(90)); if (e) fires.push(t); }
  for (let t = 4700; t <= 5200; t += 100) d.push(t, HAPPY(5));
  assert.equal(fires.length, 0);
  // Held smile -> exactly one fire even if held long.
  for (let t = 5300; t <= 9000; t += 100) { const e = d.push(t, HAPPY(90)); if (e) fires.push(t); }
  assert.equal(fires.length, 1);
  // Still smiling: latched, no second fire. Release and hold again -> second fire.
  for (let t = 9100; t <= 9800; t += 100) d.push(t, HAPPY(5));
  for (let t = 9900; t <= 12000; t += 100) { const e = d.push(t, HAPPY(90)); if (e) fires.push(t); }
  assert.equal(fires.length, 2);
});

test('expression confirm accepts numeric protobuf enum ids too', () => {
  const d = new ExpressionConfirmDetector();
  let fired = 0;
  for (let t = 0; t <= 800; t += 100) d.push(t, [{ type: 6, confidence: 90 }]);
  for (let t = 900; t <= 2200; t += 100) if (d.push(t, [{ type: 5, confidence: 85 }])) fired++;
  assert.equal(fired, 1);
});

test('global lockout: a smile right after a slow-breath advance does not also bump', () => {
  const { q, m } = mk();
  m.setCameraOn(true);
  const log = [];
  m.onEvent((e) => log.push(e));
  // drive a slow breath via replay-like samples; keep the expression detector armed (neutral) meanwhile
  const { traceToSamples } = require('../tools/replay');
  const f = fixture('replay-two-slow-breaths.json');
  let firedAt = null;
  for (const s of traceToSamples(f)) {
    if (s.kind !== 'breath') continue;
    m.pushExpression(s.t, HAPPY(5));
    const before = log.length;
    m.pushBreath(s.t, s.v, s.stable);
    if (log.length > before && log[log.length - 1].source === 'slow-breath') { firedAt = s.t; break; }
  }
  assert.ok(firedAt != null);
  // hold a smile starting 100 ms after the advance: detector completes at ~+1000 ms, inside the 1500 ms lockout
  for (let t = 100; t <= 1300; t += 100) m.pushExpression(firedAt + t, HAPPY(90));
  const bumps = log.filter((e) => e.action === 'bump');
  assert.equal(bumps.length, 0);
  assert.ok(q);
});

test('talking suppresses slow-breath advances but not smile confirms', () => {
  const { m } = mk();
  m.setCameraOn(true);
  const log = [];
  m.onEvent((e) => log.push(e));
  for (let t = 0; t <= 800; t += 100) m.pushExpression(t, HAPPY(5));
  m.pushTalking(1000, true);
  for (let t = 900; t <= 2000; t += 100) m.pushExpression(t, HAPPY(90));
  assert.deepEqual(log.filter((e) => e.type === 'action').map((e) => e.action + ':' + e.source), ['bump:expression']);
});

test('normalize: decodes real SDK protobuf Metrics buffers (camelCase, Long timestamps, enum names)', () => {
  const { Metrics, decodeMetrics } = require('@smartspectra/node-sdk/messages');
  const msg = Metrics.fromObject({
    breathing: { upperTrace: [{ value: 0.5, stable: true, timestamp: 2500000 }], lowerTrace: [{ value: 0.1, stable: false, timestamp: 2500000 }] },
    face: { expression: [{ timestamp: 2600000, scores: [{ type: 5, confidence: 88 }] }], talking: [{ detected: true, timestamp: 2600000 }] },
  });
  const n = normalizeMetrics(decodeMetrics(Metrics.encode(msg).finish()));
  assert.deepEqual(n.breath, [{ t: 2500, v: 0.5, stable: true }]);
  assert.equal(n.breathLower[0].stable, false);
  assert.equal(n.expression[0].t, 2600);
  assert.ok([5, 'HAPPY'].includes(n.expression[0].scores[0].type));
  assert.deepEqual(n.talking, [{ t: 2600, detected: true }]);
});

test('deduper drops cumulative repeats across metrics packets', () => {
  const d = new SampleDeduper();
  assert.equal(d.fresh('breath', [{ t: 1 }, { t: 2 }]).length, 2);
  assert.deepEqual(d.fresh('breath', [{ t: 1 }, { t: 2 }, { t: 3 }]), [{ t: 3 }]);
});

test('adapter reads PRESAGE_API_KEY (SMARTSPECTRA_API_KEY alias) without exposing it', () => {
  const { readApiKey, sdkStatus } = require('../src/smartspectra/adapter');
  assert.equal(readApiKey({}), null);
  assert.equal(readApiKey({ PRESAGE_API_KEY: ' abc ' }), 'abc');
  assert.equal(readApiKey({ SMARTSPECTRA_API_KEY: 'xyz' }), 'xyz');
  const s = sdkStatus();
  assert.equal(s.installed, true);
  assert.match(String(s.version), /^3\./);
});

test('talking still suppresses a slow-breath advance', () => {
  const { replay } = require('../tools/replay');
  const f = fixture('replay-two-slow-breaths.json');
  const { traceToSamples } = require('../tools/replay');
  const samples = traceToSamples(f).concat([]);
  // mark talking across the whole clip
  for (let t = 0; t <= 45000; t += 250) samples.push({ kind: 'talking', t, detected: true });
  const r = replay({ samples });
  assert.equal(r.actions.length, 0);
  assert.ok(r.log.some((e) => e.type === 'ignored' && e.reason === 'talking'));
});

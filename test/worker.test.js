'use strict';
// Worker + bridge checks that need no API key and no SDK run.
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('child_process');
const path = require('path');
const { resolveNodeBin, WORKER } = require('../src/smartspectra/file-worker-bridge');

test('system node resolves to a non-Electron node binary', () => {
  const bin = resolveNodeBin({});
  assert.ok(!/electron/i.test(bin), bin);
});

test('worker reports NO_FILE as JSON and exits 2 without a key leak', () => {
  const r = spawnSync('node', [WORKER, path.join(__dirname, 'does-not-exist.mp4')], { encoding: 'utf8', env: { ...process.env, PRESAGE_API_KEY: 'dummy-not-a-real-key' } });
  assert.equal(r.status, 2);
  const msg = JSON.parse(r.stdout.trim().split('\n')[0]);
  assert.equal(msg.event, 'error');
  assert.equal(msg.code, 'NO_FILE');
  assert.ok(!r.stdout.includes('dummy-not-a-real-key'));
});

test('worker reports NO_API_KEY when no key is set', () => {
  const env = { ...process.env };
  delete env.PRESAGE_API_KEY; delete env.SMARTSPECTRA_API_KEY;
  const r = spawnSync('node', [WORKER, __filename], { encoding: 'utf8', env });
  assert.equal(r.status, 2);
  assert.equal(JSON.parse(r.stdout.trim().split('\n')[0]).code, 'NO_API_KEY');
});

test('bridge turns worker metrics into de-duplicated normalized samples', () => {
  const { FileWorkerBridge } = require('../src/smartspectra/file-worker-bridge');
  const b = new FileWorkerBridge();
  const got = [];
  b.on('samples', (p) => got.push(p));
  b._handle({ event: 'metrics', metrics: { breathing: { upperTrace: [{ value: 1, timestamp: '1000000' }, { value: 2, timestamp: '2000000' }] } } });
  b._handle({ event: 'metrics', metrics: { breathing: { upperTrace: [{ value: 2, timestamp: '2000000' }, { value: 3, timestamp: '3000000' }] }, face: { expression: [{ timestamp: '3000000', scores: [{ type: 'HAPPY', confidence: 80 }] }] } } });
  assert.deepEqual(got.map((g) => g.kind + ':' + g.samples.length), ['breath:2', 'breath:1', 'expression:1']);
  assert.equal(got[1].samples[0].t, 3000);
});

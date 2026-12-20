#!/usr/bin/env node
// Headless SmartSpectra smoke: runs the real SDK on a recorded video via useFile()
// and writes the decoded signal trace (numbers only, no frames) for replay.
//   PRESAGE_API_KEY=... node tools/sdk-smoke.js <video.mp4> [out-trace.json]
// Never prints the API key.
'use strict';
const fs = require('fs');
const { SmartSpectraSession, readApiKey, sdkStatus } = require('../src/smartspectra/adapter');

(async () => {
  const video = process.argv[2];
  const out = process.argv[3];
  const st = sdkStatus();
  console.log('SDK installed:', st.installed, 'version:', st.version, 'cameras:', st.cameras, 'key present:', !!readApiKey());
  if (!video) { console.error('usage: node tools/sdk-smoke.js <video.mp4> [out-trace.json]'); process.exit(2); }
  const session = new SmartSpectraSession();
  const trace = { source: 'SmartSpectra SDK ' + st.version + ' useFile() on ' + require('path').basename(video), samples: [] };
  const counts = { breath: 0, breathLower: 0, rate: 0, expression: 0, talking: 0 };
  const validations = new Map();
  const errors = [];
  session.on('samples', ({ kind, samples }) => {
    counts[kind] += samples.length;
    for (const s of samples) trace.samples.push({ kind, ...s });
  });
  session.on('validation', (v) => validations.set(v.name, (validations.get(v.name) || 0) + 1));
  session.on('error', (e) => { errors.push(e); console.error('SDK error', e.code, e.message, 'retryable=', e.retryable); });
  const t0 = Date.now();
  const done = new Promise((resolve) => session.on('ended', resolve));
  try {
    await session.start({ kind: 'file', path: video });
  } catch (e) {
    console.error('start failed:', e.code || '', e.message);
    process.exit(1);
  }
  const status = await Promise.race([done, new Promise((r) => setTimeout(() => r('timeout'), 180000))]);
  await session.stop();
  trace.samples.sort((a, b) => a.t - b.t);
  console.log('settled:', status === 'timeout' ? 'timeout' : 'status ' + status, 'elapsed_s:', ((Date.now() - t0) / 1000).toFixed(1));
  console.log('sample counts:', JSON.stringify(counts));
  console.log('validation states:', JSON.stringify(Object.fromEntries(validations)));
  const exprTop = {};
  for (const s of trace.samples.filter((x) => x.kind === 'expression')) {
    const top = s.scores.slice().sort((a, b) => b.confidence - a.confidence)[0];
    if (top) exprTop[top.type] = (exprTop[top.type] || 0) + 1;
  }
  console.log('top expression counts:', JSON.stringify(exprTop));
  if (out) { fs.writeFileSync(out, JSON.stringify(trace) + '\n'); console.log('trace written:', out); }
  process.exit(counts.breath > 0 ? 0 : 1);
})();

#!/usr/bin/env node
// Hands-Free Pass — recorded-video SmartSpectra worker. Apache-2.0.
//
// Runs under SYSTEM node (spawned by Electron main via child_process.spawn('node', ...)),
// because @smartspectra/node-sdk useFile() cannot open video files inside the
// Electron binary. Feeds the video through the real SDK and streams JSON-lines
// events on stdout:
//   {"event":"ready","sdkVersion":"3.5.0"}
//   {"event":"processingStatus","status":3,"name":"Running"}
//   {"event":"validationStatus","code":0,"name":"Ok","t":1234,"hint":""}
//   {"event":"metrics","metrics":{...decoded Metrics...}}
//   {"event":"error","code":7,"message":"...","retryable":true}
//   {"event":"ended","status":1,"reason":"eof"|"stopped"}
// Control: send "stop\n" on stdin (or SIGTERM/SIGINT) to stop and clean up.
// SDK native logs go to stderr, so stdout stays pure JSON lines.
// The API key is read from PRESAGE_API_KEY (or SMARTSPECTRA_API_KEY) and never printed.
'use strict';

const fs = require('fs');
const path = require('path');

function emit(obj) {
  try { process.stdout.write(JSON.stringify(obj) + '\n'); } catch (_) { /* ignore */ }
}

function arg(name, def) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : def;
}

async function main() {
  const video = process.argv[2];
  if (!video || video.startsWith('--')) {
    emit({ event: 'error', code: 'USAGE', message: 'usage: node src/sdk-file-worker.js <video.mp4> [--pace realtime|fast] [--delay-ms N]' });
    process.exit(2);
  }
  const videoPath = path.resolve(video);
  if (!fs.existsSync(videoPath)) {
    emit({ event: 'error', code: 'NO_FILE', message: 'Video file not found: ' + videoPath });
    process.exit(2);
  }
  const apiKey = (process.env.PRESAGE_API_KEY || process.env.SMARTSPECTRA_API_KEY || '').trim();
  if (!apiKey) {
    emit({ event: 'error', code: 'NO_API_KEY', message: 'PRESAGE_API_KEY is not set' });
    process.exit(2);
  }

  let sdkLib, decodeMetrics;
  try {
    sdkLib = require('@smartspectra/node-sdk');
    decodeMetrics = require('@smartspectra/node-sdk/messages').decodeMetrics;
  } catch (err) {
    emit({ event: 'error', code: 'SDK_LOAD', message: err.message });
    process.exit(1);
  }
  const { SmartSpectraSDK, ProcessingStatus, ValidationCode, breathingMetrics, faceMetrics } = sdkLib;
  const statusName = (s) => (Object.keys(ProcessingStatus).find((k) => ProcessingStatus[k] === s) || String(s)).replace(/^k/, '');

  const sdk = new SmartSpectraSDK({
    apiKey,
    requestedMetrics: [...breathingMetrics, ...faceMetrics],
    enableTelemetry: process.env.HFP_SDK_TELEMETRY === '1',
  });

  let started = false;
  let ending = false;

  async function shutdown(reason, code) {
    if (ending) return;
    ending = true;
    try { await sdk.stopAsync(); } catch (_) { /* already stopped */ }
    try { await sdk.destroy(); } catch (_) { /* ignore */ }
    emit({ event: 'ended', status: sdk.processingStatus, reason });
    process.exit(code || 0);
  }

  sdk.on('processingStatus', (status) => {
    if (status === ProcessingStatus.kRunning) started = true;
    emit({ event: 'processingStatus', status, name: statusName(status) });
    if (started && (status === ProcessingStatus.kIdle || status === ProcessingStatus.kError)) {
      shutdown(status === ProcessingStatus.kError ? 'sdk-error' : 'eof', status === ProcessingStatus.kError ? 1 : 0);
    }
  });
  sdk.on('validationStatus', (code, ts, hint) => {
    const name = (Object.keys(ValidationCode).find((k) => ValidationCode[k] === code) || String(code)).replace(/^k/, '');
    emit({ event: 'validationStatus', code, name, t: Number(ts) / 1000, hint: hint || '' });
  });
  sdk.on('metrics', (buf) => {
    try {
      const m = decodeMetrics(buf);
      emit({ event: 'metrics', metrics: JSON.parse(JSON.stringify(m)) });
    } catch (err) {
      emit({ event: 'error', code: 'DECODE', message: err.message });
    }
  });
  sdk.on('error', (code, message, retryable) => {
    emit({ event: 'error', code, message, retryable: !!retryable });
  });

  process.stdin.setEncoding('utf8');
  let stdinBuf = '';
  process.stdin.on('data', (chunk) => {
    stdinBuf += chunk;
    let nl;
    while ((nl = stdinBuf.indexOf('\n')) >= 0) {
      const line = stdinBuf.slice(0, nl).trim();
      stdinBuf = stdinBuf.slice(nl + 1);
      if (line === 'stop') shutdown('stopped', 0);
    }
  });
  // Note: no shutdown on stdin 'end' — when launched without a stdin pipe it is /dev/null and ends at once.
  process.on('SIGTERM', () => shutdown('sigterm', 0));
  process.on('SIGINT', () => shutdown('sigint', 0));

  const pace = arg('--pace', 'realtime');
  const fileOpts = {};
  if (pace === 'realtime') fileOpts.interframeDelayMs = Number(arg('--delay-ms', '33')) || 33;
  try {
    sdk.useFile(videoPath, fileOpts);
    sdk.start();
    emit({ event: 'ready', sdkVersion: SmartSpectraSDK.version, pace });
  } catch (err) {
    emit({ event: 'error', code: err.code || 'START', message: err.message });
    process.exit(1);
  }
}

main().catch((err) => { emit({ event: 'error', code: 'WORKER', message: err.message }); process.exit(1); });

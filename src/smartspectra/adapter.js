// Hands-Free Pass — real Presage SmartSpectra SDK adapter (main process / headless Node).
// Apache-2.0.
//
// Verified against @smartspectra/node-sdk 3.5.0 (npm, "latest"; repo
// github.com/Presage-Security/SmartSpectra commit 90f0cbb):
//   new SmartSpectraSDK({ apiKey, requestedMetrics, enableTelemetry })
//   sdk.useFile(path)                  pre-recorded MP4 (H.264) input
//   sdk.useCamera(CameraSelection.default)
//   sdk.on('metrics', (buf, tsUs) => decodeMetrics(buf))   decode from '/messages'
//   sdk.on('validationStatus', (code, tsUs, hint)), sdk.on('processingStatus', s)
//   sdk.on('error', (code, message, retryable))
//   await sdk.stopAsync(); await sdk.destroy();
// The SDK authenticates online (no offline mode). The key is read from
// PRESAGE_API_KEY (SMARTSPECTRA_API_KEY accepted as an alias) and never logged.
'use strict';

const fs = require('fs');
const { EventEmitter } = require('events');
const path = require('path');
const { normalizeMetrics, SampleDeduper } = require('./normalize');

const SDK_PACKAGE = '@smartspectra/node-sdk';

function readApiKey(env) {
  const e = env || process.env;
  const k = (e.PRESAGE_API_KEY || e.SMARTSPECTRA_API_KEY || '').trim();
  return k || null;
}

function loadSdk() {
  const sdk = require(SDK_PACKAGE);
  const messages = require(SDK_PACKAGE + '/messages');
  return { sdk, decodeMetrics: messages.decodeMetrics };
}

function sdkStatus() {
  try {
    const { sdk } = loadSdk();
    let cameras = [];
    try { cameras = sdk.SmartSpectraSDK.availableCameras(); } catch (_) { cameras = []; }
    return { installed: true, version: sdk.SmartSpectraSDK.version, cameras: cameras.length, hasKey: !!readApiKey() };
  } catch (err) {
    return { installed: false, error: err.message, hasKey: !!readApiKey() };
  }
}

// Main-process session: file replay or SDK-owned camera. Emits normalized
// 'samples' ({ kind, samples }), 'validation', 'status', 'error', 'ended'.
class SmartSpectraSession extends EventEmitter {
  constructor(opts) {
    super();
    this.opts = opts || {};
    this.sdk = null;
    this.deduper = new SampleDeduper();
    this.running = false;
  }

  // source: { kind: 'file', path } | { kind: 'camera' }
  async start(source) {
    const apiKey = this.opts.apiKey || readApiKey();
    if (!apiKey) { const e = new Error('PRESAGE_API_KEY is not set'); e.code = 'NO_API_KEY'; throw e; }
    const { sdk, decodeMetrics } = loadSdk();
    const requestedMetrics = [...sdk.breathingMetrics, ...sdk.faceMetrics];
    const inst = new sdk.SmartSpectraSDK({
      apiKey,
      requestedMetrics,
      // Aggregate SDK telemetry (session summaries; no frames, no measured values)
      // is on by SDK default. We opt out unless HFP_SDK_TELEMETRY=1.
      enableTelemetry: (this.opts.env || process.env).HFP_SDK_TELEMETRY === '1',
    });
    this.sdk = inst;
    this.ProcessingStatus = sdk.ProcessingStatus;
    let started = false;
    inst.on('metrics', (buf) => {
      let decoded;
      try { decoded = decodeMetrics(buf); } catch (err) { this.emit('error', { code: 'DECODE', message: err.message }); return; }
      const n = normalizeMetrics(decoded);
      for (const kind of ['breath', 'breathLower', 'rate', 'expression', 'talking']) {
        const fresh = this.deduper.fresh(kind, n[kind]);
        if (fresh.length) this.emit('samples', { kind, samples: fresh });
      }
    });
    inst.on('validationStatus', (code, ts, hint) => {
      const name = Object.keys(sdk.ValidationCode).find((k) => sdk.ValidationCode[k] === code) || String(code);
      this.emit('validation', { code, name: name.replace(/^k/, ''), hint: hint || '', t: Number(ts) / 1000 });
    });
    inst.on('processingStatus', (status) => {
      if (status === sdk.ProcessingStatus.kRunning) started = true;
      this.emit('status', status);
      if (started && (status === sdk.ProcessingStatus.kIdle || status === sdk.ProcessingStatus.kError)) {
        this.running = false;
        this.emit('ended', status);
      }
    });
    inst.on('error', (code, message, retryable) => this.emit('error', { code, message, retryable }));

    if (source.kind === 'file') {
      if (!fs.existsSync(source.path)) { const e = new Error('Video file not found: ' + source.path); e.code = 'NO_FILE'; throw e; }
      // Note: useFile() works in plain Node, but under the Electron binary
      // (Electron 38.8.6, also with ELECTRON_RUN_AS_NODE=1) the SDK fails with
      // "Video file source cannot start: Failed to open video file" for files
      // Node opens fine. Replay in the Electron UI is therefore unverified.
      const fileOpts = {};
      if (source.realtime) fileOpts.interframeDelayMs = source.interframeDelayMs || 33;
      inst.useFile(path.resolve(source.path), fileOpts);
    } else if (source.kind === 'camera') {
      inst.useCamera(sdk.CameraSelection.default);
    } else {
      throw new Error('Unknown source kind');
    }
    this.deduper.reset();
    inst.start();
    this.running = true;
    return this;
  }

  async stop() {
    if (!this.sdk) return;
    try { await this.sdk.stopAsync(); } catch (_) { /* already stopped */ }
    try { await this.sdk.destroy(); } catch (_) { /* ignore */ }
    this.sdk = null;
    this.running = false;
  }
}

module.exports = { SmartSpectraSession, readApiKey, sdkStatus, SDK_PACKAGE };

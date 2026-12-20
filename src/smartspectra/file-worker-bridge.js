// Hands-Free Pass — Electron-side bridge to the system-Node SmartSpectra file worker.
// Apache-2.0.
//
// Spawns "node src/sdk-file-worker.js <video>" with the SYSTEM node binary (never
// process.execPath, which is Electron), parses JSON-lines events from its stdout and
// re-emits them as normalized 'samples' ({ kind, samples }), 'validation', 'status',
// 'error' and 'ended' events — the same shape the renderer already consumes.
'use strict';

const path = require('path');
const readline = require('readline');
const { spawn, execFileSync } = require('child_process');
const { EventEmitter } = require('events');
const { normalizeMetrics, SampleDeduper } = require('./normalize');

const WORKER = path.join(__dirname, '..', 'sdk-file-worker.js');

// Resolve a real system node. HFP_NODE_BIN overrides. Otherwise look up "node" on PATH
// and reject anything that is the Electron binary.
function resolveNodeBin(env) {
  const e = env || process.env;
  if (e.HFP_NODE_BIN) return e.HFP_NODE_BIN;
  try {
    const found = execFileSync(process.platform === 'win32' ? 'where' : 'which', ['node'], { encoding: 'utf8' }).split(/\r?\n/)[0].trim();
    if (found && !/electron/i.test(found)) return found;
  } catch (_) { /* fall through */ }
  return 'node';
}

class FileWorkerBridge extends EventEmitter {
  constructor(opts) {
    super();
    this.opts = opts || {};
    this.child = null;
    this.deduper = new SampleDeduper();
    this.stderrTail = [];
    this.endedEmitted = false;
  }

  start(videoPath, options) {
    const o = options || {};
    const env = Object.assign({}, process.env);
    // Make sure the child runs as plain Node even if launched from Electron.
    delete env.ELECTRON_RUN_AS_NODE;
    const bin = this.opts.nodeBin || resolveNodeBin(env);
    const args = [WORKER, path.resolve(videoPath), '--pace', o.pace || 'realtime'];
    if (o.delayMs) args.push('--delay-ms', String(o.delayMs));
    const child = spawn(bin, args, { cwd: path.join(__dirname, '..', '..'), env, stdio: ['pipe', 'pipe', 'pipe'] });
    this.child = child;
    this.nodeBin = bin;
    this.deduper.reset();
    this.endedEmitted = false;

    const rl = readline.createInterface({ input: child.stdout });
    rl.on('line', (line) => {
      const s = line.trim();
      if (!s) return;
      let msg;
      try { msg = JSON.parse(s); } catch (_) { return; } // ignore non-JSON noise
      this._handle(msg);
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (d) => {
      for (const l of d.split('\n')) if (l.trim()) this.stderrTail.push(l);
      if (this.stderrTail.length > 40) this.stderrTail.splice(0, this.stderrTail.length - 40);
    });
    child.on('error', (err) => this.emit('error', { code: 'SPAWN', message: 'Could not start node worker: ' + err.message }));
    child.on('exit', (code, signal) => {
      this.child = null;
      if (!this.endedEmitted) {
        this.endedEmitted = true;
        if (code !== 0) this.emit('error', { code: 'WORKER_EXIT', message: 'SmartSpectra worker exited with code ' + code + (signal ? ' (' + signal + ')' : '') });
        this.emit('ended', { reason: 'exit', code });
      }
    });
    return this;
  }

  _handle(msg) {
    switch (msg.event) {
      case 'ready': this.emit('ready', msg); break;
      case 'processingStatus': this.emit('status', msg); break;
      case 'validationStatus': this.emit('validation', { code: msg.code, name: msg.name, hint: msg.hint, t: msg.t }); break;
      case 'metrics': {
        const n = normalizeMetrics(msg.metrics);
        for (const kind of ['breath', 'breathLower', 'rate', 'expression', 'talking']) {
          const fresh = this.deduper.fresh(kind, n[kind]);
          if (fresh.length) this.emit('samples', { kind, samples: fresh });
        }
        break;
      }
      case 'error': this.emit('error', msg); break;
      case 'ended':
        if (!this.endedEmitted) { this.endedEmitted = true; this.emit('ended', msg); }
        break;
      default: break;
    }
  }

  async stop() {
    const child = this.child;
    if (!child) return;
    await new Promise((resolve) => {
      const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch (_) { /* ignore */ } resolve(); }, 5000);
      child.once('exit', () => { clearTimeout(timer); resolve(); });
      try { child.stdin.write('stop\n'); } catch (_) { try { child.kill('SIGTERM'); } catch (_) { /* ignore */ } }
    });
    this.child = null;
  }
}

module.exports = { FileWorkerBridge, resolveNodeBin, WORKER };

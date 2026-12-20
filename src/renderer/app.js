// Hands-Free Pass — renderer app. Apache-2.0. Bundled with esbuild into app.bundle.js.
// Camera frames stay in memory: the preview <video> shows the live MediaStream,
// SmartSpectra reads frames from it, and nothing is recorded or written to disk.
'use strict';

const HFP = window.HFP;
const bridge = window.hfp || null; // exposed by preload in Electron
const $ = (id) => document.getElementById(id);

const consent = new HFP.consent.ConsentGate();
const indicator = new HFP.consent.CameraIndicator();
const queue = new HFP.tickets.TicketQueue();
const machine = new HFP.machine.SignalMachine(queue, {
  breath: new HFP.breath.SlowBreathDetector(),
  expression: new HFP.expression.ExpressionConfirmDetector(),
});
const deduper = new HFP.normalize.SampleDeduper();

const state = {
  config: { apiKey: null, sdk: null, replayFile: null },
  sdk: null,
  stream: null,
  mode: 'off', // off | live | replay
  breathTrace: [],
  validation: '',
  sessionStart: null,
  counts: { breath: 0, expression: 0, talking: 0 },
  sdkErrors: [],
};

// ---------- Camera indicator ----------
function renderIndicator() {
  const el = $('camera-indicator');
  const on = state.mode === 'live' && indicator.on;
  el.classList.toggle('on', on);
  el.classList.toggle('off', !on);
  el.dataset.state = on ? 'on' : 'off';
  $('camera-indicator-label').textContent = on ? 'CAMERA ON' : 'CAMERA OFF';
}

// ---------- Tickets ----------
function fmtAge(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
}
function renderTickets() {
  const grid = $('ticket-grid');
  const now = Date.now();
  grid.innerHTML = '';
  queue.tickets.forEach((t, i) => {
    const card = document.createElement('article');
    card.className = 'ticket' + (i === queue.selected && t.state === 'open' ? ' selected' : '') + (t.state === 'bumped' ? ' bumped' : '');
    card.dataset.id = t.id;
    card.setAttribute('aria-current', i === queue.selected ? 'true' : 'false');
    const age = (t.state === 'bumped' ? t.bumpedAt : now) - t.receivedAt;
    card.innerHTML =
      '<div class="ticket-head"><span class="ticket-id"></span><span class="ticket-age"></span></div>' +
      '<div class="ticket-channel"></div><ul></ul>';
    card.querySelector('.ticket-id').textContent = t.id;
    const ageEl = card.querySelector('.ticket-age');
    ageEl.textContent = fmtAge(age);
    if (age > 6 * 60000 && t.state === 'open') ageEl.classList.add('late');
    card.querySelector('.ticket-channel').textContent = t.channel + (t.state === 'bumped' ? ' · bumped' : '');
    const ul = card.querySelector('ul');
    for (const it of t.items) {
      const li = document.createElement('li');
      li.textContent = it.qty + ' × ' + it.name;
      if (it.note) { const n = document.createElement('span'); n.className = 'note'; n.textContent = it.note; li.appendChild(n); }
      ul.appendChild(li);
    }
    card.addEventListener('click', () => { queue.select(i, 'touch'); renderTickets(); });
    grid.appendChild(card);
  });
  const c = queue.counts();
  $('stat-open').textContent = c.open;
  $('stat-bumped').textContent = c.bumped;
  $('all-done').hidden = c.open !== 0;
}

let bannerTimer = null;
function banner(text, cls) {
  const el = $('action-banner');
  el.textContent = text;
  el.className = 'action-banner' + (cls ? ' ' + cls : '');
  clearTimeout(bannerTimer);
  bannerTimer = setTimeout(() => { el.className = 'action-banner'; }, 1800);
}
const SOURCE_LABEL = { 'slow-breath': 'slow breath', expression: 'smile', keyboard: 'keyboard', button: 'button' };
machine.onEvent((e) => {
  if (e.type === 'action') {
    const cur = queue.current();
    const src = ' (' + (SOURCE_LABEL[e.source] || e.source) + ')';
    let text;
    if (e.action === 'bump') {
      const b = queue.tickets.find((t) => t.state === 'bumped' && queue.lastAction && t.id === queue.tickets[queue.lastAction.index].id);
      text = 'Bumped ' + (b ? b.id : '') + src + (cur && (!b || cur.id !== b.id) ? ' · now on ' + cur.id : '');
    } else {
      const verb = e.action === 'next' ? 'Next ticket' : 'Recalled';
      text = verb + (cur ? ' · ' + cur.id : '') + src;
    }
    banner(text, 'flash-' + e.action);
  } else if (e.type === 'ignored') {
    banner('Gesture ignored (' + e.reason + ')');
  }
  renderTickets();
});

// ---------- Meters ----------
function drawBreath() {
  const c = $('breath-canvas');
  const ctx = c.getContext('2d');
  const w = c.width, h = c.height;
  ctx.clearRect(0, 0, w, h);
  const pts = state.breathTrace;
  if (pts.length < 2) return;
  const tEnd = pts[pts.length - 1].t, span = 20000;
  const vis = pts.filter((p) => p.t >= tEnd - span);
  let lo = Infinity, hi = -Infinity;
  for (const p of vis) { lo = Math.min(lo, p.v); hi = Math.max(hi, p.v); }
  const range = hi - lo || 1;
  ctx.strokeStyle = '#4cc9f0'; ctx.lineWidth = 3; ctx.beginPath();
  vis.forEach((p, i) => {
    const x = ((p.t - (tEnd - span)) / span) * w;
    const y = h - 8 - ((p.v - lo) / range) * (h - 16);
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  });
  ctx.stroke();
}
function renderMeters() {
  const m = machine.meters();
  const bp = Math.round((m.breath.progress || 0) * 100);
  $('breath-bar').style.width = bp + '%';
  $('breath-pct').textContent = bp + '%';
  const lvl = Math.round(m.expression.level || 0);
  $('smile-bar').style.width = Math.min(100, lvl) + '%';
  $('smile-pct').textContent = lvl + '%';
  $('smile-hold').style.width = Math.round((m.expression.holdProgress || 0) * 100) + '%';
  drawBreath();
}

function feedSamples(kind, samples) {
  if (kind in state.counts) {
    state.counts[kind] += samples.length;
    const el = $('cnt-' + kind);
    if (el) el.textContent = String(state.counts[kind]);
  }
  for (const s of samples) {
    if (kind === 'breath') {
      state.breathTrace.push(s);
      machine.pushBreath(s.t, s.v, s.stable);
    } else if (kind === 'expression') machine.pushExpression(s.t, s.scores);
    else if (kind === 'talking') machine.pushTalking(s.t, s.detected);
  }
  const tEnd = state.breathTrace.length ? state.breathTrace[state.breathTrace.length - 1].t : 0;
  while (state.breathTrace.length && state.breathTrace[0].t < tEnd - 25000) state.breathTrace.shift();
}

// ---------- SmartSpectra live camera (renderer SDK) ----------
let SS = null;
try { SS = require('@smartspectra/node-sdk/renderer'); } catch (_) { SS = null; }
let decodeMetrics = null;
try { decodeMetrics = require('@smartspectra/node-sdk/messages').decodeMetrics; } catch (_) { decodeMetrics = null; }

function setSignalStatus(text) { $('signal-status').textContent = text; }

async function startCamera() {
  try { consent.assertCanStartCamera(); } catch (e) { showGate(); return; }
  if (!bridge) {
    setSignalStatus('Live camera needs the Electron app (npm start). Keyboard works here.');
    return;
  }
  if (state.config.replayFile) return startReplay();
  if (!state.config.apiKey) {
    setSignalStatus('PRESAGE_API_KEY not set — camera stays off. Keyboard works.');
    return;
  }
  if (!SS) { setSignalStatus('SmartSpectra renderer SDK unavailable.'); return; }
  try {
    const sdk = new SS.SmartSpectraSDK({
      apiKey: state.config.apiKey,
      requestedMetrics: [0, 1, 2, 11, 12, 13, 14], // breathing bundle + face bundle (landmarks, blinking, talking, expressions)
      enableTelemetry: !!state.config.telemetry,
    });
    state.sdk = sdk;
    deduper.reset();
    sdk.on('streamAvailable', (stream) => {
      state.stream = stream;
      $('preview').srcObject = stream;
      $('preview-off').hidden = true;
      indicator.setLive(true, 'camera');
      state.mode = 'live';
      machine.setCameraOn(true);
      renderIndicator();
      $('btn-stop').disabled = false;
      $('btn-camera').disabled = true;
      $('mode-label').textContent = 'Hands-free mode · SmartSpectra live';
    });
    sdk.on('metrics', (buf) => {
      const n = HFP.normalize.normalizeMetrics(decodeMetrics(buf));
      for (const kind of ['breath', 'expression', 'talking']) {
        const fresh = deduper.fresh(kind, n[kind]);
        if (fresh.length) feedSamples(kind, fresh);
      }
    });
    sdk.on('validationStatus', (code, ts, hint) => {
      const names = SS.ValidationCode || {};
      const name = Object.keys(names).find((k) => names[k] === code) || '';
      setSignalStatus(code === 0 ? 'Signal OK' : (hint || name.replace(/^k/, '')));
    });
    sdk.on('error', (code, msg) => { state.sdkErrors.push({ code, message: msg }); setSignalStatus('SmartSpectra error: ' + msg); });
    setSignalStatus('Starting SmartSpectra…');
    await sdk.start();
  } catch (err) {
    setSignalStatus('Could not start camera: ' + (err && err.message ? err.message : err));
    await stopCamera();
  }
}

async function startReplay() {
  const res = await bridge.replayStart();
  if (!res.ok) { setSignalStatus('Replay failed: ' + res.error); return; }
  state.mode = 'replay';
  machine.setCameraOn(true); // gestures enabled, but indicator stays CAMERA OFF: no live camera
  indicator.setLive(false);
  renderIndicator();
  $('preview-badge').classList.add('show');
  $('preview-off').hidden = false;
  $('preview-off').textContent = 'Replaying recorded video: ' + res.file;
  $('btn-stop').disabled = false;
  $('btn-camera').disabled = true;
  $('mode-label').textContent = 'Replay mode · recorded video through SmartSpectra';
  setSignalStatus('SmartSpectra processing recorded video…');
}

async function stopCamera() {
  if (state.mode === 'replay' && bridge) await bridge.replayStop();
  if (state.sdk) {
    try { await state.sdk.stop(); } catch (_) { /* ignore */ }
    try { state.sdk.destroy(); } catch (_) { /* ignore */ }
    state.sdk = null;
  }
  if (state.stream) { for (const tr of state.stream.getTracks()) tr.stop(); state.stream = null; }
  $('preview').srcObject = null;
  $('preview-off').hidden = false;
  $('preview-off').textContent = 'Camera off';
  $('preview-badge').classList.remove('show');
  state.mode = 'off';
  indicator.setLive(false);
  machine.setCameraOn(false);
  renderIndicator();
  $('btn-stop').disabled = true;
  $('btn-camera').disabled = !consent.isGranted();
  $('mode-label').textContent = consent.isGranted() ? 'Keyboard mode · camera stopped' : 'Keyboard mode · no camera';
  setSignalStatus('Camera is off.');
}

// ---------- Consent gate ----------
function showGate() { $('consent-gate').hidden = false; $('app').hidden = true; }
function hideGate() { $('consent-gate').hidden = true; $('app').hidden = false; renderTickets(); }

$('consent-allow').addEventListener('click', async () => {
  consent.allow();
  if (bridge) await bridge.setConsent(true);
  hideGate();
  $('btn-camera').disabled = false;
  await startCamera();
});
$('consent-decline').addEventListener('click', async () => {
  consent.decline();
  if (bridge) await bridge.setConsent(false);
  hideGate();
  $('mode-label').textContent = 'Keyboard mode · no camera';
  $('btn-camera').disabled = true;
  setSignalStatus('Camera declined. Use Space / Enter / R.');
});
$('btn-camera').addEventListener('click', startCamera);
$('btn-stop').addEventListener('click', stopCamera);
$('btn-reset').addEventListener('click', () => { queue.reset(); banner('Demo reset'); renderTickets(); });
for (const b of document.querySelectorAll('[data-action]')) {
  b.addEventListener('click', () => machine.manual(b.dataset.action, Date.now(), 'button'));
}

window.addEventListener('keydown', (ev) => {
  if (!$('consent-gate').hidden) return;
  const action = HFP.keyboard.actionForKey(ev);
  if (!action) return;
  ev.preventDefault();
  if (action === 'stop-camera') { if (state.mode !== 'off') stopCamera(); return; }
  if (action === 'help') return;
  machine.manual(action, Date.now(), 'keyboard');
});

// ---------- Boot ----------
(async function boot() {
  if (bridge) {
    state.config = await bridge.getConfig();
    bridge.onReplaySamples((p) => feedSamples(p.kind, p.samples));
    bridge.onReplayValidation((p) => setSignalStatus(p.code === 0 ? 'Signal OK (replay)' : (p.hint || p.name)));
    bridge.onReplayError((p) => { state.sdkErrors.push(p); setSignalStatus('SmartSpectra error: ' + p.message); });
    bridge.onReplayEnded(() => setSignalStatus('Replay finished.'));
  }
  renderIndicator();
  renderTickets();
  setInterval(() => { $('clock').textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); renderTickets(); }, 1000);
  setInterval(renderMeters, 100);
  $('clock').textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  // Test hook (read-only state for automated UI checks).
  window.__hfpTest = { consent, indicator, queue, machine, state, feedSamples };
})();

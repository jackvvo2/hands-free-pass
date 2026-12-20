'use strict';
// End-to-end replay check: launches the real app window with the same replay IPC
// wiring as src/main/electron-main.js (system-node SmartSpectra file worker),
// clicks "Allow camera", and reports the SmartSpectra samples and ticket actions
// the UI received. Needs PRESAGE_API_KEY.
//   xvfb-run -a npx electron test/replay.electron.js <video.mp4> [screenshot.png]
const path = require('path');
const fs = require('fs');
const { app, BrowserWindow, ipcMain, session } = require('electron');
const { readApiKey, sdkStatus } = require('../src/smartspectra/adapter');
const { FileWorkerBridge } = require('../src/smartspectra/file-worker-bridge');

const video = path.resolve(process.argv[2]);
const shot = process.argv[3] ? path.resolve(process.argv[3]) : null;
let consentGranted = false;
let replay = null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

app.whenReady().then(async () => {
  session.defaultSession.setPermissionRequestHandler((_wc, _p, cb) => cb(false));
  ipcMain.handle('hfp:consent', (_e, g) => { consentGranted = g === true; return consentGranted; });
  ipcMain.handle('hfp:config', () => ({ apiKey: readApiKey(), sdk: sdkStatus(), replayFile: video, telemetry: false }));
  const counts = {};
  const errors = [];
  let ended = false;
  let workerBin = null;
  ipcMain.handle('hfp:replay-start', async (e) => {
    if (!consentGranted) return { ok: false, error: 'Consent required' };
    if (!readApiKey()) return { ok: false, error: 'PRESAGE_API_KEY is not set' };
    if (replay) await replay.stop();
    replay = new FileWorkerBridge();
    const send = (ch, p) => { if (!e.sender.isDestroyed()) e.sender.send(ch, p); };
    replay.on('ready', (m) => console.log('worker ready: SDK', m.sdkVersion, 'pace', m.pace, 'node bin', replay.nodeBin));
    replay.on('samples', (p) => { counts[p.kind] = (counts[p.kind] || 0) + p.samples.length; send('hfp:replay-samples', p); });
    replay.on('validation', (p) => send('hfp:replay-validation', p));
    replay.on('error', (p) => { errors.push(p); console.log('SDK error', p.code, p.message); send('hfp:replay-error', p); });
    replay.on('ended', (m) => { ended = true; console.log('worker ended:', JSON.stringify(m)); send('hfp:replay-ended', {}); });
    replay.start(video, { pace: process.env.HFP_REPLAY_PACE === 'fast' ? 'fast' : 'realtime' });
    workerBin = replay.nodeBin;
    return { ok: true, file: path.basename(video) };
  });
  ipcMain.handle('hfp:replay-stop', async () => { if (replay) await replay.stop(); replay = null; return true; });

  const win = new BrowserWindow({ width: 1440, height: 900, show: false, webPreferences: {
    preload: path.join(__dirname, '..', 'src', 'preload', 'preload.js'), contextIsolation: true, sandbox: false, nodeIntegration: false, offscreen: true } });
  await win.loadFile(path.join(__dirname, '..', 'src', 'renderer', 'index.html'));
  const js = (c) => win.webContents.executeJavaScript(c, true);
  await sleep(600);
  console.log('before consent, indicator:', await js("document.getElementById('camera-indicator-label').textContent"));
  await js("document.getElementById('consent-allow').click()");
  await sleep(1500);
  console.log('mode:', await js("document.getElementById('mode-label').textContent"));
  console.log('indicator during replay:', await js("document.getElementById('camera-indicator-label').textContent"));
  const t0 = Date.now();
  let shotTaken = false;
  while (Date.now() - t0 < 150000) {
    await sleep(3000);
    const el = ((Date.now() - t0) / 1000).toFixed(0);
    const ui = await js("({counts: window.__hfpTest.state.counts, status: document.getElementById('signal-status').textContent, shown: document.getElementById('sample-counts').textContent, banner: document.getElementById('action-banner').textContent})");
    console.log(el + 's', JSON.stringify(ui));
    if (!shotTaken && Date.now() - t0 > 42000 && shot) {
      fs.writeFileSync(shot.replace(/\.png$/, '_mid.png'), (await win.webContents.capturePage()).toPNG());
      shotTaken = true;
    }
    if (ended) break;
  }
  await sleep(1500);
  const events = await js("window.__hfpTest.machine.events.map(e => ({t: +(e.at/1000).toFixed(1), type: e.type, action: e.action, source: e.source, gesture: e.gesture, reason: e.reason, detail: e.detail}))");
  console.log('SDK samples delivered to UI:', JSON.stringify(counts));
  console.log('machine events:', JSON.stringify(events, null, 1));
  console.log('tickets:', JSON.stringify(await js("({selected: window.__hfpTest.queue.current() && window.__hfpTest.queue.current().id, counts: window.__hfpTest.queue.counts(), bumped: window.__hfpTest.queue.tickets.filter(t => t.state === 'bumped').map(t => t.id)})")));
  console.log('errors:', JSON.stringify(errors), 'renderer sdkErrors:', JSON.stringify(await js("window.__hfpTest.state.sdkErrors")));
  if (shot) fs.writeFileSync(shot, (await win.webContents.capturePage()).toPNG());
  if (replay) await replay.stop();
  const bumps = events.filter((e) => e.type === 'action' && e.action === 'bump' && e.source === 'expression').length;
  app.exit(errors.length === 0 && bumps > 0 ? 0 : 1);
}).catch((e) => { console.error(e); app.exit(1); });

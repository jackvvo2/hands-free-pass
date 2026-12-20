'use strict';
// End-to-end replay check: launches the real app with --replay <video>, clicks
// "Allow camera", lets the REAL SmartSpectra SDK process the recorded video in
// the main process, and reports what the UI did. Needs PRESAGE_API_KEY.
//   xvfb-run -a npx electron test/replay.electron.js <video.mp4> [screenshot.png]
const path = require('path');
const fs = require('fs');
const { app, BrowserWindow, ipcMain, session } = require('electron');
const { SmartSpectraSession, readApiKey, sdkStatus } = require('../src/smartspectra/adapter');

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
  ipcMain.handle('hfp:replay-start', async (e) => {
    if (!consentGranted) return { ok: false, error: 'Consent required' };
    replay = new SmartSpectraSession();
    const send = (ch, p) => { if (!e.sender.isDestroyed()) e.sender.send(ch, p); };
    replay.on('samples', (p) => { counts[p.kind] = (counts[p.kind] || 0) + p.samples.length; send('hfp:replay-samples', p); });
    replay.on('validation', (p) => send('hfp:replay-validation', p));
    replay.on('error', (p) => { console.log('SDK error', p.code, p.message); send('hfp:replay-error', p); });
    replay.on('ended', () => send('hfp:replay-ended', {}));
    console.log('replay exists', fs.existsSync(video)); try { await replay.start({ kind: 'file', path: video, realtime: process.env.HFP_RT !== '0' }); return { ok: true, file: path.basename(video) }; }
    catch (err) { return { ok: false, error: err.message }; }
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
  let last = '';
  while (Date.now() - t0 < 120000) {
    await sleep(2000);
    const st = await js("document.getElementById('signal-status').textContent");
    if (st !== last) { console.log(((Date.now() - t0) / 1000).toFixed(0) + 's status:', st); last = st; }
    if (/finished/.test(st)) break;
  }
  await sleep(1000);
  console.log('SDK samples delivered to UI:', JSON.stringify(counts));
  console.log('machine events:', JSON.stringify(await js("window.__hfpTest.machine.events.map(e => (e.at/1000).toFixed(1) + 's ' + (e.type === 'action' ? e.action + ' via ' + e.source : 'ignored ' + e.gesture + ' (' + e.reason + ')'))")));
  console.log('tickets:', JSON.stringify(await js("({selected: window.__hfpTest.queue.current() && window.__hfpTest.queue.current().id, counts: window.__hfpTest.queue.counts()})")));
  if (shot) fs.writeFileSync(shot, (await win.webContents.capturePage()).toPNG());
  if (replay) await replay.stop();
  app.exit(0);
}).catch((e) => { console.error(e); app.exit(1); });

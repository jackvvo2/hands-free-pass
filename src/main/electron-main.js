// Hands-Free Pass — Electron main process. Apache-2.0.
//
// - Hosts the SmartSpectra SDK in the main process (via bindSmartSpectraIpc) so
//   the renderer-side SDK can process the live camera stream.
// - Hands the API key to the renderer over IPC from PRESAGE_API_KEY; the key is
//   never written to disk or logged.
// - Camera permission is granted ONLY after the user accepts the in-app consent
//   gate, only for video, and only for the bundled local page.
// - Optional recorded-video replay (--replay <file.mp4> or HFP_REPLAY_FILE) runs
//   the SDK's useFile() input in this process and forwards decoded samples.
'use strict';

const path = require('path');
const fs = require('fs');
const { app, BrowserWindow, session, ipcMain } = require('electron');
const { bindSmartSpectraIpc } = require('@smartspectra/node-sdk/main');
const { readApiKey, sdkStatus } = require('../smartspectra/adapter');
// Recorded-video replay runs in a SYSTEM node child process (useFile() cannot open
// video files inside the Electron binary). See src/sdk-file-worker.js.
const { FileWorkerBridge } = require('../smartspectra/file-worker-bridge');

let consentGranted = false;
let win = null;
let replay = null;

function replayArg() {
  const i = process.argv.indexOf('--replay');
  if (i >= 0 && process.argv[i + 1]) return path.resolve(process.argv[i + 1]);
  return process.env.HFP_REPLAY_FILE ? path.resolve(process.env.HFP_REPLAY_FILE) : null;
}

function createWindow() {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 360,
    backgroundColor: '#0d1117',
    title: 'Harbor & Grain Kitchen Pass',
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'preload.js'),
      contextIsolation: true,
      sandbox: false,
      nodeIntegration: false,
    },
  });
  bindSmartSpectraIpc(win);
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
}

app.whenReady().then(() => {
  session.defaultSession.setPermissionRequestHandler((wc, permission, callback, details) => {
    const url = (details && details.requestingUrl) || (wc && wc.getURL()) || '';
    const mediaTypes = (details && details.mediaTypes) || [];
    const cameraOnly = mediaTypes.length === 1 && mediaTypes[0] === 'video';
    callback(consentGranted && permission === 'media' && cameraOnly && url.startsWith('file://'));
  });
  session.defaultSession.setPermissionCheckHandler((wc, permission, origin, details) => {
    const mediaType = details && details.mediaType;
    return consentGranted && permission === 'media' && (mediaType === 'video' || mediaType === 'unknown');
  });

  ipcMain.handle('hfp:consent', (_e, granted) => { consentGranted = granted === true; return consentGranted; });
  ipcMain.handle('hfp:config', () => ({
    apiKey: readApiKey(),
    sdk: sdkStatus(),
    replayFile: replayArg(),
    telemetry: process.env.HFP_SDK_TELEMETRY === '1',
    platform: process.platform,
  }));

  ipcMain.handle('hfp:replay-start', async (e) => {
    const file = replayArg();
    if (!file || !fs.existsSync(file)) return { ok: false, error: 'Replay file not found' };
    if (!consentGranted) return { ok: false, error: 'Consent required' };
    if (replay) await replay.stop();
    replay = new FileWorkerBridge();
    const send = (channel, payload) => { if (!e.sender.isDestroyed()) e.sender.send(channel, payload); };
    replay.on('samples', (p) => send('hfp:replay-samples', p));
    replay.on('validation', (p) => send('hfp:replay-validation', p));
    replay.on('error', (p) => send('hfp:replay-error', p));
    replay.on('ended', () => send('hfp:replay-ended', {}));
    try {
      if (!readApiKey()) return { ok: false, error: 'PRESAGE_API_KEY is not set', code: 'NO_API_KEY' };
      replay.start(file, { pace: process.env.HFP_REPLAY_PACE === 'fast' ? 'fast' : 'realtime' });
      return { ok: true, file: path.basename(file) };
    } catch (err) {
      return { ok: false, error: err.message, code: err.code };
    }
  });
  ipcMain.handle('hfp:replay-stop', async () => { if (replay) await replay.stop(); replay = null; return true; });

  // Never leave an orphan worker behind.
  app.on('before-quit', () => { if (replay) replay.stop(); });

  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });

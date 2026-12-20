'use strict';
// Hands-Free Pass — Electron UI integration test + 3-viewport screenshots. Apache-2.0.
// Runs the real Electron app (no API key needed: consent, keyboard and replay-trace paths).
//   xvfb-run -a npx electron test/ui.electron.js [screenshotDir]
const path = require('path');
const fs = require('fs');
const { app, BrowserWindow, ipcMain } = require('electron');
// Same IPC surface as src/main/electron-main.js, without loading the SDK host.
ipcMain.handle('hfp:config', () => ({ apiKey: process.env.PRESAGE_API_KEY || null, sdk: null, replayFile: null, telemetry: false }));
ipcMain.handle('hfp:consent', (_e, g) => g === true);

const shotDir = process.argv[2] && !process.argv[2].startsWith('-') ? process.argv[2] : path.join(__dirname, '..', 'qa-screens');
const results = [];
function check(name, cond, detail) {
  results.push({ name, ok: !!cond });
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? '  ' + JSON.stringify(detail) : ''));
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function key(win, keyCode) {
  win.webContents.sendInputEvent({ type: 'keyDown', keyCode });
  win.webContents.sendInputEvent({ type: 'keyUp', keyCode });
  await sleep(100);
}
const js = (win, code) => win.webContents.executeJavaScript(code, true);

async function shoot(win, name, w, h) {
  win.setContentSize(w, h);
  await sleep(400);
  const img = await win.webContents.capturePage();
  fs.mkdirSync(shotDir, { recursive: true });
  fs.writeFileSync(path.join(shotDir, name + '_' + w + 'x' + h + '.png'), img.toPNG());
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 1440, height: 900, show: false,
    webPreferences: {
      preload: path.join(__dirname, '..', 'src', 'preload', 'preload.js'),
      contextIsolation: true, sandbox: false, nodeIntegration: false, offscreen: true,
    },
  });
  const errors = [];
  win.webContents.on('console-message', (ev) => { if (ev && ev.level === 'error') errors.push(ev.message); });
  await win.loadFile(path.join(__dirname, '..', 'src', 'renderer', 'index.html'));
  await sleep(600);

  check('consent gate visible on launch', await js(win, "!document.getElementById('consent-gate').hidden && document.getElementById('app').hidden"));
  check('indicator CAMERA OFF on launch', (await js(win, "document.getElementById('camera-indicator-label').textContent")) === 'CAMERA OFF');
  check('consent text promises no recording', await js(win, "document.getElementById('consent-gate').textContent.includes('never recorded, saved, or uploaded')"));
  check('SmartSpectra preload bridge present', await js(win, "!!window.__smartspectraBridge"));
  await shoot(win, 'consent', 1440, 900);
  await shoot(win, 'consent', 390, 844);

  await js(win, "document.getElementById('consent-decline').click()");
  await sleep(300);
  check('decline opens app in keyboard mode', await js(win, "document.getElementById('consent-gate').hidden && !document.getElementById('app').hidden"));
  check('consent state declined', (await js(win, "window.__hfpTest.consent.state")) === 'declined');
  check('camera start button disabled without consent', await js(win, "document.getElementById('btn-camera').disabled"));
  win.webContents.focus();
  const sel = () => js(win, "window.__hfpTest.queue.current().id");
  check('initial selection A-101', (await sel()) === 'A-101');
  await key(win, 'Space');
  check('Space -> next ticket (A-102)', (await sel()) === 'A-102', await sel());
  await key(win, 'Return');
  check('Enter -> bump selected ticket', await js(win, "window.__hfpTest.queue.tickets[1].state === 'bumped'"));
  check('after bump selection moves on (A-103)', (await sel()) === 'A-103', await sel());
  await key(win, 'r');
  check('R -> recall last bumped ticket', await js(win, "window.__hfpTest.queue.tickets[1].state === 'open' && window.__hfpTest.queue.current().id === 'A-102'"));
  check('indicator still CAMERA OFF in keyboard mode', (await js(win, "document.getElementById('camera-indicator-label').textContent")) === 'CAMERA OFF');

  await js(win, "window.__hfpTest.machine.setCameraOn(true)");
  const trace = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'replay-slow-breath-smile.json'), 'utf8'));
  const { traceToSamples } = require('../tools/replay');
  const samples = traceToSamples(trace);
  const evs = await js(win, '(() => { const s = ' + JSON.stringify(samples) + '; for (const x of s) window.__hfpTest.feedSamples(x.kind, [x]); return window.__hfpTest.machine.events.filter(e => e.source !== "keyboard").map(e => e.action + ":" + e.source); })()');
  check('renderer path: slow breath advances, held smile bumps', JSON.stringify(evs) === JSON.stringify(['next:slow-breath', 'bump:expression']), evs);

  await js(win, "location.reload()");
  await sleep(700);
  await js(win, "document.getElementById('consent-allow').click()");
  await sleep(1000);
  check('allow without PRESAGE_API_KEY keeps CAMERA OFF', (await js(win, "document.getElementById('camera-indicator-label').textContent")) === 'CAMERA OFF');
  const st = await js(win, "document.getElementById('signal-status').textContent");
  check('status explains missing key', String(st).includes('PRESAGE_API_KEY'), st);

  await js(win, "window.__hfpTest.queue.reset()");
  for (const [w, h] of [[1440, 900], [768, 1024], [390, 844]]) {
    await shoot(win, 'tickets', w, h);
    const overflow = await js(win, "document.documentElement.scrollWidth > window.innerWidth + 1");
    check('no horizontal overflow at ' + w + 'x' + h, !overflow);
    const ind = await js(win, "(() => { const r = document.getElementById('camera-indicator').getBoundingClientRect(); return r.right <= window.innerWidth && r.top >= 0 && r.width > 0; })()");
    check('camera indicator visible at ' + w + 'x' + h, ind);
  }
  check('no renderer console errors', errors.length === 0, errors);
  const failed = results.filter((r) => !r.ok).length;
  console.log('UI checks: ' + (results.length - failed) + '/' + results.length + ' passed');
  app.exit(failed ? 1 : 0);
}).catch((e) => { console.error(e); app.exit(1); });

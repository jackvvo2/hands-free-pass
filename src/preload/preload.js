// Hands-Free Pass — preload. Apache-2.0.
// Loads the SmartSpectra preload bridge (exposes window.__smartspectraBridge)
// and a minimal, typed-by-convention app bridge. Sandboxed preload: only
// 'electron' and relative/module requires are available.
'use strict';

require('@smartspectra/node-sdk/preload');
const { contextBridge, ipcRenderer } = require('electron');

function sub(channel, cb) {
  const listener = (_e, payload) => cb(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('hfp', {
  isElectron: true,
  getConfig: () => ipcRenderer.invoke('hfp:config'),
  setConsent: (granted) => ipcRenderer.invoke('hfp:consent', granted),
  replayStart: () => ipcRenderer.invoke('hfp:replay-start'),
  replayStop: () => ipcRenderer.invoke('hfp:replay-stop'),
  onReplaySamples: (cb) => sub('hfp:replay-samples', cb),
  onReplayValidation: (cb) => sub('hfp:replay-validation', cb),
  onReplayError: (cb) => sub('hfp:replay-error', cb),
  onReplayEnded: (cb) => sub('hfp:replay-ended', cb),
});

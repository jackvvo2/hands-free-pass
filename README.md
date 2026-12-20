# Hands-Free Pass

**A kitchen ticket screen you can drive without touching it.** Built for the [Presage SmartSpectra SDK Challenge: Round Two](https://dev.to/challenges/presage-2026-12-09) (Best Accessibility / Wellbeing Use).

Harbor & Grain is a fictional cafe. On its kitchen pass, the cook's hands are often busy, wet, or covered in flour or gloves. With the cook's explicit permission, the screen watches for two **deliberate** gestures through an ordinary webcam, using the **Presage SmartSpectra SDK**:

| Gesture | Action | Keyboard fallback |
| --- | --- | --- |
| One **slow, deliberate breath** (a full in-and-out lasting about 6–16 s) | **Next ticket** | <kbd>Space</kbd> |
| A **smile held for about 1 second** | **Confirm / bump** the selected ticket | <kbd>Enter</kbd> |
| – | **Recall** the last bumped ticket | <kbd>R</kbd> |
| – | **Stop camera** | <kbd>Esc</kbd> |

This is a workflow and accessibility tool. It is not a health product and makes no health claims.

## Why these gestures
- SmartSpectra outputs a **chest breathing waveform** (`breathing.upperTrace`, arbitrary units). The app looks for one long rise-and-fall (or fall-and-rise) in that waveform, not at any rate number. Ordinary breathing (about 4 s per cycle) is ignored.
- SmartSpectra outputs **facial expression scores** (`face.expression[].scores[]`, confidence 0–100 for HAPPY, NEUTRAL, SURPRISE, ...). A held smile must start from a neutral face and must be released before it can fire again.
- SmartSpectra's **talking** detection pauses gesture actions, because speech moves the chest.
- A short lockout after each gesture stops one gesture from firing twice.

## Privacy and safety UX
- **Explicit consent gate** on launch: *Allow camera* or *Continue without camera*. Electron grants camera permission only after *Allow camera*, only for video, and only for the bundled local page.
- **Persistent CAMERA ON / CAMERA OFF badge** in the top-right corner of every screen. It turns red only while a live camera stream is running.
- **Zero video storage.** Frames go from the camera to the on-screen preview and the SDK in memory only. The app never records, saves or uploads video, and never writes frames to disk (covered by `test/invariants.test.js`).
- **Full keyboard fallback**, so the screen always works with no camera, no key, or no consent.

## Consent and Data Handling (for the DEV post)
- **Consent:** the camera is never requested until the user clicks **Allow camera** on the consent screen. Choosing **Continue without camera** keeps the app in keyboard mode. The user can stop the camera at any time with **Stop camera** or <kbd>Esc</kbd>. Consent is kept in memory only and asked again on every launch.
- **Processing:** camera frames are processed on the device by the SmartSpectra SDK. The app shows only a small mirrored preview.
- **Storage / retention / deletion:** none. No video, image, or signal trace is stored by the app. There is nothing to delete afterwards.
- **Sharing:** the app itself sends no camera data anywhere.
- **SDK network use:** SmartSpectra checks its license with Presage's service online, so the SDK needs an internet connection. There is no offline mode.
- **SDK telemetry:** SmartSpectra's optional aggregate telemetry (session summaries such as SDK version, platform and frame counts, with no frames and no measured values) is **on by SDK default**. This app turns it off (`enableTelemetry: false`) unless `HFP_SDK_TELEMETRY=1` is set. See [Telemetry and Privacy](https://smartspectra.presagetech.com/docs/telemetry-and-privacy).
- **Optional AI services:** none. The SDK's optional LLM Insights feature is not used.
- **API key:** read from the `PRESAGE_API_KEY` environment variable and passed to the SDK in memory. It is never written to disk or logged.

## Requirements
- Node.js 20+ (tested on Node 24), npm
- Linux x64/arm64 (glibc 2.35+: Ubuntu 22.04+, Debian 12+), macOS Apple Silicon, or Windows x64
- **Linux needs a Vulkan driver.** The SmartSpectra expression model runs on Vulkan. On a machine without a GPU, install the Mesa software Vulkan driver: `sudo apt-get install -y mesa-vulkan-drivers` (provides lavapipe). Without it the SDK stops with `Vulkan is not available: vkCreateInstance failed`.
- A webcam for live mode. For breathing, keep the camera still, use good light, and keep the face and upper chest in frame.
- A free SmartSpectra API key from <https://physiology.presagetech.com>.

## Setup
~~~bash
git clone https://github.com/jackvvo2/hands-free-pass   # not published yet
cd hands-free-pass
npm install          # pulls @smartspectra/node-sdk 3.5.0 and its native runtime
npm run build        # bundles the renderer (esbuild) into src/renderer/app.bundle.js

export PRESAGE_API_KEY=...   # your key; do not commit it
npm start                    # live webcam mode
~~~

### Recorded-video replay (no webcam needed)
The SmartSpectra SDK can read a pre-recorded MP4 through `useFile()`. The app uses this for development and for machines without a camera:
~~~bash
npm run replay -- /path/to/clip.mp4
~~~
Replay mode shows a **REPLAY** badge and keeps the indicator at **CAMERA OFF**, because no live camera is used.

How replay works: `useFile()` cannot open video files inside the Electron binary on our Linux box, but it works in plain Node. So Electron starts `src/sdk-file-worker.js` in a separate **system `node`** process (`child_process.spawn('node', ...)`, never `process.execPath`). The worker runs the real SmartSpectra SDK on the file and streams JSON-lines events (`processingStatus`, `validationStatus`, `metrics`, `error`, `ended`) to the main process, which forwards normalized samples to the UI. Sending `stop` on the worker's stdin, or quitting the app, shuts the SDK down cleanly. Set `HFP_NODE_BIN` to choose a specific node binary, and `HFP_REPLAY_PACE=fast` to process faster than real time. The live webcam path is unchanged.

End-to-end replay check inside Electron:
```bash
npm run build
PRESAGE_API_KEY=... xvfb-run -a npx electron test/replay.electron.js /path/to/clip.mp4 /path/to/screenshot.png
```

## Tests
~~~bash
npm test             # unit tests: consent, indicator, keyboard, slow breath, smile confirm, debounce, lockout, protobuf decoding, invariants
npm run test:ui      # real Electron UI checks + screenshots at 1440x900, 768x1024, 390x844 (needs xvfb on headless Linux)
npm run replay:trace -- fixtures/replay-slow-breath-smile.json   # offline signal replay through the state machine
~~~
The replay fixtures are **synthetic** SmartSpectra-shaped traces for testing the state machine. They are not SDK output.

To run the real SDK headless on a recorded clip and save its signal trace (numbers only):
~~~bash
PRESAGE_API_KEY=... node tools/sdk-smoke.js clip.mp4 trace.json
node tools/replay.js trace.json
~~~

## Project layout
~~~
src/core/            tickets, consent gate + camera indicator, keyboard map, slow-breath detector,
                     smile-confirm detector, signal -> action state machine (browser + Node)
src/smartspectra/    normalize.js (SDK protobuf -> plain samples), adapter.js (real SDK, headless),
                     file-worker-bridge.js (Electron -> system-node worker bridge)
src/sdk-file-worker.js  system-node worker: real SDK useFile() -> JSON-lines events
src/main/            Electron main: SDK IPC host, consent-gated camera permission, replay mode
src/preload/         SmartSpectra preload bridge + minimal app bridge
src/renderer/        kitchen display UI (index.html, styles.css, app.js)
tools/               replay.js (offline harness), make-fixtures.js (synthetic traces), sdk-smoke.js (real SDK on a file)
fixtures/            synthetic replay traces
test/                node:test unit tests, invariants, Electron UI test
~~~

## SmartSpectra integration notes (SDK 3.5.0)
- Package: `@smartspectra/node-sdk` (pure-FFI binding over the native C++ runtime; `darwin-arm64`, `linux-x64`, `linux-arm64`, `win32-x64`).
- Live mode uses the Electron renderer SDK (`@smartspectra/node-sdk/renderer`) with `bindSmartSpectraIpc(win)` in main and `@smartspectra/node-sdk/preload` in the preload. The SDK opens the camera and emits `streamAvailable` for the preview.
- Electron's preload sandbox must be off (`sandbox: false`, `contextIsolation: true`) so the preload can `require()` the SmartSpectra preload module.
- Requested metrics: breathing bundle (`CHEST_BREATHING`, `ABDOMEN_BREATHING`, `BREATHING_RATE`) plus face bundle (`FACE_LANDMARKS`, `BLINKING`, `TALKING`, `EXPRESSIONS`).
- Metrics arrive as protobuf buffers and are decoded with `decodeMetrics` from `@smartspectra/node-sdk/messages`. Each event carries cumulative samples, so the app de-duplicates by timestamp.

## License
Apache-2.0 (see [LICENSE](LICENSE)). The SmartSpectra SDK is proprietary to Presage Technologies and is used under Presage's Terms of Service.

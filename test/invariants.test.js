'use strict';
// Invariants: zero video storage, consent enforced before camera permission,
// API key never committed, and no medical/diagnosis/treatment claims in app text.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', '.git', 'qa-screens'].includes(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out); else out.push(p);
  }
  return out;
}
const srcFiles = walk(path.join(root, 'src')).filter((f) => /\.(js|html|css)$/.test(f) && !f.endsWith('app.bundle.js'));

test('zero video storage: no recording, capture or frame-writing APIs anywhere in src/', () => {
  const banned = [/MediaRecorder/, /captureStream\s*\(/, /\.toDataURL\s*\(/, /\.toBlob\s*\(/, /createWriteStream/, /indexedDB/, /localStorage/, /sessionStorage/, /showSaveFilePicker/, /desktopCapturer/];
  for (const f of srcFiles) {
    const s = fs.readFileSync(f, 'utf8');
    for (const re of banned) assert.ok(!re.test(s), path.relative(root, f) + ' contains ' + re);
  }
  // The renderer never touches the filesystem at all.
  for (const f of srcFiles.filter((x) => x.includes(path.join('src', 'renderer')) || x.includes(path.join('src', 'core')))) {
    assert.ok(!/require\(['"]fs['"]\)|node:fs/.test(fs.readFileSync(f, 'utf8')), f + ' uses fs');
  }
  // The main process writes nothing except what Electron itself does.
  const main = fs.readFileSync(path.join(root, 'src/main/electron-main.js'), 'utf8');
  assert.ok(!/writeFile|appendFile/.test(main));
});

test('camera permission is granted only after in-app consent, video-only, local page only', () => {
  const main = fs.readFileSync(path.join(root, 'src/main/electron-main.js'), 'utf8');
  assert.match(main, /callback\(consentGranted && permission === 'media' && cameraOnly && url\.startsWith\('file:\/\/'\)\)/);
  assert.match(main, /let consentGranted = false;/);
  const app = fs.readFileSync(path.join(root, 'src/renderer/app.js'), 'utf8');
  assert.match(app, /consent\.assertCanStartCamera\(\)/);
});

test('API key comes from env only and is not hard-coded or committed', () => {
  for (const f of walk(root)) {
    const s = fs.readFileSync(f, 'utf8');
    assert.ok(!/PRESAGE_API_KEY\s*[:=]\s*['"][A-Za-z0-9]{16,}['"]/.test(s), f + ' hard-codes a key');
  }
  const gi = fs.readFileSync(path.join(root, '.gitignore'), 'utf8');
  assert.match(gi, /^\.env/m);
  assert.match(gi, /\*api_key\*/);
});

test('no medical / diagnosis / treatment claims in UI, code, or README', () => {
  const banned = /\b(diagnos\w*|treat(s|ment|ing)?|clinical|patient|disease|medical device|symptom\w*|health monitor\w*|stress level|anxiety)\b/i;
  const files = [...srcFiles, path.join(root, 'README.md')].filter((f) => fs.existsSync(f));
  for (const f of files) {
    const s = fs.readFileSync(f, 'utf8');
    const m = s.match(banned);
    assert.ok(!m, path.relative(root, f) + ' contains claim word: ' + (m && m[0]));
  }
});

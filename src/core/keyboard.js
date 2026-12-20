/* Hands-Free Pass — keyboard. Apache-2.0. Works in Node (CommonJS) and the browser. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else { root.HFP = root.HFP || {}; root.HFP.keyboard = factory(); }
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // Full keyboard fallback. Works whether or not the camera is used.
  const KEYMAP = {
    ' ': 'next', Spacebar: 'next', ArrowRight: 'next',
    Enter: 'bump',
    r: 'recall', R: 'recall',
    Escape: 'stop-camera',
    '?': 'help',
  };
  function actionForKey(ev) {
    if (!ev) return null;
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return null;
    const tag = ev.target && ev.target.tagName ? String(ev.target.tagName).toLowerCase() : '';
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return null;
    if ((ev.key === ' ' || ev.key === 'Enter') && tag === 'button' && ev.type === 'keydown') return null; // let focused buttons activate natively
    return KEYMAP[ev.key] || null;
  }
  return { KEYMAP, actionForKey };

}));

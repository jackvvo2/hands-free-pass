/* Hands-Free Pass — tickets. Apache-2.0. Works in Node (CommonJS) and the browser. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else { root.HFP = root.HFP || {}; root.HFP.tickets = factory(); }
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // Fictional demo orders for "Harbor & Grain Kitchen Pass". No real customer data.
  const DEMO_ORDERS = [
    { id: 'A-101', channel: 'Counter', items: [{ qty: 2, name: 'Grain Bowl', note: 'extra lemon' }, { qty: 1, name: 'Oat Flat White' }] },
    { id: 'A-102', channel: 'Online', items: [{ qty: 1, name: 'Smoked Tofu Bahn Mi' }, { qty: 1, name: 'Ginger Kombucha' }] },
    { id: 'A-103', channel: 'Counter', items: [{ qty: 3, name: 'Miso Mushroom Toast', note: 'no chili' }] },
    { id: 'A-104', channel: 'Delivery', items: [{ qty: 1, name: 'Harbor Chowder' }, { qty: 2, name: 'Rye Roll' }] },
    { id: 'A-105', channel: 'Online', items: [{ qty: 2, name: 'Sesame Soba Salad' }, { qty: 1, name: 'Matcha Latte' }] },
    { id: 'A-106', channel: 'Counter', items: [{ qty: 1, name: 'Roasted Carrot Plate', note: 'dressing on side' }] },
    { id: 'A-107', channel: 'Delivery', items: [{ qty: 4, name: 'Breakfast Grain Pot' }] },
  ];

  class TicketQueue {
    constructor(orders, now) {
      this.now = now || (() => Date.now());
      this.reset(orders);
    }
    reset(orders) {
      const src = orders || DEMO_ORDERS;
      const t0 = this.now();
      this.tickets = src.map((o, i) => ({ ...o, items: o.items.map((x) => ({ ...x })), receivedAt: t0 - (src.length - i) * 45000, state: 'open', bumpedAt: null }));
      this.selected = this.tickets.length ? 0 : -1;
      this.history = []; // bumped ticket indexes, most recent last
      this.lastAction = null;
    }
    openIndexes() { return this.tickets.map((t, i) => (t.state === 'open' ? i : -1)).filter((i) => i >= 0); }
    current() { return this.selected >= 0 ? this.tickets[this.selected] : null; }
    _log(action, source, index) { this.lastAction = { action, source, index, at: this.now() }; }
    select(index, source) {
      if (index < 0 || index >= this.tickets.length) return false;
      this.selected = index;
      this._log('select', source || 'ui', index);
      return true;
    }
    // Move selection to the next OPEN ticket (wraps around). Does not change ticket state.
    next(source) {
      const open = this.openIndexes();
      if (!open.length) { this._log('next-none', source, -1); return null; }
      const after = open.find((i) => i > this.selected);
      this.selected = after !== undefined ? after : open[0];
      this._log('next', source, this.selected);
      return this.current();
    }
    // Confirm/bump the selected ticket: mark done, then move to the next open ticket.
    bump(source) {
      const t = this.current();
      if (!t || t.state !== 'open') { this._log('bump-none', source, this.selected); return null; }
      const idx = this.selected;
      t.state = 'bumped';
      t.bumpedAt = this.now();
      this.history.push(idx);
      this._log('bump', source, idx);
      const open = this.openIndexes();
      if (open.length) {
        const after = open.find((i) => i > idx);
        this.selected = after !== undefined ? after : open[0];
      }
      return t;
    }
    // Recall: bring back the most recently bumped ticket and select it.
    recall(source) {
      const idx = this.history.pop();
      if (idx === undefined) { this._log('recall-none', source, -1); return null; }
      const t = this.tickets[idx];
      t.state = 'open';
      t.bumpedAt = null;
      this.selected = idx;
      this._log('recall', source, idx);
      return t;
    }
    counts() {
      const open = this.openIndexes().length;
      return { open, bumped: this.tickets.length - open, total: this.tickets.length };
    }
  }
  return { TicketQueue, DEMO_ORDERS };

}));

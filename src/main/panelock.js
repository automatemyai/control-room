"use strict";
// One typing lock per pane, shared by everything in main that sends keys to an agent (composer.js: sends, Stop,
// mode; answerer.js: dialog answers). Two sends, or a send and a dialog answer, never interleave their keys: the
// second is refused at once with the first's reason, never queued behind it.

class PaneLocks {
  constructor() { this.held = new Map(); } // key -> what holds it ("send" | "answer")

  // fn runs while this pane is held; refuse(what) builds the error thrown when it is already held.
  async with(key, what, fn, refuse) {
    if (this.held.has(key)) throw refuse(this.held.get(key));
    this.held.set(key, what);
    try { return await fn(); } finally { this.held.delete(key); }
  }
}

module.exports = { PaneLocks };

"use strict";
// The flush-delayed clock (SPEC "Flush view", "Phone · Lock-screen alerts"): when each lane IN THIS FLUSH went into
// needs-you, and the user's last click anywhere in the app. lib/alerts.js stuckKeys reads both: 15 minutes with no click
// since the episode began = "Flush N is waiting on you". Nothing here sends anything. Episodes are kept in the store
// (flushWaits) so a restart mid-episode keeps its start.

class WaitClock {
  // opts: { now(), saved: { key: { start } }, save(episodes)? }
  constructor(opts) {
    this.o = opts;
    this.episodes = {};
    for (const [k, e] of Object.entries(opts.saved || {})) if (e && Number.isFinite(e.start)) this.episodes[k] = { start: e.start };
    this.clickAt = 0;
  }

  click(at = this.o.now()) { this.clickAt = Math.max(this.clickAt, at); }

  // Called about once a second. needs: { key: true } for agents in needs-you that are IN THIS FLUSH.
  tick(needs) {
    const now = this.o.now();
    let changed = false;
    for (const k of Object.keys(this.episodes)) if (!needs[k]) { delete this.episodes[k]; changed = true; } // episode over
    for (const k of Object.keys(needs)) if (needs[k] && !this.episodes[k]) { this.episodes[k] = { start: now }; changed = true; }
    if (changed && this.o.save) this.o.save({ ...this.episodes });
    return changed;
  }
}

module.exports = { WaitClock };

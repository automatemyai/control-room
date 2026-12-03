"use strict";
// The events log (hooks/cr-hook.mjs appends to it from every session, even while the app is closed). Rotated only at
// app start, once read to its end and past `rotateBytes`. A hook can append between the size check and the rename
// (or have its file open across the rename), so those lines land in the rotated file: after renaming, the rotated
// file keeps being read from the old offset, ahead of the new file, for `drainMs`, so no event is lost.

const fs = require("fs");
const { LineTailer } = require("./tailer");

const DRAIN_MS = 5000;

// opts: { offset, rotateBytes, drainMs, now, beforeRename (tests only: a hook appending in the race window) }.
// → { poll() → { lines }, committedOffset, rotated }
function openEventLog(file, { offset = 0, rotateBytes, drainMs = DRAIN_MS, now = Date.now, beforeRename = null } = {}) {
  let start = offset, drain = null, drainUntil = 0, rotated = false;
  try {
    const st = fs.statSync(file);
    if (st.size > rotateBytes && offset === st.size) {
      if (beforeRename) beforeRename();
      const old = file.replace(/\.jsonl$/, ".1.jsonl");
      fs.renameSync(file, old);
      drain = new LineTailer(old, { offset });
      drainUntil = now() + drainMs;
      start = 0;
      rotated = true;
    }
  } catch { /* no file yet */ }
  const main = new LineTailer(file, { offset: start });
  return {
    rotated,
    async poll() {
      const lines = [];
      if (drain) {
        lines.push(...(await drain.poll()).lines);
        if (now() >= drainUntil) drain = null; // read once more after the window closed, then dropped
      }
      lines.push(...(await main.poll()).lines);
      return { lines };
    },
    get committedOffset() { return main.committedOffset; },
  };
}

module.exports = { openEventLog };

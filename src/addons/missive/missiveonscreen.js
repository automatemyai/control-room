"use strict";
// Main's side of "Missive on screen" (SPEC "Inbox" › Missive on screen): every 3 s, only while a Control Room window is
// visible, the Mac only, and the setting on, one osascript run of lib-onscreen.js SCRIPT (CoreGraphics' window
// list: owner names and layers only, never a title). One run at a time; a run that errors or times out is "not
// present". A change pushes a snapshot (onChange).

const { execFile } = require("child_process");
const M = require("./lib-onscreen");

const POLL_MS = 3000;
const TIMEOUT_MS = 2500;

// deps: { visible() (a window on screen), enabled() (the setting), onChange(), run?(cb(err, stdout)), platform?, fake? }
function createMissiveOnScreen({ visible = () => false, enabled = () => true, onChange = () => {}, run, platform = process.platform, fake = false } = {}) {
  const exec = run || ((cb) => execFile("/usr/bin/osascript", ["-l", "JavaScript", "-e", M.SCRIPT], { timeout: TIMEOUT_MS, maxBuffer: 1 << 20 }, (err, out) => cb(err, out)));
  let present = false, busy = false, timer = null;

  function set(v) { if (v !== present) { present = v; onChange(); } }

  function tick() {
    if (fake || platform !== "darwin") return;
    if (!enabled() || !visible()) return; // not looked at: keeps the last answer (the page ignores it while the setting is off)
    if (busy) return;
    busy = true;
    try {
      exec((err, out) => { busy = false; set(!err && M.present(out)); });
    } catch { busy = false; set(false); }
  }

  return {
    present: () => present,
    tick,
    start() { if (timer || fake || platform !== "darwin") return; tick(); timer = setInterval(tick, POLL_MS); if (timer.unref) timer.unref(); },
    stop() { clearInterval(timer); timer = null; },
  };
}

module.exports = { createMissiveOnScreen, POLL_MS };

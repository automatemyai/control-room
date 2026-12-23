"use strict";
const { crHome } = require("../lib/home"); // the app's home folder (lib/home.js)
// "Coming up" (SPEC § Background restarter › Coming up): main's reader for lib/comingup.js. The restarter's
// state.json and lane-power.json are read at most every 5 s (cached), this boot once per app run; each tick the words
// of every row are worked out again and a change redraws both doors (a start that took too long has no file change).
// Only while on() (main.js restarterOn): a Mac whose lanes watchdog starts agents never shows it.

const fs = require("fs");
const path = require("path");
const { execFile } = require("child_process");
const C = require("../lib/comingup");
const { readPower } = require("../lib/restarter");

const READ_MS = 5000;

// on(): restarter on; rows(): [{ key, running, pid, name }]; changed(): a row's words changed.
function createComingWatch({ home, on, rows, changed, now = Date.now, run = execFile }) {
  const stateFile = path.join(crHome(home), "restarter", "state.json");
  const powerFile = path.join(crHome(home), "lane-power.json");
  let boot = null, st = null, power = null, readAt = 0, last = {};
  run("/usr/sbin/sysctl", ["-n", "kern.boottime"], { timeout: 5000 }, (err, out) => { if (!err) boot = C.bootOf(out); });
  const read = () => {
    if (now() - readAt < READ_MS) return;
    readAt = now();
    try { st = JSON.parse(fs.readFileSync(stateFile, "utf8")); } catch { st = null; }
    let txt = ""; try { txt = fs.readFileSync(powerFile, "utf8"); } catch { txt = ""; }
    power = readPower(txt);
  };
  const compute = () => {
    if (!on()) return {};
    read();
    const out = {};
    for (const r of rows()) { const c = C.of({ now: now(), boot, st, power, row: r, name: r.name }); if (c) out[r.key] = c; }
    return out;
  };
  const tick = () => {
    const next = compute();
    if (JSON.stringify(next) !== JSON.stringify(last)) { last = next; changed(); }
  };
  return { tick, of: (key) => last[key] || null, start: () => setInterval(tick, READ_MS) };
}

module.exports = { createComingWatch, READ_MS };

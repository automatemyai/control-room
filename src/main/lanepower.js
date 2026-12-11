"use strict";
// Settings › Quit and restart (SPEC "Quit and restart"): this Mac's two choices, mirrored to
// ~/.control-room/lane-power.json for the lanes watchdog, which alone starts and stops lanes and reads this file each
// tick and at boot. Control Room only writes it. Shape: { whenQuit: "keep"|"stop", afterRestart: "resume"|"wait",
// remoteControl?: "on"|"off", remoteControlAgents?: { key: "on"|"off" }, changedAt: ISO }; no file or a bad value =
// keep + resume (the watchdog's default), Remote Control as before the setting. Atomic: temp file + rename, mode 600.

const fs = require("fs");
const path = require("path");
const { powerPick, rcPick } = require("../lib/settingsmenu");

const KEYS = Object.freeze(["lanesWhenQuit", "lanesAfterRestart", "remoteControl", "remoteControlAgents"]);

function lanePowerBody(settings, now = new Date()) {
  // Remote Control (SPEC "Remote Control"): written only once chosen, so a reader with no such key keeps its old ways.
  const rc = rcPick(settings);
  return { ...powerPick(settings), ...(rc.app ? { remoteControl: rc.app } : {}), ...(Object.keys(rc.by).length ? { remoteControlAgents: rc.by } : {}), changedAt: now.toISOString() };
}

// settings: the app's settings. force false: write only when either choice was ever made (an untouched Mac keeps no
// file, which already means keep + resume). → true when written.
function writeLanePower(file, settings, { io = fs, now = () => new Date(), force = true } = {}) {
  const s = settings || {};
  if (!force && !KEYS.some((k) => s[k] !== undefined)) return false;
  const tmp = file + ".tmp";
  try {
    io.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    io.writeFileSync(tmp, JSON.stringify(lanePowerBody(s, now()), null, 1) + "\n", { mode: 0o600 });
    io.renameSync(tmp, file);
    return true;
  } catch { return false; }
}

module.exports = { KEYS, lanePowerBody, writeLanePower };

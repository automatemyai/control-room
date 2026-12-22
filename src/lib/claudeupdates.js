"use strict";
// Settings › Claude Code updates (SPEC "Settings menu"): Off / Stable / Latest, the pure half. Control Room's setting
// decides whether and from which channel Claude Code updates itself, so nobody edits ~/.claude/settings.json by hand.
// It writes only Claude Code's own keys (measured on 2.1.352; code.claude.com/docs/en/setup):
//   autoUpdatesChannel  "latest" (Claude Code's default when unset) | "stable" (about a week behind, skips regressions)
//   minimumVersion      a floor: moving latest → stable sets it to the installed version, so stable never downgrades
//   env.DISABLE_AUTOUPDATER "1"  off: only the background update stops (DISABLE_UPDATES blocks every update; read as
//                       off too, and cleared when an update channel is chosen, since this setting owns updates)
// Main reads and writes the file (src/main/claudeupdates.js); nothing here touches a file.

const { compareVersions } = require("./selfcheck");

const PICKS = ["off", "stable", "latest"];
const DEFAULT_PICK = "stable"; // Control Room's default (his ruling 2026-12-22 4:55 PM); Claude Code's own is "latest"
const OFF_KEYS = ["DISABLE_AUTOUPDATER", "DISABLE_UPDATES"];
const CHANNEL_URL = {
  stable: "https://downloads.claude.ai/claude-code-releases/stable",
  latest: "https://downloads.claude.ai/claude-code-releases/latest",
};

const isObj = (o) => !!o && typeof o === "object" && !Array.isArray(o);
// An env value that turns a switch on: Claude Code reads any non-empty value except "0" / "false".
const truthy = (v) => v !== undefined && v !== null && v !== "" && !/^(0|false)$/i.test(String(v).trim());
const envOf = (s) => (isObj(s) && isObj(s.env) ? s.env : {});

// settings: ~/.claude/settings.json parsed (null / junk = an empty file) → "off" | "stable" | "latest", what Claude
// Code does now. Unset channel = Claude Code's default, "latest".
function updatesPick(s) {
  const env = envOf(s);
  if (OFF_KEYS.some((k) => truthy(env[k]))) return "off";
  return isObj(s) && s.autoUpdatesChannel === "stable" ? "stable" : "latest";
}

// True when nobody chose yet: no channel key and no off switch. Main writes DEFAULT_PICK once in that case.
function updatesUnset(s) {
  const env = envOf(s);
  return !(isObj(s) && typeof s.autoUpdatesChannel === "string" && s.autoUpdatesChannel) && !OFF_KEYS.some((k) => k in env);
}

// The channel a version check and an update compare against: off follows stable (what a manual update would bring).
const channelOf = (pick) => (pick === "latest" ? "latest" : "stable");
const channelUrl = (pick) => CHANNEL_URL[channelOf(pick)];

// → a new settings object with pick applied; every other key (hooks, permissions, other env) kept as it was.
// installed: the running Claude Code version ("2.1.352"), null when unknown. Moving from latest to stable raises
// minimumVersion to it (never lowers an existing higher floor), so stable does not roll the copy back.
function updatesPatch(s, pick, installed = null) {
  if (!PICKS.includes(pick)) throw new Error(`unknown updates pick: ${pick}`);
  const before = isObj(s) ? s : {};
  const out = JSON.parse(JSON.stringify(before));
  const hadEnv = isObj(before.env);
  const env = hadEnv ? out.env : {};
  if (pick === "off") {
    env.DISABLE_AUTOUPDATER = "1";
    out.env = env;
    return out;
  }
  for (const k of OFF_KEYS) delete env[k];
  if (hadEnv) {
    // An env this setting emptied goes; one that was already empty, or still holds other keys, stays.
    if (!Object.keys(env).length && Object.keys(before.env).every((k) => OFF_KEYS.includes(k)) && Object.keys(before.env).length) delete out.env;
  }
  const was = isObj(before) && before.autoUpdatesChannel === "stable" ? "stable" : "latest";
  out.autoUpdatesChannel = pick;
  if (pick === "stable" && was === "latest" && installed && /^\d+\.\d+\.\d+/.test(installed)) {
    const floor = typeof before.minimumVersion === "string" ? before.minimumVersion : null;
    if (!floor || compareVersions(installed, floor) > 0) out.minimumVersion = installed;
  }
  return out;
}

module.exports = { PICKS, DEFAULT_PICK, CHANNEL_URL, updatesPick, updatesUnset, channelOf, channelUrl, updatesPatch };

"use strict";
// Which Claude Code this Mac runs, and whether it keeps itself up to date (the pure rules: lib/onboard.js claudeBins,
// installState). ~/.claude.json is read only for its install keys, and only again when its time changes (it is ~200 KB
// and Claude Code rewrites it often). Nothing here writes.

const fs = require("fs");
const os = require("os");
const path = require("path");
const OB = require("../lib/onboard");
const { findBin } = require("../lib/signalcheck");

const HOME = os.homedir();
const CLAUDE_JSON = path.join(HOME, ".claude.json");
const isFile = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } };

let cache = { mtime: -1, keys: null };
function installKeys(file = CLAUDE_JSON) {
  let mtime;
  try { mtime = fs.statSync(file).mtimeMs; } catch { return null; }
  if (mtime !== cache.mtime) {
    let keys = null;
    try { const j = JSON.parse(fs.readFileSync(file, "utf8")); keys = { installMethod: j.installMethod, autoUpdates: j.autoUpdates, autoUpdatesProtectedForNative: j.autoUpdatesProtectedForNative }; } catch { keys = null; }
    cache = { mtime, keys };
  }
  return cache.keys;
}

const claudeBins = () => OB.claudeBins(HOME, installKeys());
const findClaude = (env = process.env) => findBin(claudeBins(), "claude", { env, isFile });

// → { bin, ok, why } (lib/onboard.js installState).
function install(env = process.env) {
  const bin = findClaude(env);
  let realBin = null;
  try { realBin = bin ? fs.realpathSync(bin) : null; } catch { realBin = null; }
  return { bin, ...OB.installState({ realBin, claudeJson: installKeys(), env, home: HOME }) };
}

module.exports = { claudeBins, findClaude, install, installKeys };

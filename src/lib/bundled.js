// Programs that ship inside the app (scripts/bundle-tmux.mjs), so a copy installed from the disk image needs no
// Homebrew. Each is the LAST choice: a tmux the user already has wins, so the app and their agents talk to one server.
// execPath = the app's own binary (Contents/MacOS/<name>), the same when it runs as node (ELECTRON_RUN_AS_NODE).
const path = require("path");

const bundledTmux = (execPath) => path.resolve(path.dirname(String(execPath || "")), "..", "Helpers", "tmux");

// The tmux to run: the usual folders and the PATH first (signalcheck findBin), then the app's own, else null.
function pickTmux(fixed, deps) {
  const { findBin } = require("./signalcheck");
  const own = bundledTmux(deps.execPath);
  return findBin(fixed, "tmux", deps) || (deps.isFile(own) ? own : null);
}

// The speech helper (scripts/build-app.mjs compiles build/dictate.swift there; main/dictate.js runs it).
const bundledDictate = (execPath) => path.resolve(path.dirname(String(execPath || "")), "..", "Helpers", "dictate");

module.exports = { bundledTmux, pickTmux, bundledDictate };

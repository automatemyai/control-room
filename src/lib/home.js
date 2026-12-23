"use strict";
// Where the app keeps its own files (SPEC "The move: one helper finds the folders"). Two folders, each under two names:
//   the home folder      ~/.control-room                            → ~/.switchboard once this Mac has moved
//   the settings folder  ~/Library/Application Support/Control Room → …/Switchboard   once this Mac has moved
// The new name counts ONLY when the move left its mark inside (MARK): a folder some other program happens to call
// "Switchboard" is never taken for ours. No Mac has the mark until the move writes it, so until then every caller
// gets the old folder, exactly as when each spelled it by hand. Node only (fs): never loaded by a page.
const fs = require("fs");
const os = require("os");
const path = require("path");

const OLD_HOME = ".control-room", NEW_HOME = ".switchboard";
const OLD_DATA = "Control Room", NEW_DATA = "Switchboard";
const MARK = "switchboard-home.json"; // written by the move into each new folder, last, once the folder is whole
const SCHEMES = ["controlroom", "switchboard"]; // deep links: both read (lib/deeplink.js), on a moved Mac and an unmoved one

const marked = (dir, exists) => { try { return !!exists(path.join(dir, MARK)); } catch { return false; } };

// The home folder under `home` (default: this user's). `exists` is for tests.
function crHome(home = os.homedir(), exists = fs.existsSync) {
  const moved = path.join(home, NEW_HOME);
  return marked(moved, exists) ? moved : path.join(home, OLD_HOME);
}
// A path inside it.
const crPath = (...parts) => path.join(crHome(), ...parts);

// The moved settings folder under Electron's appData, or null when this Mac has not moved (main then leaves Electron's
// own choice alone: app.setPath is called only for a moved Mac).
function movedDataDir(appData, exists = fs.existsSync) {
  const moved = path.join(String(appData || ""), NEW_DATA);
  return appData && marked(moved, exists) ? moved : null;
}

module.exports = { OLD_HOME, NEW_HOME, OLD_DATA, NEW_DATA, MARK, SCHEMES, crHome, crPath, movedDataDir };

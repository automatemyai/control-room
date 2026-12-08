"use strict";
// Folder access (SPEC "Folder access"): the agents run under Control Room (tmux is its child), so macOS charges their
// reads of Desktop, Documents and Downloads to the app and asks mid-work, on a screen nobody may be watching, while the
// agent waits. Reading each folder here, on the user's click only, brings those asks forward. Used by the first-open
// page (onboard.js), the self-check card and Settings › Folder access on any copy. Nothing here runs on its own: a read
// that nobody clicked would raise the very ask it exists to prevent.

const path = require("path");

const FOLDERS = [["desktop", "Desktop"], ["documents", "Documents"], ["downloads", "Downloads"]];
const FOLDER_SETTINGS = "x-apple.systempreferences:com.apple.preference.security?Privacy_FilesAndFolders";
const empty = () => ({ desktop: null, documents: null, downloads: null });

// One readdir per folder, in turn (so macOS asks one at a time): true = opened (or the folder isn't there: nothing to
// ask about), false = EPERM/EACCES (macOS said no and won't ask again), null = some other error. onEach(key, value)
// after each read, so a page can tick them off as the user answers.
async function askFolders(readDir, home, onEach = () => {}) {
  const out = empty();
  for (const [key, name] of FOLDERS) {
    out[key] = await readDir(path.join(home, name)).then(() => true,
      (e) => (e && e.code === "ENOENT" ? true : e && (e.code === "EPERM" || e.code === "EACCES") ? false : null));
    onEach(key, out[key]);
  }
  return out;
}

const names = (folders, want) => FOLDERS.filter(([k]) => folders && folders[k] === want).map(([, n]) => n);

// The stored result ({ at, folders } | null) → "allowed" | "blocked" | "unasked".
function stateOf(stored) {
  const f = stored && stored.folders;
  if (!f) return "unasked";
  if (names(f, false).length) return "blocked";
  return FOLDERS.every(([k]) => f[k] === true) ? "allowed" : "unasked";
}

module.exports = { FOLDERS, FOLDER_SETTINGS, empty, askFolders, names, stateOf };

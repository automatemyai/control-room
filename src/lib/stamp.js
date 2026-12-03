"use strict";
// Build stamps (SPEC "Updates"): `npm run install-app` writes one into the installed app (Resources/app/build.json);
// main compares it with the stamp it started with and offers one Update (a relaunch), never acting by itself.
// A stamp: { id, builtAt, folders: { lib, main, phone, renderer, package }, files: { "main/main.js": hash, … } }.
// Paths are relative to src/, plus package.json and package-lock.json (folder "package": main's run-time packages).
// Node only (build-app.mjs and main); no page loads it.

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const ROOT_FILES = ["package.json", "package-lock.json"];
const PAGE_FOLDERS = ["lib", "phone", "renderer"]; // what the phone page is served from (server.js DIRS)

const hash = (s) => crypto.createHash("sha256").update(s).digest("hex").slice(0, 16);
const folderOf = (rel) => (rel.includes("/") ? rel.slice(0, rel.indexOf("/")) : "package");
const sumOf = (files, keep = () => true) => hash(Object.keys(files).filter(keep).sort().map((k) => `${k}:${files[k]}\n`).join(""));

// Every file under root/src (dot files skipped) and the two package files: { rel: hash of its bytes }.
function readTree(root) {
  const files = {};
  const walk = (dir, rel) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.name.startsWith(".")) continue;
      const r = rel ? `${rel}/${e.name}` : e.name, abs = path.join(dir, e.name);
      if (e.isDirectory()) walk(abs, r); else if (e.isFile()) files[r] = hash(fs.readFileSync(abs));
    }
  };
  walk(path.join(root, "src"), "");
  for (const f of ROOT_FILES) { try { files[f] = hash(fs.readFileSync(path.join(root, f))); } catch { /* not there */ } }
  return files;
}

function makeStamp(files, builtAt = Date.now()) {
  const folders = {};
  for (const f of new Set(Object.keys(files).map(folderOf))) folders[f] = sumOf(files, (k) => folderOf(k) === f);
  return { id: sumOf(files), builtAt, folders, files };
}

// A stamp read back from build.json, or null when it is missing or not one.
function parseStamp(text) {
  try {
    const s = JSON.parse(text);
    return s && typeof s.id === "string" && s.id && s.files && typeof s.files === "object" ? s : null;
  } catch { return null; }
}

// The folders whose hash differs (either side missing one counts), sorted.
function changedFolders(a, b) {
  const fa = (a && a.folders) || {}, fb = (b && b.folders) || {};
  return [...new Set([...Object.keys(fa), ...Object.keys(fb)])].filter((k) => fa[k] !== fb[k]).sort();
}

// The files added, removed or changed between two stamps, sorted.
function changedFiles(a, b) {
  const fa = (a && a.files) || {}, fb = (b && b.files) || {};
  return [...new Set([...Object.keys(fa), ...Object.keys(fb)])].filter((k) => fa[k] !== fb[k]).sort();
}

// What the Mac's window may offer for the installed stamp:
//   "relaunch": anything changed since main started (running). Page code too: a window reload would run new page code
//     against the old main, whose IPC may not have what it calls (ruled 2026-11-05 6:09 PM CST: an Update that only
//     reloaded the window left the next one with nothing to answer it), so the Mac always relaunches;
//   "none": nothing new, or no stamp (a dev run from the repo has none).
// windowStamp and mainFiles are accepted and ignored (kept so callers need not change).
function updateKind({ running, installed }) {
  if (!running || !installed) return "none";
  return running.id !== installed.id ? "relaunch" : "none";
}

// The id of the code the phone page is served (lib, phone, renderer): its pill compares the one its page was served
// with against this. null without a stamp.
function pageId(stamp) {
  if (!stamp || !stamp.folders) return null;
  return hash(PAGE_FOLDERS.map((f) => `${f}:${stamp.folders[f] || ""}\n`).join(""));
}

module.exports = { readTree, makeStamp, parseStamp, changedFolders, changedFiles, updateKind, pageId, folderOf };

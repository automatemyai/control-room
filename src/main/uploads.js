"use strict";
const { crHome } = require("../lib/home"); // the app's home folder (lib/home.js)
// Files attached in a composer: saved under ~/.control-room/uploads/<date>/ and typed into the message as an
// absolute path (Claude Code reads a path in a prompt). Dropped or picked files are copied there; pasted
// data (no path) is written there. Names are reduced to safe characters so the path needs no quoting.

const fs = require("fs");
const path = require("path");
const os = require("os");

const ROOT = path.join(crHome(os.homedir()), "uploads");
const MAX_COPY = 200 << 20; // larger files are referenced where they are, not copied
const MAX_BLOB = 50 << 20;

function safeName(name) {
  const base = path.basename(String(name || "file")).normalize("NFKD").replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[-.]+/, "");
  return (base || "file").slice(0, 120);
}

function dayDir(now = new Date()) {
  const d = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const dir = path.join(ROOT, d);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

function freePath(dir, name) {
  const ext = path.extname(name), stem = name.slice(0, name.length - ext.length);
  for (let i = 0; i < 1000; i++) {
    const p = path.join(dir, i ? `${stem}-${i}${ext}` : name);
    if (!fs.existsSync(p)) return p;
  }
  return path.join(dir, `${stem}-${Date.now()}${ext}`);
}

// A path to type into the prompt; quoted only when it holds a space (original location of a big file).
function promptPath(p) { return /\s/.test(p) ? `"${p}"` : p; }

function copyIn(src) {
  const abs = path.resolve(String(src || ""));
  const st = fs.statSync(abs); // throws for a missing file
  if (!st.isFile()) throw new Error("Only files can be attached.");
  if (st.size > MAX_COPY) return promptPath(abs);
  const dest = freePath(dayDir(), safeName(abs));
  fs.copyFileSync(abs, dest);
  return promptPath(dest);
}

function saveBlob(name, bytes) {
  const buf = Buffer.from(bytes || []);
  if (!buf.length) throw new Error("Empty file.");
  if (buf.length > MAX_BLOB) throw new Error("Pasted file is too large.");
  const dest = freePath(dayDir(), safeName(name || "pasted"));
  fs.writeFileSync(dest, buf, { mode: 0o600 });
  return promptPath(dest);
}

module.exports = { copyIn, saveBlob, safeName, promptPath, ROOT };

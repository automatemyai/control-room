"use strict";
// A secret kept in a file only the user's account can read: core's store for a
// token an add-on is given once in Settings. Each caller passes its own file name; desk keeps its own file (and its
// one-time keychain migration) on top of writePrivate/readPrivate below.
// 🚨 The token is a secret: never logged, never in an error message, the snapshot or a page. Logs name the error code only.

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

// Atomic write, 0600: a temp file in the same dir (created exclusively), chmod 0600, then rename. → true / false.
function writePrivate(dir, name, text, log = () => {}) {
  const tmp = path.join(dir, `.${name}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`);
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(tmp, text, { mode: 0o600, flag: "wx" });
    fs.chmodSync(tmp, 0o600);
    fs.renameSync(tmp, path.join(dir, name));
    return true;
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch { /* not there */ }
    log(`could not save (${(e && e.code) || "error"})`);
    return false;
  }
}

// The file's trimmed text when it is a plain file, the user's, readable by no one else, and `valid(text)`. Never follows
// a link. → { ok: true, token } · { ok: false, none: true } (no file) · { ok: false, why: "not-private" | "invalid" | "unreadable" }
function readPrivate(file, valid, log = () => {}) {
  let fd;
  try { fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0)); } catch (e) {
    if (e && e.code === "ENOENT") return { ok: false, none: true };
    log(`could not read the saved file (${(e && e.code) || "error"})`);
    return { ok: false, why: e && e.code === "ELOOP" ? "not-private" : "unreadable" };
  }
  try {
    const st = fs.fstatSync(fd);
    const mine = typeof process.getuid !== "function" || st.uid === process.getuid();
    if (!st.isFile() || !mine || (st.mode & 0o077)) {
      log("the saved file can be read by other accounts; not read");
      return { ok: false, why: "not-private" };
    }
    const t = fs.readFileSync(fd, "utf8").trim();
    if (!valid(t)) { log("the saved file does not hold a token; ignored"); return { ok: false, why: "invalid" }; }
    return { ok: true, token: t };
  } catch (e) {
    log(`could not read the saved file (${(e && e.code) || "error"})`);
    return { ok: false, why: "unreadable" };
  } finally { try { fs.closeSync(fd); } catch { /* closed */ } }
}

// The store: { exists(), load() → Promise<{ ok, token } | { ok: false, none } | { ok: false, why }>, set(token),
// clear(), peek() → token | null, warm(), state() → "idle" | "ok" | "not-private" | "invalid" | "unreadable" }.
// A failed read is remembered until set/clear, so a count's peek() each tick reads the disk once, not every time.
// deps: { dir, name (the file name, e.g. "mail-api.token"), valid(token) → bool, log(line), onChange() }
function createTokenFile({ dir, name, valid, log = () => {}, onChange = () => {} }) {
  if (!/^[a-z0-9][a-z0-9.-]{0,63}$/.test(String(name || ""))) throw new Error("tokenfile: bad file name");
  const file = path.join(dir, name);
  let cache = null;
  let failed = null; // the last read that gave no token: { ok: false, why }
  let st = "idle";
  const mark = (next) => { if (next !== st) { st = next; try { onChange(); } catch { /* best effort */ } } };
  const exists = () => { try { return fs.lstatSync(file).isFile(); } catch { return false; } };
  function fromFile() {
    if (cache) return { ok: true, token: cache };
    if (failed) return failed;
    const r = readPrivate(file, valid, log);
    if (r.ok) { cache = r.token; st = "ok"; return r; }
    if (r.none) return r;
    failed = r;
    st = r.why;
    return r;
  }
  function load() {
    const was = st;
    const r = fromFile();
    if (st !== was) { try { onChange(); } catch { /* best effort */ } }
    return Promise.resolve(r);
  }
  function set(token) {
    const t = String(token || "").trim();
    if (!valid(t)) return { ok: false, why: "invalid" };
    if (!writePrivate(dir, name, t, log)) return { ok: false, why: "unsaved" };
    cache = t;
    failed = null;
    mark("ok");
    return { ok: true };
  }
  function clear() {
    try { fs.unlinkSync(file); } catch (e) { if (e && e.code !== "ENOENT") { log("could not remove the saved file"); return { ok: false, why: "unremoved" }; } }
    cache = null;
    failed = null;
    mark("idle");
    return { ok: true };
  }
  const peek = () => { const r = fromFile(); return r.ok ? r.token : null; };
  const warm = () => { if (!cache && exists()) load(); };
  return { exists, load, set, clear, peek, warm, state: () => st, file };
}

module.exports = { writePrivate, readPrivate, createTokenFile };

"use strict";
// The linked Macs this Mac holds a pair key for (SPEC "Linked Switchboards" › Pairing).
// 🚨 The keys are secrets: kept in one file in the app's data dir that only the user's account can read (0600, its
// folder 0700; ruled 2026-12-11: a locked file, no keychain, as the desk add-on's link is, since a keychain item asks
// again after every update of a self-signed build). Never store.json, a log, the snapshot or a page. Logs name an
// error's code only. A file found readable by anyone else is locked again before it is used.
// The file is read once, at warm() or the first load(). A file that is there and cannot be read leaves the list
// unknown: nothing is saved over it and every link request is asked to try again.
// deps: { dir, log(line), onChange() }

const fs = require("fs");
const path = require("path");
const L = require("./lib");

const FILE = "link-peers.json";
const UNREAD = "The saved linked Macs can't be read on this Mac, so nothing was changed.";

function createPeerStore({ dir, log = (m) => console.error("link: " + m), onChange = () => {} }) {
  const file = path.join(dir, FILE);
  let cache = null;   // the peers, once a read (or a save) succeeded in this run
  let state = "idle"; // "idle" (not read yet) · "unread" (there, and it could not be read) · "ok"
  const changed = () => { try { onChange(); } catch { /* the push is best effort */ } };

  function write(text) {
    const tmp = file + ".tmp";
    try {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      fs.writeFileSync(tmp, text, { mode: 0o600 });
      fs.chmodSync(tmp, 0o600);
      fs.renameSync(tmp, file);
      return true;
    } catch (e) {
      try { fs.unlinkSync(tmp); } catch { /* not there */ }
      log(`could not save the linked Macs (${(e && e.code) || "error"})`);
      return false;
    }
  }

  function read() {
    if (cache) return;
    const was = state;
    try {
      const st = fs.statSync(file);
      if (st.mode & 0o077) fs.chmodSync(file, 0o600);
      cache = L.parsePeers(JSON.parse(fs.readFileSync(file, "utf8")));
      state = "ok";
    } catch (e) {
      if (e && e.code === "ENOENT") { cache = []; state = "ok"; }
      else { state = "unread"; if (was !== "unread") log(`could not read the linked Macs (${(e && e.code) || "not a list"})`); }
    }
    if (state !== was) changed();
  }

  // → the peers ([] when nothing is saved, or the file could not be read).
  async function load() { read(); return cache || []; }

  // Replaces the saved list. → { ok: true } · { ok: false, error }
  async function save(list) {
    const peers = L.parsePeers(list);
    if (!peers.length) {
      try { fs.unlinkSync(file); } catch (e) { if (e && e.code !== "ENOENT") { log(`could not remove the linked Macs (${e.code || "error"})`); return { ok: false, error: "Could not unlink." }; } }
    } else if (!write(JSON.stringify(peers))) return { ok: false, error: "Could not save the link." };
    cache = peers; state = "ok"; changed();
    return { ok: true };
  }

  // Adds a peer, replacing the row with the same host or name. Needs the list read first, so a save never drops a
  // peer behind a file that could not be read.
  async function add(peer) {
    const p = L.parsePeer(peer);
    if (!p) return { ok: false, error: "Could not save the link." };
    read();
    if (!cache) return { ok: false, error: UNREAD };
    return save([...cache.filter((o) => o.host !== p.host && !L.sameName(o.name, p.name)), p]);
  }
  // A linked Mac's new name (lib.js renameOf made `next` from its row): saved over the row with the same key.
  async function rename(next) {
    const p = L.parsePeer(next);
    read();
    if (!p || !cache) return { ok: false, error: UNREAD };
    if (!cache.some((o) => o.key === p.key)) return { ok: false, error: "That Mac isn't linked." };
    return save(cache.map((o) => (o.key === p.key ? p : o)));
  }
  async function remove(name) {
    read();
    if (!cache) return { ok: false, error: UNREAD };
    if (!cache.some((o) => L.sameName(o.name, name))) return { ok: true };
    return save(cache.filter((o) => !L.sameName(o.name, name)));
  }

  return { file, load, add, rename, remove, warm: read, peers: () => cache || [], state: () => state };
}

module.exports = { createPeerStore, FILE, UNREAD };

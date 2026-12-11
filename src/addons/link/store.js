"use strict";
// The linked Macs this Mac holds a pair key for (SPEC "Linked Control Rooms" › Pairing).
// 🚨 The keys are secrets: kept in one file in the app's data dir, encrypted with Electron's safeStorage (the
// keychain), 0600. Never store.json, a plain file, a log, the snapshot or a page. Logs name an error's code only.
// Only safeStorage's async calls are used: a synchronous one freezes main behind the keychain's dialog. macOS may
// show that dialog on the first unlock after an app update (the item is tied to the exact program that made it).
// Nothing awaits warm(); until the unlock lands, peers() is [] and every link request is refused as unknown.
// deps: { dir, safeStorage (Electron's, or a stand-in in tests), log(line), onChange() }

const fs = require("fs");
const path = require("path");
const L = require("./lib");

const FILE = "link-peers.bin";
const NO_KEYCHAIN = "This Mac's keychain isn't available, so the link wasn't saved.";

function createPeerStore({ dir, safeStorage, log = (m) => console.error("link: " + m), onChange = () => {} }) {
  const file = path.join(dir, FILE);
  let cache = null;  // the peers, once an unlock (or a save) succeeded in this run
  let pending = null;
  let state = "idle"; // "idle" (not tried, or nothing saved) · "trying" · "denied" · "ok"
  let gen = 0;        // bumped by every save: an unlock that started before does not overwrite it
  const changed = () => { try { onChange(); } catch { /* the push is best effort */ } };

  function write(bytes) {
    const tmp = file + ".tmp";
    try {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      fs.writeFileSync(tmp, bytes, { mode: 0o600 });
      fs.chmodSync(tmp, 0o600);
      fs.renameSync(tmp, file);
      return true;
    } catch (e) {
      try { fs.unlinkSync(tmp); } catch { /* not there */ }
      log(`could not save the linked Macs (${(e && e.code) || "error"})`);
      return false;
    }
  }

  // → the peers ([] when nothing is saved, or the keychain refused).
  function load() {
    if (cache) return Promise.resolve(cache);
    if (pending) return pending;
    let buf;
    try { buf = fs.readFileSync(file); } catch (e) {
      if (e && e.code !== "ENOENT") log(`could not read the linked Macs (${e.code || "error"})`);
      else { cache = []; state = "ok"; }
      return Promise.resolve([]);
    }
    const mine = gen;
    state = "trying";
    const p = Promise.resolve().then(() => safeStorage.decryptStringAsync(buf)).then((r) => {
      let list = [];
      try { list = L.parsePeers(JSON.parse(String((r && r.result) || ""))); } catch { log("the saved linked Macs could not be read; ignored"); }
      if (mine === gen) { cache = list; state = "ok"; changed(); }
      return cache || list;
    }, () => { if (mine === gen) { state = "denied"; changed(); } log("could not unlock the linked Macs"); return []; });
    pending = p;
    p.then(() => { if (pending === p) pending = null; });
    return p;
  }

  // Replaces the saved list. → { ok: true } · { ok: false, error }
  async function save(list) {
    const peers = L.parsePeers(list);
    const mine = ++gen;
    if (!peers.length) {
      try { fs.unlinkSync(file); } catch (e) { if (e && e.code !== "ENOENT") { log(`could not remove the linked Macs (${e.code || "error"})`); return { ok: false, error: "Could not unlink." }; } }
      cache = []; state = "ok"; changed();
      return { ok: true };
    }
    let bytes = null;
    try { if (await safeStorage.isAsyncEncryptionAvailable()) bytes = await safeStorage.encryptStringAsync(JSON.stringify(peers)); } catch { bytes = null; }
    if (!bytes) return { ok: false, error: NO_KEYCHAIN };
    if (mine !== gen || !write(bytes)) return { ok: false, error: "Could not save the link." };
    cache = peers; state = "ok"; changed();
    return { ok: true };
  }

  // Adds a peer, replacing the row with the same host. Needs the list unlocked first, so a save never drops a peer
  // the keychain has not given back yet.
  async function add(peer) {
    const p = L.parsePeer(peer);
    if (!p) return { ok: false, error: "Could not save the link." };
    await load();
    if (!cache) return { ok: false, error: "Unlock this Mac's keychain for Control Room, then link again." };
    return save([...cache.filter((o) => o.host !== p.host && !L.sameName(o.name, p.name)), p]);
  }
  async function remove(name) {
    await load();
    if (!cache) return { ok: false, error: "Unlock this Mac's keychain for Control Room, then try again." };
    if (!cache.some((o) => L.sameName(o.name, name))) return { ok: true };
    return save(cache.filter((o) => !L.sameName(o.name, name)));
  }

  return { file, load, add, remove, warm: () => { load().catch(() => {}); }, peers: () => cache || [], state: () => state };
}

module.exports = { createPeerStore, FILE, NO_KEYCHAIN };

"use strict";
// The feeding leaderboard's one store (SPEC "Aquarium events" › Feeding leaderboard): ~/.control-room/aquarium-fed.json,
// kept by main so the Mac's window and the phone count into the same tally. Rules are pure (lib/aquarium.js fedStore /
// fedEat / fedImport). A write goes to a temp file and is renamed over the store; the store it replaces is copied to
// .bak first when it still reads as a tally, so a torn or emptied file never costs the counts: a read takes whichever
// of the two holds more.

const fs = require("fs");
const path = require("path");
const A = require("../lib/aquarium");

const MAX_KEYS = 40, MAX_N = 50;

function createFed({ file, now = () => Date.now(), delay = 400, io = fs } = {}) {
  const bak = file + ".bak";
  let timer = null, dirty = false;

  function readOne(f) {
    try { const raw = JSON.parse(io.readFileSync(f, "utf8")); return raw && typeof raw === "object" ? A.fedStore(raw) : null; } catch { return null; }
  }
  function read() {
    const a = readOne(file), b = readOne(bak);
    if (a && b) return A.fedTotal(b) > A.fedTotal(a) ? { ...b, imported: a.imported || b.imported } : a;
    return a || b || A.fedStore(null);
  }
  let store = read();

  function write() {
    if (timer) { clearTimeout(timer); timer = null; }
    if (!dirty) return true;
    try {
      io.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = file + ".tmp";
      io.writeFileSync(tmp, JSON.stringify(store), { mode: 0o600 });
      const old = readOne(file);
      if (old && A.fedTotal(old) > 0) io.copyFileSync(file, bak);
      io.renameSync(tmp, file);
      dirty = false;
      return true;
    } catch { return false; }   // kept in memory; the next eat tries again
  }
  function later() {
    dirty = true;
    if (delay <= 0) { write(); return; }
    if (!timer) { timer = setTimeout(write, delay); if (timer.unref) timer.unref(); }
  }

  // counts: { key: pellets } from one surface's last moments. Anything malformed is skipped by itself.
  function eat(counts) {
    if (!counts || typeof counts !== "object" || Array.isArray(counts)) return store;
    const at = now(), day = A.centralDay(at);
    let changed = false;
    for (const [key, n] of Object.entries(counts).slice(0, MAX_KEYS)) {
      if (!Number.isInteger(n) || n < 1 || n > MAX_N) continue;
      const next = A.fedEat(store, key, n, day, at);
      if (A.fedTotal(next) !== A.fedTotal(store)) { store = next; changed = true; }
    }
    if (changed) later();
    return store;
  }
  // The app window's old localStorage tally, added once.
  function importOld(old) {
    if (store.imported) return store;
    store = A.fedImport(store, old);
    dirty = true; write();
    return store;
  }

  return { get: () => store, eat, importOld, flush: write };
}

module.exports = { createFed, MAX_N };

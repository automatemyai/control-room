"use strict";
// The notes store (SPEC "Notes"): ~/.control-room/notes.json, kept by main so every door shows one list. Rules are
// pure (lib/notes.js). A write goes to a temp file and is renamed over the store; the store it replaces is copied to
// .bak first when it still reads as a notes store, so a torn file never costs the list: a read takes the file when it
// reads, else the .bak. History older than 30 days is dropped on load and on every change.

const fs = require("fs");
const path = require("path");
const N = require("../lib/notes");

// letters: the roster's lane letters (an item may not name another lane's).
function createNotes({ file, now = () => Date.now(), delay = 400, io = fs, letters = [] } = {}) {
  const bak = file + ".bak";
  let timer = null, dirty = false, rev = 0;

  function readOne(f) {
    try { return N.clean(JSON.parse(io.readFileSync(f, "utf8"))); } catch { return null; }
  }
  let store = N.prune(readOne(file) || readOne(bak) || N.empty(), now());

  function write() {
    if (timer) { clearTimeout(timer); timer = null; }
    if (!dirty) return true;
    try {
      io.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = file + ".tmp";
      io.writeFileSync(tmp, JSON.stringify(store), { mode: 0o600 });
      if (readOne(file)) io.copyFileSync(file, bak);
      io.renameSync(tmp, file);
      dirty = false;
      return true;
    } catch { return false; }   // kept in memory; the next change tries again
  }
  function later() {
    dirty = true;
    if (delay <= 0) { write(); return; }
    if (!timer) { timer = setTimeout(write, delay); if (timer.unref) timer.unref(); }
  }

  // One change through the pure rules: { ok, item } or { ok: false, error } (the user's words to read).
  function change(fn) {
    const at = now(), r = fn(N.prune(store, at), at);
    if (r.error) return { ok: false, error: r.error };
    store = r.store; rev++; later();
    return { ok: true, item: r.item };
  }

  return {
    view: () => N.view(N.prune(store, now()), N.dayOf(now())),
    counts: () => N.counts(store, N.dayOf(now())),
    item: (id) => store.items.find((i) => i.id === id) || null,
    // "When" (a day): the user's own change on any open item, and a lane's --when read into a day ({ day } or { error }).
    setWhen: (id, day) => change((s, at) => N.setWhen(s, id, day, N.dayOf(at))),
    readWhen: (text) => N.readWhen(text, now()),
    // "For": the lane (its label, "" = none) one of the user's notes is for. The user's own change only.
    setFor: (id, label) => change((s) => N.setFor(s, id, label)),
    // The user's own edit of an open note's words.
    setText: (id, text) => change((s) => N.setText(s, id, text)),
    add: (text, extra) => change((s, at) => N.add(s, text, at, extra)),
    tick: (id) => change((s, at) => N.tick(s, id, at)),
    // Delete: gone, not finished. putBack undoes it for ten minutes.
    discard: (id) => change((s, at) => N.discard(s, id, at)),
    putBack: (id) => change((s) => N.putBack(s, id)),
    remove: (id) => change((s) => N.remove(s, id)),
    sent: (id, to) => change((s, at) => N.sent(s, id, to, at)),
    // A lane's own items (cr-note; lane = its label, never an argument of the lane's).
    post: (lane, text, why, when) => change((s, at) => N.post(s, lane, text, why, at, when, letters)),
    reword: (lane, id, text, why, when) => change((s) => N.reword(s, lane, id, text, why, when, letters)),
    laneDelete: (lane, id) => change((s) => N.laneDelete(s, lane, id)),
    laneDone: (lane, id) => change((s, at) => N.laneDone(s, lane, id, at)),
    laneOpen: (lane) => N.laneOpen(N.prune(store, now()), lane),
    // The user's Done on a lane's item. Call only after the word reached the lane.
    done: (id, word) => change((s, at) => N.done(s, id, word, at)),
    // Counts every change since the app started: a reword changes no count, and an open panel must still read again.
    rev: () => rev,
    flush: write,
  };
}

module.exports = { createNotes };

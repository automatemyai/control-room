"use strict";
// main's notes store (src/main/notes.js): the list lands in one JSON file (0600), written through a temp file with the
// replaced store kept as .bak; a torn file reads back from the .bak; History older than 30 days is dropped; a refused
// change answers his words and writes nothing.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { createNotes } = require("../src/main/notes");

const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "cr-notes-")), "nested", "notes.json");
const AT = Date.parse("2026-11-20T21:10:00Z");   // 3:10 PM CST
const DAY = 24 * 3600 * 1000;

test("a note lands in the file, 0600; a restart reads it back", () => {
  const file = tmp(), notes = createNotes({ file, delay: 0, now: () => AT });
  const r = notes.add("Call the roofer\n\nabout the back porch");
  assert.deepEqual([r.ok, r.item.id, r.item.kind, r.item.at], [true, "n1", "mine", AT]);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  const back = createNotes({ file, now: () => AT });
  assert.deepEqual(back.view().mine.map((i) => i.text), ["Call the roofer\n\nabout the back porch"]);
  assert.deepEqual(back.counts(), { mine: 1, lanes: 0, due: 0 });
});

test("tick, put back, sent and remove move a note between the list and History", () => {
  const notes = createNotes({ file: tmp(), delay: 0, now: () => AT });
  notes.add("one"); notes.add("two"); notes.add("three");
  assert.equal(notes.tick("n1").ok, true);
  assert.equal(notes.sent("n2", "D").item.closed.to, "D");
  let v = notes.view();
  assert.deepEqual([v.mine.map((i) => i.id), v.history.map((i) => i.id).sort()], [["n3"], ["n1", "n2"]]);
  assert.equal(notes.putBack("n1").ok, true);
  assert.equal(notes.remove("n2").ok, true);
  v = notes.view();
  assert.deepEqual([v.mine.map((i) => i.id), v.history.length, notes.item("n2")], [["n1", "n3"], 0, null]);
  assert.equal(notes.add("four").item.id, "n4");   // a removed note's number is never used again
});

test("a refused change answers his words and writes nothing", () => {
  const file = tmp(), notes = createNotes({ file, delay: 0, now: () => AT });
  assert.deepEqual(notes.add("   "), { ok: false, error: "Write something first." });
  assert.equal(notes.tick("n9").ok, false);
  assert.equal(notes.remove("n9").ok, false);
  assert.equal(fs.existsSync(file), false);
});

test("a torn store reads back from .bak, and never replaces it", () => {
  const file = tmp(), notes = createNotes({ file, delay: 0, now: () => AT });
  notes.add("one"); notes.add("two");   // the second write keeps the first as .bak
  assert.equal(JSON.parse(fs.readFileSync(file + ".bak", "utf8")).items.length, 1);
  fs.writeFileSync(file, "{\"v\":1,\"seq\":2,\"items\":[{\"id\":\"n1\",\"ki");   // torn
  const back = createNotes({ file, delay: 0, now: () => AT });
  assert.deepEqual(back.view().mine.map((i) => i.text), ["one"]);
  back.add("three");
  assert.equal(JSON.parse(fs.readFileSync(file + ".bak", "utf8")).items.length, 1);
  assert.deepEqual(createNotes({ file, now: () => AT }).view().mine.map((i) => i.text), ["one", "three"]);
  fs.writeFileSync(file, "[]"); fs.writeFileSync(file + ".bak", "nope");   // neither reads: an empty list, no throw
  assert.deepEqual(createNotes({ file, now: () => AT }).counts(), { mine: 0, lanes: 0, due: 0 });
});

test("History keeps 30 days: on load, on view and on a change", () => {
  let at = AT;
  const file = tmp(), notes = createNotes({ file, delay: 0, now: () => at });
  notes.add("old"); notes.add("keeps"); notes.tick("n1");
  at = AT + 29 * DAY;
  assert.equal(notes.view().history.length, 1);
  at = AT + 31 * DAY;
  assert.equal(notes.view().history.length, 0);
  assert.equal(createNotes({ file, now: () => at }).view().history.length, 0);
  notes.add("new");
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")).items.map((i) => i.id), ["n2", "n3"]);
});

test("writes are gathered: several changes, one write on flush", () => {
  const file = tmp(), notes = createNotes({ file, delay: 60000, now: () => AT });
  notes.add("one"); notes.add("two");
  assert.equal(fs.existsSync(file), false);
  assert.equal(notes.flush(), true);
  assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).items.length, 2);
  assert.equal(fs.existsSync(file + ".bak"), false);
});

test("a disk that refuses the write keeps the list in memory and tries again", () => {
  let fail = true;
  const io = { ...fs, writeFileSync: (...a) => { if (fail) throw new Error("EACCES"); return fs.writeFileSync(...a); } };
  const file = tmp(), notes = createNotes({ file, delay: 0, now: () => AT, io });
  assert.equal(notes.add("one").ok, true);
  assert.equal(notes.flush(), false);
  fail = false;
  assert.equal(notes.flush(), true);
  assert.deepEqual(createNotes({ file, now: () => AT }).view().mine.map((i) => i.text), ["one"]);
});

test("When: a day is kept across a restart, and the counts turn due when the clock reaches it", () => {
  const file = tmp();
  let at = AT;
  const notes = createNotes({ file, delay: 0, now: () => at });
  notes.add("Send the mockups to Robin");
  assert.deepEqual(notes.readWhen("Monday"), { day: "2026-11-23" });
  assert.equal(notes.setWhen("n1", "2026-11-23").item.when, "2026-11-23");
  assert.equal(notes.setWhen("n1", "2026-11-19").ok, false, "a past day");
  assert.deepEqual(notes.counts(), { mine: 1, lanes: 0, due: 0 });
  const back = createNotes({ file, now: () => at });
  assert.equal(back.view().mine[0].when, "2026-11-23");
  at = AT + 3 * DAY;
  assert.deepEqual(back.counts(), { mine: 1, lanes: 0, due: 1 });
  assert.equal(notes.setWhen("n1", "").ok, true);
  assert.ok(!("when" in notes.view().mine[0]));
  assert.equal(notes.setFor("n1", "D").item.for, "D");
  assert.equal(createNotes({ file, now: () => at }).view().mine[0].for, "D", "the lane a note is for is saved");
  assert.equal(notes.setFor("n9", "D").ok, false);
});

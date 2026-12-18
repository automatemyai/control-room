"use strict";
// Visible window note (lib/visiblenote.js, lib/unlisted.js headedIds): one labelled line per browser entry that runs a
// visible window, at its agent's turn end; never for a closed, headless, "window"-marked or chat-less entry.
const test = require("node:test");
const assert = require("node:assert/strict");
const V = require("../src/lib/visiblenote");
const U = require("../src/lib/unlisted");
const B = require("../src/lib/browsers");
const F = require("../src/lib/fold");

const CH = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const ps = [
  `  200     1  300000    01:02:03 ${CH} --user-data-dir=/p/one --remote-debugging-port=0`,            // headed, by pid
  `  201   200  100000    01:02:00 ${CH} Helper (Renderer) --type=renderer --user-data-dir=/p/one`,
  `  300   299  102400       05:00 ${CH} --headless=new --user-data-dir=/p/two --remote-debugging-port=0`, // headless
  `  400     1  102400       00:40 ${CH} --user-data-dir=/p/three/`,                                     // headed, by profile
  `  500     1  102400       00:40 ${CH}`,                                                              // his own Chrome
].join("\n");

test("headedIds: by pid, parent or profile; headless and missing Chromes are not headed", () => {
  const got = U.headedIds(ps, [
    { id: "200-a", pid: 200, profileDir: "/elsewhere" },
    { id: "299-b", pid: 299, profileDir: "/p/two" },
    { id: "77-c", pid: 77, profileDir: "/p/three" },
    { id: "88-d", pid: 88, profileDir: "/p/gone" },
  ]);
  assert.deepEqual([...got].sort(), ["200-a", "77-c"]);
});

test("parseEntry keeps window only as asked or site", () => {
  const e = (w) => B.parseEntry(JSON.stringify({ agent: "x", profileDir: "/p", ...(w === undefined ? {} : { window: w }) }), "12-x.json");
  assert.equal(e("asked").window, "asked");
  assert.equal(e("site").window, "site");
  assert.equal(e("yes").window, null);
  assert.equal(e().window, null);
});

const live = (over = {}) => [{ id: "1-a", chat: "A", name: "Hymnal", window: null, ...over }];
const run = (state, o) => V.step(state, { live: live(), headed: new Set(["1-a"]), statusOf: () => "idle", now: 0, user: "Sam", ...o });

test("seen headed → waits a step, then one note at turn end, never twice", () => {
  let r = run({}, { statusOf: () => "working" });
  assert.equal(r.send.length, 0);
  r = run(r.state, { now: 5000, statusOf: () => "working" });
  assert.equal(r.send.length, 0);
  r = run(r.state, { now: 10000 });
  assert.deepEqual(r.send.map((s) => s.chat), ["A"]);
  assert.match(r.send[0].text, /^You opened Chrome with a visible window \(Hymnal\)\. Use --headless=new unless Sam asked/);
  r = run(r.state, { now: 20000 });
  assert.equal(r.send.length, 0);
});

test("dropped: closed or gone headless, window marked, or 10 minutes with no turn end", () => {
  const first = run({}, { statusOf: () => "working" }).state;
  assert.equal(run(first, { headed: new Set() }).state["1-a"].done, "dropped");
  assert.equal(run(first, { live: live({ window: "site" }) }).state["1-a"].done, "dropped");
  assert.equal(run(first, { now: V.WAIT_MS + 1 }).state["1-a"].done, "dropped");
});

test("no chat (a robot or unlisted owner) → never noted; a gone entry is forgotten", () => {
  assert.deepEqual(run({}, { live: live({ chat: null }) }).state, {});
  assert.deepEqual(run({ "9-z": { chat: "A", at: 0, done: "sent" } }).state["9-z"], undefined);
});

test("unsent: a refused send is due again", () => {
  const s = { "1-a": { chat: "A", at: 0, done: "sent" } };
  assert.equal(V.unsent(s, "1-a")["1-a"].done, undefined);
});

test("noteText: no user name reads 'the user'", () => {
  assert.match(V.noteText("", ""), /unless the user asked/);
});

test("the note goes under the Visible window row (no click); the old [Control Room: …] line still reads", () => {
  const B = require("../src/lib/buttontag");
  const typed = B.tag(B.of("visibleWindow"), V.noteText("Hymnal", "Sam"));
  assert.match(typed, /^\[Control Room · automatic: Visible window\]\nYou opened Chrome/);
  assert.equal(B.lineOf(B.parse(typed).name, "", "automatic"), "Visible window note");
  assert.equal(V.LABEL, B.BUTTONS.visibleWindow.name);
  assert.equal(F.autoLabel("[Control Room: visible window] You opened Chrome."), "Visible window");
  assert.equal(F.autoLabel("[Control Room: clear refused] The note is old."), "Clear refused");
  assert.equal(F.autoLabel("[Cleared] Read your handoff note and continue."), "Cleared"); // the old form still reads
  assert.equal(F.autoLabel("[Control Room: visible window]"), null); // nothing under the label
});

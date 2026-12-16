"use strict";
// The Clear button's wait is the Mac's (lib/clearhold.js, main/actions.js clearHoldTick): no page has to stay awake.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const ClearHold = require("../src/lib/clearhold");
const { registerActions } = require("../src/main/actions");

const NOTE = "Before you clear: if you're mid-task, finish the step in flight. Rewrite the note. Then reply only 'Ready to clear.'";
const turn = (reply, at = 2000) => [{ kind: "user", text: NOTE, ts: at }, { kind: "assistant", text: reply, ts: at + 500 }, { kind: "stophook", blocked: false, ts: at + 600 }];

test("step: waits while working, clears on the sign-off, drops on any other reply", () => {
  const h = { note: NOTE, after: 1000, at: 1000 };
  assert.deepEqual(ClearHold.step(h, { items: [], rec: { status: "working", since: 1500 }, now: 2000, name: "A" }), { act: "wait", idleSeen: 0 });
  assert.deepEqual(ClearHold.step(h, { items: [], rec: { status: "read", since: 3000, dialog: { kind: "permission" } }, now: 4000, name: "A" }), { act: "wait", idleSeen: 0 });
  assert.deepEqual(ClearHold.step(h, { items: turn("Ready to clear."), rec: { status: "read", since: 3000 }, now: 4000, name: "A" }), { act: "clear" });
  assert.deepEqual(ClearHold.step(h, { items: turn("Not ready: a deploy is running"), rec: { status: "read", since: 3000 }, now: 4000, name: "A" }),
    { act: "drop", note: "Didn't clear: A isn't ready. a deploy is running" });
  assert.equal(ClearHold.step(h, { items: turn("Here is a summary."), rec: { status: "read", since: 3000 }, now: 4000, name: "A" }).note, "Didn't clear: A replied instead. Read its reply.");
});

test("step: the lane's own Stop decides before any summary row", () => {
  const h = { note: NOTE, after: 1000, at: 1000 };
  const items = [{ kind: "user", text: NOTE, ts: 2000 }, { kind: "assistant", text: "Ready to clear.", ts: 2500 }];
  const rec = { status: "read", since: 2600, lastStop: { at: 2600, signoff: "clear", hookActive: true } };
  assert.deepEqual(ClearHold.step(h, { items, rec, now: 2700, name: "A" }), { act: "clear" });
});

test("step: idle with the notes message unanswered gives up after the limit, never before", () => {
  const h = { note: NOTE, after: 1000, at: 1000 };
  const rec = { status: "read", since: 500 }; // the turn never began
  const first = ClearHold.step(h, { items: [], rec, now: 10000, name: "A" });
  assert.deepEqual(first, { act: "wait", idleSeen: 10000 });
  h.idleSeen = first.idleSeen;
  assert.equal(ClearHold.step(h, { items: [], rec, now: 10000 + ClearHold.IDLE_GIVE_UP_MS - 1, name: "A" }).act, "wait");
  assert.deepEqual(ClearHold.step(h, { items: [], rec, now: 10000 + ClearHold.IDLE_GIVE_UP_MS, name: "A" }),
    { act: "drop", note: "Didn't clear: A never answered the notes message. Click Clear again." });
});

test("fromStore keeps only well-formed holds; toStore drops the idle clock", () => {
  assert.deepEqual(ClearHold.fromStore({ A: { note: "n", after: 1, at: 2, idleSeen: 9 }, B: { note: "", after: 1, at: 2 }, C: null, D: { note: "n", after: "x", at: 2 } }), { A: { note: "n", after: 1, at: 2 } });
  assert.deepEqual(ClearHold.fromStore(null), {});
  assert.deepEqual(ClearHold.fromStore([1]), {});
  assert.deepEqual(ClearHold.toStore({ A: { note: "n", after: 1, at: 2, idleSeen: 9 } }), { A: { note: "n", after: 1, at: 2 } });
});

function rig(over = {}) {
  const data = { ...(over.data || {}) }, sent = [], cleared = [], items = { A: [], B: [] };
  const records = { A: { status: "read", since: 1 }, B: { status: "read", since: 1 } };
  let pushes = 0;
  const store = { get: (k) => data[k], set: (k, v) => { data[k] = v; } };
  const api = registerActions({ ipc: { handle() {}, on() {} }, composer: { sendText: async (k, t) => { sent.push([k, t]); } }, answerer: {}, fromApp: () => true,
    validKey: (k) => k === "A" || k === "B", records, isRunning: over.isRunning || (() => true), transcripts: {}, store, nameOf: (k) => "Lane " + k,
    chatItems: (k) => items[k], setLiveMode() {}, dialogChanged() {}, clearNeeds() {}, changed() { pushes++; },
    clearLane: over.clearLane || (async (k) => { cleared.push(k); return { code: 0, line: "CLEARED x", note: "" }; }), ring: over.ring || null });
  return { api, data, sent, cleared, items, records, pushes: () => pushes };
}
const settle = () => new Promise((r) => setTimeout(r, 10));

test("actions: Clear's notes message makes the Mac hold the clear, and the Mac fires it with no page awake", async () => {
  const w = rig();
  const r = await w.api.send("A", NOTE, { button: "clear", holdClear: true });
  assert.equal(r.ok, true); assert.equal(r.held, true);
  assert.equal(w.api.clearHoldOf("A").state, "waiting");
  assert.equal(w.data.clearHolds.A.note, NOTE, "saved, so a restart keeps it");
  w.api.clearHoldTick(); await settle();
  assert.deepEqual(w.cleared, [], "nothing until the sign-off");
  const at = Date.now() + 5;
  w.items.A.push(...turn("Ready to clear.", at));
  w.records.A = { status: "read", since: at + 700 };
  w.api.clearHoldTick(at + 800);
  assert.equal(w.api.clearHoldOf("A").state, "running");
  w.api.clearHoldTick(at + 900); // a second look while it runs starts nothing
  await settle();
  assert.deepEqual(w.cleared, ["A"], "once");
  assert.equal(w.api.clearHoldOf("A"), null);
  assert.equal(w.api.clearSaidOf("A"), null, "a clean clear says nothing");
  assert.deepEqual(w.data.clearHolds, {});
});

test("actions: a plain send holds nothing; a second Clear while one waits is refused before anything is typed", async () => {
  const w = rig();
  assert.equal((await w.api.send("A", "hello")).held, undefined);
  assert.equal(w.api.clearHoldOf("A"), null);
  await w.api.send("A", NOTE, { holdClear: true });
  const again = await w.api.send("A", NOTE, { holdClear: true });
  assert.equal(again.ok, false); assert.match(again.error, /already waiting/);
  assert.equal(w.sent.length, 2);
});

test("actions: a refusal, a Not ready and a stopped agent each reach every door as one line", async () => {
  const w = rig({ clearLane: async () => ({ code: 65, line: "SKIP note too old", note: "Didn't clear Lane A: note too old." }) });
  await w.api.send("A", NOTE, { holdClear: true });
  let at = Date.now() + 5;
  w.items.A.push(...turn("Ready to clear.", at)); w.records.A = { status: "read", since: at + 700 };
  w.api.clearHoldTick(at + 800); await settle();
  assert.equal(w.api.clearSaidOf("A").text, "Didn't clear Lane A: note too old.");
  await w.api.send("A", NOTE, { holdClear: true });
  assert.equal(w.api.clearSaidOf("A"), null, "a new Clear takes the old line away");
  at = Date.now() + 5;
  w.items.A.push(...turn("Not ready: mid-deploy", at)); w.records.A = { status: "read", since: at + 700 };
  w.api.clearHoldTick(at + 800); await settle();
  assert.equal(w.api.clearSaidOf("A").text, "Didn't clear: Lane A isn't ready. mid-deploy");
  assert.equal(w.api.clearHoldOf("A"), null);
  w.api.clearHoldTick(at + 800 + ClearHold.SAID_TTL_MS + 1);
  assert.equal(w.api.clearSaidOf("A"), null, "the line ages out");
  let up = true;
  const d = rig({ isRunning: () => up });
  await d.api.send("B", NOTE, { holdClear: true });
  up = false; d.api.clearHoldTick();
  assert.equal(d.api.clearSaidOf("B").text, "Didn't clear: Lane B is not running.");
  assert.deepEqual(d.cleared, []);
});

test("actions: the × cancels a waiting clear; after it fired the answer is Already sent", async () => {
  const w = rig();
  await w.api.send("A", NOTE, { holdClear: true });
  assert.deepEqual(await w.api.unholdClear("A"), { ok: true });
  assert.equal(w.api.clearHoldOf("A"), null);
  assert.deepEqual(w.data.clearHolds, {});
  assert.deepEqual(await w.api.unholdClear("A"), { ok: false, error: "Already sent" });
  w.items.A.push(...turn("Ready to clear.", Date.now() + 5)); w.records.A = { status: "read", since: Date.now() + 900 };
  w.api.clearHoldTick(Date.now() + 1000); await settle();
  assert.deepEqual(w.cleared, [], "a cancelled clear never fires");
});

test("actions: a hold saved before a restart is picked up again", async () => {
  const at = Date.now() - 60000;
  const w = rig({ data: { clearHolds: { A: { note: NOTE, after: at, at } } } });
  assert.equal(w.api.clearHoldOf("A").state, "waiting");
  w.items.A.push(...turn("Ready to clear.", at + 1000)); w.records.A = { status: "read", since: at + 1700 };
  w.api.clearHoldTick(); await settle();
  assert.deepEqual(w.cleared, ["A"]);
});

test("both doors: the page hands the wait to the Mac and draws it from the agent's row", () => {
  const read = (f) => fs.readFileSync(path.join(__dirname, "..", "src", f), "utf8");
  const compact = read("renderer/compact.js");
  assert.match(compact, /window\.cr\.send\(k, note, \{ button, holdClear: true \}\)/);
  assert.match(compact, /if \(!r\.held\) \(held\[k\] \|\|= \[\]\)\.push\(/, "only an older Mac leaves the wait to the page");
  assert.match(read("renderer/chat.js"), /macClear\(k\) === "waiting"/);
  assert.match(read("renderer/compose.js"), /window\.cr\.unholdClear\(k\)/);
  assert.match(read("main/preload.js"), /unholdClear: \(key\) => ipcRenderer\.invoke\("cr:unhold-clear", key\)/);
  assert.match(read("phone/shim.js"), /unholdClear: \(key\) => call\("unholdClear", \[key\]\)/);
  assert.match(read("main/phone/routes.js"), /unholdClear: \{ channel: "cr:unhold-clear"/);
  assert.match(read("main/main.js"), /actionsApi\.clearHoldTick\(\)/);
});

// A Compact or Clear tapped on a LINKED Mac (ruled 2026-12-16): the owning Mac runs its own and keeps the wait.
const CNOTE = "Before you compact: save it. Then reply only 'Ready to compact.'";
const cturn = (reply, at) => [{ kind: "user", text: CNOTE, ts: at }, { kind: "assistant", text: reply, ts: at + 500 }, { kind: "stophook", blocked: false, ts: at + 600 }];

test("step and store: a compact hold waits for 'Ready to compact.', and its word survives a restart", () => {
  const h = { note: CNOTE, after: 1000, at: 1000, word: "compact" };
  assert.deepEqual(ClearHold.step(h, { items: cturn("Ready to compact.", 2000), rec: { status: "read", since: 3000 }, now: 4000, name: "A" }), { act: "compact" });
  assert.equal(ClearHold.step(h, { items: cturn("Not ready: mid-deploy", 2000), rec: { status: "read", since: 3000 }, now: 4000, name: "A" }).note, "Didn't compact: A isn't ready. mid-deploy");
  assert.equal(ClearHold.step({ ...h, idleSeen: 1 }, { items: [], rec: { status: "read", since: 500 }, now: 1 + ClearHold.IDLE_GIVE_UP_MS, name: "A" }).note, "Didn't compact: A never answered the notes message. Click Compact again.");
  assert.deepEqual(ClearHold.toStore({ A: h }), { A: { note: CNOTE, after: 1000, at: 1000, word: "compact" } });
  assert.deepEqual(ClearHold.fromStore({ A: { ...h, word: "nope" } }), { A: { note: CNOTE, after: 1000, at: 1000 } }, "any other word is a clear");
});

test("actions ringFromLink: the owning Mac's notes message, its wait, then /compact through its own send", async () => {
  const w = rig({ ring: (k, word) => ({ note: word === "compact" ? CNOTE : NOTE, canClear: true, dialog: false, flushing: false }) });
  const r = await w.api.ringFromLink("A", "compact");
  assert.equal(r.ok, true); assert.equal(r.held, true);
  assert.deepEqual(w.api.clearHoldOf("A"), { state: "waiting", at: w.data.clearHolds.A.at, word: "compact" }, "every door draws the waiting /compact");
  assert.equal(w.sent[0][1].startsWith(CNOTE), true);
  const at = Date.now() + 5;
  w.items.A.push(...cturn("Ready to compact.", at)); w.records.A = { status: "read", since: at + 700 };
  w.api.clearHoldTick(at + 800); await settle();
  assert.deepEqual(w.sent.map((x) => x[1]).slice(1), ["/compact"]);
  assert.deepEqual(w.cleared, [], "a compact never runs the clear script");
  assert.equal(w.api.clearHoldOf("A"), null);
  const c = await w.api.ringFromLink("B", "clear");
  assert.equal(c.ok, true); assert.equal(w.api.clearHoldOf("B").state, "waiting"); assert.equal(w.api.clearHoldOf("B").word, undefined);
});

test("actions ringFromLink: the same refusals as the ring, before anything is typed", async () => {
  let info = { note: NOTE, canClear: false, dialog: false, flushing: false };
  const w = rig({ ring: () => info });
  assert.deepEqual(await w.api.ringFromLink("A", "clear"), { ok: false, error: "Clear is not set up for this agent's project." });
  info = { ...info, canClear: true, flushing: true };
  assert.deepEqual(await w.api.ringFromLink("A", "clear"), { ok: false, error: "A flush is running. Clear after it ends." });
  info = { ...info, flushing: false, dialog: true };
  assert.deepEqual(await w.api.ringFromLink("A", "compact"), { ok: false, error: "A permission prompt or question is open. Answer it first." });
  assert.deepEqual(await w.api.ringFromLink("A", "restart"), { ok: false, error: "Not allowed over the link." });
  assert.deepEqual(await w.api.ringFromLink("Z", "compact"), { ok: false, error: "Unknown agent." });
  assert.deepEqual(w.sent, []);
  info = { ...info, dialog: false };
  await w.api.ringFromLink("A", "compact");
  assert.match((await w.api.ringFromLink("A", "clear")).error, /already waiting/);
  assert.equal(w.sent.length, 1);
});

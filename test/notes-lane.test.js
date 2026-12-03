"use strict";
// The lanes' side of Notes (SPEC "Notes" › From lanes, The lane's door): the store's lane calls and change stamp, the
// rules of state-api.js laneNote (who may do what; the answer never carries one of his notes), his Done reaching the
// lane before the item closes, and the real hooks/cr-note.mjs over the door's socket.
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { createNotes } = require("../src/main/notes");
const { createStateApi } = require("../src/main/state-api");
const { startNotesDoor } = require("../src/main/notesdoor");
const N = require("../src/lib/notes");

const AT = Date.parse("2026-11-20T21:50:00Z");
const SCRIPT = path.join(__dirname, "..", "hooks", "cr-note.mjs");
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "crn-"));
const KEYS = ["D", "G", "Integrator", "Assistant"];
const LETTERS = ["A", "B", "C", "D", "E", "F", "G", "H"];

function make({ send = async () => ({ ok: true }) } = {}) {
  const notes = createNotes({ file: path.join(tmp(), "notes.json"), delay: 0, now: () => AT, letters: LETTERS });
  const sent = [];
  let pushes = 0;
  const api = createStateApi({ notes, validKey: (k) => KEYS.includes(k), schedulePush: () => { pushes++; },
    sendToLane: async (key, text) => { sent.push([key, text]); return send(key, text); },
    laneLabel: (k) => k, laneKey: (l) => (KEYS.includes(l) ? l : null), letters: LETTERS, lead: "Integrator" });
  return { api, notes, sent, pushes: () => pushes };
}

test("the store: a lane posts, rewords, deletes and marks done its own items only; every change moves the stamp", () => {
  const notes = createNotes({ file: path.join(tmp(), "notes.json"), delay: 0, now: () => AT });
  assert.equal(notes.rev(), 0);
  assert.equal(notes.post("D", "Mail the signed lease to the owner", "He has the paper copy").item.id, "n1");
  assert.equal(notes.post("G", "Pick up the lockbox").ok, true);
  assert.deepEqual(notes.counts(), { mine: 0, lanes: 2, due: 0 });
  assert.equal(notes.reword("G", "n1", "Mine now").ok, false);
  assert.equal(notes.laneDelete("G", "n1").ok, false);
  assert.equal(notes.laneDone("G", "n1").ok, false);
  const before = notes.rev();
  assert.equal(notes.reword("D", "n1", "Mail the signed lease to the owner today").ok, true);
  assert.deepEqual(notes.counts(), { mine: 0, lanes: 2, due: 0 });
  assert.equal(notes.rev(), before + 1, "a reword changes no count, only the stamp");
  assert.deepEqual(notes.laneOpen("D").map((i) => [i.id, i.text, i.why]), [["n1", "Mail the signed lease to the owner today", "He has the paper copy"]]);
  assert.equal(notes.laneDone("D", "n1").ok, true);
  assert.equal(notes.view().history[0].closed.how, "lane-done");
  assert.equal(notes.done("n2", "got it").item.closed.word, "got it");
  assert.equal(notes.laneDelete("G", "n2").ok, false, "a finished item is no longer the lane's to delete");
  assert.equal(notes.rev(), before + 3, "a refusal leaves the stamp");
});

test("cr-note's rules: jot is any agent's, From lanes is the roster's lanes and the lead's; the caller's key decides whose item", () => {
  const { api, notes, pushes } = make();
  assert.deepEqual(api.laneNote("Assistant", { verb: "jot", text: "Call Dana about the lease", facts: { who: "Dana", number: "212-555-0100" } }), { ok: true, out: "Jotted on the user's list (n1)." });
  const mine = notes.view().mine[0];
  assert.deepEqual([mine.by, mine.facts.who, mine.kind], ["Assistant", "Dana", "mine"]);
  assert.match(api.laneNote("Assistant", { verb: "post", text: "Sign the form" }).error, /Only lanes and the Integrator leave/);
  assert.match(api.laneNote("Assistant", { verb: "list" }).error, /Only lanes/);
  assert.deepEqual(api.laneNote("D", { verb: "post", text: "Mail the signed lease", why: "The owner asked twice" }), { ok: true, out: "Posted n2 (1 of 3 open)." });
  assert.equal(api.laneNote("Integrator", { verb: "post", text: "Renew the signing certificate" }).ok, true);
  assert.equal(api.laneNote("D", { verb: "list" }).out, "n2  Mail the signed lease  (why: The owner asked twice)");
  assert.equal(api.laneNote("G", { verb: "list" }).out, "No open items.");
  assert.equal(api.laneNote("G", { verb: "delete", id: "n2" }).ok, false, "another lane's item");
  assert.equal(api.laneNote("G", { verb: "done", id: "n1" }).ok, false, "his own note is never a lane's");
  assert.equal(api.laneNote("D", { verb: "reword", id: "n2", text: "Mail the signed lease today" }).out, "Reworded n2 (1 of 3 open).");
  assert.equal(api.laneNote("D", { verb: "done", id: "n2" }).out, "Marked done: n2 (0 of 3 open).");
  assert.match(api.laneNote("D", { verb: "peek" }).error, /Verbs:/);
  assert.equal(pushes(), 5);
  for (const v of ["jot", "post", "list", "reword", "delete", "done"]) {
    const r = api.laneNote("D", { verb: v, text: "x y z", id: "n1" });
    assert.ok(!JSON.stringify(r).includes("Call Dana"), v + " never answers one of his notes");
    assert.ok(!("item" in r), v + " answers words only");
  }
});

test("cr-note's refusals are Control Room's: too long, a list, a 4th item, a duplicate, another lane's letter", () => {
  const { api } = make();
  const post = (text, why) => api.laneNote("D", { verb: "post", text, why });
  assert.match(post("x".repeat(161)).error, /Too long/);
  assert.match(post("1. sign 2. mail").error, /step lists/);
  assert.match(post("one\ntwo").error, /One line/);
  assert.match(post("Ask lane E for the bill").error, /names lane E/);
  assert.equal(post("First").ok, true);
  assert.match(post("first!").error, /already open/);
  assert.equal(post("Second").ok, true); assert.equal(post("Third").ok, true);
  assert.match(post("Fourth").error, /3 open items is the most/);
  assert.match(api.laneNote("D", { verb: "jot", text: "  " }).error, /Write something/);
});

test("his Done reaches the lane as his message first; the item moves to History only when it went", async () => {
  const { api, notes, sent, pushes } = make();
  notes.post("D", "Mail the signed lease");
  assert.deepEqual(await api.noteDone("n1", "Mailed Tuesday"), { ok: true, item: notes.view().history[0] });
  assert.deepEqual(sent, [["D", 'Done: "Mail the signed lease" (your note n1 to me).\nMailed Tuesday']]);
  assert.deepEqual([notes.view().history[0].closed.how, notes.view().history[0].closed.word, pushes()], ["done", "Mailed Tuesday", 1]);
  assert.equal(N.closedLabel(notes.view().history[0]), "Done for D");
  assert.equal((await api.noteDone("n1", "")).ok, false, "already finished");

  const no = make({ send: async () => ({ ok: false, error: "G is not running." }) });
  no.notes.post("G", "Pick up the lockbox"); no.notes.add("mine");
  assert.deepEqual(await no.api.noteDone("n1", ""), { ok: false, error: "G is not running." });
  assert.deepEqual([no.notes.counts().lanes, no.pushes()], [1, 0]);
  assert.equal((await no.api.noteDone("n2", "")).ok, false, "Done is for a lane's item, never his own note");
  assert.equal(no.sent.length, 1);
  const gone = make();
  gone.notes.post("Z", "From a lane no longer on the list");
  assert.match((await gone.api.noteDone("n1", "")).error, /not one of the agents/);
  assert.equal(N.doneText({ id: "n9", text: "Sign it" }, "  "), 'Done: "Sign it" (your note n9 to me).');
});

function run(args, env) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [SCRIPT, ...args], { env: { PATH: process.env.PATH, HOME: os.homedir(), ...env } });
    let out = "", err = "";
    p.stdout.on("data", (c) => { out += c; }); p.stderr.on("data", (c) => { err += c; });
    p.on("close", (code) => resolve({ code, out: out.trim(), err: err.trim() }));
  });
}

test("the real cr-note over the door: the lane comes from the session, a refusal exits 1, no app exits 2", async () => {
  const { api, notes } = make();
  const sockPath = path.join(tmp(), "n.sock");
  const door = startNotesDoor({ sockPath, laneOf: (sid) => ({ "s-d": "D", "s-g": "G" }[sid] || null), handle: (key, req) => api.laneNote(key, req) });
  await new Promise((r) => door._server.once("listening", r));
  assert.equal(fs.statSync(sockPath).mode & 0o777, 0o600);
  const env = { CR_NOTES_SOCK: sockPath, CLAUDE_CODE_SESSION_ID: "s-d" };
  assert.deepEqual(await run(["post", "Mail the signed lease", "--why", "The owner asked twice"], env), { code: 0, out: "Posted n1 (1 of 3 open).", err: "" });
  assert.deepEqual(notes.laneOpen("D").map((i) => [i.lane, i.text, i.why]), [["D", "Mail the signed lease", "The owner asked twice"]]);
  assert.deepEqual(await run(["jot", "Call Dana", "--who", "Dana", "--number", "212-555-0100", "--ask", "the lease date"], env), { code: 0, out: "Jotted on the user's list (n2).", err: "" });
  assert.deepEqual(notes.view().mine[0].facts, { who: "Dana", number: "212-555-0100", ask: "the lease date" });
  assert.equal((await run(["list"], env)).out, "n1  Mail the signed lease  (why: The owner asked twice)");
  assert.equal((await run(["list"], { ...env, CLAUDE_CODE_SESSION_ID: "s-g" })).out, "No open items.");
  const other = await run(["delete", "n1"], { ...env, CLAUDE_CODE_SESSION_ID: "s-g" });
  assert.deepEqual([other.code, other.out], [1, ""]); assert.match(other.err, /^Refused: That note is no longer/);
  const long = await run(["post", "x".repeat(200)], env);
  assert.equal(long.code, 1); assert.match(long.err, /Refused: Too long/);
  const nobody = await run(["list"], { ...env, CLAUDE_CODE_SESSION_ID: "s-x" });
  assert.equal(nobody.code, 1); assert.match(nobody.err, /not one of Control Room's agents/);
  assert.equal((await run(["list"], { CR_NOTES_SOCK: sockPath })).code, 1, "no session, no door");
  for (const bad of [[], ["peek"], ["post"], ["post", "a", "b"], ["post", "a", "--who", "x"], ["delete"], ["reword", "n1"], ["post", "a", "--why"]]) {
    const r = await run(bad, env);
    assert.equal(r.code, 1, bad.join(" ")); assert.match(r.err, /^usage: cr-note/);
  }
  assert.equal((await run(["done", "n1"], env)).out, "Marked done: n1 (0 of 3 open).");
  assert.equal((await run(["jot", "Send the mockups to Robin", "--when", "2099-01-05"], env)).out, "Jotted on the user's list (n3, when Monday, Jan 5, 2099).");
  const noDay = await run(["post", "Pick up the lockbox", "--when", "Monday at 3"], env);
  assert.equal(noDay.code, 1); assert.match(noDay.err, /^Refused: "Monday at 3" is not a day I can read/);
  assert.equal(notes.laneOpen("D").length, 0, "nothing noted without its day");
  door.close();
  const down = await run(["list"], { ...env, CR_NOTES_SOCK: path.join(tmp(), "none.sock") });
  assert.equal(down.code, 2); assert.match(down.err, /did not answer/);
});

test("--when: a lane's jot, post and reword carry the day he named; an unreadable or past day notes nothing", () => {
  const { api, notes } = make();
  const jot = api.laneNote("G", { verb: "jot", text: "Send the cleaning mockups to Robin", when: "Monday" });
  assert.deepEqual([jot.ok, jot.out], [true, "Jotted on the user's list (n1, when Monday, Nov 23, 2026)."]);
  assert.equal(notes.view().mine[0].when, "2026-11-23");
  const post = api.laneNote("G", { verb: "post", text: "Pick up the lockbox", when: "tomorrow" });
  assert.match(post.out, /^Posted n2 \(1 of 3 open, when Saturday, Nov 21, 2026\)\.$/);
  assert.match(api.laneNote("G", { verb: "list" }).out, /n2  Pick up the lockbox  \(when: 2026-11-21\)/);
  assert.match(api.laneNote("G", { verb: "reword", id: "n2", text: "Pick up the Juniper lockbox" }).out, /when Saturday, Nov 21/, "a reword keeps the day");
  assert.match(api.laneNote("G", { verb: "reword", id: "n2", text: "Pick up the Juniper lockbox", when: "11/24" }).out, /when Tuesday, Nov 24, 2026/);
  const before = notes.rev();
  for (const bad of [{ verb: "jot", text: "x", when: "Monday at 3" }, { verb: "post", text: "Another thing", when: "2026-11-01" }, { verb: "done", id: "n2", when: "Monday" }]) {
    assert.equal(api.laneNote("G", bad).ok, false, JSON.stringify(bad));
  }
  assert.equal(notes.rev(), before, "nothing half noted");
  assert.equal(api.laneNote("G", { verb: "jot", text: "No day", when: "  " }).ok, true, "a blank --when is no day");
});

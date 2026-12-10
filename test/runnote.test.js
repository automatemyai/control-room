"use strict";
// The note a lane gets when a run ends (lib/runnote.js, main/runnotes.js; SPEC "Run and Copy" › Tells the lane):
// its words, secrets masked, held until the lane is free, sent once, never typed over text in its box. Made-up
// commands, keys and times only; no tmux.
const test = require("node:test");
const assert = require("node:assert/strict");
const N = require("../src/lib/runnote");
const RC = require("../src/lib/runcard");
const { createRunNotes } = require("../src/main/runnotes");
const { Composer } = require("../src/main/composer");
const { PaneLocks } = require("../src/main/panelock");
const { registerRunActions } = require("../src/main/run-actions");

const T0 = Date.parse("2026-11-06T16:50:00-06:00");

test("masking: secret-shaped strings are hidden, ordinary output is kept", () => {
  const fake = {
    jwt: "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.c2lnbmF0dXJlLWZha2U",
    sk: "sk-ant-api03-FAKEfakeFAKEfake1234567890abcdef",
    gh: "ghp_FAKE1234567890abcdefFAKE1234567890",
    hex: "0123456789abcdef0123456789abcdef",
  };
  const m = N.maskSecrets([
    `SUPABASE_SERVICE_ROLE_KEY=${fake.sk}`, `token: "abc123def456"`, `Authorization: Bearer ${fake.jwt}`, `curl -H "x-api-key: q1w2e3r4t5"`,
    `postgres://admin:hunter22@db.example.test:5432/app`, fake.gh, `sum ${fake.hex}`, `-----BEGIN PRIVATE KEY-----\nMIIEfake\n-----END PRIVATE KEY-----`,
  ].join("\n"));
  for (const v of [fake.sk, "abc123def456", fake.jwt, "q1w2e3r4t5", "hunter22", fake.gh, fake.hex, "MIIEfake"]) assert.ok(!m.includes(v), v);
  assert.match(m, /postgres:\/\/admin:•••@db\.example\.test/);
  const plain = "✓ 977 tests passed\nwrote /Users/someone/Developer/Work/Acme_Maintenance_V2/web/out.json\nsignal processing done\nsession: cc";
  assert.equal(N.maskSecrets(plain), plain);
});

test("the note: one line when it worked; the masked last 15 lines when it failed", () => {
  const base = { startedAt: T0, endedAt: T0 + 65000, command: "npm run build", head: "npm run build" };
  assert.equal(N.noteText({ ...base, status: "done", exit: 0, text: "lots\nof output" }),
    "The user ran `npm run build` from Control Room: OK (exit 0) in 1 min 5 s.");
  const lines = Array.from({ length: 40 }, (_, i) => `line ${i + 1}`).concat("API_TOKEN=supersecretvalue");
  const bad = N.noteText({ ...base, status: "done", exit: 2, text: lines.join("\n") });
  assert.match(bad, /^The user ran `npm run build` from Control Room: failed \(exit 2\) in 1 min 5 s\. Last 15 lines \(secrets masked\):/);
  assert.ok(bad.includes("line 40") && !bad.includes("line 26\n") && bad.includes("line 27"));
  assert.ok(!bad.includes("supersecretvalue") && bad.includes("API_TOKEN=•••"));
  assert.match(bad, /full output if you need it\.$/);
  // Window closed with no exit code; a command with more lines; a secret in the command itself.
  const gone = N.noteText({ ...base, status: "gone", exit: null, command: "export PGPASSWORD=abcd1234xyz\npsql -c 'select 1'", text: "" });
  assert.match(gone, /^The user ran `export PGPASSWORD=•••` \(\+1 lines\) from Control Room: the window closed before it finished/);
  assert.ok(!gone.includes("```"), "no empty output block");
});

test("the note for a Run all: all OK, or which command failed and how many were skipped", () => {
  const out = { startedAt: T0, endedAt: T0 + 4000, steps: ["echo a", "false", "echo c"], status: "done" };
  assert.equal(N.noteText({ ...out, steps: ["echo a", "echo b"], stepExits: [0, 0], exit: 0, text: "" }),
    "The user ran your 2 commands from Control Room: all OK in 4 s.");
  assert.equal(N.noteText({ ...out, steps: ["echo a", "echo b"], stepExits: [0, 0], exit: 0, text: "" }, "Sam"),
    "Sam ran your 2 commands from Control Room: all OK in 4 s.");
  const t = N.noteText({ ...out, stepExits: [0, 1], exit: 1, text: `${RC.stepMark(1, 3)}\na\n${RC.stepMark(2, 3)}\nboom` });
  assert.match(t, /command 2 failed \(exit 1\) in 4 s: `false`; 1 after it skipped\. Last 15 lines of it/);
  assert.ok(t.includes("boom") && !t.includes("\na\n"));
});

test("life: waits for the run, holds while the lane is busy, sends when free, once", () => {
  let n = N.begin("run1", "B", T0);
  const running = { status: "running" }, done = { status: "done", exit: 0 };
  assert.equal(N.due(n, running, { status: "read" }, T0), false, "still running");
  assert.equal(N.due(n, done, { status: "working" }, T0), false, "lane busy");
  n = N.step(n, done, { status: "working" }, T0);
  assert.deepEqual([n.phase, n.why], ["held", "it is busy"]);
  assert.equal(N.due(n, done, null, T0), false, "lane not running");
  assert.equal(N.due(n, done, { status: "read" }, T0), true, "free, never tried");
  n = N.sent({ ...n, phase: "sending", triedAt: T0 }, { ok: false, error: "Its input box already has text in it. Nothing was sent." }, T0);
  assert.deepEqual([n.phase, n.why], ["held", "Its input box already has text in it."]);
  assert.equal(N.due(n, done, { status: "read" }, T0 + 5000), false, "not more often than RETRY_MS");
  assert.equal(N.due(n, done, { status: "read" }, T0 + N.RETRY_MS), true);
  n = N.sent({ ...n, phase: "sending" }, { ok: true }, T0 + N.RETRY_MS);
  assert.equal(n.phase, "sent");
  assert.equal(N.due(n, done, { status: "read" }, T0 + 99 * N.RETRY_MS), false, "sent once");
  // Dropped after two hours unsent; his own full-output send supersedes; a relaunch mid-send never sends twice.
  assert.equal(N.step(N.begin("r2", "B", T0), done, { status: "working" }, T0 + N.GIVE_UP_MS).phase, "dropped");
  assert.deepEqual(N.superseded(N.begin("r3", "B", T0), T0).why, "you sent the output");
  assert.equal(N.restore({ ...N.begin("r4", "B", T0), phase: "sending" }).phase, "dropped");
  assert.equal(N.restore({ id: 5 }), null);
});

test("the card's words for the note (both doors)", () => {
  const time = () => "4:51 PM";
  assert.deepEqual(RC.noteView({ phase: "waiting" }, "B"), { cls: "", text: "Sending to B…" });
  assert.deepEqual(RC.noteView({ phase: "sent", sentAt: T0 }, "B"), { cls: "", text: "Sent to B" });
  assert.deepEqual(RC.noteView({ phase: "dropped", why: "you sent the output" }, "B"), { cls: "", text: "Sent to B" });
  assert.deepEqual(RC.noteView({ phase: "dropped", why: "not sent within 2 hours" }, "B"), { cls: "bad", text: "Not sent to B", title: "not sent within 2 hours" });
  assert.equal(RC.noteView(null, "B"), null);
});

// main/runnotes.js over a fake runner and a fake send; a store in memory.
function notesSetup({ status = "running", lane = { status: "read" }, send } = {}) {
  let t = T0;
  const run = { id: "abcd1234ef", key: "B", startedAt: T0, head: "ls", status, exit: null };
  const sends = [], data = {};
  const runner = {
    get: (id) => { if (id !== run.id) throw new Error("Unknown run."); return run; },
    windows: async () => new Set(), info: (r) => ({ ...r }),
    output: async () => ({ ...run, endedAt: T0 + 3000, command: "ls", text: "a\nb" }),
  };
  const store = { get: (k) => data[k], set: (k, v) => { data[k] = JSON.parse(JSON.stringify(v)); } };
  const laneState = { v: lane };
  const notes = createRunNotes({ runner, store, now: () => t, lane: () => laneState.v, log: () => {},
    send: send || (async (key, text) => { sends.push({ key, text }); return { ok: true }; }) });
  return { notes, run, sends, data, store, laneState, tick: (ms) => { t += ms; }, runner };
}

test("main: the note goes once the run ends and the lane is free; nothing while it runs", async () => {
  const s = notesSetup();
  s.notes.begin(s.run);
  await s.notes.look();
  assert.equal(s.sends.length, 0, "still running");
  Object.assign(s.run, { status: "done", exit: 0 });
  s.laneState.v = { status: "working" };
  await s.notes.look();
  assert.equal(s.sends.length, 0, "lane busy");
  assert.equal(s.notes.get(s.run.id).phase, "held");
  s.laneState.v = { status: "read" };
  await s.notes.look();
  assert.deepEqual(s.sends, [{ key: "B", text: "The user ran `ls` from Control Room: OK (exit 0) in 3 s." }]);
  assert.equal(s.notes.get(s.run.id).phase, "sent");
  await s.notes.look(); s.tick(N.RETRY_MS); await s.notes.look();
  assert.equal(s.sends.length, 1, "never twice");
  // A relaunch reads the store back and does not send again.
  const again = createRunNotes({ runner: s.runner, store: s.store, now: () => T0, lane: () => ({ status: "read" }), send: async () => { throw new Error("sent twice"); } });
  await again.look();
  assert.equal(again.get(s.run.id).phase, "sent");
});

test("main: a refusal (his text in its box) holds the note; retried later; his full-output send stops it", async () => {
  let refuse = true; const texts = [];
  const s = notesSetup({ status: "done", send: async (k, text) => { texts.push(text); return refuse ? { ok: false, error: "Its input box already has text in it. Nothing was sent." } : { ok: true }; } });
  s.run.exit = 0;
  s.notes.begin(s.run);
  await s.notes.look();
  assert.equal(s.notes.get(s.run.id).phase, "held");
  await s.notes.look();
  assert.equal(texts.length, 1, "not retried at once");
  refuse = false; s.tick(N.RETRY_MS); await s.notes.look();
  assert.equal(s.notes.get(s.run.id).phase, "sent");
  const s2 = notesSetup({ status: "done" });
  s2.notes.begin(s2.run); s2.notes.superseded(s2.run.id); await s2.notes.look();
  assert.equal(s2.sends.length, 0);
});

test("composer: his send waits for a note being typed instead of being refused", async () => {
  const typed = [], locks = new PaneLocks();
  let release; const gate = new Promise((r) => { release = r; });
  const note = locks.with("A", "note", () => gate, () => new Error("held"));
  const RULE = "─".repeat(60);
  const s = { typed: "" };
  const run = async (args) => {
    if (args[0] === "capture-pane") return [RULE, "\x1b[39m❯ " + s.typed, RULE, "  ⏵⏵ auto mode on", ""].join("\n");
    if (args[0] === "send-keys") { const k = args[args.length - 1]; if (args.includes("-l")) s.typed += k; else if (k === "Enter") { typed.push(s.typed); s.typed = ""; } }
    return "";
  };
  let waits = 0;
  const c = new Composer({ run, locks, sleep: async () => { if (++waits === 3) release(); await new Promise((r) => setImmediate(r)); } });
  const mine = c.sendText("A", "his words");
  await note;
  await mine;
  assert.deepEqual(typed, ["his words"]);
  // A second note while one is typed is refused (one at a time).
  let rel2; const g2 = new Promise((r) => { rel2 = r; });
  const first = locks.with("A", "note", () => g2, () => new Error("held"));
  await assert.rejects(c.sendText("A", "another note", { note: true }), /Still telling it how a run went/);
  rel2(); await first;
});

test("run-actions: his Run click begins the note; the run carries it; Full output from the app window only stops it", async () => {
  const handlers = {}, begun = [], superseded = [];
  const notes = { begin: (r) => begun.push(r.id), get: (id) => (id === "abcd1234ef" ? { phase: "held", why: "it is busy", sentAt: null, key: "E" } : null),
    superseded: (id) => superseded.push(id) };
  const runner = { start: async () => ({ id: "abcd1234ef", status: "running" }), list: async () => [{ id: "abcd1234ef" }, { id: "zzzz9999yy" }],
    output: async (id) => ({ id }), get: (id) => { if (id !== "abcd1234ef") throw new Error("Unknown run."); return {}; } };
  const app = { sender: {}, senderFrame: {} };
  registerRunActions({ ipc: { handle: (ch, fn) => { handlers[ch] = fn; } }, runner, notes, fromApp: (e) => e === app, validKey: (k) => k === "E",
    cwdOf: () => "/tmp", nameOf: (k) => k, tmuxBin: "tmux", clipboard: { writeText() {} } });
  const p = await handlers["cr:run-prepare"](app, "E", "ls");
  const r = await handlers["cr:run-start"](app, p.token);
  assert.deepEqual(begun, ["abcd1234ef"]);
  assert.deepEqual(r.run.note, { phase: "held", why: "it is busy", sentAt: null });
  const l = await handlers["cr:runs"](app, "E");
  assert.ok(l.runs[0].note && !l.runs[1].note);
  assert.deepEqual(await handlers["cr:run-sent-full"]({}, "abcd1234ef"), { ok: false, error: "Not from the app window." });
  assert.equal((await handlers["cr:run-sent-full"](app, "nope")).ok, false);
  assert.equal((await handlers["cr:run-sent-full"](app, "abcd1234ef")).ok, true);
  assert.deepEqual(superseded, ["abcd1234ef"]);
});

test("tell: a written note with no run goes once when the lane is free, survives a relaunch, never twice", async () => {
  const store = fakeStoreRN();
  let t = 1000, lane = { status: "working" };
  const sent = [];
  const notes = createRunNotes({ runner: { info: () => { throw new Error("no run"); } }, store, now: () => t, lane: () => lane, log: () => {},
    send: async (key, text, button) => { sent.push(button ? [key, text, button] : [key, text]); return { ok: true }; } });
  assert.equal(notes.tell("sent:x", "C", "Sam sent the email you drafted ✓.", { name: "Email sent", his: false }), true);
  assert.equal(notes.tell("sent:x", "C", "again"), false);
  await notes.look();
  assert.equal(sent.length, 0, "held while the lane works");
  assert.equal(notes.get("sent:x").phase, "held");
  lane = { status: "read" }; t += N.RETRY_MS;
  await notes.look();
  assert.deepEqual(sent, [["C", "Sam sent the email you drafted ✓.", { name: "Email sent", his: false }]], "the note goes under its tag");
  const again = createRunNotes({ runner: {}, store, now: () => t, lane: () => lane, send: async () => { throw new Error("sent twice"); } });
  await again.look();
  assert.equal(again.get("sent:x").phase, "sent");
});
function fakeStoreRN() { const m = {}; return { get: (k) => m[k], set: (k, v) => { m[k] = v; } }; }

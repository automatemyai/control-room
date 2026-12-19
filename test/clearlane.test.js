"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");
const fs = require("fs");
const { clearLane, clearNote, clearEnv, canClear, SCRIPT } = require("../src/main/clearlane");
const T = require("../src/lib/turns");
const H = require("../src/lib/held");

const REPO = "/Users/x/Acme";
const fake = (result) => {
  const calls = [];
  const exec = (file, args, opts, cb) => { calls.push({ file, args, opts }); setImmediate(() => cb(...result)); };
  return { calls, deps: { exec, exists: (p) => p === path.join(REPO, SCRIPT) || p === "/opt/homebrew/bin/node", env: { PATH: "/usr/bin", TMUX_PANE: "%9", HOME: "/h" } } };
};

test("clearLane runs the project's script with fixed args, no shell, TMUX_PANE removed", async () => {
  const f = fake([null, "CLEARED H a -> b, woken\n", ""]);
  const r = await clearLane({ pane: "%12", cwd: REPO }, f.deps);
  assert.deepEqual(r, { code: 0, line: "CLEARED H a -> b, woken" });
  const c = f.calls[0];
  assert.equal(c.file, "/opt/homebrew/bin/node");
  assert.deepEqual(c.args, [path.join(REPO, SCRIPT), "--self", "%12", "--clear", "--yes"]);
  assert.equal(c.opts.cwd, REPO);
  assert.equal("TMUX_PANE" in c.opts.env, false);
  assert.equal(c.opts.shell, undefined);
  assert.match(c.opts.env.PATH, /^\/opt\/homebrew\/bin:.*:\/usr\/bin$/);
});

test("clearLane refuses a bad pane or a repo without the script, before running anything", () => {
  const f = fake([null, "", ""]);
  for (const pane of [undefined, "", "12", "%1; rm -rf /", "%a"]) assert.throws(() => clearLane({ pane, cwd: REPO }, f.deps), /No terminal pane/);
  for (const cwd of [undefined, "", "relative/Acme", "/Users/x/Other"]) assert.throws(() => clearLane({ pane: "%1", cwd }, f.deps), /not set up for this agent/);
  assert.equal(f.calls.length, 0);
});

test("clearLane passes the exit code and the last output line through", async () => {
  const err = Object.assign(new Error("x"), { code: 65 });
  assert.deepEqual(await clearLane({ pane: "%1", cwd: REPO }, fake([err, "SKIP a flush is running\n", ""]).deps), { code: 65, line: "SKIP a flush is running" });
  const killed = Object.assign(new Error("t"), { killed: true, code: null });
  assert.deepEqual(await clearLane({ pane: "%1", cwd: REPO }, fake([killed, "", ""]).deps), { code: null, line: "TIMEOUT Control Room stopped waiting" });
});

test("canClear: only a project folder holding the script, one look per folder per 30 s", () => {
  let looks = 0, t = 1000, has = true;
  const deps = { memo: new Map(), now: () => t, exists: (p) => { looks++; return has && p === path.join(REPO, SCRIPT); } };
  assert.equal(canClear(REPO, deps), true);
  assert.equal(canClear("/Users/x/Other", deps), false);
  for (const cwd of [undefined, null, "", "relative/Acme", 7]) assert.equal(canClear(cwd, deps), false);
  assert.equal(looks, 2, "a bad folder is never looked at");
  has = false; t += 29000;
  assert.equal(canClear(REPO, deps), true, "kept for 30 s");
  assert.equal(looks, 2);
  t += 2000;
  assert.equal(canClear(REPO, deps), false, "looked at again after 30 s");
  assert.equal(looks, 3);
});

test("the ring draws Clear and sends its notes message only where the project has the script", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "compact.js"), "utf8");
  assert.match(src, /\(canClear \? `<button class="btn primary" data-cc-clear/, "the Clear button is drawn behind canClear");
  const run = src.slice(src.indexOf("async function runClear(k) {"));
  assert.ok(run.indexOf("if (!rec(k).canClear)") > 0 && run.indexOf("if (!rec(k).canClear)") < run.indexOf("window.cr.send("), "runClear stops before it sends");
  // His 12-18 8:55 AM (lane A): the first tap typed its long notes message with nothing on screen; the second was refused.
  assert.ok(run.indexOf('ringSend(k, "clear", () => window.cr.send(') > 0, "runClear's notes message goes through ringSend (the ring spins, a second tap does nothing)");
  assert.match(src, /async function ringSend\(k, word, fn\) \{\n  if \(ringSending\[k\]\) return null;/, "a second tap while one types sends nothing");
  assert.match(src, /ringSending\[k\] === "compact" \? "Compacting" : ringSending\[k\] \? "Clearing"/, "the ring spins while its notes message types");
  const main = fs.readFileSync(path.join(__dirname, "..", "src", "main", "main.js"), "utf8");
  assert.match(main, /ck = clearKind\(\(sessionInfo\.get\(a\.key\) \|\| \{\}\)\.cwd, \{ selfClearOn: SC\.on && /, "main asks clearKind per agent");
  assert.match(main, /canClear: !!devSnapshot\.snapshotMode\(\) \|\| !!ck, clearNotePath: crNote/, "main sends canClear and the runner's note path per agent");
});

test("clearNote: one plain sentence per outcome", () => {
  assert.equal(clearNote("H Control Room", { code: 0, line: "CLEARED H a -> b, woken" }), "", "a clean clear shows no note");
  assert.equal(clearNote("C Mail", { code: 0, line: "CLEARED C a -> b (idle note, not woken)" }), "", "left idle: no note either");
  assert.equal(clearNote("H", { code: 0, line: "STARTED pid 9: runs once this turn ends; result in x.log" }), "Clear of H didn't finish: STARTED pid 9: runs once this turn ends; result in x.log", "a detached start is never 'cleared'");
  assert.equal(clearNote("I", { code: 65, line: "SKIP this pane's session changed (1bc79ded -> 51bb0a7e) without this run's clear" }), "", "cleared another way meanwhile: no note");
  assert.equal(clearNote("I", { code: 65, line: "SKIP this pane was already cleared" }), "");
  assert.equal(clearNote("C Mail", { code: 0, line: "SKIP a clear is already waiting on this pane (pid 46243)" }), "", "a clear already queued: no note");
  assert.equal(clearNote("H", { code: 65, line: "SKIP handoff note is older than 10 min" }), "Didn't clear H: handoff note is older than 10 min.");
  assert.equal(clearNote("H", { code: 1, line: "CLEARED H a -> b; NOT woken (pane never idle)" }), "H cleared, but the wake line didn't go in. Send it a message to start it.");
  assert.equal(clearNote("H", { code: 1, line: "TIMEOUT /clear sent, no new session id seen; not woken" }), "Clear of H didn't finish: TIMEOUT /clear sent, no new session id seen; not woken");
});

test("clearEnv keeps the rest of the environment", () => {
  assert.deepEqual(clearEnv({ HOME: "/h", TMUX_PANE: "%3" }), { HOME: "/h", LANE_COMPACT_CHILD: "1", CR_CLEAR_CHILD: "1", PATH: "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin" });
});

test("isReadyToClear: the last line exactly, never with Not ready", () => {
  for (const t of ["Ready to clear.", "Note written.\n\nReady to clear.", "Ready to clear"]) assert.ok(T.isReadyToClear(t), t);
  for (const t of ["Ready to compact.", "ready to clear.", "Not ready: mid-edit\nReady to clear.", "Ready to clear.\nOne more thing"]) assert.ok(!T.isReadyToClear(t), t);
});

test("compactVerdict with the clear sign-off sends on Ready to clear. and drops on Ready to compact.", () => {
  const note = "Before you clear: write the note.";
  const items = (reply) => [{ kind: "user", text: note, ts: 1000 }, { kind: "assistant", text: reply, ts: 2000 }, { kind: "stophook", blocked: false, ts: 2100 }];
  const opts = { note, after: 1000, isReady: T.isReadyToClear, word: "clear" };
  assert.equal(T.compactVerdict(items("Ready to clear."), opts).state, "send");
  const v = T.compactVerdict(items("Ready to compact."), opts);
  assert.equal(v.state, "drop");
  assert.equal(T.compactDropNote("Lane H", v, "clear"), "Didn't clear: Lane H replied instead. Read its reply.");
  // The lane's own Stop decides once its hook summary did not block.
  assert.equal(T.compactVerdict(items("Ready to clear."), { ...opts, stop: { at: 2050, signoff: "clear" } }).state, "send");
  assert.equal(T.stopSignoff({ at: 2050, signoff: "clear" }, [{ kind: "assistant", ts: 2000 }]), undefined, "a clear Stop the hook may still send back waits");
});

test("a cancelled held clear says Clear", () => {
  assert.equal(H.compactCancelNote("Control Room", "Clear"), "Clear cancelled. Nothing more goes to Control Room.");
});

test("readySignOff for clear: a lane already signed off Ready to clear. clears with no second note", () => {
  const items = [{ kind: "user", text: "Before you clear: …", ts: 1 }, { kind: "assistant", text: "Ready to clear.", ts: 2 }, { kind: "stophook", blocked: false, ts: 3 }];
  assert.deepEqual(T.readySignOff(items, { status: "idle" }, "clear"), { at: 2 });
  assert.deepEqual(T.readySignOff(items, { status: "idle" }), { at: 2 }, "Compact reads the clear sign-off too (the flush sign-off renamed)");
  assert.deepEqual(T.readySignOff([{ kind: "user", text: "x", ts: 1 }], { status: "idle", lastStop: { at: 5, signoff: "clear", hookActive: true } }), { at: 5 });
  const cn = "Before you compact: re-read your context doc.";
  const ci = (reply) => [{ kind: "user", text: cn, ts: 1000 }, { kind: "assistant", text: reply, ts: 2000 }, { kind: "stophook", blocked: false, ts: 2100 }];
  assert.equal(T.compactVerdict(ci("Notes saved.\n\nReady to clear."), { note: cn, after: 900 }).state, "send");
  assert.equal(T.compactVerdict(ci("Ready to clear."), { note: cn, after: 900, stop: { at: 2050, signoff: "clear", hookActive: true } }).state, "send");
  assert.equal(T.compactVerdict(ci("Ready to clear. One question:"), { note: cn, after: 900 }).state, "drop");
  const compactItems = [{ kind: "assistant", text: "Ready to compact.", ts: 2 }];
  assert.equal(T.readySignOff(compactItems, { status: "idle" }, "clear"), null, "Ready to compact. still gets the clear note");
  assert.deepEqual(T.readySignOff(items, { status: "idle", lastStop: { at: 5, signoff: "clear", hookActive: true } }, "clear"), { at: 5 });
});

test("node is found on the PATH when it is in neither usual folder; found nowhere, it is run by name", async () => {
  const script = path.join(REPO, SCRIPT);
  const run = async (exists, PATH) => {
    const calls = [];
    const exec = (file, args, opts, cb) => { calls.push(file); setImmediate(() => cb(null, "CLEARED\n", "")); };
    await clearLane({ pane: "%4", cwd: REPO }, { exec, exists, env: { PATH } });
    return calls[0];
  };
  assert.equal(await run((p) => p === script || p === "/opt/local/bin/node", "/usr/bin:/opt/local/bin"), "/opt/local/bin/node");
  assert.equal(await run((p) => p === script, "/usr/bin"), "node");
});

test("clearKind: the project's script wins, then Control Room's runner when self-clear is on, else none", () => {
  const { clearKind } = require("../src/main/clearlane");
  const has = (p) => p === path.join(REPO, SCRIPT);
  assert.equal(clearKind(REPO, { exists: has, memo: new Map(), selfClearOn: true }), "project");
  assert.equal(clearKind("/Users/x/Other", { exists: has, memo: new Map(), selfClearOn: true }), "cr");
  assert.equal(clearKind("/Users/x/Other", { exists: has, memo: new Map() }), null);
  assert.equal(clearKind("relative", { exists: has, memo: new Map(), selfClearOn: true }), null);
  assert.equal(canClear("/Users/x/Other", { exists: has, memo: new Map(), selfClearOn: true }), true);
});

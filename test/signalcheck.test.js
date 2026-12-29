"use strict";
// The Claude Code signals check (SPEC "Self-check", Claude Code signals): each mock scenario's verdict from a fake
// events file, the live log's field shapes (present / missing / not seen), the version trigger, the result row in
// Self-check and Robots, main's one-at-a-time runner with a fake child, and the mock API itself on 127.0.0.1.
// Never starts claude or tmux.
const test = require("node:test");
const assert = require("node:assert/strict");
const SG = require("../src/lib/signalcheck");
const R = require("../src/addons/robots/lib");
const { createSignalCheck } = require("../src/main/signalcheck");

const line = (o) => JSON.stringify({ pane: null, session_id: "s1", agent_id: null, ts: "2026-11-06T04:10:48.000Z", ...o });
const file = (...rows) => rows.map(line).join("\n") + "\n";
const start = { event: "SessionStart", extra: { source: "startup" } };
const prompt = { event: "UserPromptSubmit" };
const end = { event: "SessionEnd", extra: { reason: "prompt_input_exit" } };
const fail = (error, plan) => ({ event: "StopFailure", extra: { error }, ...(plan === undefined ? {} : { plan_limit: plan }) });

// ---------- scenarios ----------

test("each scenario passes on the events 2.1.285 writes", () => {
  const ok = { plan: fail("rate_limit", true), r429: fail("rate_limit", false), r529: fail("server_error", false), r402: fail("billing_error", false) };
  for (const [name, f] of Object.entries(ok)) {
    const v = SG.scenarioVerdict(name, SG.parseEvents(file(start, prompt, f, end)));
    assert.deepEqual(v, { scenario: name, ok: true, problems: [] }, name);
  }
});

test("a plan limit that reads as a per-minute 429 fails by name, and the reverse", () => {
  const plan = SG.scenarioVerdict("plan", SG.parseEvents(file(start, fail("rate_limit", false), end)));
  assert.equal(plan.ok, false);
  assert.deepEqual(plan.problems, ["plan_limit false (want true)"]);
  const r429 = SG.scenarioVerdict("r429", SG.parseEvents(file(start, fail("rate_limit", true), end)));
  assert.deepEqual(r429.problems, ["plan_limit true (want false)"]);
  const gone = SG.scenarioVerdict("plan", SG.parseEvents(file(start, fail("rate_limit"), end)));
  assert.deepEqual(gone.problems, ["plan_limit missing (want true)"]);
});

test("a renamed error word, a missing or doubled StopFailure, and the session ends fail", () => {
  assert.deepEqual(SG.scenarioVerdict("r529", SG.parseEvents(file(start, fail("overloaded"), end))).problems, ["StopFailure error overloaded (want server_error)"]);
  assert.deepEqual(SG.scenarioVerdict("r402", SG.parseEvents(file(start, { event: "StopFailure", extra: {} }, end))).problems, ["StopFailure error missing (want billing_error)"]);
  assert.deepEqual(SG.scenarioVerdict("r529", SG.parseEvents(file(start, prompt, end))).problems, ["no StopFailure"]);
  assert.deepEqual(SG.scenarioVerdict("r529", SG.parseEvents(file(start, fail("server_error"), fail("server_error"), end))).problems, ["2 StopFailures (want 1)"]);
  assert.deepEqual(SG.scenarioVerdict("r402", SG.parseEvents(file(fail("billing_error")))).problems, ["no SessionStart", "no SessionEnd"]);
  assert.deepEqual(SG.scenarioVerdict("r402", SG.parseEvents(file({ event: "SessionStart", extra: { source: "resume" } }, fail("billing_error"),
    { event: "SessionEnd", extra: { reason: "other" } }))).problems,
  ["SessionStart source resume (want startup)", "SessionEnd reason other (want prompt_input_exit)"]);
  // The older field name still reads; a sub-agent's StopFailure is not the session's.
  assert.equal(SG.scenarioVerdict("r529", SG.parseEvents(file(start, { event: "StopFailure", extra: { error_type: "server_error" } }, end))).ok, true);
  assert.equal(SG.scenarioVerdict("r529", SG.parseEvents(file(start, { ...fail("server_error"), agent_id: "a1" }, end))).ok, false);
  assert.equal(SG.scenarioVerdict("nope", []).ok, false);
});

// ---------- the live log's field shapes ----------

test("field shapes: every newest event carries its fields", () => {
  const ev = SG.parseEvents(file(
    { event: "Stop", signoff: null, hook_active: false, pane: "%1" },
    { event: "PostCompact", extra: { trigger: "manual" } },
    { event: "UserPromptSubmit", pane: "%1" },
    { event: "StopFailure", extra: { error: "rate_limit" }, plan_limit: true }));
  assert.deepEqual(SG.fieldShapeCheck(ev), { ok: true, failed: [], notSeen: [] });
  // reason in place of trigger also reads
  assert.equal(SG.fieldShapeCheck(SG.parseEvents(file({ event: "PostCompact", extra: { reason: "auto" } }))).ok, true);
});

test("field shapes: the NEWEST event decides, and a missing field fails by name", () => {
  const ev = SG.parseEvents(file(
    { event: "Stop", signoff: "compact", hook_active: true, pane: "%1" },
    { event: "Stop", pane: "%1" },                                    // newer, both fields gone
    { event: "PostCompact", extra: {} },
    { event: "UserPromptSubmit", session_id: null, pane: "%1" },
    { event: "StopFailure", extra: { error: "rate_limit" } }));
  const r = SG.fieldShapeCheck(ev);
  assert.equal(r.ok, false);
  assert.deepEqual(r.failed, ["Stop.signoff", "Stop.hook_active", "PostCompact.extra.trigger", "UserPromptSubmit.session_id", "StopFailure.plan_limit"]);
  assert.deepEqual(r.notSeen, []);
});

test("field shapes: a kind with no event yet is not seen, never a failure", () => {
  const r = SG.fieldShapeCheck(SG.parseEvents(file({ event: "Stop", signoff: "switch", hook_active: false, pane: "%2" }) + "not json\n"));
  assert.deepEqual(r, { ok: true, failed: [], notSeen: ["PostCompact", "UserPromptSubmit", "StopFailure"] });
  assert.deepEqual(SG.fieldShapeCheck([]).notSeen, ["Stop", "PostCompact", "UserPromptSubmit", "StopFailure"]);
});

// ---------- wiring, version trigger, result ----------

test("PermissionDenied must run cr-hook.mjs", () => {
  const hook = (cmd) => ({ hooks: { PermissionDenied: [{ hooks: [{ type: "command", command: cmd }] }] } });
  assert.equal(SG.permissionDeniedWired(hook('node "/Users/x/Switchboard/hooks/cr-hook.mjs"')), true);
  assert.equal(SG.permissionDeniedWired(hook("node other.mjs")), false);
  assert.equal(SG.permissionDeniedWired({ hooks: {} }), false);
  assert.equal(SG.permissionDeniedWired(null), false);
});

test("a new Claude Code version is due a test; the same one, or none read, is not", () => {
  assert.equal(SG.versionDue(undefined, "2.1.285"), true);
  assert.equal(SG.versionDue("2.1.285", "2.1.286"), true);
  assert.equal(SG.versionDue("2.1.285", "2.1.285"), false);
  assert.equal(SG.versionDue("2.1.285", null), false);
});

const passing = { version: "2.1.285", scenarios: SG.SCENARIO_ORDER.map((s) => ({ scenario: s, ok: true, problems: [] })),
  fields: { ok: true, failed: [], notSeen: ["StopFailure"] }, selfTests: [{ name: "agent-watchdog.mjs", code: 0 }, { name: "lane-compact.mjs", code: 0 }],
  permissionDenied: true };

test("the result row: pass, and red naming the scenario, the field and the version", () => {
  const ok = SG.combine(passing, 1000);
  assert.equal(ok.ok, true);
  const row = SG.checkRow(ok, false);
  assert.equal(row.name, "Claude Code signals (version 2.1.285)");
  assert.equal(row.result, "pass");
  assert.match(row.reason, /4 of 4 mock scenarios.*not seen yet: StopFailure/);
  assert.equal(SG.robotRow(ok, false).health, "ok");

  const bad = SG.combine({ ...passing, version: "2.1.290",
    scenarios: [{ scenario: "plan", ok: false, problems: ["plan_limit false (want true)"] }, ...passing.scenarios.slice(1)],
    fields: { ok: false, failed: ["Stop.hook_active"], notSeen: [] }, selfTests: [{ name: "lane-compact.mjs", code: 1 }], permissionDenied: false }, 2000);
  assert.equal(bad.ok, false);
  const red = SG.checkRow(bad, false);
  assert.equal(red.result, "fail");
  assert.equal(red.name, "Claude Code signals (version 2.1.290)");
  for (const want of ["2.1.290", "plan: plan_limit false (want true)", "Stop.hook_active", "lane-compact.mjs --self-test exit 1", "PermissionDenied"])
    assert.ok(red.reason.includes(want), want);
  const rob = SG.robotRow(bad, false);
  assert.equal(rob.health, "failed");
  assert.equal(rob.id, "control-room.signals");
  assert.ok(rob.why.includes("plan: plan_limit false"));
  // A broken run (timeout) is red too; no result yet is unknown; a run going reads running.
  assert.equal(SG.combine({ version: "2.1.285", error: "took longer than 3 minutes" }, 3).failures[0], "took longer than 3 minutes");
  assert.equal(SG.checkRow(null, false).result, "unknown");
  assert.equal(SG.robotRow(ok, true).health, "running");
});

test("a failing signals check reads like a failing robot owned by the Researcher", () => {
  const rob = SG.robotRow(SG.combine({ ...passing, permissionDenied: false }, 5), false);
  R.setOwners({ keys: ["H", "Researcher"], keeper: "H" });
  assert.equal(R.ownerOf(rob.id, {}), "H", "the keeper");
  const ask = R.fixAsk(rob);
  assert.match(ask, /^The Claude Code signals \(version 2\.1\.285\) robot \(in Switchboard, not launchd\) failed: version 2\.1\.285: PermissionDenied hook not wired/);
  assert.equal(R.summary([rob]).alert, true);
});

// ---------- main's runner (fake child) ----------

function fakeStore(init = {}) { const data = { ...init }; return { data, get: (k) => data[k], set: (k, v) => { data[k] = v; } }; }

test("main: a new version runs once, the same version never again; one run at a time", async () => {
  const store = fakeStore();
  let version = "2.1.285", calls = 0, release;
  const sc = createSignalCheck({ store, onChange() {}, log() {}, now: () => 42, version: async () => version,
    runner: (v) => { calls++; return new Promise((r) => { release = () => r({ ...passing, version: v }); }); } });
  assert.equal(await sc.versionTick(), true);
  assert.equal(sc.running, true);
  assert.equal(await sc.versionTick(), false);           // skipped while one is going
  const again = sc.run("manual");                        // the same run
  await new Promise((r) => setImmediate(r));
  release();
  const res = await again;
  assert.equal(calls, 1);
  assert.equal(res.ok, true);
  assert.equal(res.trigger, "version");
  assert.equal(store.data.signalcheckVersion, "2.1.285");
  assert.equal(await sc.versionTick(), false);           // tested already
  version = "2.1.286";
  assert.equal(await sc.versionTick(), true);
  await new Promise((r) => setImmediate(r));
  release();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(calls, 2);
  assert.equal(store.data.signalcheckVersion, "2.1.286");
  assert.equal(sc.check().result, "pass");
});

test("main: a child that breaks stores a red result naming the version", async () => {
  const store = fakeStore();
  const sc = createSignalCheck({ store, onChange() {}, log() {}, version: async () => "2.1.300",
    runner: async () => ({ error: "took longer than 3 minutes" }) });
  const r = await sc.run("weekly");
  assert.equal(r.ok, false);
  assert.equal(r.version, "2.1.300");
  assert.equal(sc.robot().health, "failed");
  assert.match(sc.check().reason, /^Version 2\.1\.300: took longer than 3 minutes/);
});

// ---------- the stale rule (ruled 2026-11-06 8:34 AM CST: a fail from before a fix was installed) ----------

test("stale: a result from other signal-check code, or an untested version, runs again; a current one does not", () => {
  const r = { ok: false, codeId: "old" };
  assert.equal(SG.staleResult(r, "new", "2.1.285", "2.1.285"), true, "recorded by older code");
  assert.equal(SG.staleResult({ ok: true }, "new", "2.1.285", "2.1.285"), true, "a result from before ids were stored");
  assert.equal(SG.staleResult({ ok: false, codeId: "new" }, "new", "2.1.285", "2.1.285"), false, "this code's own fail stands");
  assert.equal(SG.staleResult({ ok: true, codeId: "new" }, "new", "2.1.285", "2.1.290"), true, "a run is due: new Claude Code");
  assert.equal(SG.staleResult(null, "new", undefined, "2.1.285"), true, "never run");
  assert.equal(SG.staleResult(null, "new", undefined, null), false, "no version known: nothing to test against");
});

test("main: the result stores this code's id; opening the panel re-runs a fail from older code, once", async () => {
  const store = fakeStore({ signalcheck: { at: 1, version: "2.1.285", ok: false, failures: ["plan: no StopFailure"], notSeen: [], scenarios: [], codeId: "old" },
    signalcheckVersion: "2.1.285" });
  let calls = 0;
  const sc = createSignalCheck({ store, onChange() {}, log() {}, now: () => 42, codeId: "new", version: async () => "2.1.285",
    runner: async (v) => { calls++; return { ...passing, version: v }; } });
  assert.equal(sc.check().result, "fail");
  assert.equal(sc.freshen("2.1.285"), true);
  assert.equal(sc.running, true, "started at once, so the panel says Checking…");
  assert.equal(sc.freshen("2.1.285"), false, "one run at a time");
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(calls, 1);
  assert.equal(store.data.signalcheck.codeId, "new");
  assert.equal(store.data.signalcheck.trigger, "stale");
  assert.equal(sc.check().result, "pass");
  assert.equal(sc.freshen("2.1.285"), false, "fresh now");
  assert.equal(await sc.versionTick(), false);
  assert.equal(calls, 1);
});

test("main: the launch / hourly tick also re-runs a result from older code", async () => {
  const store = fakeStore({ signalcheck: { at: 1, version: "2.1.285", ok: true, failures: [], notSeen: [], scenarios: [], codeId: "old" }, signalcheckVersion: "2.1.285" });
  const sc = createSignalCheck({ store, onChange() {}, log() {}, codeId: "new", version: async () => "2.1.285", runner: async (v) => ({ ...passing, version: v }) });
  assert.equal(await sc.versionTick(), true);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(store.data.signalcheck.codeId, "new");
});

test("the code id follows the signal-check files", () => {
  const { codeIdOf, CODE_ID } = require("../src/main/signalcheck");
  assert.match(CODE_ID, /^[0-9a-f]{16}$/);
  assert.equal(codeIdOf(), CODE_ID);
  assert.notEqual(codeIdOf([__filename]), CODE_ID);
});

// ---------- the mock API (local HTTP only) ----------

test("the mock answers /api/hello 200 and each scenario's error, on 127.0.0.1", async () => {
  const { startMock } = await import("../src/main/selfcheck-mock.mjs");
  const m = await startMock("plan");
  try {
    assert.ok(m.port > 0);
    const hello = await fetch(`http://127.0.0.1:${m.port}/api/hello`, { method: "HEAD" });
    assert.equal(hello.status, 200);
    const r = await fetch(`http://127.0.0.1:${m.port}/v1/messages`, { method: "POST", body: "{}" });
    assert.equal(r.status, 429);
    assert.equal(r.headers.get("anthropic-ratelimit-unified-status"), "rejected");
    assert.equal((await r.json()).error.type, "rate_limit_error");
  } finally { await m.close(); }
  for (const [mode, status] of [["r429", 429], ["r529", 529], ["r402", 402]]) {
    const k = await startMock(mode);
    try { assert.equal((await fetch(`http://127.0.0.1:${k.port}/v1/messages`, { method: "POST" })).status, status); } finally { await k.close(); }
  }
});

test("findBin: the usual folders first, then the folders on PATH, else null", () => {
  const has = (...ps) => ({ isFile: (p) => ps.includes(p), env: { PATH: "/opt/local/bin/:relative:/usr/bin::/x y/bin" } });
  const fixed = ["/opt/homebrew/bin/tmux", "/usr/local/bin/tmux"];
  assert.equal(SG.findBin(fixed, "tmux", has("/usr/local/bin/tmux", "/opt/local/bin/tmux")), "/usr/local/bin/tmux", "a usual folder wins over PATH");
  assert.equal(SG.findBin(fixed, "tmux", has("/opt/local/bin/tmux", "/usr/bin/tmux")), "/opt/local/bin/tmux", "PATH order, trailing slash dropped");
  assert.equal(SG.findBin(fixed, "tmux", has("/x y/bin/tmux", "relative/tmux")), "/x y/bin/tmux", "a relative PATH entry is never used");
  assert.equal(SG.findBin(fixed, "tmux", has()), null);
  assert.equal(SG.findBin(fixed, "tmux", { isFile: (p) => p === fixed[0] }), fixed[0], "no env at all");
  const src = require("fs").readFileSync(require("path").join(__dirname, "..", "src", "main", "signalcheck-run.mjs"), "utf8");
  for (const name of ["claude", "node"]) assert.match(src, new RegExp(`\\], "${name}"\\);`), name + " goes through findBin");
  assert.match(src, /const TMUX = Bundled\.pickTmux\(/, "tmux goes through findBin, then the app's own (lib/bundled.js)");
});

test("the throwaway sessions start in a folder claude trusts (the installed app's own folder is not)", () => {
  const src = require("fs").readFileSync(require("path").join(__dirname, "..", "src", "main", "signalcheck-run.mjs"), "utf8");
  assert.match(src, /const SRC_DIR = CFG\.absPath\(CFG\.config\(\), "sourceDir"\);/);
  assert.match(src, /const \{ dir: CR_DIR, mayTrust: MAY_TRUST \} = SG\.startFolder\(\{ src: SRC_DIR, keeper: KEEPER_DIR, own: OWN_DIR, app: /);
  const all = { src: "/src", keeper: "/keeper", own: "/own", app: "/app" };
  const deps = (there, empty) => ({ exists: (p) => there.includes(p), ownEmpty: () => empty });
  assert.deepEqual(SG.startFolder(all, deps(["/src", "/keeper"], true)), { dir: "/src", mayTrust: false });
  assert.deepEqual(SG.startFolder(all, deps(["/keeper"], true)), { dir: "/keeper", mayTrust: false });
  assert.deepEqual(SG.startFolder({ ...all, src: null }, deps(["/keeper"], true)), { dir: "/keeper", mayTrust: false });
  // Neither: the app's own EMPTY folder, the only place the run may answer the trust question (ruled 2026-12-29).
  assert.deepEqual(SG.startFolder(all, deps([], true)), { dir: "/own", mayTrust: true });
  assert.deepEqual(SG.startFolder(all, deps([], false)), { dir: "/app", mayTrust: false }, "not empty, a link, not creatable: never answered");
  assert.match(src, /return fs\.lstatSync\(OWN_DIR\)\.isDirectory\(\) && fs\.readdirSync\(OWN_DIR\)\.length === 0;/);
  assert.match(src, /const keys = MAY_TRUST && ownEmpty\(\) \? trustKeys\(screen\) : null;\n      if \(!keys\) return SG\.untrustedVerdict\(name\);/);
  assert.match(src, /"new-session", "-d", "-s", name, "-x", "200", "-y", "50", "-c", CR_DIR,/);
});

// ---------- not signed in (2026-11-30 3:30 AM CST: all four sessions said "Not logged in") ----------

test("a session that was not signed in measured nothing: said once, in plain words, never as a changed signal", () => {
  const v = SG.scenarioVerdict("plan", SG.parseEvents(file(start, prompt, fail("authentication_failed", false), end)));
  assert.deepEqual(v, { scenario: "plan", ok: false, signedOut: true, problems: [SG.SIGNED_OUT_WORDS] });
  const r = SG.combine({ version: "2.1.322", scenarios: SG.SCENARIO_ORDER.map((n) => SG.scenarioVerdict(n, SG.parseEvents(file(start, fail("authentication_failed", false), end)))),
    fields: { failed: [], notSeen: [] }, selfTests: [], permissionDenied: true }, 1);
  assert.equal(r.ok, false);
  assert.equal(r.signedOut, true);
  assert.deepEqual(r.failures, [SG.SIGNED_OUT_WORDS]);
  assert.doesNotMatch(SG.robotRow(r, false).why, /want /);
});

test("the trust question where the sessions start measured nothing: not checked, never a red card (field report 2026-12-29)", () => {
  const r = SG.combine({ version: "2.1.358", scenarios: SG.SCENARIO_ORDER.map(SG.untrustedVerdict), fields: { failed: [], notSeen: [] }, selfTests: [], permissionDenied: true }, 1);
  assert.equal(r.ok, false);
  assert.equal(r.untrusted, true);
  assert.deepEqual(r.failures, [SG.UNTRUSTED_WORDS]);
  const row = SG.checkRow(r, false);
  assert.equal(row.result, "unknown");
  assert.equal(row.note, SG.UNTRUSTED_NOTE);
  assert.equal(SG.robotRow(r, false).health, "ok");
  assert.equal(SG.staleResult({ ...r, codeId: "new" }, "new", "2.1.358", "2.1.358"), false); // no hourly retry: the folder is as it was
  // A real problem beside it still shows.
  const both = SG.combine({ version: "2.1.358", scenarios: SG.SCENARIO_ORDER.map(SG.untrustedVerdict), fields: { failed: [], notSeen: [] }, selfTests: [], permissionDenied: false }, 1);
  assert.equal(SG.checkRow(both, false).result, "fail");
  const src = require("fs").readFileSync(require("path").join(__dirname, "..", "src", "main", "signalcheck-run.mjs"), "utf8");
  assert.match(src, /if \(!keys\) return SG\.untrustedVerdict\(name\);/);
});

test("a not-signed-in result is due a retry on the next tick; a real fail from this code still stands", async () => {
  assert.equal(SG.staleResult({ ok: false, signedOut: true, codeId: "new" }, "new", "2.1.322", "2.1.322"), true);
  assert.equal(SG.staleResult({ ok: false, codeId: "new" }, "new", "2.1.322", "2.1.322"), false);
  const store = fakeStore();
  let signedIn = false, calls = 0;
  const out = (n) => ({ scenario: n, ok: false, signedOut: true, problems: [SG.SIGNED_OUT_WORDS] });
  const sc = createSignalCheck({ store, onChange() {}, log() {}, now: () => 42, version: async () => "2.1.322",
    runner: async (v) => { calls++; return signedIn ? { ...passing, version: v } : { ...passing, version: v, scenarios: SG.SCENARIO_ORDER.map(out) }; } });
  await sc.run("weekly");
  assert.equal(store.data.signalcheck.signedOut, true);
  signedIn = true;
  assert.equal(await sc.versionTick(), true);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(calls, 2);
  assert.equal(store.data.signalcheck.ok, true);
  assert.equal(store.data.signalcheck.signedOut, undefined);
  assert.equal(await sc.versionTick(), false);
});

test("signed out: claude's own answer is read from its JSON, and anything else is no answer", () => {
  assert.equal(SG.loggedInOf('{ "loggedIn": true, "authMethod": "claude.ai" }'), true);
  assert.equal(SG.loggedInOf('{\n  "loggedIn": false,\n  "authMethod": "none"\n}'), false);
  assert.equal(SG.loggedInOf(""), null);
  assert.equal(SG.loggedInOf("error: unknown command 'auth'"), null);
  assert.equal(SG.loggedInOf('{ "loggedIn": "yes" }'), null);
});

test("main: no run starts while Claude Code is signed out; the row says to sign in; the next tick runs once it is", async () => {
  const store = fakeStore();
  let signed = false, calls = 0, asks = 0;
  const lines = [];
  const sc = createSignalCheck({ store, onChange() {}, log: (m) => lines.push(m), now: () => 42, version: async () => "2.1.322",
    signedIn: async () => { asks++; return signed; }, runner: async (v) => { calls++; return { ...passing, version: v }; } });
  assert.equal(await sc.versionTick(), true);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(calls, 0);                                 // no throwaway session, so no sign-in page
  assert.equal(store.data.signalcheck, undefined);
  assert.equal(store.data.signalcheckVersion, undefined);
  assert.equal(sc.needsSignIn, true);
  const row = sc.check();
  assert.equal(row.result, "unknown");                    // never a fail: the banner does not count it
  assert.equal(row.note, SG.SIGN_IN_WORDS);
  assert.match(row.reason, /Run claude in Terminal/);
  assert.equal(sc.robot().health, "ok");
  await sc.run("manual");
  assert.equal(calls, 0);
  assert.equal(lines.filter((l) => /not signed in/.test(l)).length, 1);  // logged once, not hourly
  signed = true;
  assert.equal(await sc.versionTick(), true);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(calls, 1);
  assert.equal(sc.needsSignIn, false);
  assert.equal(sc.check().result, "pass");
  assert.equal(asks, 3);
});

test("main: a run held for sign-in over a good result asks again on the next tick; no answer runs as before", async () => {
  const store = fakeStore();
  let signed = true, calls = 0;
  const sc = createSignalCheck({ store, onChange() {}, log() {}, now: () => 42, version: async () => "2.1.322",
    signedIn: async () => signed, runner: async (v) => { calls++; return { ...passing, version: v }; } });
  await sc.run("manual");
  assert.equal(await sc.versionTick(), false);            // current: nothing due
  signed = false;
  await sc.run("weekly");
  assert.equal(calls, 1);
  assert.equal(sc.check().note, SG.SIGN_IN_WORDS);
  assert.equal(store.data.signalcheck.ok, true);          // the last real result is kept
  signed = null;                                          // an older Claude Code with no status answer
  assert.equal(await sc.versionTick(), true);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(calls, 2);
  const thrower = createSignalCheck({ store: fakeStore(), onChange() {}, log() {}, version: async () => "2.1.322",
    signedIn: () => { throw new Error("x"); }, runner: async (v) => { calls++; return { ...passing, version: v }; } });
  await thrower.run("manual");
  assert.equal(calls, 3);
});

test("main.js gives the signals check claude's own signed-in answer", () => {
  const src = require("fs").readFileSync(require("path").join(__dirname, "..", "src", "main", "main.js"), "utf8");
  assert.match(src, /createSignalCheck\(\{[^\n]*signedIn: \(\) => require\("\.\/account-io"\)\.signedIn\(\)/);
});

test("main: held for sign-in, the panel's repeated freshen never reads as running; once signed in it does", async () => {
  const store = fakeStore();
  let signed = false, calls = 0, release = null;
  const sc = createSignalCheck({ store, onChange() {}, log() {}, now: () => 42, version: async () => "2.1.322",
    signedIn: async () => signed, runner: (v) => { calls++; return new Promise((r) => { release = () => r({ ...passing, version: v }); }); } });
  assert.equal(sc.freshen("2.1.322"), true);
  assert.equal(sc.running, true);                         // the first ask: not yet known to be held
  await sc.run();
  assert.equal(sc.needsSignIn, true);
  for (let i = 0; i < 3; i++) {                           // the open panel reads every 2 s, and each read freshens
    assert.equal(sc.freshen("2.1.322"), true);
    assert.equal(sc.running, false, "asking again is not running");
    assert.equal(sc.check().note, SG.SIGN_IN_WORDS);
    assert.equal(sc.robot().health, "ok");
    await sc.run();
  }
  assert.equal(calls, 0);
  signed = true;
  assert.equal(sc.freshen("2.1.322"), true);
  assert.equal(sc.running, false);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(calls, 1);
  assert.equal(sc.running, true, "past the sign-in gate it is a real run");
  release();
  await sc.run();
  assert.equal(sc.running, false);
  assert.equal(sc.check().result, "pass");
});

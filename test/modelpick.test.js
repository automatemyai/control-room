"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const M = require("../src/lib/modelpick");
const U = require("../src/lib/ui");

test("slug: the session name as a file name", () => {
  assert.equal(M.slug("B: Platform & Invoicing"), "b-platform-invoicing");
  assert.equal(M.slug("acme-maintenance-v2-c6"), "acme-maintenance-v2-c6");
  assert.equal(M.slug(""), "lane");
});

test("only the listed picks pass: three aliases first, then versions; no null, no default", () => {
  assert.deepEqual(U.MODEL_PICKS.slice(0, 3).map((m) => m.alias), ["opus", "fable", "sonnet"]);
  for (const m of ["opus", "fable", "sonnet", "claude-opus-5-5", "claude-opus-5-6", "claude-sonnet-5-6"]) assert.ok(M.isPick(m));
  for (const m of [null, "", "default", "haiku", "claude-fable-5-1", "claude-opus-5-5[1m]"]) assert.ok(!M.isPick(m));
});

test("modelMatches: an alias wants the family, a version wants that version", () => {
  assert.ok(U.modelMatches("opus", "claude-opus-5-5[1m]"));
  assert.ok(U.modelMatches("claude-opus-5-5", "claude-opus-5-5[1m]"));
  assert.ok(U.modelMatches("claude-opus-5-5", "claude-opus-5-5-20260901"));
  assert.ok(!U.modelMatches("claude-opus-5-5", "claude-opus-5-6"));
  assert.ok(!U.modelMatches("claude-opus-5-6", "claude-opus-5-5"));
  assert.ok(!U.modelMatches("fable", "claude-opus-5-5"));
  assert.ok(!U.modelMatches("opus", null));
});

test("settle: a version pick is over once the lane reports that version, not just the family", () => {
  const pick = { want: "claude-opus-5-6", file: "x.json", requestedAt: 1000, result: { ok: true, at: 2000 } };
  assert.equal(M.settle(pick, null, "claude-opus-5-5", 3000), pick);
  assert.equal(M.settle(pick, null, "claude-opus-5-6", 3000), null);
});

test("menu rows: Latest then versions; ✓ on the running version, else Latest; the lock marked", () => {
  const rows = U.modelMenuRows("claude-opus-5-5[1m]", "claude-opus-5-5");
  const opus = rows.filter((r) => r.alias === "opus" || r.alias.startsWith("claude-opus"));
  assert.deepEqual(opus.map((r) => [r.label, r.sub, r.cur, r.locked]), [["Opus · Latest", false, false, false], ["Opus 5.6", true, false, false], ["Opus 5.5", true, true, true]]);
  const odd = U.modelMenuRows("claude-opus-4-8", null).find((r) => r.alias === "opus");
  assert.ok(odd.cur, "an unlisted version ticks its family's Latest");
});

test("pickBreaksLock: names the lock only for a pick that differs", () => {
  assert.equal(U.pickBreaksLock("claude-opus-5-6", "claude-opus-5-5"), "Opus 5.5");
  assert.equal(U.pickBreaksLock("claude-opus-5-5", "claude-opus-5-5"), null);
  assert.equal(U.pickBreaksLock("opus", null), null);
  assert.equal(U.pickBreaksLock("opus", "claude-opus-5-5"), "Opus 5.5");
});

test("switch notes name the version picked", () => {
  const log = M.logSwitch([], { model: "claude-opus-5-5", ok: true, at: "2026-12-22T21:00:00Z" });
  assert.equal(M.switchNotes(log)[0].text, "Switched to Opus 5.5");
});

test("writeRequest: the watchdog's shape, atomically, under the slugged name", () => {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "cr-model-")), "model-requests");
  const r = M.writeRequest(dir, { name: "B: Platform & Invoicing", sessionId: "s1", model: "fable" }, Date.parse("2026-11-12T17:00:00Z"));
  assert.equal(r.file, "b-platform-invoicing.json");
  assert.deepEqual(fs.readdirSync(dir), ["b-platform-invoicing.json"]);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, r.file), "utf8")),
    { name: "B: Platform & Invoicing", sessionId: "s1", model: "fable", requestedAt: "2026-11-12T17:00:00.000Z" });
  M.writeRequest(dir, { name: "B: Platform & Invoicing", sessionId: "s1", model: "opus" }); // a new pick replaces it
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, r.file), "utf8")).model, "opus");
  assert.equal(fs.readdirSync(dir).length, 1);
});

test("settle: pending until the result, then until the lane reports the model", () => {
  const t0 = 1_000_000, pick = { want: "fable", file: "b.json", requestedAt: t0 };
  assert.equal(M.settle(pick, null, "claude-opus-5-5", t0 + 1000), pick);
  // an older result (before this pick) or one for another model is not ours
  assert.equal(M.settle(pick, { model: "fable", ok: true, at: new Date(t0 - 5).toISOString() }, null, t0 + 1000), pick);
  assert.equal(M.settle(pick, { model: "opus", ok: true, at: new Date(t0 + 5).toISOString() }, null, t0 + 1000), pick);
  const ok = M.settle(pick, { model: "fable", ok: true, at: new Date(t0 + 5).toISOString() }, "claude-opus-5-5", t0 + 2000);
  assert.deepEqual(ok.result, { ok: true, at: t0 + 2000 });
  assert.equal(M.settle(ok, null, "claude-opus-5-5", t0 + 3000), ok, "still the old model: waits");
  assert.equal(M.settle(ok, null, "claude-fable-5-1", t0 + 3000), null, "the lane reports it: over");
  assert.equal(M.settle(ok, null, "claude-opus-5-5", t0 + 2000 + M.OK_WAIT_MS + 1), null, "never reported: gives up quietly");
});

test("settle: a failure keeps its words for a while; no answer at all fails", () => {
  const t0 = 1_000_000, pick = { want: "sonnet", file: "b.json", requestedAt: t0 };
  const bad = M.settle(pick, { model: "sonnet", ok: false, at: new Date(t0 + 5).toISOString(), error: "lane stayed busy" }, null, t0 + 10);
  assert.deepEqual(bad.result, { ok: false, at: t0 + 10, error: "lane stayed busy" });
  assert.equal(M.settle(bad, null, null, t0 + 10 + M.ERR_SHOW_MS + 1), null);
  assert.match(M.settle(pick, null, null, t0 + M.GIVE_UP_MS + 1).result.error, /never answered/);
  assert.match(M.settle({ ...pick, self: true }, null, null, t0 + M.GIVE_UP_MS + 1).result.error, /never went idle/);
});

test("modelPickShown: what the label says", () => {
  assert.equal(U.modelPickShown(null, "claude-opus-5-5").switching, false);
  assert.deepEqual(U.modelPickShown({ want: "fable" }, "claude-opus-5-5"), { switching: true, want: "fable", label: "Fable", error: null });
  assert.equal(U.modelPickShown({ want: "fable", result: { ok: true } }, "claude-opus-5-5").switching, true);
  assert.equal(U.modelPickShown({ want: "fable", result: { ok: true } }, "claude-fable-5-1").switching, false);
  assert.equal(U.modelPickShown({ want: "fable", result: { ok: false, error: "no lane named X" } }, "claude-opus-5-5").error, "no lane named X");
  assert.equal(U.modelFamily("Sonnet 5.5"), "sonnet");
  assert.equal(U.modelFamily(null), null);
});

test("wantsNudge: only a fresh, unanswered pick hurries the watchdog", () => {
  const t = 1_000_000;
  assert.equal(M.wantsNudge({}, t), false);
  assert.equal(M.wantsNudge(null, t), false);
  assert.equal(M.wantsNudge({ a: { want: "fable", file: "a.json", requestedAt: t - 5000 } }, t), true);
  assert.equal(M.wantsNudge({ a: { want: "fable", file: "a.json", requestedAt: t - M.NUDGE_FOR_MS } }, t), false);
  assert.equal(M.wantsNudge({ a: { want: "fable", file: "a.json", requestedAt: t - 5000, result: { ok: true, at: t } } }, t), false);
  assert.equal(M.wantsNudge({ a: { want: "fable", file: "a.json", requestedAt: t - M.NUDGE_FOR_MS }, b: { want: "opus", file: "b.json", requestedAt: t - 1 } }, t), true);
});

test("no watchdogDir: Control Room restarts the lane itself (selfSwitch); only while it starts does neither door offer the menu", () => {
  const src = (rel) => fs.readFileSync(path.join(__dirname, "../src", rel), "utf8");
  assert.match(src("main/main.js"), /modelSwitch: !!\(MODEL_REQ_DIR \|\| selfSwitch\), restarts: !!MODEL_REQ_DIR \|\| restarterOn\(\), restarterOffer: !MODEL_REQ_DIR,/);
  assert.match(src("renderer/app.js"), /modelSwitch = s\.modelSwitch !== false;/);
  const comp = src("renderer/compose.js");
  assert.match(comp, /if \(!canSwitchModel\(mdl\.dataset\.model\)\) return; menuEl &&/);
  assert.match(comp, /const canSwitchModel = \(k\) => \(isLinked\(k\) \? [^\n]* : modelSwitch\);/);
  assert.match(comp, /: `title="\$\{esc\(CRUi\.MODEL_FIXED\)\}" data-model-fixed`/);
  assert.doesNotMatch(comp, /the lane restarts on it/);
  assert.match(comp, /the \$\{esc\(CRUi\.agentWords\(groupNames\)\.one\)\} restarts on it when idle/);
  assert.match(src("phone/phone.js"), /canSwitchModel\(k\) \? plusRow\(`data-pm-model data-ps-open="model"`/);
  assert.match(U.MODEL_FIXED, /^Switchable after Control Room starts\./);
});

test("each ok switch is logged once per lane and shows as a note line 'Switched to Fable' at its time", () => {
  const r = { name: "B: Platform & Invoicing", model: "fable", ok: true, at: "2026-12-07T20:04:29.673Z" }, at = Date.parse(r.at);
  const log = M.logSwitch(undefined, r);
  assert.deepEqual(log, [{ at, to: "fable" }]);
  assert.equal(M.logSwitch(log, r), log, "the same result again: unchanged");
  assert.equal(M.logSwitch(log, { ...r, ok: false }), log, "a failed switch: no line");
  assert.equal(M.logSwitch(log, null), log);
  assert.equal(M.logSwitch(log, { ...r, model: "default" }), log);
  assert.equal(M.logSwitch(log, { ...r, at: "2026-12-07T21:00:00Z", model: "opus" }).length, 2);
  assert.deepEqual(M.switchNotes(log), [{ at, text: "Switched to Fable", id: `model-switch:${at}` }]);
  const A = require("../src/lib/acctview");
  const items = [{ kind: "text", ts: at - 1000 }, { kind: "text", ts: at + 1000 }];
  const out = A.mergeNotes(items, M.switchNotes(log));
  assert.equal(out[1].text, "Switched to Fable");
  assert.equal(out[1].id, `model-switch:${at}`);
});

test("#56/#58 (watchdog twins) selfDue: runs on the live session id; busy, running, stopped and answered picks wait", () => {
  const SIDNOW = "99999999-9999-9999-9999-999999999999";
  const ask = Date.parse("2026-12-09T05:00:00Z");
  const picks = { a: { want: "fable", self: true, requestedAt: ask }, b: { want: "opus", self: true, requestedAt: ask },
    c: { want: "opus", self: true, requestedAt: ask }, d: { want: "opus", self: true, requestedAt: ask },
    e: { want: "opus", file: "e.json", requestedAt: ask }, f: { want: "opus", self: true, requestedAt: ask, result: { ok: true } },
    g: { want: "opus", self: true, requestedAt: ask } };
  const ctx = { running: new Set(["c"]), isRunning: (k) => k !== "d", idle: (k) => k !== "b",
    results: { g: { at: "2026-12-09T05:01:00Z" } }, session: (k) => (k === "a" ? { sessionId: SIDNOW, cwd: "/w" } : { sessionId: "s", cwd: "/w" }),
    pane: (k) => `%${k}`, name: (k) => k.toUpperCase() };
  const due = M.selfDue(picks, ctx);
  assert.deepEqual(due.map((x) => x.key), ["a"]);
  assert.deepEqual(due[0], { key: "a", want: "fable", lane: { key: "a", pane: "%a", sessionId: SIDNOW, cwd: "/w", name: "A" } });
  // A result older than a new ask is run again.
  assert.deepEqual(M.selfDue({ g: picks.g }, { ...ctx, results: { g: { at: "2026-12-09T04:59:00Z" } } }).map((x) => x.key), ["g"]);
  assert.deepEqual(M.selfDue(null, ctx), []);
});

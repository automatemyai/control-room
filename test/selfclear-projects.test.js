"use strict";
// Self-clear serving a project that had its own copy (move list R1, ruled 2026-12-16): the note path, the note's
// headings and the rules line per project; flush awareness (ported from the project hook's self-test); the quiet test
// that counts a Stop with background tasks; and the Clear button choosing Control Room's runner for a listed project.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const S = require("../src/lib/selfclear");
const F = require("../src/addons/flush/lib");

const call = (read) => JSON.stringify({ type: "assistant", message: { usage: { input_tokens: 10, cache_read_input_tokens: read, cache_creation_input_tokens: 0 } } });

test("projectsOf: only absolute dirs with a note pattern holding {name}; the rest dropped", () => {
  const cfg = { selfClear: { on: true, projects: {
    "/Users/x/Repo": { note: "tmp/handoff/{name}.md", heads: "OPEN ASKS, UNCOMMITTED FILES", rules: "docs/self-clear.md", flush: "Integrator" },
    "relative/dir": { note: "{name}.md" },
    "/Users/x/NoName": { note: "tmp/handoff/note.md" },
    "/Users/x/Bad": "nope",
  } } };
  assert.deepEqual(S.projectsOf(cfg), [{ dir: "/Users/x/Repo", note: "tmp/handoff/{name}.md", heads: "OPEN ASKS, UNCOMMITTED FILES", rules: "docs/self-clear.md", flush: "Integrator", bands: null, reads: null }]);
  assert.deepEqual(S.projectsOf({}), []);
  assert.deepEqual(S.projectsOf(null), []);
  assert.deepEqual(S.projectsOf({ selfClear: { projects: { "/a": { note: "/abs/{name}.md", flush: 7 } } } }), [{ dir: "/a", note: "/abs/{name}.md", heads: null, rules: null, flush: null, bands: null, reads: null }]);
  assert.deepEqual(S.settings(cfg), { on: true, clearAt: 250000 }, "settings stays { on, clearAt }");
});

test("projectFor: the folder itself or one inside it; the deepest listed folder wins", () => {
  const P = [{ dir: "/Users/x/Repo" }, { dir: "/Users/x/Repo/web" }];
  assert.equal(S.projectFor(P, "/Users/x/Repo").dir, "/Users/x/Repo");
  assert.equal(S.projectFor(P, "/Users/x/Repo/web/src").dir, "/Users/x/Repo/web");
  assert.equal(S.projectFor(P, "/Users/x/Repo2"), null, "a sibling with the same prefix is not inside");
  assert.equal(S.projectFor(P, undefined), null);
});

test("notePathFor: Control Room's folder by default; a project's pattern relative to its folder or absolute", () => {
  assert.equal(S.notePathFor({ home: "/h", cwd: "/r", name: "k" }), "/h/.control-room/handoff/k.md");
  assert.equal(S.notePathFor({ home: "/h", cwd: "/r/web", name: "h", project: { dir: "/r", note: "tmp/handoff/{name}.md" } }), "/r/tmp/handoff/h.md");
  assert.equal(S.notePathFor({ home: "/h", cwd: "/r", name: "h", project: { dir: "/r", note: "/n/{name}.md" } }), "/n/h.md");
  assert.equal(S.notePathFor({ home: "/h", cwd: "/r", name: null }), null);
});

test("served: a listed project is served; one with its own context hook and not listed stays silent", () => {
  assert.equal(S.served({ listed: true, ownHook: true }), true);
  assert.equal(S.served({ listed: false, ownHook: true }), false);
  assert.equal(S.served({ listed: false, ownHook: false }), true);
});

test("advice: a project's headings and rules line replace the defaults", () => {
  const a = S.advice({ tokens: 160000, clearCmd: "C", notePath: "/r/tmp/handoff/h.md", heads: "OPEN ASKS, UNCOMMITTED FILES", rules: "docs/self-clear.md" });
  assert.match(a, /then NEXT STEP, IN FLIGHT with each output file, OPEN ASKS, UNCOMMITTED FILES\)/);
  assert.match(a, /Rules: docs\/self-clear\.md\.$/);
  const d = S.advice({ tokens: 160000, clearCmd: "C", notePath: "/n.md" });
  assert.match(d, /OPEN QUESTIONS, UNSAVED WORK/);
  assert.doesNotMatch(d, /Rules:/);
});

// Ported from the project hook's self-test (mid-flush: never an ask, never a plain self-clear).
const ts = (ago, now) => new Date(now - ago).toISOString();
const NOW = Date.parse("2026-12-16T17:00:00.000Z");
const got = (status, ago = 60_000, from = "Integrator") => JSON.stringify({ type: "user", timestamp: ts(ago, NOW), message: { role: "user", content: `Another Claude session sent a message:\n<cross-session-message from="uds:/x.sock" from-name="${from}" from-mode="prompting">\nflush 1212: ${status}\nGet ready` } });
const sent = (status, ago = 60_000) => JSON.stringify({ type: "assistant", timestamp: ts(ago, NOW), message: { content: [{ type: "tool_use", name: "SendMessage", input: { to: "A", message: `flush 1213: ${status}\nPush one landed` } }] } });
const boundary = JSON.stringify({ type: "system", subtype: "compact_boundary", compactMetadata: { postTokens: 37000 } });

test("inFlush: a get-ready from the sender or one it sent opens; released, cancelled, a compact or 1 h ends it", () => {
  assert.equal(F.inFlush([got("full")], NOW, "Integrator"), true, "a lane told to get ready");
  assert.equal(F.inFlush([got("notes")], NOW, "Integrator"), true);
  assert.equal(F.inFlush([sent("docs")], NOW, "Integrator"), true, "the sender's own send counts");
  assert.equal(F.inFlush([got("full"), boundary], NOW, "Integrator"), false, "a compact ends it");
  assert.equal(F.inFlush([got("released")], NOW, "Integrator"), false);
  assert.equal(F.inFlush([got("full"), got("cancelled")], NOW, "Integrator"), false);
  assert.equal(F.inFlush([got("full", 3_700_000)], NOW, "Integrator"), false, "stale after 1 h");
  assert.equal(F.inFlush([got("full", 60_000, "B")], NOW, "Integrator"), false, "only the named sender");
  const quoted = JSON.stringify({ type: "assistant", timestamp: ts(60_000, NOW), message: { content: [{ type: "text", text: "flush 1212: full went out" }] } });
  assert.equal(F.inFlush([quoted], NOW, "Integrator"), false, "quoting it in prose is not a flush");
  assert.equal(F.inFlush([got("full")], NOW, ""), false, "no sender: never a flush");
  assert.equal(F.inFlush(["junk", got("full"), "{"], NOW, "Integrator"), true);
});

test("advice mid-flush: never asks the user; at 150k+ a mid-flush clear, else finish and sign off with --flush-end", () => {
  const base = { clearCmd: "C", notePath: "/n.md", human: true, flushing: true };
  const low = S.advice({ ...base, tokens: 110000 });
  assert.match(low, /a flush is running/);
  assert.doesNotMatch(low, /Can I/);
  assert.match(low, /--flush-end/);
  const mid = S.advice({ ...base, tokens: 210000 });
  assert.match(mid, /clear NOW at this step boundary/);
  assert.match(mid, /C --flush-mid/);
  assert.equal(S.advice({ ...base, tokens: 90000 }), null);
  assert.match(S.advice({ ...base, tokens: 260000 }), /--flush-mid/, "past the last band, still the flush words");
});

test("quiet: idle, shell, or a Stop with background tasks still running", () => {
  assert.equal(S.quiet("idle", null), true);
  assert.equal(S.quiet("shell", null), true);
  assert.equal(S.quiet("busy", { event: "Stop", bg: 2 }), true);
  assert.equal(S.quiet("busy", { event: "Stop", bg: 0 }), false);
  assert.equal(S.quiet("busy", { event: "UserPromptSubmit", bg: 2 }), false);
  const r = { pid: 1, sessionId: "abcdef1234", status: "busy" };
  assert.equal(S.waitReason({ r, sid: "abcdef1234", held: false, boxEmpty: true, turn: { event: "Stop", bg: 1 } }), null, "waitReason takes the turn too");
  assert.match(S.waitReason({ r, sid: "abcdef1234", held: false, boxEmpty: true }), /the agent is busy/);
});

test("lastTurn: the session's newest UserPromptSubmit/Stop with its background task count", () => {
  const ev = (event, sid, ts, o = {}) => JSON.stringify({ event, session_id: sid, ts, ...o });
  const lines = [ev("Stop", "s", "1", { bg_tasks: 2 }), ev("UserPromptSubmit", "s", "2"), ev("Stop", "s", "3", { extra: { bg_tasks: 1 } }), ev("PostToolUse", "s", "4"), ev("Stop", "o", "5"), "junk"];
  assert.deepEqual(S.lastTurn(lines, "s"), { event: "Stop", ts: "3", bg: 1 });
  assert.equal(S.lastTurn(lines, "none"), null);
});

test("clearKind: a listed project uses Control Room's runner even with its own script", () => {
  const { clearKind } = require("../src/main/clearlane");
  const has = () => true;
  assert.equal(clearKind("/r", { exists: has, memo: new Map(), selfClearOn: true, listed: true }), "cr");
  assert.equal(clearKind("/r", { exists: has, memo: new Map(), selfClearOn: false, listed: true }), "project", "self-clear off: the project's own");
  assert.equal(clearKind("/r", { exists: has, memo: new Map(), selfClearOn: true }), "project");
});

test("clearLane: a listed project runs cr-clear", async () => {
  const { clearLane, CR_SCRIPT } = require("../src/main/clearlane");
  let ran = null;
  await clearLane({ pane: "%3", cwd: "/r" }, { exists: () => true, node: "/n", selfClearOn: true, listed: true, exec: (f, a, o, cb) => { ran = a; cb(null, "CLEARED x\n", ""); } });
  assert.deepEqual(ran, [CR_SCRIPT, "--self", "%3", "--yes"]);
});

test("cr-context hook: serves a listed project with a context hook of its own, at its note path, flush-aware", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "crctxp-"));
  const repo = path.join(dir, "repo"), cfg = path.join(dir, "config.json"), tmux = path.join(dir, "tmux"), tr = path.join(dir, "t.jsonl");
  fs.mkdirSync(path.join(repo, ".claude", "hooks"), { recursive: true });
  fs.writeFileSync(path.join(repo, ".claude", "hooks", "context-size.py"), "");
  fs.writeFileSync(tmux, "#!/bin/sh\necho H\n", { mode: 0o755 });
  process.env.CR_CONFIG_FILE = cfg;
  process.env.CR_SELFCLEAR_DIR = path.join(dir, "state");
  process.env.CR_TMUX = tmux;
  const { adviceFor } = await import("../hooks/cr-context.mjs");
  const env = { TMUX_PANE: "%7" };
  const input = { transcript_path: tr, cwd: repo, session_id: "s1", hook_event_name: "UserPromptSubmit", prompt: "go on" };
  fs.writeFileSync(tr, call(160000) + "\n");
  fs.writeFileSync(cfg, JSON.stringify({ selfClear: { on: true } }));
  assert.equal(adviceFor(input, env), null, "not listed: the project's own hook wins");
  fs.writeFileSync(cfg, JSON.stringify({ selfClear: { on: true, projects: { [repo]: { note: "tmp/handoff/{name}.md", flush: "Integrator" } } } }));
  const msg = adviceFor(input, env).hookSpecificOutput.additionalContext;
  assert.ok(msg.includes(path.join(repo, "tmp", "handoff", "h.md")), "the project's note path");
  assert.match(msg, /Can I clear\?/);
  fs.writeFileSync(tr, got("full", 60_000).replace(ts(60_000, NOW), new Date(Date.now() - 60_000).toISOString()) + "\n" + call(160000) + "\n");
  const f = adviceFor(input, env).hookSpecificOutput.additionalContext;
  assert.match(f, /a flush is running/);
  assert.match(f, /--flush-mid/);
});

// Per-project bands (round 0.1.64): a project keeps its own thresholds when Control Room serves it.
test("bandList: 1 to 4 rising whole counts within the clear-point limits; anything else is null", () => {
  assert.deepEqual(S.bandList([130000, 200000, 250000]), [130000, 200000, 250000]);
  assert.deepEqual(S.bandList([300000]), [300000]);
  for (const bad of [[], [1, 2, 3, 4, 5].map((n) => n * 100000), [200000, 130000], [130000, 130000], [130000.5], [10000], ["130000"], "130000", null]) {
    assert.equal(S.bandList(bad), null, JSON.stringify(bad));
  }
  const cfg = { selfClear: { on: true, projects: { "/r": { note: "{name}.md", bands: [130000, 200000, 250000] }, "/s": { note: "{name}.md", bands: [5] } } } };
  assert.deepEqual(S.projectsOf(cfg).map((p) => p.bands), [[130000, 200000, 250000], null], "a malformed list falls back to the fractions");
});

test("three bands: the mildest step is left out; the top band still clears unasked", () => {
  const B = [130000, 200000, 250000], o = { clearCmd: "CLEAR", notePath: "/n.md" };
  assert.deepEqual(S.levelBands(B), [null, 130000, 200000, 250000]);
  assert.equal(S.band(129000, B), 0);
  assert.equal(S.advice({ tokens: 129000, clearAt: B, human: true, ...o }), null, "no 100k word for this project");
  assert.equal(S.advice({ tokens: 129000, clearAt: B, ...o }), null);
  assert.equal(S.bandLevel(140000, B), 2);
  assert.match(S.advice({ tokens: 140000, clearAt: B, human: true, ...o }), /past 130k and the user is here\. End this turn asking them "Can I clear\?"/);
  assert.match(S.advice({ tokens: 140000, clearAt: B, ...o }), /past 130k\. Clear at your next step boundary/);
  assert.match(S.advice({ tokens: 210000, clearAt: B, human: true, ...o }), /past 200k and the user is here\. Finish this step/);
  assert.match(S.advice({ tokens: 260000, clearAt: B, human: true, ...o }), /past 250k\. Clear yourself now, unasked/);
  assert.match(S.advice({ tokens: 140000, clearAt: B, flushing: true, ...o }), /--flush-mid/, "level 2 mid-flush clears at the step boundary");
  // The default is untouched.
  assert.match(S.advice({ tokens: 110000, human: true, ...o }), /past 100k and the user is here/);
  assert.equal(S.bandLevel(110000), 1);
});

test("scaleFor: a listed project's list, else the clear point", () => {
  assert.deepEqual(S.scaleFor({ clearAt: 300000 }, { bands: [130000, 200000, 250000] }), [130000, 200000, 250000]);
  assert.equal(S.scaleFor({ clearAt: 300000 }, { bands: null }), 300000);
  assert.equal(S.scaleFor({ clearAt: 300000 }, null), 300000);
});

test("ring and bar: a project's last band is 100%; its marks are its own", () => {
  const r = S.ringCtx({ tokens: 130000, size: 1000000, pct: 13 }, { on: true, clearAt: 400000, bands: [130000, 200000, 250000] });
  assert.equal(r.size, 250000); assert.equal(r.pct, 52); assert.equal(r.clearAt, 250000); assert.deepEqual(r.bands, [130000, 200000, 250000]);
  assert.equal(S.ringCtx({ tokens: 130000, size: 1000000 }, { on: false, bands: [130000, 200000, 250000] }).size, 1000000, "off: the window");
  const U = require("../src/lib/usage");
  const bar = U.ctxBar(r);
  assert.deepEqual(bar.marks.map((m) => m.at), [52, 80]);
  assert.match(bar.marks[0].label, /^130k: clears at the next step/);
});

test("a project's read list: relative paths only, blanks, absolute and .. dropped, at most 12", () => {
  const of = (reads) => S.projectsOf({ selfClear: { projects: { "/a": { note: "n/{name}.md", reads } } } })[0].reads;
  assert.deepEqual(of(["docs/a.md", " ", "/etc/x", "../up.md", "docs/{name}.md", 5]), ["docs/a.md", "docs/{name}.md"]);
  assert.equal(of([]), null);
  assert.equal(of("docs/a.md"), null);
  assert.equal(of(Array.from({ length: 20 }, (_, i) => `d${i}.md`)).length, 12);
});

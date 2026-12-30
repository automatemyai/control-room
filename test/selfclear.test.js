"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const S = require("../src/lib/selfclear");

const call = (read, write = 0, fresh = 10) => JSON.stringify({ type: "assistant", message: { usage: { input_tokens: fresh, cache_read_input_tokens: read, cache_creation_input_tokens: write } } });
const user = (content) => JSON.stringify({ type: "user", message: { content } });
const boundary = (post) => JSON.stringify({ type: "system", subtype: "compact_boundary", compactMetadata: { preTokens: 211000, postTokens: post } });
const STEPS = { clearCmd: "node /x/cr-clear.mjs --self \"$TMUX_PANE\"", notePath: "/h/.control-room/handoff/k.md" };
const run = (lines, human = false, clearAt) => S.advice({ tokens: S.contextTokens(lines), human, clearAt, ...STEPS });

test("settings: unset or malformed is off at 250k; a sane clearAt is kept, a wild one falls back", () => {
  assert.deepEqual(S.settings({}), { on: false, clearAt: 250000 });
  assert.deepEqual(S.settings(null), { on: false, clearAt: 250000 });
  assert.deepEqual(S.settings({ selfClear: { on: true } }), { on: true, clearAt: 250000 });
  assert.deepEqual(S.settings({ selfClear: { on: "yes", clearAt: 180000 } }), { on: false, clearAt: 180000 });
  assert.equal(S.settings({ selfClear: { on: true, clearAt: 10 } }).clearAt, 250000);
  assert.equal(S.settings({ selfClear: { on: true, clearAt: 1.5e5 + 0.5 } }).clearAt, 250000);
});

test("bands scale to clearAt: 100/150/200/250k at the default", () => {
  assert.deepEqual(S.bands(), [100000, 150000, 200000, 250000]);
  assert.deepEqual(S.bands(500000), [200000, 300000, 400000, 500000]);
  assert.equal(S.band(99999), 0);
  assert.equal(S.band(100000), 1);
  assert.equal(S.band(260000), 4);
  assert.equal(S.band(undefined), 0);
});

test("advice ladder (ported from the project hook self-test)", () => {
  assert.equal(run([call(90000)]), null);
  assert.match(run([call(100000, 15000)]), /next piece boundary/);
  assert.match(run([call(100000, 15000)], true), /new topic/);
  assert.match(run([call(160000)]), /next step boundary/);
  assert.match(run([call(160000)], true), /Can I clear\?/);
  assert.match(run([call(210000)]), /Clear now/);
  assert.match(run([call(210000)], true), /start the clear anyway/);
  assert.match(run([call(260000)]), /unasked/);
  assert.match(run([call(260000)], true), /unasked/, "past clearAt clears even while the user is here");
  for (const m of [run([call(160000)]), run([call(260000)], true)]) {
    assert.ok(m.includes(STEPS.clearCmd) && m.includes(STEPS.notePath) && m.includes("Never compact yourself"));
  }
  assert.ok(run([call(300000), user("x")]).startsWith("Context: ~300k"));
  assert.equal(run([user("hi")]), null);
});

test("advice uses clearAt's own band marks", () => {
  assert.equal(run([call(150000)], false, 500000), null);
  assert.match(run([call(210000)], false, 500000), /past 200k\. At your next piece boundary/);
});

test("contextTokens: only the last call counts; a compact's own figure wins after it", () => {
  assert.equal(S.contextTokens([call(250000), call(90000)]), 90010);
  assert.equal(S.contextTokens([call(211000), boundary(37000)]), 37000);
  assert.equal(run([call(211000), boundary(37000)]), null);
  assert.match(run([call(150000), boundary(37000), call(205000)]), /Clear now/);
  assert.equal(S.contextTokens(["not json", ""]), null);
});

test("promptKind: lifecycle lines get nothing; peers are not the user", () => {
  assert.equal(S.promptKind("Before you compact: re-read your notes. Then reply only 'Ready to compact.'"), "lifecycle");
  assert.equal(S.promptKind("Before you clear: save your note"), "lifecycle");
  assert.equal(S.promptKind("[button:Clear]\nBefore you clear: save your note"), "lifecycle");
  assert.equal(S.promptKind(S.WAKE_LINE), "lifecycle");
  assert.equal(S.promptKind("Compacted. Resume from your notes."), "lifecycle");
  assert.equal(S.promptKind("Clear refused: no handoff note. Fix it and run the clear again."), "lifecycle");
  assert.equal(S.promptKind('<cross-session-message from="uds:/x" from-name="B">hi'), "peer");
  assert.equal(S.promptKind("<system-reminder>\n[SYSTEM NOTIFICATION - NOT USER INPUT]\n<task-notification>"), "peer");
  assert.equal(S.promptKind("can you look at this? Before you compact, I mean"), "human");
});

test("noteName from the window name", () => {
  assert.equal(S.noteName("K"), "k");
  assert.equal(S.noteName(" Lane H / web "), "lane-h-web");
  assert.equal(S.noteName("..x"), "x");
  assert.equal(S.noteName("///"), null);
  assert.equal(S.noteName(""), null);
});

test("noteIdle: line 1 alone decides (ported from lane-compact's self-test)", () => {
  assert.equal(S.noteIdle("CURRENT TASK: none\nNEXT STEP: build X"), true);
  assert.equal(S.noteIdle("CURRENT TASK: Waiting on the user"), true);
  assert.equal(S.noteIdle("CURRENT TASK: no open task"), true);
  assert.equal(S.noteIdle("CURRENT TASK: build the ring\nnone"), false);
  assert.equal(S.noteIdle("CURRENT TASK: nonexistent-file cleanup"), false);
  assert.equal(S.noteIdle(null), false);
});

test("noteProblem: missing, stale, or wrong first line", () => {
  assert.equal(S.noteProblem(null, 0), "no handoff note");
  assert.equal(S.noteProblem("CURRENT TASK: x", 100, 200), "handoff note not written in this session");
  assert.equal(S.noteProblem("TASK: x", 300, 200), "handoff note line 1 does not start CURRENT TASK:");
  assert.equal(S.noteProblem("CURRENT TASK: x", 300, 200), null);
  for (const ok of ["CURRENT TASK (his ask 12-18): x", "**CURRENT TASK:** x", "# CURRENT TASK: x"]) assert.equal(S.noteProblem(ok, 300, 200), null, ok);
  for (const bad of ["⏸ PAUSED since 12-18", "CURRENT TASKS x", "CURRENT TASK x", "Notes\nCURRENT TASK: x"]) assert.equal(S.noteProblem(bad, 300, 200), "handoff note line 1 does not start CURRENT TASK:", bad);
  const at = (n) => S.noteProblem("CURRENT TASK: " + "x".repeat(n - 14), 300, 200);
  assert.equal(at(S.NOTE_CAP), null);
  assert.equal(at(S.NOTE_CAP + 1), `handoff note is ${S.NOTE_CAP + 1} chars, over the ${S.NOTE_CAP} cap: trim it (point at files, drop what is done)`);
});

test("clearRefusal: no agent, a note problem, the loop guard", () => {
  assert.equal(S.clearRefusal({ agent: null }), "this pane has no agent name");
  assert.equal(S.clearRefusal({ agent: "k", note: "no handoff note" }), "no handoff note");
  assert.match(S.clearRefusal({ agent: "k", lastClearMs: 500, noteMs: 400 }), /loop guard/);
  assert.match(S.clearRefusal({ agent: "k", lastClearMs: 500, noteMs: 500 }), /loop guard/);
  assert.equal(S.clearRefusal({ agent: "k", lastClearMs: 500, noteMs: 600 }), null);
  assert.equal(S.clearRefusal({ agent: "k" }), null);
  assert.match(S.refusedLine("why"), /^\[Clear refused\] why\./);
  // Every line it types leads with its "[Tag] " (his 12-16), and is a lifecycle prompt, never the user's.
  for (const l of [S.WAKE_LINE, S.REPLY_WAKE_LINE, S.refusedLine("why")]) { assert.match(l, /^\[[A-Z][^\]]*\] \S/); assert.equal(S.promptKind(l), "lifecycle"); }
  assert.equal(S.promptKind("[Compacted] Resume from your notes."), "lifecycle");
  assert.equal(S.promptKind("[Updated] Restarted on the newer Claude Code. Continue where you left off."), "lifecycle");
  assert.equal(S.promptKind("[Robot check] nightly-bills failed."), "human", "only Control Room's own lifecycle tags");
  assert.equal(S.promptKind(S.refusedLine("why")), "lifecycle");
  // What hooks/cr-clear.mjs types (his 12-17): the label line, then the words; lifecycle, and read back as Control Room's.
  const B = require("../src/lib/buttontag");
  for (const [l, name] of [[S.CR_WAKE_LINE, "Cleared"], [S.CR_REPLY_WAKE_LINE, "Cleared"], [S.crRefusedLine("why"), "Clear refused"], [S.crHeldLine(), "Clear held"]]) {
    assert.equal(S.promptKind(l), "lifecycle");
    assert.deepEqual([B.crParse(l).source, B.crParse(l).name, B.crParse(l).his], ["automatic", name, false]);
  }
  assert.ok(S.CR_REPLY_WAKE_LINE.endsWith(S.REPLY_WAKE_LINE.replace(/^\[Cleared\] /, "")));
});

test("crWakeLine: the wake names who was cleared and its note (his 12-18: A read H's note)", () => {
  const B = require("../src/lib/buttontag");
  const a = S.crWakeLine({ who: "A", note: "/p/proj/tmp/handoff/a.md", dir: "/p/proj/" });
  assert.equal(a, "[Switchboard · automatic: Cleared]\nYou are A. Your handoff note is tmp/handoff/a.md: read it and continue. Another agent's note is never yours.");
  const w = S.crWakeLine({ who: "Integrator", note: "/h/.control-room/handoff/integrator.md", dir: "/p/proj", waiting: true });
  assert.match(w, /\nYou are Integrator\. Your handoff note is \/h\/\.control-room\/handoff\/integrator\.md\. The user's last message may still be waiting on you/);
  for (const l of [a, w]) {
    assert.equal(S.promptKind(l), "lifecycle");
    assert.deepEqual([B.crParse(l).source, B.crParse(l).name, B.crParse(l).his], ["automatic", "Cleared", false]);
  }
  assert.equal(S.crWakeLine({ who: "", note: "/x.md" }), S.CR_WAKE_LINE, "no name: the unnamed line");
  assert.equal(S.crWakeLine({ who: "B", note: null, waiting: true }), S.CR_REPLY_WAKE_LINE, "no note: the unnamed line");
  assert.equal(S.crWakeLine(), S.CR_WAKE_LINE);
});

test("heldForNote: the user wrote after the start and the note is older than that", () => {
  assert.equal(S.heldForNote({ lastHumanMs: 200, startMs: 100, noteMs: 150 }), true);
  assert.equal(S.heldForNote({ lastHumanMs: 200, startMs: 100, noteMs: 250 }), false);
  assert.equal(S.heldForNote({ yes: true, lastHumanMs: 200, startMs: 100, noteMs: 150 }), false);
  assert.equal(S.heldForNote({ lastHumanMs: 50, startMs: 100, noteMs: 10 }), false);
  assert.equal(S.heldForNote({ lastHumanMs: null, startMs: 100, noteMs: 10 }), false);
});

test("lastHuman skips lifecycle lines and non-human origins", () => {
  const u = (text, ts, kind = "human") => JSON.stringify({ type: "user", timestamp: ts, origin: { kind }, message: { content: text } });
  const lines = [u("do X", "2026-12-08T10:00:00Z"), u(S.WAKE_LINE, "2026-12-08T11:00:00Z"), u("peer", "2026-12-08T12:00:00Z", "peer")];
  assert.equal(S.lastHuman(lines), Date.parse("2026-12-08T10:00:00Z"));
  assert.equal(S.lastHuman([]), null);
});

test("inputEmpty / plainScreen: a dim suggestion is empty, typed text is not", () => {
  const rule = "─".repeat(20);
  assert.equal(S.inputEmpty(`${rule}\n❯ \n${rule}`), true);
  assert.equal(S.inputEmpty(`${rule}\n❯ hello\n${rule}`), false);
  assert.equal(S.inputEmpty(`${rule}\n❯ \n  more typed\n${rule}`), false);
  assert.equal(S.inputEmpty("no prompt here"), false);
  const dim = `${rule}\n❯ \x1b[2mTry "fix the bug"\x1b[0m\n${rule}`;
  assert.equal(S.inputEmpty(dim), false);
  assert.equal(S.inputEmpty(S.plainScreen(dim)), true);
  assert.equal(S.plainScreen("\x1b[1mbold\x1b[0m"), "bold");
  // tmux's real shape: the reset starts the NEXT row, so the dim run spans the line break (it must stay a break).
  const grey = "\x1b[38;5;244m";
  const real = `${grey}${rule}\x1b[0m\n❯ \x1b[2mTry "fix the bug"\n\x1b[0m${grey}${rule}\x1b[0m`;
  assert.equal(S.plainScreen(real), `${rule}\n❯ \n${rule}`);
  assert.equal(S.inputEmpty(S.plainScreen(real)), true);
  const wrapped = `${grey}${rule}\x1b[0m\n❯ \x1b[2mTry "fix the bug that\n  spans two rows"\n\x1b[0m${grey}${rule}\x1b[0m`;
  assert.equal(S.inputEmpty(S.plainScreen(wrapped)), true, "a suggestion wrapped onto a second row");
  assert.equal(S.inputEmpty(S.plainScreen(`${rule}\n❯ typed\x1b[2m ghost\n\x1b[0m${rule}`)), false, "typed text before a dim run is still text");
});

test("holdsOwn / boxKind / promptSince: a typed line whose Enter was lost is still ours in the box", () => {
  const rule = "─".repeat(20), wake = S.crWakeLine({ who: "H", note: "/n/h.md" });
  const held = `❯ old message\n${rule}\n❯ [Switchboard · automatic: Cleared]\n  You are H. Your handoff note is /n/h.md: read it\n${rule}`;
  assert.equal(S.holdsOwn(held, wake), true);
  assert.equal(S.holdsOwn(`${rule}\n❯ [Switchboard · autom\n  atic: Cleared]\n${rule}`, wake), true, "a wrapped first row");
  assert.equal(S.holdsOwn(`❯ [Switchboard · automatic: Cleared]\n${rule}\n❯ \n${rule}`, wake), false, "sent: only the transcript shows it");
  assert.equal(S.holdsOwn(`${rule}\n❯ my own words\n${rule}`, wake), false);
  assert.equal(S.holdsOwn(`${rule}\n❯ [\n${rule}`, wake), false, "too short to call ours");
  assert.equal(S.holdsOwn("no prompt here", wake), false);
  assert.match(S.boxKind(held), /own lines, unsent/);
  assert.equal(S.boxKind(`${rule}\n❯ my own words\n${rule}`), "other text");
  const ev = (o) => JSON.stringify(o);
  const lines = [ev({ session_id: "new", event: "UserPromptSubmit", ts: "2026-12-26T10:00:05Z" }), "junk", ev({ session_id: "new", event: "Stop", ts: "2026-12-26T10:00:09Z" })];
  assert.equal(S.promptSince(lines, "new", "2026-12-26T10:00:00Z"), true);
  assert.equal(S.promptSince(lines, "new", "2026-12-26T10:00:06Z"), false, "a Stop is not a prompt");
  assert.equal(S.promptSince(lines, "other", "2026-12-26T10:00:00Z"), false);
});

test("lockHolder: a live pid that is not ours", () => {
  const alive = (p) => p === 42;
  assert.equal(S.lockHolder("42\n", alive, 1), 42);
  assert.equal(S.lockHolder("42", alive, 42), null);
  assert.equal(S.lockHolder("43", alive, 1), null);
  assert.equal(S.lockHolder("x", alive, 1), null);
  assert.equal(S.lockHolder(null, alive, 1), null);
  assert.equal(S.pidAlive(process.pid), true);
});

test("events: clearedTo, noPromptSince, heSpokeSince", () => {
  const ev = (o) => JSON.stringify(o);
  const since = "2026-12-08T10:00:00.000Z";
  const lines = [
    ev({ event: "SessionStart", extra: { source: "clear" }, pane: "%3", session_id: "old", ts: "2026-12-08T09:00:00.000Z" }),
    ev({ event: "SessionStart", extra: { source: "clear" }, pane: "%4", session_id: "other", ts: "2026-12-08T10:01:00.000Z" }),
    ev({ event: "SessionStart", extra: { source: "clear" }, pane: "%3", session_id: "new", ts: "2026-12-08T10:01:00.000Z" }),
  ];
  assert.equal(S.clearedTo(lines, "%3", "old", since), "new");
  assert.equal(S.clearedTo(lines, "%5", "old", since), null);
  const p = (o) => ev({ session_id: "new", ts: "2026-12-08T10:02:00.000Z", ...o });
  assert.equal(S.noPromptSince([p({ event: "PreToolUse" })], "new", since), true);
  assert.equal(S.noPromptSince([p({ event: "UserPromptSubmit" })], "new", since), false);
  assert.equal(S.noPromptSince([p({ event: "Stop" })], "new", since), false);
  assert.equal(S.heSpokeSince([p({ event: "UserPromptSubmit", prompt_head: "hi there" })], "new", since), true);
  assert.equal(S.heSpokeSince([p({ event: "UserPromptSubmit", prompt_head: S.WAKE_LINE })], "new", since), false);
  assert.equal(S.heSpokeSince([p({ event: "UserPromptSubmit", prompt_head: "<cross-session-message" })], "new", since), false);
  assert.equal(S.heSpokeSince([p({ event: "UserPromptSubmit", prompt_head: "hi", from_peer: true })], "new", since), false);
});

test("ringCtx: one scale for label and percent", () => {
  assert.deepEqual(S.ringCtx({ tokens: 126000, size: 1000000, pct: 63 }, { on: true, clearAt: 250000 }), { tokens: 126000, size: 250000, pct: 50.4, clearAt: 250000 });
  assert.deepEqual(S.ringCtx({ tokens: 126000, size: 1000000, pct: 63 }, { on: false, clearAt: 250000 }), { tokens: 126000, size: 1000000, pct: 12.6 });
  assert.equal(S.ringCtx({ tokens: 300000, size: 1000000 }, { on: true, clearAt: 250000 }).pct, 100);
  assert.deepEqual(S.ringCtx({ pct: 40 }, { on: true, clearAt: 250000 }), { pct: 40 }, "no tokens: passes through");
  assert.deepEqual(S.ringCtx({ tokens: 5 }, { on: false }), { tokens: 5 }, "no size: passes through");
  assert.equal(S.ringCtx(null, null), null);
});

test("cr-context hook: silent when off, outside tmux, at a lifecycle prompt, under the first band; once per band on PostToolUse", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "crctx-"));
  const cfg = path.join(dir, "config.json"), tmux = path.join(dir, "tmux"), tr = path.join(dir, "t.jsonl");
  fs.writeFileSync(tmux, "#!/bin/sh\necho K\n", { mode: 0o755 });
  process.env.CR_CONFIG_FILE = cfg;
  process.env.CR_SELFCLEAR_DIR = path.join(dir, "state");
  process.env.CR_TMUX = tmux;
  const { adviceFor } = await import("../hooks/cr-context.mjs");
  const env = { TMUX_PANE: "%7" };
  const input = (o) => ({ transcript_path: tr, cwd: dir, session_id: "s1", hook_event_name: "UserPromptSubmit", prompt: "go on", ...o });

  fs.writeFileSync(tr, call(160000) + "\n");
  fs.writeFileSync(cfg, JSON.stringify({}));
  assert.equal(adviceFor(input(), env), null, "off by default");
  fs.writeFileSync(cfg, JSON.stringify({ selfClear: { on: true, clearAt: 250000 } }));
  assert.equal(adviceFor(input(), {}), null, "not in tmux");
  assert.equal(adviceFor(input({ prompt: S.WAKE_LINE }), env), null, "lifecycle prompt");

  const out = adviceFor(input(), env);
  assert.equal(out.hookSpecificOutput.hookEventName, "UserPromptSubmit");
  const msg = out.hookSpecificOutput.additionalContext;
  assert.match(msg, /Can I clear\?/);
  assert.ok(msg.includes(path.join(".control-room", "handoff", "k.md")), "note named from the window");
  assert.ok(msg.includes("cr-clear.mjs") && msg.includes('--self "$TMUX_PANE"'));

  const post = input({ hook_event_name: "PostToolUse", prompt: undefined });
  assert.match(adviceFor(post, env).hookSpecificOutput.additionalContext, /next step boundary/, "first crossing speaks");
  assert.equal(adviceFor(post, env), null, "same band: silent");
  fs.writeFileSync(tr, call(210000) + "\n");
  assert.match(adviceFor(post, env).hookSpecificOutput.additionalContext, /Clear now/, "next band speaks");

  fs.writeFileSync(tr, call(50000) + "\n");
  assert.equal(adviceFor(input(), env), null, "under the first band");

  fs.mkdirSync(path.join(dir, ".claude", "hooks"), { recursive: true });
  fs.writeFileSync(path.join(dir, ".claude", "hooks", "context-size.py"), "");
  fs.writeFileSync(tr, call(260000) + "\n");
  assert.equal(adviceFor(input(), env), null, "a project's own context hook wins");
  const sub = path.join(dir, "web", "src");
  fs.mkdirSync(sub, { recursive: true });
  assert.equal(adviceFor({ ...input(), cwd: sub }, env), null, "also from a subfolder of that project");
});

test("panePids: the pane's own process, then its direct children only", () => {
  const ps = " 15183  9001\n 15200 15183\n 9001     1\n 777  9001\n";
  assert.deepEqual(S.panePids(ps, "9001"), [9001, 15183, 777]);
  assert.deepEqual(S.panePids(ps, ""), [], "no pane pid: nothing");
  assert.deepEqual(S.panePids("", 42), [42], "no ps output: the pane's own process");
});

test("paneOwner: a headless helper naming the pane is never the agent", () => {
  // Shapes measured 2.1.337: `claude -p` writes kind "interactive", entrypoint "sdk-cli", and has no terminal.
  const agent = { pid: 50985, sessionId: "agent", kind: "interactive", entrypoint: "cli" };
  const helper = { pid: 48234, sessionId: "helper", kind: "interactive", entrypoint: "sdk-cli" };
  const ttys = S.ttyMap(" 50985 ttys007\n 48234 ??\n 9 ttys001\n");
  assert.equal(ttys.get(50985), "ttys007");
  assert.equal(ttys.has(48234), false, "?? is no terminal");
  assert.equal(S.headless(helper), true);
  assert.equal(S.headless(agent), false);
  assert.equal(S.headless({ pid: 1, kind: "background" }), true);
  assert.equal(S.paneOwner([helper, agent], { ttys, paneTty: "/dev/ttys007" }), agent, "the helper's file sorts first: the agent still wins");
  assert.equal(S.paneOwner([helper, agent]), agent, "no terminal read: the one that is not headless");
  assert.equal(S.paneOwner([helper], { ttys, paneTty: "/dev/ttys007" }), null, "only a helper: no agent in the pane");
  const second = { pid: 60000, sessionId: "other", kind: "interactive", entrypoint: "cli" };
  assert.equal(S.paneOwner([second, agent], { keepPid: 50985 }), agent, "the run keeps the process it started on");
  assert.equal(S.paneOwner([second, agent], { ttys, paneTty: "ttys007" }), agent, "the one on the pane's terminal");
  assert.equal(S.paneOwner([{ pid: 7, sessionId: "old" }]).pid, 7, "a record with no kind or entrypoint still counts");
  assert.equal(S.paneOwner([]), null);
});

test("sessionSwitch: same process with a new session stops; another process is followed", () => {
  const r0 = { pid: 10, sessionId: "a" };
  assert.equal(S.sessionSwitch(r0, { pid: 10, sessionId: "a" }), null);
  assert.equal(S.sessionSwitch(r0, { pid: 10, sessionId: "b" }), "stop", "a clear or resume the run did not type");
  assert.equal(S.sessionSwitch(r0, { pid: 11, sessionId: "b" }), "follow", "the start matched another Claude Code in the pane");
  assert.equal(S.sessionSwitch(r0, { pid: 11, sessionId: "a" }), "restarted", "the agent was restarted under the run");
  assert.equal(S.sessionSwitch(r0, null), null);
});

test("waitReason: names why the run waits, null when it may clear", () => {
  const r = { pid: 10, sessionId: "abcdef1234", status: "idle" };
  assert.equal(S.waitReason({ r, sid: "abcdef1234", held: false, boxEmpty: true }), null);
  assert.equal(S.waitReason({ r: { ...r, status: "shell" }, sid: "abcdef1234", held: false, boxEmpty: true }), null);
  assert.match(S.waitReason({ r: null, sid: "x", held: false, boxEmpty: true }), /no live session/);
  assert.match(S.waitReason({ r, sid: "zzzzzzzz99", held: false, boxEmpty: true }), /session is abcdef12, not zzzzzzzz/);
  assert.match(S.waitReason({ r, sid: "abcdef1234", held: true, lastHumanMs: Date.UTC(2026, 11, 11, 14, 10), boxEmpty: true }), /held: the user wrote at 2026-12-11T14:10:00\.000Z/);
  assert.match(S.waitReason({ r: { ...r, status: "busy" }, sid: "abcdef1234", held: false, boxEmpty: true }), /the agent is busy/);
  assert.match(S.waitReason({ r: { ...r, status: undefined }, sid: "abcdef1234", held: false, boxEmpty: true }), /unknown state/);
  assert.match(S.waitReason({ r, sid: "abcdef1234", held: false, boxEmpty: false }), /input box has text/);
  assert.equal(S.IDLE_GIVE_UP_MS, 10 * 60_000);
});

// A keeper report 2026-12-16: the agent answered only in its note, cleared on CURRENT TASK: none, and the fresh session
// sat idle. The user's last message with no turn ended since → wake with REPLY_WAKE_LINE.
test("userWaiting: the user's last message is the clear turn's own, with no Stop between", () => {
  const ev = (event, ts, sid = "s1") => JSON.stringify({ event, ts, session_id: sid });
  const human = Date.parse("2026-12-16T15:30:00.000Z"), start = "2026-12-16T15:33:00.000Z";
  assert.equal(S.userWaiting([], "s1", human, start), true, "no turn ended since he wrote");
  assert.equal(S.userWaiting([ev("Stop", "2026-12-16T15:31:00.000Z")], "s1", human, start), false, "a turn answered him already");
  assert.equal(S.userWaiting([ev("Stop", "2026-12-16T15:31:00.000Z", "other")], "s1", human, start), true, "another session's Stop");
  assert.equal(S.userWaiting([ev("Stop", "2026-12-16T15:34:00.000Z")], "s1", human, start), true, "the clear turn's own Stop comes after the start");
  assert.equal(S.userWaiting([], "s1", null, start), false, "no typed message");
  assert.equal(S.userWaiting([], "s1", Date.parse("2026-12-16T15:35:00.000Z"), start), false, "written after the start: its own turn answered it");
  assert.equal(S.promptKind(S.REPLY_WAKE_LINE), "lifecycle");
});

test("advice: the note is not a reply; an open question goes in the reply too", () => {
  const a = S.advice({ tokens: 260000, clearAt: 250000, clearCmd: "C", notePath: "/n.md" });
  assert.match(a, /The note is not a reply/);
  assert.match(a, /put any open question to them in this reply and in the note/);
});

test("steadyRecord: a record read mid-rewrite is asked again; null only when every try missed", async () => {
  const S = require("../src/lib/selfclear");
  const waits = [], sleep = async (ms) => { waits.push(ms); };
  let n = 0;
  assert.deepEqual(await S.steadyRecord(() => (++n >= 3 ? { pid: 1 } : null), { sleep }), { pid: 1 });
  assert.deepEqual(waits, [1000, 1000]);
  n = 0;
  assert.equal(await S.steadyRecord(() => { n++; return null; }, { sleep, tries: 4 }), null);
  assert.equal(n, 4);
  n = 0;
  assert.deepEqual(await S.steadyRecord(() => { n++; return { pid: 2 }; }, { sleep }), { pid: 2 });
  assert.equal(n, 1, "a first answer never waits");
});

test("cr-clear asks tmux for UTF-8 (-u): with no locale a tab in its pane format came back as _ and no lane matched", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "hooks", "cr-clear.mjs"), "utf8");
  assert.match(src, /execFileSync\(TMUX, \["-u", \.\.\.a\]/);
  const main = fs.readFileSync(path.join(__dirname, "..", "src", "main", "main.js"), "utf8");
  assert.match(main, /process\.env\.LC_CTYPE = "en_US\.UTF-8"/);
});

test("alreadyLine: a held run tells the second run's agent the way out; a plain one keeps the quiet SKIP", () => {
  assert.equal(S.alreadyLine(42, false), "SKIP a clear is already waiting on this pane (pid 42); nothing started");
  const held = S.alreadyLine(42, true);
  assert.match(held, /^SKIP a clear is already waiting on this pane \(pid 42\)/);
  assert.match(held, /re-save your handoff note, then end your turn/);
});

test("tellHeld: held, quiet for a moment, and once per message", () => {
  const o = { held: true, lastHumanMs: 5, toldFor: null, idleSince: 1000, now: 1000 + S.HELD_TELL_MS };
  assert.equal(S.tellHeld(o), true);
  assert.equal(S.tellHeld({ ...o, now: o.now - 1 }), false, "his message may be starting a turn this instant");
  assert.equal(S.tellHeld({ ...o, toldFor: 5 }), false, "told already");
  assert.equal(S.tellHeld({ ...o, toldFor: 4 }), true, "a newer message of his");
  assert.equal(S.tellHeld({ ...o, idleSince: 0 }), false);
  assert.equal(S.tellHeld({ ...o, held: false }), false);
});

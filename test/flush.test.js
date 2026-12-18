"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { parseLines } = require("../src/lib/transcript");
const { parseFlushLine, createTrack, applyTrackItem, signedOffAt, parseGitLog, parseRefLog, pushTimes, cycleOf, fixCycleOf, entryKeys, deriveFlush, durationText,
  STALE_MS, holdOf } = require("../src/addons/flush/lib");

const T0 = Date.parse("2026-11-04T23:10:00Z");
const min = (m) => T0 + m * 60000;
const iso = (ms) => new Date(ms).toISOString();
let uid = 0;
const row = (o, at) => JSON.stringify({ uuid: "u" + ++uid, timestamp: iso(at), isSidechain: false, ...o });

// Shapes as Claude Code 2.1.285 writes them (measured 2026-11-04): a peer message is a meta user row whose
// origin carries the sender's name and the body; mid-turn it is a queued_command attachment instead.
const peer = (body, at, name = "Integrator") => row({ type: "user", isMeta: true,
  message: { role: "user", content: `Another Claude session sent a message:\n<cross-session-message from="uds:/tmp/cc-socks/91478.sock" from-name="${name}" from-mode="prompting">\n${body}\n</cross-session-message>\n\nThis came from another Claude session` },
  origin: { kind: "peer", from: "uds:/tmp/cc-socks/91478.sock", name, body } }, at);
const queuedPeer = (body, at, name = "Integrator") => row({ type: "attachment", isMeta: true,
  attachment: { type: "queued_command", commandMode: "prompt", prompt: `<cross-session-message from="uds:x" from-name="${name}">\n${body}\n</cross-session-message>`, origin: { kind: "peer", name, body } } }, at);
const his = (text, at) => row({ type: "user", message: { role: "user", content: text } }, at);
const says = (text, at) => row({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text }] } }, at);
const typedCompact = (at) => row({ type: "user", message: { role: "user", content: "/compact" } }, at);
const boundary = (at) => row({ type: "system", subtype: "compact_boundary", content: "Conversation compacted" }, at);
// The echo Claude Code writes after the boundary, stamped with the typed line's earlier time.
const echo = (at) => row({ type: "user", message: { content: "<command-name>/compact</command-name>\n<command-message>compact</command-message>" } }, at);

const track = (lines) => { const t = createTrack(); for (const it of parseLines(lines, {})) applyTrackItem(t, it); return t; };
const sec = (ms) => Math.floor(ms / 1000);
const log = (...commits) => commits.map(([at, s]) => `${sec(at)}\t${s}`).join("\n");

test("the get-ready line: flush N full / notes / released, first line only", () => {
  assert.deepEqual(parseFlushLine("flush 1200: full\nHold your files."), { n: 1200, kind: "full" });
  assert.deepEqual(parseFlushLine("\n  Flush 1200: notes — write your notes"), { n: 1200, kind: "notes" });
  assert.deepEqual(parseFlushLine("flush 1200: released"), { n: 1200, kind: "released" });
  assert.equal(parseFlushLine("Flush 1198 pushed (352cdb26d); your files are free."), null);
  assert.equal(parseFlushLine("Got it.\nflush 1200: full"), null, "only the first line counts");
  assert.equal(parseFlushLine(null), null);
});

test("git: queue commits parse, and a cycle finds its read, close and docs round (real 1198/1199 subjects)", () => {
  const text = [
    "1793833322\tchore(queue): close flush 1199 — docs round after 1198: A, B, C, D, E, G and Integrator context",
    "1793833267\tdocs(a): context after flush 1198: Belle Mont statements sent",
    "1793833262\tchore(queue): read flush 1199 — docs round after 1198: A, B, C, D, E, G and Integrator context",
    "1793833103\tchore(queue): close flush 1198 — full flush: A, B, C, D, E, F, G and the Integrator",
    "1793832868\tchore(guards): register shared_entry_candidates (flush 1198)",
    "not a log line",
    "1793830000\tchore(queue): read flush 1198 — full flush: A, B, C, D, E, F, G and the Integrator",
  ].join("\n");
  const commits = parseGitLog(text);
  assert.equal(commits.length, 6);
  assert.deepEqual(commits[0], { at: 1793833322000, subject: "chore(queue): close flush 1199 — docs round after 1198: A, B, C, D, E, G and Integrator context" });
  assert.deepEqual(cycleOf(commits, 1198), { read: 1793830000000, close: 1793833103000, docsRead: 1793833262000, docsClose: 1793833322000 });
  assert.deepEqual(cycleOf(commits, 1199), { read: 0, close: 0, docsRead: 0, docsClose: 0 }, "1199 is 1198's docs round, not a flush of its own");
});

test("push-queue file names map to agent keys", () => {
  assert.deepEqual([...entryKeys(["README.md", "a-snapshot-live.md", "c-triage-copy.md", "integrator-gate-note.md", "researcher-x.md", "schedule-put-off-chip.md", "a-notes.txt"])],
    ["A", "C", "Integrator", "Researcher"]);
});

test("no get-ready message from the Integrator: no flush (old-style flushes, other senders)", () => {
  assert.equal(deriveFlush({ tracks: { A: track([peer("Flush 1198 pushed (352cdb26d); your files are free.", min(0))]) } }), null);
  assert.equal(deriveFlush({ tracks: { A: track([peer("flush 1200: full", min(0), "C: Mail")]) } }), null, "only the Integrator's line counts");
  assert.equal(deriveFlush({}), null);
});

// ---------- one whole flush, step by step ----------

function flushAt(m, { lanes = {}, head = [], origin = [], entries = [], needs = {}, hookCleared = {}, stops = {}, integrator = null } = {}) {
  const base = {
    A: [peer("flush 1200: full\nHold your files; queue your entry.", min(0))],
    B: [queuedPeer("flush 1200: full", min(0))],
    D: [peer("flush 1200: notes", min(0))],
    Researcher: [peer("flush 1200: notes", min(0))],
    C: [his("Carry on with the Kaizen fix.", min(0))],
    Integrator: [his("push the queue", min(-1))],
  };
  const tracks = Object.fromEntries(Object.entries(base).map(([k, l]) => [k, track([...l, ...(lanes[k] || [])])]));
  return deriveFlush({ tracks, head: parseGitLog(log(...head)), origin: parseGitLog(log(...origin)), entries: new Set(entries), needs, hookCleared, stops, now: min(m), integrator });
}
const READ = [min(5), "chore(queue): read flush 1200 — full flush: A, B and the Integrator"];
const CLOSE = [min(10), "chore(queue): close flush 1200 — full flush: A, B and the Integrator"];
const DREAD = [min(16), "chore(queue): read flush 1201 — docs round after 1200: A, B context"];
const DCLOSE = [min(20), "chore(queue): close flush 1201 — docs round after 1200: A, B context"];
const stage = (v, k) => v.lanes[k] && [v.lanes[k].group, v.lanes[k].stage, v.lanes[k].tone];

test("getting ready: held lanes wait on the push once queued; notes-only lanes write notes; untouched lanes are free", () => {
  const v = flushAt(1, { entries: ["A"] });
  assert.equal(v.n, 1200);
  assert.deepEqual([v.phase, v.step, v.label, v.count], ["running", 0, "Getting ready", "1 of 2"]);
  assert.deepEqual(stage(v, "A"), ["flush", "Waiting on commit", "lock"]);
  assert.deepEqual(stage(v, "B"), ["flush", "Getting ready", "go"]);
  assert.deepEqual(stage(v, "D"), ["notes", "Writing notes", "go"]);
  assert.deepEqual(stage(v, "Integrator"), ["flush", "Running the flush", "go"]);
  assert.equal(v.lanes.C, undefined, "untouched: its normal row");
});

test("a held lane is free once its own entries are committed, not at the push (ruled 2026-12-15)", () => {
  const { parseManifest, readCommits, HOLD_MS } = require("../src/addons/flush/lib");
  const list = parseManifest(JSON.stringify({ entries: [
    { agent: "A", msg: "feat(a): one" }, { agent: "a", msg: "fix(a): two\nwrapped\n\nbody" }, { agent: "B", msg: "feat(b): three" },
    { agent: "integrator", msg: "chore: four" }, { agent: "", msg: "x" }, { agent: "C" }] }));
  assert.deepEqual(list, [{ key: "A", subject: "feat(a): one" }, { key: "A", subject: "fix(a): two wrapped" }, { key: "B", subject: "feat(b): three" }, { key: "Integrator", subject: "chore: four" }]);
  assert.equal(parseManifest("not json"), null);
  assert.equal(parseManifest("{}"), null);
  const sha = "a".repeat(40), parsed = parseGitLog(`1700000300\t${sha}\tchore(queue): read flush 7 — x\n1700000200\tfeat: y`);
  assert.deepEqual(parsed, [{ at: 1700000300000, subject: "chore(queue): read flush 7 — x", sha }, { at: 1700000200000, subject: "feat: y" }]);
  assert.deepEqual(readCommits(parsed).map((c) => c.sha), [sha]);

  const at = (m, extra) => { const tracks = { A: track([peer("flush 1200: full", min(0))]), B: track([peer("flush 1200: full", min(0))]), Integrator: track([]) };
    return deriveFlush({ tracks, head: parseGitLog(log(...extra.head)), origin: parseGitLog(log(...(extra.origin || []))), manifests: extra.manifests === null ? {} : { [READ[0]]: list }, now: m }); };
  const c = (m, subject) => [min(m), subject];
  let v = at(min(6), { head: [READ] });
  assert.deepEqual([v.label, v.count], ["Committing", "0 of 4"]);
  assert.deepEqual(stage(v, "A"), ["flush", "Waiting on commit", "lock"]);
  v = at(min(7), { head: [c(6.5, "feat(b): three"), c(6, "feat(a): one"), READ, c(1, "fix(a): two wrapped")] });
  assert.equal(v.count, "2 of 4", "a commit from before the read does not count");
  assert.deepEqual(stage(v, "A"), ["flush", "Waiting on commit", "lock"], "one of A's two entries is still to commit");
  assert.deepEqual(stage(v, "B"), ["flush", "Committed", "go"], "B's only entry is in: free, before any push");
  v = at(min(8), { head: [c(7, "fix(a): two wrapped"), c(6.5, "feat(b): three"), c(6, "feat(a): one"), READ] });
  assert.deepEqual(stage(v, "A"), ["flush", "Committed", "go"]);
  v = at(min(11), { head: [CLOSE, READ] });
  assert.deepEqual(stage(v, "A"), ["flush", "Committed", "go"], "nobody is held after the close");
  v = at(min(7), { head: [READ], manifests: null });
  assert.deepEqual([v.count, stage(v, "A")[1]], ["", "Waiting on commit"], "no manifest: held until the close, no count");
  v = at(READ[0] + HOLD_MS + 1000, { head: [READ] });
  assert.deepEqual(stage(v, "A"), ["flush", "Committed", "go"], "a read an hour old holds nobody");
});

test("testing, pushing, live check, notes round, pushing notes from the queue commits", () => {
  let v = flushAt(6, { head: [READ] });
  assert.deepEqual([v.step, v.label], [1, "Committing"]);
  assert.deepEqual(stage(v, "B"), ["flush", "Waiting on commit", "lock"], "the queue is read: every held lane waits on the push");
  v = flushAt(11, { head: [CLOSE, READ] });
  assert.deepEqual([v.step, v.label], [2, "Pushing"], "closed locally, not on origin/main yet");
  v = flushAt(12, { head: [CLOSE, READ], origin: [CLOSE, READ] });
  assert.deepEqual([v.step, v.label, v.count], [3, "Checks", ""]);
  assert.deepEqual(stage(v, "A"), ["flush", "Notes round", "go"]);
  v = flushAt(14, { head: [CLOSE, READ], origin: [CLOSE, READ], entries: ["B"],
    lanes: { A: [peer("Flush 1200 pushed; docs round now.", min(13))] } });
  assert.deepEqual([v.step, v.label, v.count], [4, "Notes round", "1 of 2"], "the Integrator wrote to a held lane again");
  v = flushAt(17, { head: [DREAD, CLOSE, READ], origin: [CLOSE, READ] });
  assert.deepEqual([v.step, v.label], [5, "Pushing notes"]);
});

test("holdOf: an agent's part in a running flush is open until it ends; the Integrator's for the whole flush", () => {
  let v = flushAt(1, { entries: ["A"] });
  for (const k of ["A", "B", "D", "Integrator"]) assert.equal(holdOf(v, k), "flush 1200 is open", k);
  assert.equal(holdOf(v, "C"), "", "untouched by the flush");
  assert.equal(holdOf(v, "toString"), "", "a word that is no agent");
  const git = { head: [DCLOSE, DREAD, CLOSE, READ], origin: [DCLOSE, DREAD, CLOSE, READ] };
  v = flushAt(24, { ...git, lanes: { A: [boundary(min(23))], D: [boundary(min(8))] } });
  assert.equal(v.phase, "running");
  assert.equal(holdOf(v, "A"), "", "compacted after push two: its part ended");
  assert.equal(holdOf(v, "D"), "", "notes written and compacted: free");
  assert.equal(holdOf(v, "B"), "flush 1200 is open", "pushed, not yet cleared");
  assert.equal(holdOf(v, "Integrator"), "flush 1200 is open");
  v = flushAt(30, { ...git, lanes: { A: [boundary(min(23))], B: [boundary(min(23))], Researcher: [boundary(min(25))], D: [boundary(min(8))], Integrator: [boundary(min(27))] } });
  assert.equal(v.phase, "done");
  for (const k of ["A", "B", "Integrator"]) assert.equal(holdOf(v, k), "", "a finished flush holds nobody");
  assert.equal(holdOf(null, "A"), "");
});

test("a docs round pushed after a push one git never closed still ends the flush (flush 1236, 2026-11-12)", () => {
  let v = flushAt(17, { head: [DREAD, READ], origin: [DREAD, READ] });
  assert.deepEqual([v.step, v.label], [5, "Pushing notes"], "the docs round's read stands in for the missing close");
  v = flushAt(21, { head: [DCLOSE, DREAD, READ], origin: [DCLOSE, DREAD, READ] });
  assert.notEqual(v && v.label, "Committing");
  v = flushAt(60, { head: [DCLOSE, DREAD, READ], origin: [DCLOSE, DREAD, READ] });
  assert.ok(!v || v.step === 8, "30 minutes after the docs round: Done");
});

test("after push two: signed off (lock), compacting, compacted; then the Integrator and the Researcher", () => {
  const git = { head: [DCLOSE, DREAD, CLOSE, READ], origin: [DCLOSE, DREAD, CLOSE, READ] };
  const A = [peer("Push two landed. Reply \"Ready to compact.\"", min(20.5)), says("Notes saved.\n\nReady to compact.", min(21)), says("Ready to compact.", min(21.2))];
  const B = [typedCompact(min(21.5))];
  let v = flushAt(22, { ...git, lanes: { A, B } });
  assert.deepEqual([v.step, v.label, v.count], [6, "Clearing lanes", "0 of 2"]);
  assert.deepEqual(stage(v, "A"), ["flush", "Signed off", "lock"]);
  assert.deepEqual(stage(v, "B"), ["flush", "Compacting", "spin"]);

  const done = { A: [...A, typedCompact(min(22)), boundary(min(23)), echo(min(22))], B: [...B, boundary(min(22.5))] };
  v = flushAt(24, { ...git, lanes: done });
  assert.deepEqual([v.step, v.label], [7, "Clearing Integrator"], "a notes-only Researcher compacts in its own track, not here");
  assert.deepEqual(stage(v, "A"), ["flush", "Compacted", "done"], "the echo written after the boundary changes nothing");

  v = flushAt(24, { ...git, lanes: { ...done, Researcher: [peer("flush 1200: full", min(1)), says("Ready to compact.", min(21))] } });
  assert.deepEqual([v.step, v.label, v.count], [6, "Clearing lanes", "2 of 3"], "a held Researcher counts as a lane, any order");

  v = flushAt(26, { ...git, lanes: { ...done, Researcher: [peer("flush 1200: full", min(1)), typedCompact(min(24)), boundary(min(25))] } });
  assert.deepEqual([v.step, v.label], [7, "Clearing Integrator"]);
  assert.notDeepEqual(stage(v, "Integrator"), ["flush", "Compacted", "done"]);

  v = flushAt(30, { ...git, lanes: { ...done, Researcher: [boundary(min(25))], D: [boundary(min(8))], Integrator: [boundary(min(27))] } });
  assert.deepEqual([v.phase, v.step, v.label], ["done", 8, "Done"]);
  assert.equal(v.doneAt, min(27));
  // A, B, D, Researcher and the Integrator compacted during it.
  assert.deepEqual(v.summary, { ms: 27 * 60000, pushes: 2, compacted: 5, cleared: 0, text: "27 min · 2 pushes · 5 compacted" });
});

test("a clear ends a lane's part like a compact: signed off by the hook, then Cleared; the Integrator's clear ends it", () => {
  const git = { head: [DCLOSE, DREAD, CLOSE, READ], origin: [DCLOSE, DREAD, CLOSE, READ] };
  const A = [peer("Push two landed. Write your handoff note and clear.", min(20.5)), says("Note saved.", min(21))];
  // The Stop hook's sign-off: "clear" counts as signed off, like "compact".
  let v = flushAt(22, { ...git, lanes: { A }, stops: { A: { at: min(21), signoff: "clear" } } });
  assert.deepEqual(stage(v, "A"), ["flush", "Signed off", "lock"]);
  v = flushAt(24, { ...git, lanes: { A, B: [boundary(min(22.5))] }, hookCleared: { A: min(23) } });
  assert.deepEqual([v.step, v.label], [7, "Clearing Integrator"]);
  assert.deepEqual(stage(v, "A"), ["flush", "Cleared", "done"]);
  assert.deepEqual(stage(v, "B"), ["flush", "Compacted", "done"], "a lane that compacted still reads Compacted");
  // A clear before push two is not the lane's end.
  assert.deepEqual(stage(flushAt(24, { ...git, lanes: { A }, hookCleared: { A: min(15) } }), "A"), ["flush", "Notes round", "go"]);
  v = flushAt(30, { ...git, lanes: { A, B: [boundary(min(22.5))] }, hookCleared: { A: min(23), Integrator: min(27) } });
  assert.deepEqual([v.phase, v.label, v.doneAt], ["done", "Done", min(27)]);
  assert.equal(v.lanes.Integrator.stage, "Cleared");
  assert.equal(v.summary.text, "27 min · 2 pushes · 2 cleared · 1 compacted");
});

test("the Integrator compacting itself ends the flush even if a lane never compacted (flush 1200, 2026-11-05)", () => {
  const git = { head: [DCLOSE, DREAD, CLOSE, READ], origin: [DCLOSE, DREAD, CLOSE, READ] };
  const lanes = { A: [boundary(min(22))], B: [says("Ready to compact.", min(21))], Integrator: [boundary(min(27))] };
  const v = flushAt(30, { ...git, lanes });
  assert.deepEqual([v.phase, v.label], ["done", "Done"]);
  // Hours later, the Integrator's ordinary messages to a lane no longer keep an unfinished flush on screen.
  const stuck = flushAt(60 * 7, { ...git, lanes: { A: [boundary(min(22))], B: [says("Ready to compact.", min(21)), peer("DST cron sweep, please check yours.", min(60 * 7 - 1))] } });
  assert.equal(stuck, null);
});

test("signed off needs 'Ready to compact.' after his last message, after push one, with no compact since", () => {
  const git = { head: [CLOSE, READ], origin: [CLOSE, READ] };
  const before = flushAt(14, { ...git, lanes: { A: [says("Ready to compact.", min(9))] } });
  assert.deepEqual(stage(before, "A"), ["flush", "Notes round", "go"], "a sign-off before push one is the Wrap-up's, not the notes round's");
  const his2 = flushAt(14, { ...git, lanes: { A: [says("Ready to compact.", min(12)), his("One more thing: check the sync.", min(13))] } });
  assert.deepEqual(stage(his2, "A"), ["flush", "Notes round", "go"], "his message after it reopens the lane");
  const other = flushAt(14, { ...git, lanes: { A: [says("Ready to compact. But first, a question.", min(12))] } });
  assert.deepEqual(stage(other, "A"), ["flush", "Notes round", "go"]);
  const t = track([says("Ready to compact.", min(12)), boundary(min(13))]);
  assert.equal(signedOffAt(t), 0, "a compact after it ends the sign-off");
  assert.equal(signedOffAt(track([says("Handoff written.\n\nReady to clear.", min(12))])), min(12), "the renamed sign-off counts the same");
});

test("a notes-only lane slides to FREE once compacted; a released lane is free after its compact", () => {
  let v = flushAt(9, { lanes: { D: [typedCompact(min(8))] } });
  assert.deepEqual(stage(v, "D"), ["notes", "Compacting", "spin"]);
  v = flushAt(10, { lanes: { D: [typedCompact(min(8)), boundary(min(9))] } });
  assert.deepEqual(stage(v, "D"), ["free", null, null]);
  v = flushAt(10, { entries: ["A", "B"], lanes: { B: [peer("flush 1200: released\nNothing of yours ships.", min(3))] } });
  assert.deepEqual(stage(v, "B"), ["flush", "Waiting on commit", "lock"], "released but not compacted yet: still held");
  assert.equal(v.count, "2 of 2");
  v = flushAt(10, { entries: ["A"], lanes: { B: [peer("flush 1200: released", min(3)), boundary(min(4))] } });
  assert.deepEqual(stage(v, "B"), ["free", null, null]);
  assert.equal(v.count, "1 of 1", "a free lane leaves the count");
  // A compact BEFORE the release does not free it.
  v = flushAt(10, { entries: ["A", "B"], lanes: { B: [boundary(min(2)), peer("flush 1200: released", min(3))] } });
  assert.equal(stage(v, "B")[0], "flush");
});

test("needs-you overrides any stage and carries no lock; a free lane keeps its normal row", () => {
  const v = flushAt(1, { entries: ["A"], needs: { A: true, C: true } });
  assert.deepEqual(stage(v, "A"), ["flush", "Needs you", "needs"]);
  assert.equal(v.lanes.C, undefined);
});

test("a newer flush replaces the old one; a stale one shows nothing", () => {
  const t = track([peer("flush 1199: full", min(-60)), peer("flush 1200: notes", min(0))]);
  const v = deriveFlush({ tracks: { A: t }, now: min(1) });
  assert.equal(v.n, 1200);
  assert.deepEqual(stage(v, "A"), ["notes", "Writing notes", "go"]);
  assert.equal(deriveFlush({ tracks: { A: t }, now: min(1) + STALE_MS }), null);
});

test("a peer message without a time cannot be placed against git and is ignored", () => {
  const t = createTrack();
  assert.equal(applyTrackItem(t, { kind: "note", peer: true, from: "Integrator", head: "flush 1200: full" }), false);
  assert.equal(t.msgs.length, 0);
});

test("duration text", () => {
  assert.equal(durationText(23 * 60000), "23 min");
  assert.equal(durationText(65 * 60000), "1 hr 5 min");
  assert.equal(durationText(120 * 60000), "2 hr");
  assert.equal(durationText(0), "1 min");
});

test("a docs-round message that opens \"flush 1201: full\" stays on flush 1200 while its docs push is owed", () => {
  const git = { head: [CLOSE, READ], origin: [CLOSE, READ] };
  const lanes = { A: [peer("flush 1201: full\nPush one is serving; clean your context file.", min(13))] };
  let v = flushAt(14, { ...git, lanes });
  assert.equal(v.n, 1200);
  assert.notEqual(v.label, "Getting ready");
  v = flushAt(30, { head: [DCLOSE, DREAD, CLOSE, READ], origin: [DCLOSE, DREAD, CLOSE, READ], lanes: { A: [peer("flush 1202: full", min(25))] } });
  assert.equal(v.n, 1202, "after push two, a new flush is a new flush");
});

test("first lines: a notes round says \"docs\" and keeps the flush; \"fix\" is an emergency flush titled so", () => {
  assert.deepEqual(parseFlushLine("flush 1200: docs\nPush one is serving."), { n: 1200, kind: "docs" });
  let v = flushAt(14, { head: [CLOSE, READ], origin: [CLOSE, READ], lanes: { A: [peer("flush 1200: docs", min(13))] } });
  assert.equal(v.n, 1200);
  assert.equal(v.title, "Flush 1200");
  assert.deepEqual(stage(v, "A"), ["flush", "Notes round", "go"], "docs gives no new part");
  v = flushAt(40, { head: [DCLOSE, DREAD, CLOSE, READ], origin: [DCLOSE, DREAD, CLOSE, READ], lanes: { A: [peer("flush 1202: fix\nA live bug.", min(35))] } });
  assert.deepEqual([v.n, v.title, v.label], [1202, "Fix flush 1202", "Getting ready"]);
  assert.deepEqual(stage(v, "A"), ["flush", "Getting ready", "go"], "held like a full flush");
});

test("an emergency fix flush sent mid notes round is its own flush, not a step of the one before", () => {
  const v = flushAt(14, { head: [CLOSE, READ], origin: [CLOSE, READ], lanes: { A: [peer("flush 1201: fix\nLive bug.", min(13))] } });
  assert.deepEqual([v.n, v.title], [1201, "Fix flush 1201"]);
});

test("a \"flush 1201: full\" message for what git calls 1200's docs round shows flush 1200, even after push two", () => {
  const git = { head: [DCLOSE, DREAD, CLOSE, READ], origin: [DCLOSE, DREAD, CLOSE, READ] };
  const v = flushAt(25, { ...git, lanes: { A: [peer("flush 1201: full", min(13))] } });
  assert.equal(v.n, 1200);
});

// Flush 1202 (2026-11-05): push two at 12:59 PM CST, every lane told "flush 1202: released" at 1:00 PM; B-G
// compacted, A, the Researcher and the Integrator did not. After the 1:13 PM account switch restarted the lanes, the
// rail showed "Compacting lanes 0 of 2" at 1:50 PM. A release after push two ends a lane's part; push two 30 minutes
// old ends the flush; a flush main saw Done stays Done.
test("a flush whose docs round is pushed never reopens: released lanes, the 30-minute settle, and doneN (flush 1202)", () => {
  const git = { head: [DCLOSE, DREAD, CLOSE, READ], origin: [DCLOSE, DREAD, CLOSE, READ] };
  const rel = (m) => peer("flush 1200: released\nYour files are free; compact when you are ready.", min(m));
  const lanes = { A: [rel(21)], B: [rel(21), boundary(min(24))], Researcher: [rel(21)] };
  let v = flushAt(25, { ...git, lanes });
  assert.deepEqual(stage(v, "A"), ["free", null, null], "released after push two: free without a compact");
  assert.deepEqual([v.step, v.label], [7, "Clearing Integrator"]);
  const g2 = { head: parseGitLog(log(...git.head)), origin: parseGitLog(log(...git.origin)) };
  const noRole = { A: track([peer("flush 1200: full", min(0)), rel(21)]), Researcher: track([rel(21)]), Integrator: createTrack() };
  assert.equal(deriveFlush({ tracks: noRole, ...g2, now: min(25) }).label, "Clearing Integrator",
    "a Researcher with no part in the tail, released after push two, is not waited on");
  v = flushAt(20 + 31, { ...git, lanes });
  assert.deepEqual([v.phase, v.label], ["done", "Done"], "push two 30 minutes old: over, even with the Integrator uncompacted");
  assert.equal(flushAt(60 * 7, { ...git, lanes }), null, "a settled flush still goes stale");
  // Main already saw it Done: a rebuilt track (restart, reload) that lost the Integrator's compact never reopens it.
  const tracks = { A: track([peer("flush 1200: full", min(0))]), Integrator: createTrack() };
  const g = { head: parseGitLog(log(...git.head)), origin: parseGitLog(log(...git.origin)) };
  assert.equal(deriveFlush({ tracks, ...g, now: min(22) }).phase, "running");
  assert.equal(deriveFlush({ tracks, ...g, now: min(22), doneN: 1200 }).phase, "done");
  assert.equal(deriveFlush({ tracks: { A: track([peer("flush 1202: full", min(30))]) }, ...g, now: min(31), doneN: 1200 }).phase, "running",
    "a newer flush is not held by an older doneN");
});

test("git: a docs-round close that drops \"after N\" pairs with its own read (real 1224/1225 subjects)", () => {
  const commits = parseGitLog([
    "1794334950\tchore(queue): close flush 1225 — docs round, 5 entries (C, E, G, H, Integrator)",
    "1794334899\tchore(queue): read flush 1225 — docs round after 1224 (C, E, G, H, Integrator)",
    "1794334503\tchore(queue): close flush 1224 — 24 entries (A, B, C, D, E, G, H, Assistant, Integrator)",
    "1794334077\tchore(queue): read flush 1224 — 24 entries (A, B, C, D, E, G, H, Assistant, Integrator)",
  ].join("\n"));
  assert.deepEqual(cycleOf(commits, 1224), { read: 1794334077000, close: 1794334503000, docsRead: 1794334899000, docsClose: 1794334950000 });
  assert.deepEqual(cycleOf(commits, 1225), { read: 0, close: 0, docsRead: 0, docsClose: 0 }, "1225 is 1224's docs round, not a flush of its own");
  // The same for a fix's close: "close flush 1204 — fix, …" takes "fix after 1202" from its read.
  const fix = parseGitLog(["1793914137\tchore(queue): close flush 1204 — fix, 1 entry (G)", "1793913971\tchore(queue): read flush 1204 — fix after 1202 (G)"].join("\n"));
  assert.equal(fixCycleOf(fix, 1202).close, 1793914137000);
  // End to end: push two counts, so the view leaves "Pushing notes" and settles.
  const DCLOSE2 = [min(20), "chore(queue): close flush 1201 — docs round, 2 entries (A, B)"];
  const DREAD2 = [min(16), "chore(queue): read flush 1201 — docs round after 1200 (A, B)"];
  const git = { head: [DCLOSE2, DREAD2, CLOSE, READ], origin: [DCLOSE2, DREAD2, CLOSE, READ] };
  assert.notEqual(flushAt(25, git).step, 5, "push two is on origin/main: not pushing notes");
  assert.deepEqual([flushAt(20 + 31, git).phase], ["done"], "push two 30 minutes old: Done");
});

// Push three (Integrator rulings 2026-11-05 1:03 PM CST; real subjects: flush 1204 — fix after 1202, then 1205 — docs
// round after 1204). The fix keeps the flush's number; only the lanes it names go back to held.
const FREAD = [min(40), "chore(queue): read flush 1202 — fix after 1200: A, the live fix"];
const FCLOSE = [min(42), "chore(queue): close flush 1202 — fix after 1200: A, the live fix"];
const FDREAD = [min(46), "chore(queue): read flush 1203 — docs round after 1202: A context"];
const FDCLOSE = [min(48), "chore(queue): close flush 1203 — docs round after 1202: A context"];

test("git: a fix after N is its own read and close, with its own docs round (real 1204/1205 subjects)", () => {
  const commits = parseGitLog([
    "1793914270\tchore(queue): close flush 1205 — docs round after 1204: G and Integrator context",
    "1793914227\tchore(queue): read flush 1205 — docs round after 1204: G and Integrator context",
    "1793914137\tchore(queue): close flush 1204 — fix after 1202: G, only Robin and the owner book trips",
    "1793913971\tchore(queue): read flush 1204 — fix after 1202: G, only Robin and the owner book trips",
    "1793905189\tchore(queue): close flush 1203 — docs round after 1202: A-G, Assistant, Researcher and Integrator context",
  ].join("\n"));
  assert.deepEqual(fixCycleOf(commits, 1202), { k: 1204, read: 1793913971000, close: 1793914137000, docsRead: 1793914227000, docsClose: 1793914270000 });
  assert.equal(cycleOf(commits, 1202).docsClose, 1793905189000, "the fix is not 1202's own docs round");
  assert.equal(cycleOf(commits, 1204).read, 0, "1204 is 1202's fix, not a flush of its own");
  assert.equal(fixCycleOf(commits, 1203), null);
});

test("push three: a fix after the flush is Done reopens it for the named lanes only, as \"Fix · …\", and ends with 3 pushes", () => {
  const base = [DCLOSE, DREAD, CLOSE, READ];
  const fix = peer("flush 1200: fix\nA live bug in your round.", min(35));
  const done = { A: [boundary(min(22)), fix], B: [boundary(min(22.5))], Integrator: [boundary(min(27))] };
  const at = (m, head, origin, lanes = done) => deriveFlush({
    tracks: Object.fromEntries(Object.entries({ A: [peer("flush 1200: full", min(0))], B: [peer("flush 1200: full", min(0))], Integrator: [] })
      .map(([k, l]) => [k, track([...l, ...(lanes[k] || [])])])),
    head: parseGitLog(log(...head)), origin: parseGitLog(log(...origin)), now: min(m), doneN: 1200 });
  let v = at(36, base, base);
  assert.deepEqual([v.n, v.title, v.phase, v.label, v.count, v.fix], [1200, "Flush 1200", "running", "Fix · Getting ready", "0 of 1", true],
    "main had seen 1200 Done; the fix reopens it under the same number");
  assert.deepEqual(stage(v, "A"), ["flush", "Getting ready", "go"]);
  assert.deepEqual(stage(v, "B"), ["flush", "Compacted", "done"], "a lane the fix does not name stays done");
  v = at(41, [FREAD, ...base], base);
  assert.deepEqual([v.label, v.fix], ["Fix · Committing", 1202]);
  assert.deepEqual(stage(v, "A"), ["flush", "Waiting on commit", "lock"]);
  v = at(43, [FCLOSE, FREAD, ...base], [FCLOSE, FREAD, ...base]);
  assert.equal(v.label, "Fix · Checks");
  assert.deepEqual(stage(v, "A"), ["flush", "Notes round", "go"]);
  const all = [FDCLOSE, FDREAD, FCLOSE, FREAD, ...base];
  v = at(49, all, all);
  assert.deepEqual([v.label, v.count], ["Fix · Clearing lanes", "1 of 2"]);
  v = at(52, all, all, { ...done, A: [...done.A, boundary(min(50))], Integrator: [...done.Integrator, boundary(min(51))] });
  assert.deepEqual([v.phase, v.label, v.summary.pushes], ["done", "Done", 3]);
  assert.match(v.summary.text, / · 3 pushes · /);
  // The fix's docs round numbered as a new flush in a message is still flush 1200 (1203 → 1202 → 1200).
  v = at(47, all.slice(1), all.slice(2), { ...done, A: [...done.A, peer("flush 1203: full\nClean your context.", min(45))] });
  assert.deepEqual([v.n, v.label], [1200, "Fix · Pushing notes"]);
});

test("a fix before push one is part of the flush, not push three", () => {
  const v = flushAt(6, { head: [READ], lanes: { A: [peer("flush 1200: fix\nAlso this.", min(4))] } });
  assert.deepEqual([v.title, v.label, v.fix], ["Flush 1200", "Committing", undefined]);
});

// Flush 1413 (2026-12-17): closed, Web checks red on the branch, "flush N: fix" to the gate-fix lanes, gate fixes on top,
// then main moved. The fix is inside "Pushing", never a restart at "Fix · Getting ready".
test("a gate fix between the close and push one stays in Pushing; main's reflog times push one", () => {
  const fix = { A: [peer("flush 1200: fix\nWeb checks red on your test.", min(11))] };
  let v = flushAt(12, { head: [CLOSE, READ], lanes: fix });
  assert.deepEqual([v.title, v.label, v.fix], ["Flush 1200", "Pushing · Fixing gate", undefined]);
  assert.deepEqual(stage(v, "A"), ["flush", "Fixing gate", "go"]);
  assert.deepEqual(stage(v, "B"), ["flush", "Committed", "go"]);
  // Main moves at min 14 with the gate fix (committed min 12) on top of the close (committed min 10).
  const sha = (ch) => ch.repeat(40);
  const text = [`${sec(min(12))}\t${sha("c")}\ttest(a): the gate fix`, `${sec(CLOSE[0])}\t${sha("b")}\t${CLOSE[1]}`, `${sec(READ[0])}\t${sha("a")}\t${READ[1]}`].join("\n");
  const ref = parseRefLog(`origin/main@{${sec(min(14))}}\t${sha("c")}\norigin/main@{${sec(min(-60))}}\t${"0".repeat(40)}`);
  const origin = pushTimes(parseGitLog(text), ref);
  assert.deepEqual(origin.map((c) => c.at), [min(14), min(14), min(14)]);
  const tracks = (m) => ({ A: track([peer("flush 1200: full", min(0)), ...fix.A]), B: track([peer("flush 1200: full", min(0))]), Integrator: track([]) });
  v = deriveFlush({ tracks: tracks(), head: parseGitLog(text), origin, now: min(15) });
  assert.deepEqual([v.label, v.fix], ["Checks", undefined], "push one is when main took the close, so the fix came before it");
  // Commit times alone (no reflog): the old reading, push three at "Fix · Getting ready".
  v = deriveFlush({ tracks: tracks(), head: parseGitLog(text), origin: pushTimes(parseGitLog(text), []), now: min(15) });
  assert.equal(v.label, "Fix · Getting ready");
  // A reflog entry older than a commit never moves it earlier.
  assert.equal(pushTimes(parseGitLog(text), [{ at: min(1), sha: sha("c") }])[0].at, min(12));
});

test("\"flush N: cancelled\" ends that flush; a part given after it opens it again", () => {
  assert.deepEqual(parseFlushLine("flush 1200: canceled\nNothing ships."), { n: 1200, kind: "cancelled" });
  const c = (m) => peer("flush 1200: cancelled\nNothing ships this round.", min(m));
  assert.equal(flushAt(3, { entries: ["A"], lanes: { A: [c(2)], B: [c(2)], D: [c(2)], Researcher: [c(2)] } }), null);
  const v = flushAt(5, { lanes: { A: [c(2), peer("flush 1200: full\nBack on.", min(4))], B: [c(2)] } });
  assert.deepEqual(stage(v, "A"), ["flush", "Getting ready", "go"]);
  assert.equal(v.lanes.B, undefined, "a lane not given a part again is out of it");
  assert.equal(flushAt(3, { lanes: { A: [c(2)] } }), null, "one cancel ends it for every lane");
});

test("the Integrator row tells the truth: not running, idle 5+ min, or working (flush 1249's 25-min stall, 2026-11-14)", () => {
  const at = (integrator) => stage(flushAt(20, { head: [READ], entries: ["A"], integrator }), "Integrator");
  assert.deepEqual(at(null), ["flush", "Running the flush", "go"], "no record: unchanged");
  assert.deepEqual(at({ running: true, working: true, since: min(1) }), ["flush", "Running the flush", "go"]);
  assert.deepEqual(at({ running: true, working: false, since: min(17) }), ["flush", "Running the flush", "go"], "3 min idle: still fine");
  assert.deepEqual(at({ running: true, working: false, since: min(8) }), ["flush", "Integrator idle 12 min", "needs"]);
  assert.deepEqual(at({ running: false, working: false, since: min(19) }), ["flush", "Integrator not running", "needs"]);
  const v = flushAt(20, { head: [READ], entries: ["A"], integrator: { running: true, working: false, since: min(8) }, needs: { Integrator: true } });
  assert.deepEqual(stage(v, "Integrator"), ["flush", "Needs you", "needs"], "Needs you still wins");
});

test("the strip's two times: how long on this step and in all, from the signals; none once Done (SPEC Run strips, the caption)", () => {
  const t = (v) => [v.step, v.stepFor, v.total];
  const one = [CLOSE, READ], all = [DCLOSE, DREAD, CLOSE, READ];
  assert.deepEqual(t(flushAt(1)), [0, "1m", "1m"], "getting ready: since the first get-ready message");
  assert.deepEqual(t(flushAt(7, { head: [READ] })), [1, "2m", "7m"], "committing: since the queue read");
  assert.deepEqual(t(flushAt(12, { head: one })), [2, "2m", "12m"], "pushing: since the close");
  assert.deepEqual(t(flushAt(13, { head: one, origin: one })), [3, "3m", "13m"], "checks: since push one");
  const told = { A: [peer("Docs round: write your notes.", min(14)), peer("One more thing.", min(16))] };
  assert.deepEqual(t(flushAt(17, { head: one, origin: one, lanes: told })), [4, "3m", "17m"], "notes round: since the Integrator's FIRST message after push one");
  assert.deepEqual(t(flushAt(18, { head: [DREAD, ...one], origin: one })), [5, "2m", "18m"], "pushing notes: since the docs read");
  assert.deepEqual(t(flushAt(22, { head: all, origin: all })), [6, "2m", "22m"], "clearing lanes: since push two");
  const done = { A: [boundary(min(23))], B: [boundary(min(22.5))] };
  assert.deepEqual(t(flushAt(24, { head: all, origin: all, lanes: done })), [7, "1m", "24m"], "clearing Integrator: since the last lane's compact");
  const v = flushAt(30, { head: all, origin: all, lanes: { ...done, Integrator: [boundary(min(27))] } });
  assert.equal(v.phase, "done");
  assert.equal("stepFor" in v || "total" in v, false, "a done view carries no clock: its moment is never rebuilt by a minute passing");
  assert.deepEqual(t(flushAt(-0.5)), [0, "", ""], "a time ahead of now gives no words");
  assert.deepEqual(t(flushAt(125, { head: [READ] })).slice(1), ["2h", "2h 5m"]);
  // Push three counts from the fix's own start, not the flush's.
  const fix = { A: [peer("flush 1200: full", min(0)), boundary(min(22)), peer("flush 1200: fix\nA live bug.", min(35))], B: [peer("flush 1200: full", min(0)), boundary(min(22.5))], Integrator: [boundary(min(27))] };
  const f = deriveFlush({ tracks: Object.fromEntries(Object.entries(fix).map(([k, l]) => [k, track(l)])), head: parseGitLog(log(FREAD, ...all)), origin: parseGitLog(log(...all)), now: min(41), doneN: 1200 });
  assert.deepEqual([f.label, f.total], ["Fix · Committing", "6m"]);
  assert.equal(f.stepFor, require("../src/lib/ui").runAgo(min(41) - FREAD[0]));
});

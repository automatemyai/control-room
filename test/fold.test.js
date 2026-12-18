"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { fold, thoughtLabel, peerText, PEER_CAP } = require("../src/lib/fold");

const tool = (name, summary, id) => ({ kind: "tool", name, summary, id });
const think = (ms, text = "") => ({ kind: "thinking", ms, text });

test("only his messages and replies stay full size; a run of steps folds into one block", () => {
  const blocks = fold([
    { kind: "user", text: "Build the packet", images: 0, id: "u1" },
    think(14000), tool("Read", "a.md", "t1"), tool("Read", "b.md"), think(2000), tool("Read", "c.md"),
    tool("Bash", "Run tests"), tool("Edit", "pack.ts"), tool("Write", "new.ts"),
    { kind: "assistant", text: "Done." },
  ]);
  assert.deepEqual(blocks.map((b) => b.type), ["user", "steps", "text"]);
  const s = blocks[1];
  assert.equal(s.id, "steps:1");
  assert.equal(s.thoughtLabel, "Thought for 16s");
  assert.deepEqual(s.lines.map((l) => l.label), ["Read 3 files", "Ran Run tests", "Edited 2 files"]);
  assert.deepEqual(s.lines[0].details.map((d) => d.summary), ["a.md", "b.md", "c.md"]);
});

test("singles, unknown tools and many-of-a-kind labels", () => {
  const s = fold([tool("Read", "spec.md"), tool("Bash", "x"), tool("Bash", "y"), tool("mcp__x__query", "select 1"), tool("mcp__x__query", "")])[0];
  assert.deepEqual(s.lines.map((l) => l.label), ["Read spec.md", "Ran 2 commands", "mcp__x__query ×2"]);
  assert.equal(s.thinking, false);
  assert.equal(s.thoughtLabel, "");
  assert.equal(fold([tool("SendMessage", "E: Accounting")])[0].lines[0].label, "Sent E: Accounting a message");
});

test("sends name who they went to; an ask's wait reads past tense where the answer landed", () => {
  const nameOf = (k) => ({ "lane-b": "B", "lane-c": "C" })[k];
  const send = (peerKey, asks, ts) => ({ kind: "tool", name: "SendMessage", summary: "uds:/tmp/cc-socks/1.sock", to: "uds:/tmp/cc-socks/1.sock", peerKey, asks, ts });
  const one = fold([send("lane-b", false, 1000), { kind: "assistant", text: "Sent." }], { nameOf });
  assert.equal(one[0].lines[0].label, "Sent B a message");
  assert.equal(one[0].summary, "Sent B a message");
  assert.ok(!one.some((b) => b.type === "waited"), "a one-way send never waited");
  const two = fold([send("lane-b", true, 1000), send("lane-c", false, 2000)], { nameOf });
  assert.equal(two[0].lines[0].label, "Sent B and C 2 messages");
  // An unresolved address stays nameless, never the raw socket path.
  assert.equal(fold([send(undefined, false, 1000)])[0].lines[0].label, "Sent another agent a message");
  const waited = fold([
    send("lane-b", true, 60000), { kind: "assistant", text: "Asked B." },
    { kind: "note", peer: true, text: "Message from B", from: "B: Platform", peerKey: "lane-b", ts: 60000 + 6 * 60000, id: "n1" },
  ], { nameOf });
  assert.deepEqual(waited.map((b) => b.type), ["steps", "text", "waited", "note"]);
  assert.equal(waited[2].label, "Waited on B");
  assert.equal(waited[2].ms, 6 * 60000);
  // A later one-way send ends the wait unanswered: no past-tense line.
  const dropped = fold([send("lane-b", true, 1000), send("lane-b", false, 2000), { kind: "note", peer: true, text: "Message from B", peerKey: "lane-b", ts: 3000 }], { nameOf });
  assert.ok(!dropped.some((b) => b.type === "waited"));
});

test("the Sent note draws as a quiet 'Email sent' line, tagged or from before the tag, never his bubble", () => {
  const late = "Sam sent the email you drafted ✓. Control Room noticed it at 9:05 AM; it may have gone any time after 8:37 AM.";
  const blocks = fold([{ kind: "user", text: late, id: "u1", ts: 1 }, { kind: "user", text: "Sam sent the email you drafted ✓ (Re: roof).", button: { name: "Email sent", his: false }, id: "u2", ts: 2 },
    { kind: "user", text: "I sent the email you drafted yesterday", id: "u3", ts: 3 }]);
  assert.deepEqual(blocks.map((b) => [b.type, b.label]), [["sent", "Email sent"], ["sent", "Email sent"], ["user", undefined]]);
  assert.equal(blocks[0].text, late);
});

test("his Run note draws as a quiet 'Sam ran' line that keeps the note to open, never his bubble", () => {
  const ok = "Sam ran `cd \"/x\" && node a.ts` from Control Room: OK (exit 0) in 1 s.";
  const bad = "Sam ran `npm test` (+2 lines) from Control Room: failed (exit 1) in 4 s. Last 20 lines (secrets masked):\n\n```\nboom\n```";
  const many = "Sam ran your 3 commands from Control Room: all OK in 9 s.";
  const lost = "Sam ran `sleep 9` from Control Room: the window closed before it finished (no exit code).";
  const blocks = fold([ok, bad, many, lost, "Sam ran out of time, sorry"].map((text, i) => ({ kind: "user", text, id: "u" + i, ts: 1000 + i })));
  assert.deepEqual(blocks.map((b) => b.type), ["ran", "ran", "ran", "ran", "user"]);
  assert.deepEqual(blocks.slice(0, 4).map((b) => b.label),
    ["Sam ran a command ✓", "Sam ran a command · failed", "Sam ran 3 commands ✓", "Sam ran a command · didn't finish"]);
  assert.deepEqual(blocks.slice(0, 4).map((b) => b.ok), [true, false, true, false]);
  assert.equal(blocks[1].text, bad);
  // Sent from this app and now in the transcript: it counts as arrived, so no second bubble.
  assert.ok(!fold([{ kind: "user", text: ok, ts: 5000 }], { pending: [{ text: ok, at: 5000 }] }).some((b) => b.type === "user"));
});

test("a send older than every loaded row is not redrawn at the bottom after a refresh", () => {
  const items = [{ kind: "assistant", text: "Newer reply", ts: 20000 }];
  assert.ok(!fold(items, { pending: [{ text: "old ask", at: 1000 }] }).some((b) => b.type === "user"));
  // History reaching back before the send: an unmatched send still shows as sent.
  const early = [{ kind: "assistant", text: "Before", ts: 500 }, ...items];
  assert.ok(fold(early, { pending: [{ text: "old ask", at: 1000 }] }).some((b) => b.type === "user" && b.text === "old ask"));
  // A held one always shows, however old the loaded rows are.
  assert.ok(fold(items, { pending: [{ text: "held", at: Infinity, held: "Waiting · sends when B finishes" }] }).some((b) => b.text === "held"));
});

test("notes break a run; thinking text is kept only when there is some", () => {
  const blocks = fold([think(3000, "summary"), tool("Grep", "foo"), { kind: "note", text: "Message from E", peer: true }, think(0)]);
  assert.deepEqual(blocks.map((b) => b.type), ["steps", "note", "steps"]);
  assert.deepEqual(blocks[0].thoughts, ["summary"]);
  assert.deepEqual(blocks[2].thoughts, []);
  assert.equal(blocks[2].thoughtLabel, "Thought briefly");
  assert.equal(blocks[1].peer, true);
});

test("working adds the live Thinking line at the end", () => {
  assert.deepEqual(fold([], { working: true }), [{ type: "live", label: "Thinking…", since: 0 }]);
  assert.equal(fold([{ kind: "user", text: "hi" }], { working: false }).length, 1);
});

test("unrendered kinds and junk are ignored", () => {
  assert.deepEqual(fold([{ kind: "mode", mode: "auto" }, null, 3, { kind: "todo", text: "x" }, { kind: "model", model: "m" }]), []);
  assert.equal(thoughtLabel(75000), "Thought for 1m 15s");
});

test("a running Bash marks the live line bash (Run in background); other calls and a finished Bash do not", () => {
  const run = [{ kind: "user", text: "go", ts: 1000 }, { kind: "tool", name: "Bash", summary: "Run tests", toolId: "a", ts: 2000 }];
  assert.deepEqual(fold(run, { working: true }).at(-1), { type: "live", label: "Run tests", since: 2000, bash: true, cmd: "" });
  const withCmd = [run[0], { ...run[1], command: "git status" }];
  assert.equal(fold(withCmd, { working: true }).at(-1).cmd, "git status", "the command rides on the live block for the card");
  const done = [...run, { kind: "result", toolId: "a", ts: 3000 }];
  assert.equal(fold(done, { working: true }).at(-1).bash, undefined);
  const read = [{ kind: "user", text: "go", ts: 1000 }, { kind: "tool", name: "Read", summary: "x.png", toolId: "r", ts: 2000 }];
  assert.equal(fold(read, { working: true }).at(-1).bash, undefined);
  assert.equal(fold(run, { working: false }).some((b) => b.type === "live"), false);
});

test("a run folds to one summary line with failures; the live line names the running call; app sends show until delivered", () => {
  const items = [
    { kind: "user", text: "go", ts: 1000 },
    { kind: "thinking", ms: 8000, text: "", ts: 9000 },
    { kind: "tool", name: "Bash", summary: "Run tests", toolId: "a", ts: 9000 },
    { kind: "result", toolId: "a", error: true, ts: 12000 },
    { kind: "tool", name: "Bash", summary: "Run again", toolId: "b", ts: 12000 },
    { kind: "result", toolId: "b", error: false, ts: 14000 },
    { kind: "tool", name: "Read", summary: "chat.png", toolId: "c", ts: 15000 },
  ];
  const pending = [{ text: "also this", at: 16000 }];
  const b = fold(items, { working: true, pending });
  assert.equal(b.find((x) => x.type === "steps").summary, "Thought for 8s, ran 2 commands, read 1 file (1 failed)");
  // A sent bubble sits above the live line (where its row lands); dim only when it waits.
  assert.deepEqual(b.slice(-2), [{ type: "user", text: "also this", images: 0, queued: false }, { type: "live", label: "Reading chat.png", since: 15000 }]);
  const waiting = fold(items, { working: true, pending: [{ text: "x", at: 16000, queued: true }, { text: "held", at: Infinity }] });
  assert.deepEqual(waiting.slice(-3).map((x) => [x.type, x.text, x.queued]), [["user", "x", true], ["live", undefined, undefined], ["user", "held", true]]);
  // A held one carries its caption through; a sent one (queued or not) has none.
  const cap = "Waiting · sends after 'Ready to compact.'";
  const heldToo = fold(items, { working: true, pending: [{ text: "x", at: 16000, queued: true }, { text: "/compact", at: Infinity, held: cap }] });
  assert.deepEqual(heldToo.filter((x) => x.type === "user").map((x) => [x.text, x.held]), [["go", undefined], ["x", undefined], ["/compact", cap]]);
  assert.ok(!("held" in heldToo.find((x) => x.text === "x")));
  // Once it is sent it is an ordinary pending bubble (no caption).
  assert.equal(fold(items, { working: true, pending: [{ text: "/compact", at: 16000 }] }).find((x) => x.text === "/compact").held, undefined);
  const done = fold([...items, { kind: "result", toolId: "c", ts: 17000 }, { kind: "user", text: "also this", ts: 18000, midTurn: true }], { working: true, pending });
  assert.deepEqual(done.filter((x) => x.type === "user").map((x) => [x.text, !!x.queued, x.midTurn]), [["go", false, false], ["also this", false, true]]);
  assert.deepEqual(done.find((x) => x.type === "live"), { type: "live", label: "Thinking…", since: 18000 });
});

test("a /compact with nothing after it shows a live Compacting line, even when not working", () => {
  const b = fold([{ kind: "user", text: "hi", ts: 1 }, { kind: "note", text: "/compact", ts: 5000 }], {});
  assert.deepEqual(b[b.length - 1], { type: "live", label: "Compacting…", since: 5000, compacting: true });
  const done = fold([{ kind: "note", text: "/compact", ts: 5000 }, { kind: "note", text: "Compacted", ts: 9000 }], {});
  assert.ok(!done.some((x) => x.type === "live"));
});

test("a message sent during a compact sits under the Compacting line, dimmed, until it is delivered", () => {
  const items = [{ kind: "assistant", text: "Ready to compact.", ts: 1000 }, { kind: "note", text: "/compact", ts: 5000 }];
  const b = fold(items, { pending: [{ text: "Go", at: 6000 }] });
  assert.deepEqual(b.slice(-3).map((x) => x.type), ["note", "live", "user"]);
  assert.equal(b[b.length - 2].label, "Compacting…");
  assert.deepEqual(b[b.length - 1], { type: "user", text: "Go", images: 0, queued: true, after: "Sends after compact" });
  // A held one (Control Room's own hold) stays last with its caption and its × id, never "Sends after compact".
  const h = fold(items, { pending: [{ text: "Go", at: 6000 }, { text: "later", at: Infinity, held: "Waiting · sends when A finishes", hid: "h1" }] });
  assert.deepEqual(h.slice(-2).map((x) => x.text), ["Go", "later"]);
  assert.equal(h[h.length - 1].hid, "h1");
  assert.equal(h[h.length - 1].after, undefined);
  // Delivered after "Compacted": an ordinary bubble, no caption, no pending copy.
  const done = fold([...items, { kind: "note", text: "Compacted", ts: 9000 }, { kind: "user", text: "Go", ts: 9500 }], { pending: [{ text: "Go", at: 6000 }] });
  assert.equal(done.filter((x) => x.text === "Go").length, 1);
  assert.ok(!done.some((x) => x.after || x.type === "live"));
  // Not compacting: a sent message still sits above the live line, as before.
  const w = fold([{ kind: "user", text: "hi", ts: 1 }], { working: true, pending: [{ text: "Go", at: 6000 }] });
  assert.deepEqual(w.slice(-2).map((x) => x.type), ["user", "live"]);
  assert.equal(w[w.length - 2].after, undefined);
});

test("only a held message carries a pull-back id; a sent (typed) one never does", () => {
  const b = fold([], { pending: [{ text: "typed", at: 1000, hid: "h9" }, { text: "held", at: Infinity, held: "Waiting · sends when A is free", hid: "h1" }] });
  assert.equal(b.find((x) => x.text === "typed").hid, undefined);
  assert.equal(b.find((x) => x.text === "held").hid, "h1");
});

test("running sub-agents: one quiet line each under the live line; a foreground one is the live line", () => {
  const items = [{ kind: "user", text: "go", images: 0, ts: 1 }, { kind: "tool", name: "Agent", summary: "Find it", toolId: "t9", ts: 5 }];
  const subs = [{ id: "a1", toolId: "t1", description: "Sweep docs", since: 2 }, { id: "t9", toolId: "t9", description: "Find it", since: 5 }];
  const blocks = fold(items, { working: true, subagents: subs });
  assert.deepEqual(blocks.slice(-2), [{ type: "live", label: "Agent running: Find it", since: 5 }, { type: "sublive", id: "sub:a1", label: "Agent: Sweep docs", since: 2 }]);
  // idle lane, background agents still running: lines without a live line
  assert.deepEqual(fold([{ kind: "assistant", text: "Started two." }], { subagents: subs.slice(0, 1) }).map((b) => b.type), ["text", "sublive"]);
  // finished ones fold into the run summary
  const done = fold([{ kind: "tool", name: "Agent", summary: "x", toolId: "t1" }, { kind: "result", toolId: "t1", async: true, agentId: "a1" }, { kind: "taskdone", taskId: "a1" }]);
  assert.equal(done[0].summary, "Ran 1 agent");
});

test("bottom of a chat: live line, then helpers, then waiting on a peer; working or not; nothing when neither", () => {
  const subs = [{ id: "a1", toolId: "t1", description: "Sweep docs", since: 2 }];
  const waiting = { who: "E", since: 100, amber: false, amberAt: 100 + 15 * 60000 };
  const items = [{ kind: "assistant", text: "Asked E.", ts: 50 }];
  assert.deepEqual(fold(items, { working: true, subagents: subs, waiting }).map((b) => b.type), ["text", "live", "sublive", "waiting"]);
  const idle = fold(items, { subagents: subs, waiting });
  assert.deepEqual(idle.map((b) => b.type), ["text", "sublive", "waiting"]);
  assert.deepEqual(idle[2], { type: "waiting", id: "waiting", label: "Waiting on E", since: 100, amber: false, amberAt: 100 + 15 * 60000 });
  assert.equal(fold(items, { waiting: { ...waiting, amber: true } })[1].amber, true);
  assert.deepEqual(fold(items, { working: true, waiting }).map((b) => b.type), ["text", "live", "waiting"]);
  assert.deepEqual(fold(items, { subagents: [], waiting: null }).map((b) => b.type), ["text"]);
});

test("a held slash command counts as arrived once the transcript shows it as a note", () => {
  const blocks = fold([{ kind: "note", text: "/compact", ts: 10000 }], { pending: [{ text: "/compact", at: 9000 }] });
  assert.equal(blocks.filter((b) => b.type === "user").length, 0);
});

test("a finished compact stays finished when Claude Code echoes /compact after the Compacted marker", () => {
  const b = fold([
    { kind: "note", text: "/compact", ts: 1000 },
    { kind: "note", text: "Compacted", ts: 74000 },
    { kind: "note", text: "/compact", ts: 1000 },
  ], {});
  assert.deepEqual(b.map((x) => [x.type, x.text]), [["note", "/compact"], ["note", "Compacted"]]);
});

test("a sent bubble matches its transcript row even when line breaks and spaces differ", () => {
  const b = fold([{ kind: "user", text: "Can these\n\nthe $650 deposit;\nOct fee?", ts: 2000 }], { pending: [{ text: "Can these\r\n\r\nthe $650 deposit; \nOct fee?\n", at: 1500 }] });
  assert.equal(b.filter((x) => x.type === "user").length, 1);
});

test("a sent slash command shows as its command line at once, never as his bubble first", () => {
  const blocks = fold([], { pending: [{ text: "/context", at: Date.now() }] });
  assert.deepEqual(blocks.map((b) => [b.type, b.text]), [["note", "/context"]]);
  const held = fold([], { pending: [{ text: "/compact", at: Infinity, held: "Waiting · sends after 'Ready to compact.'" }] });
  assert.equal(held[0].type, "user", "the held compact keeps its waiting caption");
});

test("a peer message's line carries its text to open in place; idle notices and plain notes do not", () => {
  const blocks = fold([
    { kind: "note", peer: true, text: "Message from C", from: "C", head: "Done.", body: "Done.\nAll green.", id: "p1" },
    { kind: "note", peer: true, idle: true, text: "C went idle", from: "C" },
    { kind: "note", text: "/compact" },
    { kind: "note", peer: true, text: "Message from D", body: "   " },
  ]);
  assert.equal(blocks[0].body, "Done.\nAll green.");
  assert.ok(!("body" in blocks[1]) && !("body" in blocks[2]) && !("body" in blocks[3]), "nothing to open: a plain line");
});

test("a note that is no peer's message opens too when it has a text (a task's notice, a check-in, Stop hook feedback)", () => {
  const blocks = fold([
    { kind: "note", text: "Monitor event: \"x\"", body: "Monitor event: \"x\"\n\n```\none\n```", id: "m1" },
    { kind: "stophook", blocked: true, ts: 5 },
    { kind: "note", hook: true, text: "Stop hook feedback", body: "Not ready yet.", id: "h1", ts: 5 },
  ]);
  assert.deepEqual(blocks.map((b) => [b.type, b.text, b.peer, b.body]), [
    ["note", "Monitor event: \"x\"", false, "Monitor event: \"x\"\n\n```\none\n```"], ["note", "Stop hook feedback", false, "Not ready yet."]]);
});

test("peerText: drops Claude Code's lead-in, cuts a long message on a line break, Show all gives it whole", () => {
  assert.deepEqual(peerText("Another Claude session sent a message:\n\nflush 1200: full"), { text: "flush 1200: full", more: false });
  assert.deepEqual(peerText(undefined), { text: "", more: false });
  const long = Array.from({ length: 60 }, (_, i) => "line " + i + " " + "x".repeat(30)).join("\n");
  const cut = peerText(long);
  assert.ok(cut.more && cut.text.length <= PEER_CAP && long.startsWith(cut.text), "cut, a prefix of the message");
  assert.ok(long[cut.text.length] === "\n", "on a line break");
  assert.deepEqual(peerText(long, true), { text: long, more: false });
  const oneRun = "y".repeat(PEER_CAP * 2);
  assert.equal(peerText(oneRun).text.length, PEER_CAP, "no line break near: cut at the cap");
});

test("an echo whose row landed up to a minute earlier counts as arrived, never drawn again at the bottom", () => {
  const t = "Didn’t we decide that clearing with a handoff note is better";
  const items = [{ kind: "user", text: t, ts: 100000 }, { kind: "user", text: "Yeah, newer", ts: 150000 }];
  const out = fold(items, { pending: [{ text: t, at: 120000 }] }).filter((b) => b.type === "user");
  assert.equal(out.length, 2); assert.equal(out[out.length - 1].text, "Yeah, newer");
});

test("a /clear's divider comes after the /clear row and reads Cleared, with the tokens it cleared", () => {
  const { fold } = require("../src/lib/fold");
  const items = [
    { kind: "assistant", text: "Ready to clear.", ts: 1000, id: "a1" },
    { kind: "note", text: "New session", divider: true, tokens: 148000, ts: 2000, id: "divider:2000" },
    { kind: "note", text: "/clear", ts: 2001, id: "n1" },
  ];
  const b = fold(items).filter((x) => x.type === "note");
  assert.deepEqual(b.map((x) => x.text), ["/clear", "Cleared"]);
  assert.equal(b[1].divider, true);
  assert.equal(b[1].tokens, 148000);
  // A restart with no /clear keeps its own label and place.
  const r = fold([items[0], items[1], { kind: "assistant", text: "Hi", ts: 3000, id: "a2" }]).filter((x) => x.type === "note");
  assert.deepEqual(r.map((x) => x.text), ["New session"]);
});

test("a self-clear's wake line with no divider above it becomes the Cleared divider", () => {
  const { fold, WAKE } = require("../src/lib/fold");
  const lone = fold([{ kind: "assistant", text: "Ready to clear.", ts: 1, id: "a" }, { kind: "user", text: WAKE, ts: 2, id: "w" }]).filter((x) => x.type === "note");
  assert.deepEqual(lone.map((x) => [x.text, !!x.divider]), [["Cleared", true]]);
  const withDiv = fold([{ kind: "note", text: "New session", divider: true, ts: 1, id: "d" }, { kind: "note", text: "/clear", ts: 2, id: "c" }, { kind: "user", text: WAKE, ts: 3, id: "w" }]).filter((x) => x.type === "note");
  // Under the divider the wake folds to one line that opens to its words (his 12-18).
  assert.deepEqual(withDiv.map((x) => [x.text, !!x.divider]), [["/clear", false], ["Cleared", true], ["Wake-up from Control Room", false]]);
  assert.equal(withDiv[2].body, WAKE);
  // A task notice woke the fresh session before the wake line: its reply between them must not draw a second divider.
  const earlyWake = fold([{ kind: "note", text: "New session", divider: true, ts: 1, id: "d" }, { kind: "note", text: "/clear", ts: 2, id: "c" },
    { kind: "assistant", text: "Nothing in flight.", ts: 3, id: "a1" }, { kind: "assistant", text: "Waiting.", ts: 4, id: "a2" },
    { kind: "user", text: WAKE, ts: 5, id: "w" }]).filter((x) => x.divider);
  assert.equal(earlyWake.length, 1);
  // His own message in between means the wake line belongs to a later clear: it still becomes a divider.
  const later = fold([{ kind: "note", text: "New session", divider: true, ts: 1, id: "d" }, { kind: "user", text: "hi", ts: 2, id: "u" },
    { kind: "user", text: WAKE, ts: 3, id: "w" }]).filter((x) => x.divider);
  assert.equal(later.length, 2);
});

test("a sent bubble whose draft held invisible marks clears once the transcript has the text without them", () => {
  const draft = "call ‪(212) 555-0142‬ now", landed = "call (212) 555-0142 now";
  const blocks = fold([{ kind: "user", text: landed, ts: 5000 }], { pending: [{ text: draft, at: 5000 }] });
  assert.equal(blocks.filter((b) => b.type === "user").length, 1, "one bubble, not a hung second copy");
});
test("a Run note under the default name or any configured name draws the same quiet line", () => {
  const blocks = fold(["The user ran your 2 commands from Control Room: all OK in 4 s.", "Sam ran `ls` from Control Room: OK (exit 0) in 1 s."]
    .map((text, i) => ({ kind: "user", text, id: "n" + i, ts: 2000 + i })));
  assert.deepEqual(blocks.map((b) => b.type), ["ran", "ran"]);
  assert.deepEqual(blocks.map((b) => b.label), ["The user ran 2 commands ✓", "Sam ran a command ✓"]);
});

test("his sent message with attachments: the echo holds paths, the row ids, and it still counts as arrived", () => {
  const up = "/Users/x/.control-room/uploads/2026-12-01", id = "0123456789abcdef0123456789abcdef";
  const sent = `two shots\n\n${up}/a.png\n${up}/b.png`, row = `two shots\n\n[cr-file:${id}]\n[cr-file:${id.replace("0", "f")}]`;
  assert.equal(fold([{ kind: "user", text: row, ts: 5000 }], { pending: [{ text: sent, at: 5000 }] }).filter((b) => b.type === "user").length, 1);
  const one = `two shots\n\n[cr-file:${id}]`;
  assert.equal(fold([{ kind: "user", text: one, ts: 5000 }], { pending: [{ text: sent, at: 5000 }] }).filter((b) => b.type === "user").length, 2, "another message: one file, not two");
});

test("an agent's wake-up typed into the pane is a quiet line that opens, not his bubble (his 12-05)", () => {
  const { fold } = require("../src/lib/fold");
  const text = "continue D — the Mac rebooted. Read your notes (tmp/handoff/d.md) and do your NEXT STEP.";
  // The label names who typed it, from the line's own words (ruled 2026-12-11).
  for (const [t, who] of [[text, "an agent"], ["continue — the Mac rebooted and agent-watchdog brought you back.", "the watchdog"], ["continue Integrator — restarted by agent-watchdog (x).", "the watchdog"],
    ["continue — the Mac rebooted and Control Room's restarter brought you back. Read your notes.", "Control Room"], ["continue — your last turn was cut off by the usage limit, which has now reset (Control Room's restarter).", "Control Room"]]) {
    const b = fold([{ kind: "user", text: t, ts: 1, id: "w" }]);
    assert.deepEqual(b.map((x) => [x.type, x.text, x.body]), [["note", `Wake-up from ${who}`, t]]);
  }
  // His own words stay his.
  for (const t of ["continue", "continue with the bank lines", "Continue — go on"]) assert.equal(fold([{ kind: "user", text: t, ts: 1, id: "u" }])[0].type, "user");
});

test("a script's message is a quiet labelled line that opens, not his bubble (his 12-07)", () => {
  const { fold } = require("../src/lib/fold");
  const cases = [["Clear refused: handoff note line 1 does not start CURRENT TASK:. Fix it and run the clear again.", "Clear refused"],
    ["Restarted after the account switch. Resume from your notes; restart any background task your notes say is still needed.", "Restarted"],
    ["[Clear refused] handoff note line 1 does not start CURRENT TASK:.", "Clear refused"],
    ["[Robot check] nightly-bills failed at 3:40 AM.", "Robot check"], ["Compacted. Resume from your notes.", "Compacted"]];
  for (const [t, label] of cases) {
    const b = fold([{ kind: "user", text: t, ts: 1, id: "a" }]);
    assert.deepEqual(b.map((x) => [x.type, x.text, x.body]), [["note", label, t]]);
  }
  // His own words stay his: a bracket that is not a leading tag, a lower-case tag, a bare tag, a link.
  for (const t of ["[x] done", "[Clear refused]", "see [Clear refused] above", "[link](https://x.y) look", "Clear refused? why", "clear refused: why"])
    assert.equal(fold([{ kind: "user", text: t, ts: 1, id: "u" }])[0].type, "user", t);
});

// ---------- what an agent does on its own ----------
const OWN_U = "https://claude.ai/artifact/abc123XYZ";
const ownItems = () => [
  { kind: "user", text: "go", id: "u1", ts: 1 },
  { kind: "tool", name: "PushNotification", summary: "done", toolId: "t1" }, { kind: "notice", text: "Build is done", id: "n1", ts: 2 }, { kind: "result", toolId: "t1" },
  { kind: "tool", name: "ExitPlanMode", summary: "", toolId: "t2" }, { kind: "plan", text: "# Plan\n1. x", toolId: "t2", id: "p1" }, { kind: "result", toolId: "t2", error: true },
  { kind: "tool", name: "ReportFindings", summary: "2 findings", toolId: "t3" }, { kind: "findings", level: "high", list: [{ file: "a.js", line: 3, text: "bad" }], more: 0, id: "f1" }, { kind: "result", toolId: "t3" },
  { kind: "tool", name: "Artifact", summary: "publish: Mock", toolId: "t4" }, { kind: "result", toolId: "t4", page: { url: OWN_U, title: "Mock" } },
  { kind: "tool", name: "Read", summary: "x.js", toolId: "t5" }, { kind: "result", toolId: "t5" },
];

test("a notification and review findings are cards between the steps; a plan is a quiet line that opens to it", () => {
  const b = fold(ownItems(), { working: true });
  assert.deepEqual(b.map((x) => x.type), ["user", "steps", "notice", "steps", "note", "steps", "findings", "steps", "live"]);
  assert.equal(b[1].summary, "Sent you a notification");
  assert.deepEqual(b[2], { type: "notice", text: "Build is done", id: "n1", ts: 2 });
  assert.deepEqual(b[4], { type: "note", peer: false, text: "Plan sent back", body: "# Plan\n1. x", id: "p1", ts: 0 });
  assert.equal(b[5].summary, "Reported review findings");
  assert.deepEqual(b[6], { type: "findings", level: "high", list: [{ file: "a.js", line: 3, text: "bad" }], more: 0, id: "f1", ts: 0 });
  assert.deepEqual(fold([{ kind: "findings", id: "f" }]), [{ type: "findings", level: "", list: [], more: 0, id: "f", ts: 0 }]);
  const s = fold([{ kind: "tool", name: "PushNotification" }, { kind: "tool", name: "PushNotification" }, { kind: "tool", name: "EnterPlanMode" }, { kind: "tool", name: "ReportFindings" }, { kind: "tool", name: "ReportFindings" }])[0];
  assert.deepEqual(s.lines.map((l) => l.label), ["Sent you 2 notifications", "Started planning", "Reported review findings 2 times"]);
});

test("a plan's line says what became of it, and a plan sent back is not a failure", () => {
  const plan = { kind: "plan", text: "p", toolId: "t", id: "p" };
  assert.equal(fold([plan])[0].text, "Plan proposed");
  assert.equal(fold([plan, { kind: "result", toolId: "t" }])[0].text, "Plan approved");
  assert.equal(fold([plan, { kind: "result", toolId: "t", error: true }])[0].text, "Plan sent back");
  assert.equal(fold([{ ...plan, toolId: null }, { kind: "result", toolId: "t", error: true }])[0].text, "Plan proposed");
  const b = fold([{ kind: "tool", name: "Read", summary: "a.js", toolId: "r1" }, { kind: "result", toolId: "r1" },
    { kind: "tool", name: "ExitPlanMode", summary: "", toolId: "t" }, plan, { kind: "result", toolId: "t", error: true }, { kind: "assistant", text: "ok", id: "a" }]);
  assert.deepEqual(b.map((x) => x.type), ["steps", "note", "text"]);
  assert.doesNotMatch(b[0].summary, /failed/);
  assert.equal(b[0].lines.flatMap((l) => l.details).some((d) => d.failed), false);
  // any other failed call still counts
  const bad = fold([{ kind: "tool", name: "Bash", summary: "x", toolId: "b1" }, { kind: "result", toolId: "b1", error: true }, { kind: "assistant", text: "ok", id: "a" }]);
  assert.equal(bad[0].lines[0].details[0].failed, true);
});

test("a published page never breaks the steps run: it rides on the turn's next reply, or stands alone when the turn ends", () => {
  const page = [{ url: OWN_U, title: "Mock" }];
  let b = fold(ownItems(), { working: true });
  assert.equal(b[7].lines.length, 2, "the publish and the read are one run");
  assert.ok(!b.some((x) => x.type === "pages" || x.pages), "nothing shows while the turn still works");
  b = fold(ownItems(), { working: false });
  assert.deepEqual(b[b.length - 1], { type: "pages", id: "pages:" + OWN_U, pages: page });
  b = fold([...ownItems(), { kind: "assistant", text: "Here it is.", id: "a1" }], {});
  assert.deepEqual(b[b.length - 1].pages, page);
  assert.ok(!b.some((x) => x.type === "pages"));
  // a later reply of the turn that writes the link itself: no card anywhere
  b = fold([...ownItems(), { kind: "assistant", text: "one", id: "a1" }, { kind: "assistant", text: `See [it](${OWN_U})`, id: "a2" }], { working: true });
  assert.ok(!b.some((x) => x.pages));
  b = fold([...ownItems(), { kind: "assistant", text: `See ${OWN_U}`, id: "a1" }], {});
  assert.ok(!b.some((x) => x.pages));
  // the user's next message ends the turn: the page stands alone, above it
  b = fold([...ownItems(), { kind: "user", text: "next", id: "u2" }], {});
  assert.deepEqual(b.slice(-2).map((x) => x.type), ["pages", "user"]);
  // published twice in a turn: one card; a second reply does not repeat the first one's
  const pub = (id) => [{ kind: "tool", name: "Artifact", summary: "publish: Mock", toolId: id }, { kind: "result", toolId: id, page: { url: OWN_U, title: "Mock" } }];
  b = fold([...pub("p1"), ...pub("p2"), { kind: "assistant", text: "a", id: "a1" }, ...pub("p3"), { kind: "assistant", text: "b", id: "a2" }], {});
  assert.deepEqual(b.filter((x) => x.type === "text").map((x) => x.pages), [page, undefined]);
  assert.ok(!b.some((x) => x.type === "pages"));
});

test("an agent's notification is found by search and is never the user's prompt", () => {
  const src = require("fs").readFileSync(require("path").join(__dirname, "../src/lib/search.js"), "utf8");
  assert.match(src, /SEARCHED = new Set\(\[[^\]]*"notice"/);
  const main = require("fs").readFileSync(require("path").join(__dirname, "../src/main/main.js"), "utf8");
  assert.match(main, /LIMIT_ENDERS = new Set\(\[[^\]]*"notice", "plan", "findings"\]\)/);
});

test("unarrived: a send the transcript already holds no longer counts as pending (Clear's second tap)", () => {
  const { unarrived } = require("../src/lib/fold");
  const note = "Write your handoff note,\nthen sign off.", other = { text: "still going", at: 9000 };
  const sent = { text: note, at: 5000, button: { name: "clear" } };
  assert.deepEqual(unarrived([], [sent, other]), [sent, other], "nothing landed yet: both pending");
  const items = [{ kind: "user", text: "Write your handoff note, then  sign off.", ts: 5200 }, { kind: "text", text: "Ready to clear.", ts: 6000 }];
  assert.deepEqual(unarrived(items, [sent, other]), [other], "the notes message landed (spacing aside): only the other waits");
  assert.deepEqual(unarrived(items, []), []);
  assert.deepEqual(unarrived(undefined, [sent]), [sent], "no transcript loaded: still pending");
  assert.deepEqual(unarrived([{ kind: "user", text: note, ts: 1000 }], [{ ...sent, at: 500000 }]).length, 1, "a copy of the same words older than the minute of slack is not its arrival");
});

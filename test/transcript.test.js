"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { parseLine: rawParseLine, parseLines, parseChunk } = require("../src/lib/transcript");
// Most tests compare content only; ts and id are checked in their own test.
const parseLine = (l) => rawParseLine(l).map(({ ts, id, ...rest }) => rest);

// Shapes copied from real Claude Code 2.1.x transcripts (values shortened).
const base = { parentUuid: "p", isSidechain: false, userType: "external", cwd: "/x", sessionId: "s1", version: "2.1.285", uuid: "u", timestamp: "2026-11-04T15:00:00.000Z" };
const L = (o) => JSON.stringify({ ...base, ...o });

test("user plain string becomes a right bubble", () => {
  assert.deepEqual(parseLine(L({ type: "user", message: { role: "user", content: "Build the November packet." } })),
    [{ kind: "user", text: "Build the November packet.", images: 0 }]);
});

test("user text + image blocks: text joined, images counted", () => {
  const out = parseLine(L({ type: "user", message: { role: "user", content: [
    { type: "image", source: { type: "base64", media_type: "image/png", data: "AAAA" } },
    { type: "text", text: "What is this?" }] } }));
  assert.deepEqual(out, [{ kind: "user", text: "What is this?", images: 1 }]);
});

test("tool_result user rows are not chat, only a result marker (failures and what is running)", () => {
  assert.deepEqual(parseLine(L({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "ok" }] }, toolUseResult: {} })), [{ kind: "result", toolId: "t1", error: false }]);
  assert.deepEqual(parseLine(L({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t2", is_error: true, content: "boom" }] } })), [{ kind: "result", toolId: "t2", error: true }]);
});

test("SendUserFile becomes a reply of its caption and [file:] lines, after its tool line", () => {
  const send = (input) => parseLine(L({ type: "assistant", message: { id: "m1", role: "assistant", content: [{ type: "tool_use", id: "t9", name: "SendUserFile", input }] } }));
  const out = send({ files: ["/Users/j/r/a.png", "/Users/j/r/b c.png"], caption: " Top: the mockup. ", status: "normal", display: "render" });
  assert.equal(out[0].kind, "tool");
  assert.deepEqual(out[1], { kind: "assistant", text: "Top: the mockup.\n\n[file:/Users/j/r/a.png]\n[file:/Users/j/r/b c.png]" });
  assert.deepEqual(send({ files: ["/Users/j/a.png"] })[1], { kind: "assistant", text: "[file:/Users/j/a.png]" });
  // a relative path is read from the folder the agent ran in, "." and ".." folded; one climbing past "/" is left out
  const from = (files, cwd) => parseLine(L({ type: "assistant", cwd, message: { id: "m1", role: "assistant", content: [{ type: "tool_use", id: "t9", name: "SendUserFile", input: { files } }] } }));
  assert.equal(from(["build/s643/a.png", "./b.png", "../up/c.png", "/abs//d.png"], "/Users/j/Music Library")[1].text,
    "[file:/Users/j/Music Library/build/s643/a.png]\n[file:/Users/j/Music Library/b.png]\n[file:/Users/j/up/c.png]\n[file:/abs/d.png]");
  assert.deepEqual(from(["../../../x.png", "~/y.png", "re]l.png"], "/Users/j").map((i) => i.kind), ["tool"]);
  assert.deepEqual(from(["rel.png"], "not/absolute").map((i) => i.kind), ["tool"]);
  // with no folder a relative path is left out, as an odd one always is; nothing left → only the tool line
  assert.deepEqual(from(["rel.png", "/x]y.png", "/a\nb.png", 7], undefined).map((i) => i.kind), ["tool"]);
  assert.deepEqual(send({ caption: "no files" }).map((i) => i.kind), ["tool"]);
  assert.equal(send({ files: Array.from({ length: 30 }, (_, i) => `/f${i}.png`) })[1].text.split("\n").length, 20);
});

test("assistant text is plain text, thinking a fold item, tool_use one line", () => {
  assert.deepEqual(parseLine(L({ type: "assistant", message: { id: "m1", role: "assistant", content: [{ type: "thinking", thinking: "", signature: "x" }] } })),
    [{ kind: "thinking", ms: 0, text: "" }]);
  assert.deepEqual(parseLine(L({ type: "assistant", message: { id: "m1", role: "assistant", content: [{ type: "text", text: "Done. 14 of 16 matched." }] } })),
    [{ kind: "assistant", text: "Done. 14 of 16 matched." }]);
  assert.deepEqual(parseLine(L({ type: "assistant", message: { id: "m1", role: "assistant", content: [{ type: "tool_use", id: "t1", name: "Read", input: { file_path: "/a/b/owner-distributions.md", limit: 10 } }] } })),
    [{ kind: "tool", name: "Read", summary: "owner-distributions.md", toolId: "t1" }]);
  const bash = parseLine(L({ type: "assistant", message: { content: [{ type: "tool_use", name: "Bash", input: { command: "git status\n--short", description: "Show working tree status" } }] } }));
  assert.deepEqual(bash, [{ kind: "tool", name: "Bash", summary: "Show working tree status", toolId: null, command: "git status --short" }]);
  const long = parseLine(L({ type: "assistant", message: { content: [{ type: "tool_use", name: "Bash", input: { command: "x".repeat(500) } }] } }));
  assert.ok(long[0].summary.length <= 100);
});

test("TodoWrite also yields the in-progress todo for the subtitle", () => {
  const out = parseLine(L({ type: "assistant", message: { content: [{ type: "tool_use", name: "TodoWrite", input: { todos: [
    { content: "Read spec", status: "completed", activeForm: "Reading spec" },
    { content: "Write tests", status: "in_progress", activeForm: "Writing tests" }] } }] } }));
  assert.deepEqual(out, [{ kind: "tool", name: "TodoWrite", summary: "update todos", toolId: null }, { kind: "todo", text: "Writing tests" }]);
});

test("sidechains, meta rows, attachments and injected tags are skipped", () => {
  assert.deepEqual(parseLine(L({ type: "assistant", isSidechain: true, message: { content: [{ type: "text", text: "sub" }] } })), []);
  assert.deepEqual(parseLine(L({ type: "user", isMeta: true, message: { content: "Caveat: ..." } })), []);
  assert.deepEqual(parseLine(L({ type: "attachment", attachment: { type: "hook_success" } })), []);
  assert.deepEqual(parseLine(L({ type: "user", message: { content: "<local-command-stdout>ok</local-command-stdout>" } })), []);
  // a notification with no summary shows nothing; it only ends that task (sub-agents)
  assert.deepEqual(parseLine(L({ type: "user", message: { content: "<task-notification><task-id>x</task-id></task-notification>" } })), [{ kind: "taskdone", taskId: "x", toolUseId: null }]);
  // The summary is XML-escaped on the wire: decoded once, so the renderer's own escape doesn't show "&amp;&amp;".
  assert.deepEqual(parseLine(L({ type: "user", message: { content: "<task-notification><summary>Background command \"cd a &amp;&amp; b &lt;c&gt; &amp;lt;\" completed</summary></task-notification>" } })), [{ kind: "note", text: "Background command \"cd a && b <c> &lt;\" completed" }]);
});

test("a peer message (meta row with origin.kind peer) becomes a note", () => {
  const out = parseLine(L({ type: "user", isMeta: true, origin: { kind: "peer", name: "Integrator", body: "Pushed." }, message: { content: "<cross-session-message>…" } }));
  assert.deepEqual(out, [{ kind: "note", peer: true, text: "Message from Integrator", from: "Integrator", head: "Pushed.", body: "Pushed." }]);
  // No origin.body: the first line inside the wrapper.
  const wrapped = parseLine(L({ type: "user", isMeta: true, origin: { kind: "peer", name: "Integrator" },
    message: { content: "Another Claude session sent a message:\n<cross-session-message from=\"uds:/tmp/cc-socks/1.sock\" from-name=\"Integrator\">\n\nflush 1200: full\nHold your files.\n</cross-session-message>\n\nThis came from another Claude session" } }));
  assert.equal(wrapped[0].head, "flush 1200: full");
  assert.equal(wrapped[0].body, "flush 1200: full\nHold your files.", "the whole message, to open in the chat");
});

test("a sub agent's hand-back reads 'Message from sub agent'; a lane peer keeps its name", () => {
  const frame = "[Subagent hand-back] The text below is the final report of a subagent this session delegated to.\n  Done: fixed.";
  // the measured shape: a queued_command attachment, origin.from a bare agent id, handback true, no name
  const queued = parseLine(L({ type: "attachment", attachment: { type: "queued_command", commandMode: "prompt",
    prompt: `<agent-message from="ac5e12bedb17a7963">\n${frame}`, origin: { kind: "peer", from: "ac5e12bedb17a7963", senderTaskId: "ac5e12bedb17a7963", body: frame, handback: true } } }));
  assert.equal(queued[0].text, "Message from sub agent");
  assert.equal(queued[0].from, "");
  assert.ok(queued[0].body.startsWith("[Subagent hand-back]"));
  // a meta user row with only the wrapper: the tag in the text alone is enough
  const meta = parseLine(L({ type: "user", isMeta: true, origin: { kind: "peer" }, message: { content: `<agent-message from="ac5755b97417a742d">\n${frame}` } }));
  assert.equal(meta[0].text, "Message from sub agent");
  assert.equal(meta[0].head, "[Subagent hand-back] The text below is the final report of a subagent this session delegated to.");
  // a bare agent id as sender, no tag, no name
  assert.equal(parseLine(L({ type: "user", isMeta: true, origin: { kind: "peer", from: "ac5755b97417a742d", body: "Done." }, message: { content: "x" } }))[0].text, "Message from sub agent");
  // lane peers: unchanged
  const lane = parseLine(L({ type: "user", isMeta: true, origin: { kind: "peer", name: "C: Mail", from: "uds:/tmp/cc-socks/3.sock", body: "Shipped." }, message: { content: "x" } }));
  assert.deepEqual([lane[0].text, lane[0].from], ["Message from C: Mail", "C: Mail"]);
  assert.equal(parseLine(L({ type: "user", isMeta: true, origin: { kind: "peer", from: "uds:/tmp/cc-socks/3.sock", body: "Hi." }, message: { content: "x" } }))[0].text, "Message from another agent");
});

test("slash command and interrupt rows become notes", () => {
  assert.deepEqual(parseLine(L({ type: "user", message: { content: "<command-name>/compact</command-name>\n<command-message>compact</command-message>" } })),
    [{ kind: "note", text: "/compact" }]);
  // Its args stay on the line, so the typed send's pending echo ("/clear Go") finds it and leaves the bottom.
  assert.deepEqual(parseLine(L({ type: "user", message: { content: "<command-name>/clear</command-name>\n<command-message>clear</command-message>\n<command-args>Go</command-args>" } })),
    [{ kind: "note", text: "/clear Go" }]);
  assert.deepEqual(parseLine(L({ type: "user", message: { content: "<command-name>/clear</command-name>\n<command-args></command-args>" } })),
    [{ kind: "note", text: "/clear" }]);
  assert.deepEqual(parseLine(L({ type: "user", message: { content: [{ type: "text", text: "[Request interrupted by user]" }] } })),
    [{ kind: "note", text: "Interrupted" }]);
});

test("permission-mode rows are kept for the composer", () => {
  assert.deepEqual(parseLine(JSON.stringify({ type: "permission-mode", permissionMode: "auto", sessionId: "s1" })), [{ kind: "mode", mode: "auto" }]);
});

test("a prompt row's permissionMode feeds the composer too (a cleared session has no permission-mode row)", () => {
  const items = parseLine(L({ type: "user", permissionMode: "plan", message: { content: "Go." } }));
  assert.deepEqual(items[0], { kind: "mode", mode: "plan" });
  assert.equal(items[1].kind, "user");
  assert.equal(parseLine(L({ type: "user", permissionMode: "auto", isSidechain: true, message: { content: "Go." } })).length, 0);
  assert.equal(parseLine(L({ type: "user", message: { content: "Go." } })).some((i) => i.kind === "mode"), false);
});

test("unknown types, malformed JSON and odd values never throw", () => {
  for (const bad of ["", "   ", "{", "not json", "null", "42", "[]", '"str"',
    L({ type: "custom-title", customTitle: "x" }), L({ type: "queue-operation", operation: "enqueue" }),
    L({ type: "frame-link" }), L({ type: "brand-new-type", message: { content: [{ type: "text", text: "x" }] } }),
    L({ type: "assistant", message: null }), L({ type: "assistant", message: { content: 7 } }),
    L({ type: "assistant", message: { content: [null, 3, { type: "tool_use" }, { type: "server_tool_use", name: "web_search" }] } }),
    L({ type: "user", message: { content: [{ type: "text", text: 5 }] } })]) {
    assert.doesNotThrow(() => parseLine(bad));
    assert.ok(Array.isArray(parseLine(bad)));
  }
  assert.deepEqual(parseLine(undefined), []);
});

test("parseChunk handles a window that starts mid-line", () => {
  const chunk = 'ial":"x"}\n' + L({ type: "user", message: { content: "hi" } }) + "\n" + L({ type: "assistant", message: { content: [{ type: "text", text: "hello" }] } }) + "\n{trunc";
  assert.deepEqual(parseChunk(chunk).map((i) => i.kind), ["user", "assistant"]);
});

test("idle notices become a peer note, never a bubble", () => {
  const out = parseLine(L({ type: "user", isMeta: true, message: { content: '[Cross-session idle notice] "E: Accounting", which you asked to notify you' } }));
  // idle and from (who went idle): the notice ends a wait on that peer (SPEC "When statuses appear and clear").
  assert.deepEqual(out, [{ kind: "note", peer: true, idle: true, text: "E: Accounting went idle", from: "E: Accounting" }]);
});

test("items carry the row time and a stable id; the model is reported apart", () => {
  const out = rawParseLine(L({ uuid: "row1", type: "assistant", message: { model: "claude-opus-5-5", content: [{ type: "text", text: "a" }, { type: "tool_use", name: "Read", input: { file_path: "/x/y.md" } }] } }));
  assert.deepEqual(out.map((i) => i.id), ["row1:0", "row1:1", undefined]);
  assert.equal(out[0].ts, Date.parse(base.timestamp));
  assert.deepEqual(out[2], { kind: "model", model: "claude-opus-5-5" });
  assert.deepEqual(rawParseLine(L({ type: "assistant", message: { model: "<synthetic>", content: [] } })), []);
});

test("thinking duration comes from the gap to the previous row, across calls", () => {
  const at = (s) => new Date(Date.parse("2026-11-04T15:00:00Z") + s * 1000).toISOString();
  const ctx = {};
  parseLines([L({ timestamp: at(0), type: "user", message: { content: "go" } })], ctx);
  const out = parseLines([
    L({ timestamp: at(14), type: "assistant", message: { content: [{ type: "thinking", thinking: "", signature: "s" }] } }),
    L({ timestamp: at(15), type: "assistant", isSidechain: true, message: { content: [{ type: "text", text: "sub" }] } }),
    L({ timestamp: at(16), type: "assistant", message: { content: [{ type: "thinking", thinking: "short summary", signature: "s" }] } }),
  ], ctx);
  assert.deepEqual(out.map((i) => [i.kind, i.ms, i.text]), [["thinking", 14000, ""], ["thinking", 2000, "short summary"]]);
});

test("a message sent mid-turn (queued_command) shows as his bubble; injected ones do not", () => {
  const row = (attachment) => JSON.stringify({ type: "attachment", uuid: "u1", timestamp: "2026-11-04T20:33:34.902Z", attachment });
  const items = parseLines([
    row({ type: "queued_command", prompt: "Also that second message", commandMode: "prompt", origin: { kind: "human" }, humanTurn: true }),
    row({ type: "queued_command", prompt: "<task-notification>x", commandMode: "task-notification", origin: { kind: "task-notification" } }),
    row({ type: "queued_command", prompt: "<cross-session-message from=x>", commandMode: "prompt", origin: { kind: "peer" } }),
  ]);
  assert.deepEqual(items.map((i) => [i.kind, i.text]), [["user", "Also that second message"], ["note", "Message from another agent"]]);
});

test("compaction, background-task notices and scheduled check-ins are quiet lines; the compact summary is hidden", () => {
  const rows = [
    { type: "user", isCompactSummary: true, message: { role: "user", content: "This session is being continued…" } },
    { type: "system", subtype: "compact_boundary", content: "Conversation compacted" },
    { type: "user", origin: { kind: "task-notification" }, message: { role: "user", content: "<task-notification>\n<task-id>x</task-id>\n<status>completed</status>\n<summary>Agent \"Build step 3\" finished</summary>\n</task-notification>" } },
    { type: "attachment", attachment: { type: "queued_command", commandMode: "task-notification", prompt: "<task-notification><summary>Background command \"tests\" completed</summary></task-notification>" } },
    { type: "system", subtype: "scheduled_task_fire", content: "x", prompt: "secret prompt" },
  ].map((r, i) => JSON.stringify({ uuid: "u" + i, timestamp: "2026-11-04T20:00:00Z", ...r }));
  assert.deepEqual(parseLines(rows).filter((i) => i.kind !== "taskdone").map((i) => [i.kind, i.text]), [
    ["note", "Compacted"], ["note", "Agent \"Build step 3\" finished"], ["note", "Background command \"tests\" completed"], ["note", "Scheduled check-in"]]);
  assert.ok(!parseLines(rows).some((i) => i.peer), "none of them is a peer's message");
});

test("an assistant row's usage gives the context size for the ring, and its numbers for the daily recap", () => {
  const items = parseLines([JSON.stringify({ type: "assistant", uuid: "a", timestamp: "2026-11-04T20:00:00Z",
    message: { id: "msg_1", role: "assistant", model: "claude-opus-5-5", content: [{ type: "text", text: "hi" }],
      usage: { input_tokens: 10, cache_creation_input_tokens: 2000, cache_read_input_tokens: 150000, output_tokens: 300 } } })]);
  assert.deepEqual(items.filter((i) => i.kind === "ctx"), [{ kind: "ctx", tokens: 152310, msg: "msg_1", ts: Date.parse("2026-11-04T20:00:00Z"),
    usage: { input: 10, cacheWrite: 2000, cacheRead: 150000, output: 300 } }]);
});

test("an MCP tool reads as its server and action, with no id after it", () => {
  const { toolName, toolSummary } = require("../src/lib/transcript");
  assert.equal(toolName("mcp__claude_ai_Vercel__list_deployments"), "Vercel: list deployments");
  assert.equal(toolName("mcp__supabase__execute_sql"), "supabase: execute sql");
  assert.equal(toolName("Bash"), "Bash");
  assert.equal(toolSummary("mcp__claude_ai_Vercel__list_deployments", { projectId: "prj_r3x0m" }), "");
});

test("a script-sent mid-turn message (no name, no wrapper; C's lane_asks) is named from its opening and opens to its text", () => {
  const row = (prompt) => JSON.stringify({ type: "attachment", uuid: "u1", timestamp: "2026-11-13T17:05:33.815Z", attachment: {
    type: "queued_command", commandMode: "prompt", isMeta: true, prompt, origin: { kind: "peer", from: "unknown", verifiedPeerPid: 54523 } } });
  const thread = "Request for Lane H.\nThe thread session on mail thread 0e78 passes on something the user wrote.\nREQUEST: «show me the PDF»";
  const desk = "Request for Lane H.\nHis desk session (it reads his whole Inbox) passes on something.";
  const [a] = parseLines([row(thread)]), [b] = parseLines([row(desk)]), [c] = parseLines([row("Something else entirely.")]);
  assert.equal(a.text, "Message from Thread agent"); assert.equal(a.body, thread); assert.equal(a.head, "Request for Lane H.");
  assert.equal(b.text, "Message from Desk agent");
  assert.equal(c.text, "Message from another agent"); assert.equal(c.body, "Something else entirely.");
});

test("a script's relay with no wrapper (\"Another Claude session sent a message:\" and then the message) is named from it and opens to its text", () => {
  const row = (text) => JSON.stringify({ type: "user", uuid: "u2", timestamp: "2026-12-11T17:20:00.000Z", isMeta: true, origin: { kind: "peer", from: "unknown" },
    message: { role: "user", content: text } });
  const thread = "Request for Lane H.\nThe thread session on mail thread 0e78 passes on something the user wrote.\nREQUEST: «show me the PDF»";
  const [a] = parseLines([row("Another Claude session sent a message:\n" + thread)]);
  assert.equal(a.text, "Message from Thread agent"); assert.equal(a.body, thread); assert.equal(a.head, "Request for Lane H.");
  const [b] = parseLines([row("Another Claude session sent a message:\nSomething else entirely.")]);
  assert.equal(b.text, "Message from another agent"); assert.equal(b.body, "Something else entirely.");
  const [c] = parseLines([row("No lead-in at all.")]);
  assert.equal(c.body, "", "no wrapper and no lead-in: as before");
});

// The keeper's 2.1.332 field sample (12-08): a mid-turn send written only as an api-request-blob user row, wrapped.
test("a wrapped mid-turn message (api-request-blob) ends the dimmed send; with its queued_command twin it shows once", () => {
  const { fold } = require("../src/lib/fold");
  const HEAD = "The user sent a new message while you were working:\n";
  const TAIL = "\n\nThis is how Claude Code surfaces messages the user sends mid-turn — within the running turn, often alongside the next tool result, rather than as a separate conversation turn. Address the message above as you continue this turn.";
  const blob = (text, hash = "ffc99bfc1222a549d79726b1") => JSON.stringify({ type: "api-request-blob", sessionId: "s", hash, message: { role: "user", content: [
    { tool_use_id: "toolu_1", type: "tool_result", content: "❯ ran", is_error: false }, { type: "text", text: HEAD + text + TAIL }] } });
  const twin = (text) => JSON.stringify({ type: "attachment", uuid: "u9", timestamp: "2026-12-08T18:00:00.000Z",
    attachment: { type: "queued_command", commandMode: "prompt", prompt: text, origin: { kind: "human" } } });
  const msg = "Keeper still says waiting on me to answer it";
  const pending = [{ text: msg, at: Date.parse("2026-12-08T17:59:58.000Z") }];
  const his = (blocks) => blocks.filter((b) => b.type === "user").map((b) => [b.text, !!b.queued, !!b.midTurn]);

  const alone = parseLines([blob(msg)]);
  assert.deepEqual(alone.map((i) => [i.kind, i.text]), [["echo", msg]]);
  assert.deepEqual(his(fold(alone, { working: true, pending })), [[msg, false, true]]); // arrived: no dimmed copy

  const both = parseLines([twin(msg), blob(msg)]);
  assert.deepEqual(his(fold(both, { working: true, pending })), [[msg, false, true]]); // the twin's bubble, once

  // the same "yes" twice: the earlier, idle one is not the echo's twin
  const idle = JSON.stringify({ type: "user", uuid: "u1", timestamp: "2026-12-08T17:50:00.000Z", message: { role: "user", content: "yes" } });
  assert.deepEqual(his(fold(parseLines([idle, blob("yes")]), { working: true })).map((x) => x[0]), ["yes", "yes"]);

  // a peer's or a task's wrapped message is never his bubble
  assert.deepEqual(parseLines([blob('<cross-session-message from="uds:x">hi</cross-session-message>'), blob("<task-notification>x</task-notification>")]), []);
});

test("a background task's notice opens to its own text when it holds more than the line shows", () => {
  const row = (content) => JSON.stringify({ type: "user", uuid: "n1", timestamp: "2026-12-11T18:00:00Z", message: { role: "user", content } });
  const note = (content) => parseLines([row(content)]).find((i) => i.kind === "note");
  // A Monitor's event lines are kept as typed (a code block), decoded once.
  const mon = note("<task-notification>\n<task-id>b1</task-id>\n<summary>Monitor event: \"lane clears\"</summary>\n<event>%0 STALL 181s &amp; waiting\n%1 CLEARED</event>\n</task-notification>");
  assert.equal(mon.text, "Monitor event: \"lane clears\"");
  assert.equal(mon.body, "Monitor event: \"lane clears\"\n\n```\n%0 STALL 181s & waiting\n%1 CLEARED\n```");
  assert.ok(!mon.peer, "never a peer's message: it starts no turn and ends no wait");
  // Backticks in the event never close the block early.
  assert.ok(note("<task-notification><summary>Monitor event: \"x\"</summary><event>a ``` b</event></task-notification>").body.endsWith("````\na ``` b\n````"));
  // A summary longer than the line: the whole of it. A short one with nothing else stays a plain line.
  const long = "Background command \"" + "word ".repeat(40).trim() + "\" completed (exit code 0)";
  const bg = note(`<task-notification><task-id>b2</task-id><summary>${long}</summary></task-notification>`);
  assert.equal(bg.text.length, 100); assert.equal(bg.body, long);
  assert.ok(!("body" in note("<task-notification><summary>Background command \"tests\" completed</summary></task-notification>")));
  // An agent's result is shown; the line that only says its report came as a message is not.
  const ag = note("<task-notification><task-id>a1</task-id><summary>Agent \"Audit\" finished</summary><note>boilerplate</note><result>Audited 25.\n\n**Billed (10)**</result><usage><tool_uses>3</tool_uses></usage></task-notification>");
  assert.equal(ag.body, "Agent \"Audit\" finished\n\nAudited 25.\n\n**Billed (10)**");
  assert.ok(!("body" in note("<task-notification><task-id>a2</task-id><summary>Agent \"Audit\" finished</summary><result>This agent's report was delivered to you as a message from \"a2\" (its SubagentHandback call). Read it there; it is not repeated here.\n</result></task-notification>")));
  // The same notice arriving mid-turn (a queued command).
  const q = parseLines([JSON.stringify({ type: "attachment", uuid: "n2", attachment: { type: "queued_command", commandMode: "task-notification", prompt: "<task-notification><summary>Monitor event: \"x\"</summary><event>one</event></task-notification>" } })])[0];
  assert.equal(q.body, "Monitor event: \"x\"\n\n```\none\n```");
});

test("a scheduled check-in opens to the prompt its row carries; the line itself never shows it", () => {
  const row = (extra) => JSON.stringify({ type: "system", subtype: "scheduled_task_fire", uuid: "s1", timestamp: "2026-12-11T18:00:00Z", content: "Running scheduled task (Dec 11 12:00pm)", ...extra });
  const [a] = parseLines([row({ prompt: "  Reply watch: look for new mail.  " })]), [b] = parseLines([row({})]), [c] = parseLines([row({ prompt: 7 })]);
  assert.equal(a.text, "Scheduled check-in"); assert.equal(a.body, "Reply watch: look for new mail.");
  assert.ok(!("body" in b) && !("body" in c));
});

test("Stop hook feedback is a quiet line that opens to what the hook sent back, beside the Stop row", () => {
  const row = (hookErrors) => JSON.stringify({ type: "system", subtype: "stop_hook_summary", uuid: "h1", timestamp: "2026-12-11T18:00:00Z", hookCount: 2, hookErrors });
  const said = parseLines([row(["Not ready yet: re-read your notes.", "  ", 7, "Background task b1 is still running."])]);
  assert.deepEqual(said.map((i) => i.kind), ["stophook", "note"]);
  assert.equal(said[0].blocked, true);
  assert.deepEqual({ text: said[1].text, hook: said[1].hook, body: said[1].body, peer: said[1].peer }, { text: "Stop hook feedback", hook: true, body: "Not ready yet: re-read your notes.\n\nBackground task b1 is still running.", peer: undefined });
  assert.ok(said[1].id && said[1].ts, "stamped like any drawn line");
  assert.deepEqual(parseLines([row([])]).map((i) => i.kind), ["stophook"], "no feedback: no line");
  assert.deepEqual(parseLines([row(["  "])]).map((i) => [i.kind, i.blocked]), [["stophook", true]], "nothing to read: still a blocked Stop, no line");
});

test("the script-sent relays measured 2026-12-11 are each named from their opening", () => {
  const row = (text) => JSON.stringify({ type: "user", uuid: "r1", timestamp: "2026-12-11T18:00:00Z", isMeta: true, origin: { kind: "peer", from: "unknown" }, message: { role: "user", content: "Another Claude session sent a message:\n" + text } });
  const name = (text) => parseLines([row(text)])[0].text;
  assert.equal(name("Request for the Assistant.\nThe thread session on mail thread 0e78 passes on something the user wrote in that thread's sidebar."), "Message from Thread agent");
  assert.equal(name("Lane ask for Lane A.\nA thread session reading the user's mail on mail thread 0e78 asks a question about our records."), "Message from Thread agent");
  assert.equal(name("Lane ask for Lane E.\nHis desk session, reading the whole Inbox, asks a question about our records."), "Message from Desk agent");
  assert.equal(name("Request for Lane A.\nLane B handed this on to you: Cause is in A's route (line 615).\nThe thread session on mail thread 0e78 passes on something."), "Message from Thread agent");
  assert.equal(name("Your hold on test-login ended: nothing ran in it for 30 minutes (last step or page load at 8:32 PM Central), so the slot is free for others."), "Message from Browser hold");
  // Only the opening names it: the same words further down do not.
  assert.equal(name("Something else.\nRequest for Lane A.\nThe thread session on mail thread 0e78."), "Message from another agent");
  assert.equal(name("Request for Lane A.\nA note.\nAnother note.\nThe thread session on mail thread 0e78."), "Message from another agent");
});

test("a line typed for an agent on a linked Mac is a quiet peer line that opens to its words, never the user's bubble", () => {
  const { FAR_TAG } = require("../src/lib/transcript");
  assert.equal(FAR_TAG.source, require("../src/addons/link/lib-agentsend").TAG_RE.source, "one tag, read the same in both places");
  const row = (content) => L({ type: "user", message: { role: "user", content } });
  const out = parseLine(row("[From W on Laptop] Please rebase.\n\nThen tell me."));
  assert.deepEqual(out, [{ kind: "note", peer: true, text: "Message from W on Laptop", from: "W on Laptop", head: "Please rebase.", body: "Please rebase.\n\nThen tell me." }]);
  assert.deepEqual(parseLine(row([{ type: "text", text: "[From Church Website on Desk] Hi." }]))[0].text, "Message from Church Website on Desk");
  // only at the very start: the user's own words that quote a tag stay the user's
  for (const his of ["See [From W on Laptop] above", "[From W] hi", "[from W on Laptop] hi"]) assert.equal(parseLine(row(his))[0].kind, "user", his);
});

// ---------- what an agent does on its own (shapes measured in real transcripts 2026-12-14) ----------
const use = (name, input, extra = {}) => parseLine(L({ type: "assistant", ...extra, message: { id: "m1", role: "assistant", content: [{ type: "tool_use", id: "t9", name, input }] } }));

test("an agent's own notification is its own item after its tool line; an empty one is only the tool line", () => {
  assert.deepEqual(use("PushNotification", { message: "  Build is done.  ", status: "proactive" }),
    [{ kind: "tool", name: "PushNotification", summary: "Build is done.", toolId: "t9" }, { kind: "notice", text: "Build is done." }]);
  assert.deepEqual(use("PushNotification", { message: "   " }).map((i) => i.kind), ["tool"]);
  assert.deepEqual(use("PushNotification", { message: 7 }).map((i) => i.kind), ["tool"]);
  assert.equal(use("PushNotification", { message: "x".repeat(5000) })[1].text.length <= 2001, true);
});

test("a proposed plan is its own item carrying the call's id; its tool line never clips the plan", () => {
  const plan = "# Plan\n\n1. Read the file\n2. Change it";
  assert.deepEqual(use("ExitPlanMode", { plan, planFilePath: "/Users/j/.claude/plans/x.md", allowedPrompts: [] }),
    [{ kind: "tool", name: "ExitPlanMode", summary: "", toolId: "t9" }, { kind: "plan", text: plan, toolId: "t9" }]);
  assert.deepEqual(use("ExitPlanMode", { plan: "" }).map((i) => i.kind), ["tool"]);
  assert.deepEqual(use("EnterPlanMode", {}), [{ kind: "tool", name: "EnterPlanMode", summary: "", toolId: "t9" }]);
  // sent back: the result is an error carrying the user's words (fold names the line from it)
  assert.deepEqual(parseLine(L({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t9", is_error: true, content: "No, do step 2 first." }] } })), [{ kind: "result", toolId: "t9", error: true }]);
});

test("review findings are one item: each finding cleaned, unknown tags dropped, at most 32", () => {
  const out = use("ReportFindings", { level: "high", findings: [
    { file: "src/a.js", line: 12, summary: " Off by one. ", failure_scenario: "n = 0 → crash", category: "correctness", verdict: "CONFIRMED", severity: "important", short_summary: "Off by one", outcome: "fixed" },
    { file: "src/b.js", line: -3, summary: "Unused.", failure_scenario: "", severity: "loud", verdict: "MAYBE", outcome: "later" },
    { file: "src/c.js", summary: "", failure_scenario: "nothing said" }, "junk", null] });
  assert.equal(out[0].summary, "5 findings");
  assert.deepEqual(out[1], { kind: "findings", level: "high", more: 0, list: [
    { file: "src/a.js", line: 12, title: "Off by one", text: "Off by one.", why: "n = 0 → crash", severity: "important", outcome: "fixed", verdict: "CONFIRMED", category: "correctness" },
    { file: "src/b.js", line: 0, title: "", text: "Unused.", why: "", severity: "", outcome: "", verdict: "", category: "" }] });
  assert.deepEqual(use("ReportFindings", { findings: [] })[1], { kind: "findings", level: "", list: [], more: 0 });
  assert.equal(use("ReportFindings", { findings: [{ file: "a", summary: "x", failure_scenario: "y" }] })[0].summary, "1 finding");
  const many = use("ReportFindings", { findings: Array.from({ length: 40 }, (_, i) => ({ file: "a.js", line: i + 1, summary: "s" + i, failure_scenario: "f" })) })[1];
  assert.equal(many.list.length, 32);
  assert.equal(many.more, 8);
  assert.deepEqual(use("ReportFindings", { findings: "none" }).map((i) => i.kind), ["tool"]);
});

test("a published page: the result carries its address and title; a read, a failure or another site never does", () => {
  const res = (tur, err = false) => parseLine(L({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t4", content: "ok", ...(err ? { is_error: true } : {}) }] }, toolUseResult: tur }));
  const U = "https://claude.ai/artifact/9f3c1a7e-22b4-4c0d-9d11-0a1b2c3d4e5f";
  assert.deepEqual(res({ url: U, title: "Phone mock\nv2", version: "3", owned: true }), [{ kind: "result", toolId: "t4", error: false, page: { url: U, title: "Phone mock v2" } }]);
  assert.deepEqual(res({ url: U, version: "1" })[0].page, { url: U, title: "" });
  for (const tur of [{ read: { url: U }, version: "1" }, { url: U }, { url: "https://evil.example/artifact/abcdef", version: "1" }, { url: U + "/../x", version: "1" }, { url: U + "?a=1", version: "1" }, null, "text"])
    assert.equal("page" in res(tur)[0], false, JSON.stringify(tur));
  assert.equal("page" in res({ url: U, title: "t", version: "1" }, true)[0], false);
  const { toolSummary } = require("../src/lib/transcript");
  assert.equal(toolSummary("Artifact", { action: "publish", title: "Phone mock", html: "<p>x</p>" }), "publish: Phone mock");
  assert.equal(toolSummary("SendUserFile", { files: ["/a/b.png", "/c/d e.pdf"] }), "b.png, d e.pdf");
});

test("the shell's own open of one looked-at file draws that file's card; anything more than that is only a command", () => {
  const sh = (command, cwd = "/Users/j/proj") => use("Bash", { command }, { cwd }).filter((i) => i.kind === "assistant").map((i) => i.text);
  assert.deepEqual(sh("open tmp/report.pdf"), ["[file:/Users/j/proj/tmp/report.pdf]"]);
  assert.deepEqual(sh('open "/Users/j/a b/mock.html"'), ["[file:/Users/j/a b/mock.html]"]);
  assert.deepEqual(sh("  open '/Users/j/shot 1.PNG'  "), ["[file:/Users/j/shot 1.PNG]"]);
  for (const c of ["open -a Preview tmp/r.pdf", "open tmp/r.pdf && echo ok", "open tmp/r.pdf; ls", "open tmp/a.pdf tmp/b.pdf", "open src/lib/fold.js", "open .", "open https://x.example/a.pdf", "open file:///Users/j/r.pdf", "open 'https://x.example/a.pdf'",
    "open $HOME/r.pdf", "open \"$F\"", "open tmp/*.pdf", "open ~/r.pdf", "open `x`.pdf", "xdg-open tmp/r.pdf", "cd x\nopen tmp/r.pdf", "open tmp/r.pdf | cat", "open tmp/r.pdf > /dev/null"])
    assert.deepEqual(sh(c), [], c);
  assert.deepEqual(sh("open tmp/r.pdf", null), [], "a relative path with no folder");
  // one list of looked-at kinds, here and in main's named files
  assert.equal(require("../src/lib/transcript").SHOWN_EXT.source, require("../src/lib/chatfiles").SHOWN_EXT.source);
  assert.equal(require("../src/lib/transcript").SHOWN_EXT.flags, require("../src/lib/chatfiles").SHOWN_EXT.flags);
});

test("a bare /exit is never a chat line (a restart's; field report 2026-12-22)", () => {
  const u = (content) => parseLine(L({ type: "user", message: { role: "user", content } }));
  assert.deepEqual(u("/exit"), []);
  assert.deepEqual(u("<command-name>/exit</command-name>\n            <command-message>exit</command-message>\n            <command-args></command-args>"), []);
  assert.deepEqual(u("/clear"), [{ kind: "note", text: "/clear" }], "other commands stay");
});

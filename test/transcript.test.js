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
  // a relative or odd path is left out; nothing left → only the tool line
  assert.deepEqual(send({ files: ["rel.png", "/x]y.png", "/a\nb.png", 7] }).map((i) => i.kind), ["tool"]);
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

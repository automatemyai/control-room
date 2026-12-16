"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { initialRecord, applyEvent, markRead, look, activityText, statusLine, waitingChip, clock, replyLine, rowPreview, rowModel, headText, rowTime, stepAge } = require("../src/lib/state");

let t = Date.parse("2026-11-04T15:00:00Z");
const ev = (event, extra = {}) => ({ event, ts: new Date((t += 1000)).toISOString(), session_id: "s1", transcript_path: "/p/s1.jsonl", ...extra });
const run = (events, ctx) => events.reduce((r, e) => applyEvent(r, e, ctx), initialRecord());

test("the user's turn: working, then unread on Stop", () => {
  let r = applyEvent(initialRecord(), ev("UserPromptSubmit", { prompt_head: "Match October", from_peer: false }));
  assert.equal(r.status, "working");
  assert.equal(r.lastPrompt, "Match October");
  assert.equal(r.transcriptPath, "/p/s1.jsonl");
  r = applyEvent(r, ev("Stop"));
  assert.equal(r.status, "unread");
});

test("peer turn: hollow ring, and the user's prompt head is not replaced", () => {
  const r = run([ev("UserPromptSubmit", { prompt_head: "mine", from_peer: false }), ev("Stop"), ]);
  const read = markRead(r);
  const p = run([ev("UserPromptSubmit", { prompt_head: "<cross-session-message from=A>", from_peer: true }), ev("Stop")].map((e) => e), {});
  assert.equal(p.status, "peer");
  const both = [ev("UserPromptSubmit", { prompt_head: "<cross-session-message>", from_peer: true }), ev("Stop")].reduce((x, e) => applyEvent(x, e), read);
  assert.equal(both.status, "peer");
  assert.equal(both.lastPrompt, "mine");
});

test("a peer turn does not hide an unread answer to the user", () => {
  const r = run([ev("UserPromptSubmit", { from_peer: false }), ev("Stop"), ev("UserPromptSubmit", { from_peer: true }), ev("Stop")]);
  assert.equal(r.status, "unread");
});

test("needs you: permission_prompt, elicitation_dialog, AskUserQuestion", () => {
  const w = run([ev("UserPromptSubmit")]);
  assert.equal(applyEvent(w, ev("Notification", { notification_type: "permission_prompt" })).status, "needs");
  const q = applyEvent(w, ev("Notification", { notification_type: "elicitation_dialog" }));
  assert.equal(q.status, "needs"); assert.equal(q.needsKind, "question");
  const a = applyEvent(w, ev("PreToolUse", { tool_name: "AskUserQuestion" }));
  assert.equal(a.status, "needs"); assert.equal(activityText(a), "Has a question");
  assert.equal(applyEvent(w, ev("PreToolUse", { tool_name: "Bash" })), w);
});

test("idle_prompt and unknown notifications are ignored entirely", () => {
  const r = run([ev("UserPromptSubmit"), ev("Stop")]);
  assert.equal(applyEvent(r, ev("Notification", { notification_type: "idle_prompt" })), r);
  assert.equal(applyEvent(r, ev("Notification", { notification_type: "something_new" })), r);
  assert.equal(applyEvent(r, ev("SessionStart")), r);
  assert.equal(applyEvent(r, null), r);
});

test("focused chat goes read on finish; other chats stay unread until clicked", () => {
  const w = run([ev("UserPromptSubmit")]);
  assert.equal(applyEvent(w, ev("Stop"), { focused: true }).status, "read");
  // A peer turn he watches end keeps its words (Helped …) and shows no ring (SPEC "When statuses appear and clear").
  const peerFocused = applyEvent(run([ev("UserPromptSubmit", { from_peer: true })]), ev("Stop"), { focused: true });
  assert.equal(peerFocused.status, "peer");
  assert.equal(look(peerFocused, false), "read");
  const u = applyEvent(w, ev("Stop"), { focused: false });
  assert.equal(u.status, "unread");
  assert.equal(markRead(u).status, "read");
});

test("clicking does not clear working or needs-you", () => {
  const w = run([ev("UserPromptSubmit")]);
  assert.equal(markRead(w), w);
  const n = applyEvent(w, ev("Notification", { notification_type: "permission_prompt" }));
  assert.equal(markRead(n).status, "needs");
});

test("an event older than the current state is ignored (async hooks can reorder)", () => {
  const prompt = ev("UserPromptSubmit");
  const stop = ev("Stop");
  const r = [stop, prompt].reduce((x, e) => applyEvent(x, e), initialRecord());
  assert.equal(r.status, "unread");
});

test("muted agents show only working and needs-you", () => {
  const u = run([ev("UserPromptSubmit"), ev("Stop")]);
  assert.equal(look(u, true), "read");
  assert.equal(look(u, false), "unread");
  assert.equal(look(run([ev("UserPromptSubmit")]), true), "working");
  assert.equal(look(applyEvent(u, ev("Notification", { notification_type: "permission_prompt" })), true), "needs");
});

test("activity line", () => {
  const w = run([ev("UserPromptSubmit")]);
  assert.equal(activityText(w), "Working");
  assert.equal(activityText({ ...w, lastTool: "Read a.md" }), "Read a.md");
  assert.match(activityText(applyEvent(w, ev("Stop"))), /^Finished \d{1,2}:\d{2}$/);
  assert.match(activityText(markRead(applyEvent(w, ev("Stop")))), /^Idle since \d{1,2}:\d{2}$/);
  assert.equal(activityText(w, { running: false }), "Offline");
});

test("PostToolUse clears needs-you back to working; other PostToolUse events change nothing", () => {
  const w = run([ev("UserPromptSubmit")]);
  const n = applyEvent(w, ev("Notification", { notification_type: "permission_prompt" }));
  const after = applyEvent(n, ev("PostToolUse", { tool_name: "Bash" }));
  assert.equal(after.status, "working");
  assert.equal(after.needsKind, null);
  assert.equal(applyEvent(w, ev("PostToolUse", { tool_name: "Read" })), w);
  const done = run([ev("UserPromptSubmit"), ev("Stop")]);
  assert.equal(applyEvent(done, ev("PostToolUse", { tool_name: "Read" })), done);
  const q = applyEvent(w, ev("PreToolUse", { tool_name: "AskUserQuestion" }));
  assert.equal(applyEvent(q, ev("PostToolUse", { tool_name: "AskUserQuestion" })).status, "working");
});

test("a subagent's PostToolUse does not clear the main thread's needs-you, and vice versa", () => {
  const n = applyEvent(run([ev("UserPromptSubmit")]), ev("Notification", { notification_type: "permission_prompt" }));
  assert.equal(applyEvent(n, ev("PostToolUse", { tool_name: "Read", agent_id: "sub1" })).status, "needs");
  const sub = applyEvent(run([ev("UserPromptSubmit")]), ev("Notification", { notification_type: "permission_prompt", agent_id: "sub1" }));
  assert.equal(applyEvent(sub, ev("PostToolUse", { tool_name: "Read" })).status, "needs");
  assert.equal(applyEvent(sub, ev("PostToolUse", { tool_name: "Bash", agent_id: "sub1" })).status, "working");
});

test("a late PostToolUse (older than the needs-you) is ignored", () => {
  const w = run([ev("UserPromptSubmit")]);
  const old = ev("PostToolUse", { tool_name: "Read" });
  const n = applyEvent(w, ev("Notification", { notification_type: "permission_prompt" }));
  assert.equal(applyEvent(n, old).status, "needs");
});

test("idle notice prompts count as peer turns", () => {
  const r = run([ev("UserPromptSubmit", { prompt_head: '[Cross-session idle notice] "E: Accounting", which', from_peer: false }), ev("Stop")]);
  assert.equal(r.status, "peer");
  assert.equal(r.lastPrompt, null);
});

test("waiting on: SendMessage records the target; a peer prompt from it clears; amber past 15 minutes", () => {
  const ctx = { key: "A" };
  let r = run([ev("UserPromptSubmit")]);
  r = applyEvent(r, ev("PostToolUse", { tool_name: "SendMessage", send_wants_reply: true, target_key: "E" }), ctx);
  const askedAt = r.waitingOn.E;
  assert.ok(askedAt);
  r = applyEvent(r, ev("PostToolUse", { tool_name: "SendMessage", send_wants_reply: true, target_key: "E" }), ctx);
  assert.equal(r.waitingOn.E, askedAt, "a second ask keeps the first time");
  r = applyEvent(r, ev("PostToolUse", { tool_name: "SendMessage", send_wants_reply: true, target_key: "A" }), ctx);
  assert.equal(r.waitingOn.A, undefined, "never waiting on itself");
  r = applyEvent(r, ev("Stop"));
  assert.equal(waitingChip(r, askedAt + 12 * 60000).text, "Waiting on E · 12m");
  assert.equal(waitingChip(r, askedAt + 12 * 60000).amber, false);
  assert.equal(waitingChip(r, askedAt + 16 * 60000).amber, true);
  const chip = waitingChip(r, askedAt + 12 * 60000);
  assert.deepEqual([chip.who, chip.since, chip.amberAt], ["E", askedAt, askedAt + 15 * 60000]);
  const idle = applyEvent(r, ev("UserPromptSubmit", { prompt_head: '[Cross-session idle notice] "E: Accounting"', peer_key: "E" }));
  assert.ok(idle.waitingOn.E, "an idle notice is not an answer");
  const other = applyEvent(r, ev("UserPromptSubmit", { from_peer: true, peer_key: "F" }));
  assert.ok(other.waitingOn.E);
  const answered = applyEvent(r, ev("UserPromptSubmit", { from_peer: true, peer_key: "E" }));
  assert.deepEqual(answered.waitingOn, {});
  assert.equal(waitingChip(answered), null);
});

test("waiting on survives a late hook line but resets on a new session", () => {
  let r = run([ev("UserPromptSubmit"), ev("Stop")]);
  const late = { event: "PostToolUse", tool_name: "SendMessage", send_wants_reply: true, target_key: "E", ts: new Date(t - 5000).toISOString(), session_id: "s1" };
  r = applyEvent(r, late, { key: "A" });
  assert.ok(r.waitingOn.E);
  assert.equal(r.status, "unread");
  const fresh = applyEvent(r, ev("UserPromptSubmit", { session_id: "s2" }));
  assert.deepEqual(fresh.waitingOn, {});
});

test("AskUserQuestion keeps its input while open; the follow-up permission_prompt stays a question", () => {
  const input = { questions: [{ question: "Which?", options: [{ label: "A", description: "a" }] }] };
  const q = applyEvent(run([ev("UserPromptSubmit")]), ev("PreToolUse", { tool_name: "AskUserQuestion", tool_input: input }));
  assert.deepEqual(q.ask, input);
  const n = applyEvent(q, ev("Notification", { notification_type: "permission_prompt" }));
  assert.equal(n.needsKind, "question"); assert.deepEqual(n.ask, input);
  assert.equal(applyEvent(n, ev("PostToolUse", { tool_name: "AskUserQuestion" })).ask, null);
  assert.equal(applyEvent(n, ev("Stop")).ask, null);
  const p = applyEvent(run([ev("UserPromptSubmit")]), ev("Notification", { notification_type: "permission_prompt" }));
  assert.equal(p.needsKind, "permission");
});

test("subtitle skips injected wrappers; a typed prompt answers a wait on the Integrator", () => {
  let r = applyEvent(null, { event: "UserPromptSubmit", prompt_head: "Fix the board", ts: "2026-11-04T20:00:00Z" }, { key: "E" });
  r = applyEvent(r, { event: "UserPromptSubmit", prompt_head: "<task-notification>\n<task-id>x", ts: "2026-11-04T20:01:00Z" }, { key: "E" });
  assert.equal(r.lastPrompt, "Fix the board");
  r = applyEvent(r, { event: "UserPromptSubmit", prompt_head: "<pasted_content id=\"d38d\">secret", ts: "2026-11-04T20:02:00Z" }, { key: "E" });
  assert.equal(r.lastPrompt, "Pasted text");
  r = applyEvent(r, { event: "PostToolUse", tool_name: "SendMessage", send_wants_reply: true, target_key: "Integrator", ts: "2026-11-04T20:03:00Z" }, { key: "E" });
  r = applyEvent(r, { event: "PostToolUse", tool_name: "SendMessage", send_wants_reply: true, target_key: "A", ts: "2026-11-04T20:03:00Z" }, { key: "E" });
  const typed = { event: "UserPromptSubmit", prompt_head: "Compacted. Carry on.", ts: "2026-11-04T20:10:00Z" };
  assert.deepEqual(Object.keys(applyEvent(r, typed, { key: "E" }).waitingOn), ["Integrator", "A"], "no lead: a typed prompt ends no wait");
  r = applyEvent(r, typed, { key: "E", lead: "Integrator" });
  assert.deepEqual(Object.keys(r.waitingOn), ["A"]);
});

test("a plain FYI message starts no waiting chip; an ask older than 3 hours drops off", () => {
  let r = applyEvent(null, { event: "PostToolUse", tool_name: "SendMessage", target_key: "A", ts: "2026-11-04T20:00:00Z" }, { key: "E" });
  assert.equal(waitingChip(r, Date.parse("2026-11-04T20:05:00Z")), null);
  r = applyEvent(r, { event: "PostToolUse", tool_name: "SendMessage", send_wants_reply: true, target_key: "A", ts: "2026-11-04T20:00:00Z" }, { key: "E" });
  assert.ok(waitingChip(r, Date.parse("2026-11-04T20:05:00Z")));
  assert.equal(waitingChip(r, Date.parse("2026-11-04T23:30:00Z")), null);
});

test("status line: one wording, first true wins (ruled 2026-11-05 7:37 AM CST)", () => {
  const now = Date.parse("2026-11-05T13:00:00Z"), labelOf = (k) => ({ E: "E", Integrator: "Integrator" })[k] || k;
  const at = (min) => now - min * 60000;
  const line = (r, extra = {}) => statusLine(r, { running: true, now, labelOf, ...extra });
  const idle = { ...initialRecord(), status: "read", since: at(20) };
  assert.equal(line(idle, { running: false }).text, "Offline");
  assert.equal(line({ ...idle, status: "needs", needsKind: "permission" }).text, "Needs your OK");
  assert.equal(line({ ...idle, status: "needs", needsKind: "question" }).text, "Has a question");
  const work = line({ ...idle, status: "working", live: { label: "Read a.md", since: at(2) }, waitingOn: { E: at(20) } });
  assert.deepEqual([work.kind, work.text, work.step, work.since], ["working", "Working", "Read a.md", at(2)]);
  const comp = line({ ...idle, live: { label: "Compacting…", since: at(1), compacting: true }, waitingOn: { E: at(20) } });
  assert.equal(comp.text, "Compacting…");
  assert.equal(line({ ...idle, live: { label: "Compacting…", since: at(31), compacting: true } }).kind, "idle", "30 min max");
  // A wait on a lane is never the status line: helpers (or whatever else is true) reads; the wait is the row's pill.
  assert.equal(line({ ...idle, waitingOn: { E: at(16) }, subagents: [{ id: "a" }] }).text, "Waiting on helpers");
  assert.equal(line({ ...idle, waitingOn: { E: at(16) } }).kind, "idle");
  assert.equal(line({ ...idle, subagents: [{ id: "a" }, { id: "b" }] }, { stage: "Notes round" }).text, "Notes round"); // a flush outranks its own waits
  assert.equal(line({ ...idle, subagents: [{ id: "a" }, { id: "b" }] }).text, "Waiting on helpers");
  const back = { ...idle, flushBack: { n: 1, woke: true } };
  assert.equal(line(back, { stage: "Notes round" }).text, "Notes round");
  assert.equal(line(back).text, "Back from flush");
  assert.equal(line({ ...idle, status: "unread" }).text, "Finished " + clock(at(20)));
  assert.equal(line({ ...idle, status: "compacted", compactedAt: at(5) }).text, "Compacted " + clock(at(5)));
  assert.equal(line(idle).text, "Idle since " + clock(at(20)));
  assert.equal(line(initialRecord()).text, "Idle");
});

test("status line: a peer turn names the lane that started it", () => {
  let r = applyEvent(initialRecord(), ev("UserPromptSubmit", { from_peer: true, peer_key: "E" }));
  assert.equal(r.peerFrom, "E");
  r = applyEvent(r, ev("Stop"));
  assert.equal(statusLine(r, { labelOf: (k) => k }).text, "Helped E · " + clock(r.since));
  const unknown = applyEvent(applyEvent(r, ev("UserPromptSubmit", { from_peer: true })), ev("Stop"));
  assert.equal(statusLine(unknown).text, "Helped another lane · " + clock(unknown.since));
  assert.equal(applyEvent(r, ev("UserPromptSubmit", { prompt_head: "mine" })).peerFrom, null, "his own turn clears it");
});

test("status line: helping a lane beats Back from flush; a peer ask reads 'Asks you · <clock>'", () => {
  const since = Date.parse("2026-11-05T13:44:00Z"), back = { n: 1200, woke: true };
  const base = { ...initialRecord(), since, fromPeer: true, peerFrom: "A", flushBack: back };
  assert.equal(statusLine({ ...base, status: "peer" }, { labelOf: (k) => k }).text, "Helped A · " + clock(since));
  const asks = statusLine({ ...base, status: "unread", peerAsk: true, flushBack: null }, { labelOf: (k) => k });
  assert.deepEqual([asks.kind, asks.text], ["asks", "Asks you · " + clock(since)]);
  assert.equal(statusLine({ ...base, status: "unread", fromPeer: false, flushBack: null }).text, "Finished " + clock(since));
  // A peer turn over an earlier unread answer, with no ask of its own, is not "Asks you".
  assert.equal(statusLine({ ...base, status: "unread", flushBack: null }).kind, "finished");
});

test("row preview: his prompt time is kept; peer prompts and wrappers never move it", () => {
  let r = applyEvent(initialRecord(), ev("UserPromptSubmit", { prompt_head: "Match October" }));
  const at = r.since;
  assert.deepEqual([r.lastPrompt, r.lastPromptAt], ["Match October", at]);
  r = applyEvent(applyEvent(r, ev("Stop")), ev("UserPromptSubmit", { prompt_head: "<cross-session-message from=A>", from_peer: true }));
  assert.deepEqual([r.lastPrompt, r.lastPromptAt], ["Match October", at], "a peer prompt is not his");
  r = applyEvent(applyEvent(r, ev("Stop")), ev("UserPromptSubmit", { prompt_head: "<task-notification>x" }));
  assert.equal(r.lastPromptAt, at, "an injected wrapper is not his");
  r = applyEvent(r, ev("UserPromptSubmit", { prompt_head: "<pasted_content>…" }));
  assert.deepEqual([r.lastPrompt, r.lastPromptAt], ["Pasted text", r.since]);
});

test("row preview: the newer of his prompt and the lane's reply, like Messages; the live step while it works", () => {
  const base = { ...initialRecord(), status: "read", lastPrompt: "Match October\nthen September", lastPromptAt: 1000 };
  const idle = { kind: "idle", text: "Idle" };
  assert.deepEqual(rowPreview({ ...base, lastReply: { text: "Matched 212 rows.", at: 2000 } }, idle), { kind: "reply", text: "Matched 212 rows." });
  assert.deepEqual(rowPreview({ ...base, lastReply: { text: "Old answer", at: 500 } }, idle), { kind: "you", text: "You: Match October" });
  assert.deepEqual(rowPreview(base, idle), { kind: "you", text: "You: Match October" }, "no reply yet");
  assert.deepEqual(rowPreview({ ...base, lastPromptAt: null, lastReply: { text: "Done", at: 5 } }, idle).kind, "reply", "a prompt with no time is older");
  assert.equal(rowPreview(initialRecord(), idle), null);
  // A peer turn's reply is newer than his prompt: the reply shows, never the peer's words as his.
  let r = applyEvent(applyEvent(initialRecord(), ev("UserPromptSubmit", { prompt_head: "mine" })), ev("Stop"));
  r = applyEvent(r, ev("UserPromptSubmit", { prompt_head: "<cross-session-message from=A>hi", from_peer: true }));
  assert.deepEqual(rowPreview({ ...r, status: "peer", lastReply: { text: "Answered A", at: r.since + 10 } }, idle), { kind: "reply", text: "Answered A" });
  // Working or compacting: the live step and its timer instead of the preview.
  const work = statusLine({ ...base, status: "working", since: 3000, live: { label: "Bash Running tests", since: 4000 } });
  assert.deepEqual(rowPreview({ ...base, lastReply: { text: "x", at: 2000 } }, work), { kind: "live", text: "Bash Running tests", since: 4000 });
  const comp = statusLine({ ...base, live: { label: "Compacting…", since: Date.now() - 1000, compacting: true } });
  assert.equal(rowPreview(base, comp).kind, "live");
});

test("reply line: markdown off, one line, fences and rules skipped, clipped", () => {
  assert.equal(replyLine("**Done.** Pushed `abc` to [the queue](https://x.y/z)\nmore"), "Done. Pushed abc to the queue");
  assert.equal(replyLine("\n\n## For you\n- yes"), "For you");
  assert.equal(replyLine("- [ ] _first_ item"), "first item");
  assert.equal(replyLine("> quoted *word* here"), "quoted word here");
  assert.equal(replyLine("```bash\nnpm test\n```"), "npm test");
  assert.equal(replyLine("---\n| A | B |\n|---|---|"), "A · B");
  assert.equal(replyLine("snake_case_name stays"), "snake_case_name stays");
  assert.equal(replyLine("   lots   of\tspace  "), "lots of space");
  assert.equal(replyLine("x".repeat(300)).length, 200);
  assert.equal(replyLine("```\n```"), "");
  assert.equal(replyLine(null), "");
});

test("row time: Central, like Messages: today's clock, Yesterday, the weekday, then the date", () => {
  const now = Date.parse("2026-11-05T14:00:00Z"); // Thu 8:00 AM CST
  assert.equal(rowTime(Date.parse("2026-11-05T13:44:00Z"), now), "7:44");
  assert.equal(rowTime(Date.parse("2026-11-04T23:00:00Z"), now), "Yesterday");
  assert.equal(rowTime(Date.parse("2026-11-03T15:00:00Z"), now), "Tue");
  assert.equal(rowTime(Date.parse("2026-10-30T15:00:00Z"), now), "Fri", "6 days back is still the weekday");
  assert.equal(rowTime(Date.parse("2026-10-29T15:00:00Z"), now), "Oct 29", "7 days back is the date");
  assert.equal(rowTime(Date.parse("2026-11-02T15:00:00Z"), Date.parse("2026-11-09T15:00:00Z")), "Nov 2");
  assert.equal(rowTime(0, now), "");
  assert.equal(rowTime(now + 60000, now), "8:01", "a clock a little ahead is today, never 'tomorrow'");
});

test("row time: midnight and both DST nights count Central calendar days, whatever the machine's zone", () => {
  const was = process.env.TZ;
  try {
    for (const tz of [was, "Asia/Tokyo", "UTC"]) {
      if (tz) process.env.TZ = tz;
      // Midnight: 11:55 PM vs 12:05 AM CST is yesterday; 12:01 AM is today.
      assert.equal(rowTime(Date.parse("2026-11-05T05:55:00Z"), Date.parse("2026-11-05T06:05:00Z")), "Yesterday", tz);
      assert.equal(rowTime(Date.parse("2026-11-05T06:01:00Z"), Date.parse("2026-11-05T06:05:00Z")), "12:01", tz);
      // Fall back (Nov 1 2026, a 25-hour day): 12:30 AM CDT Sun → 12:30 AM CST Mon is one day.
      assert.equal(rowTime(Date.parse("2026-11-01T05:30:00Z"), Date.parse("2026-11-02T06:30:00Z")), "Yesterday", tz);
      assert.equal(rowTime(Date.parse("2026-11-01T05:30:00Z"), Date.parse("2026-11-02T05:45:00Z")), "12:30", "24h15m later, 11:45 PM CST, is still that Sunday " + tz);
      // Spring forward (Mar 8 2026, a 23-hour day): 11:30 PM CST Sat → 12:15 AM CDT Mon is two days: the weekday.
      assert.equal(rowTime(Date.parse("2026-03-08T05:30:00Z"), Date.parse("2026-03-09T05:15:00Z")), "Sat", tz);
      assert.equal(rowTime(Date.parse("2026-03-08T06:30:00Z"), Date.parse("2026-03-09T05:15:00Z")), "Yesterday", tz);
    }
  } finally { if (was === undefined) delete process.env.TZ; else process.env.TZ = was; }
});

test("step age: seconds in the first minute, then minutes", () => {
  assert.equal(stepAge(12000), "12s");
  assert.equal(stepAge(125000), "2m");
  assert.equal(stepAge(65 * 60000), "1h 5m");
  assert.equal(stepAge(-5), "0s");
});

test("row model: one time on line 1, the label in its tone and the preview on line 2, for every state (ruled 2026-11-05 8:01 AM CST)", () => {
  const now = Date.parse("2026-11-05T14:00:00Z"), at = (min) => now - min * 60000, labelOf = (k) => k;
  const row = (r, extra = {}) => rowModel(r, { running: true, now, labelOf, ...extra });
  const base = { ...initialRecord(), status: "read", since: at(30), lastPrompt: "Match October", lastPromptAt: at(40), lastReply: { text: "Matched 212 rows.", at: at(31) } };
  const pick = (m) => [m.time && m.time.text, m.label, m.tone, m.preview];

  const off = row(base, { running: false });
  assert.deepEqual([off.time, off.label, off.tone, off.preview, headText(off)], [null, "Offline", "offline", null, "Offline"]);

  const perm = row({ ...base, status: "needs", needsKind: "permission", dialog: { kind: "permission", title: "Bash: npm test" } });
  assert.deepEqual(pick(perm), ["7:30", "Needs your OK: Bash: npm test", "needs", null]);
  assert.equal(headText(perm), "Needs your OK", "the header names the state, never the step");
  assert.equal(row({ ...base, status: "needs", needsKind: "permission" }).label, "Needs your OK", "no dialog read yet");
  const q = row({ ...base, status: "needs", needsKind: "question", ask: { questions: [{ question: "Which month?" }] } });
  assert.deepEqual([q.label, headText(q)], ["Asks: Which month?", "Has a question"]);
  assert.equal(row({ ...base, status: "needs", needsKind: "question" }, { dialogText: "Ship it?" }).label, "Asks: Ship it?", "the phone's card text wins");
  assert.equal(row({ ...base, status: "needs", needsKind: "question" }).label, "Has a question");

  const work = row({ ...base, status: "working", since: at(3), live: { label: "Running tests", since: at(2) } });
  assert.deepEqual(pick(work), ["2m", "Running tests", "working", null]);
  assert.deepEqual([work.time.since, work.time.fmt, work.time.tone, work.chip, headText(work)], [at(2), "step", "working", null, "Working · 2m"]);
  assert.equal(row({ ...base, status: "working", since: at(3) }).label, "Working", "no step label yet");

  const comp = row({ ...base, live: { label: "Compacting…", since: at(1), compacting: true } });
  assert.deepEqual(pick(comp), ["1m", "Compacting…", "muted", null]);
  assert.equal(comp.time.fmt, "step");

  const stage = row({ ...base, flushBack: { n: 1, woke: true } }, { stage: "Waiting on commit" });
  assert.deepEqual(pick(stage), ["7:30", "Waiting on commit", "stage", null]);
  assert.equal(headText(stage), "Waiting on commit");

  // Waiting on a lane never changes line 1 or 2 (ruled 2026-11-05 10:16 PM CST): the idle row as ever, plus the pill.
  const wait = row({ ...base, waitingOn: { E: at(12) } });
  assert.deepEqual([...pick(wait), headText(wait), wait.chip.text, wait.chip.amber], ["7:30", null, "muted", "Matched 212 rows.", "Idle · 7:30", "Waiting on E", false]);
  assert.equal(row({ ...base, waitingOn: { E: at(16) } }).chip.amber, true, "amber from 15 min");

  // Idle with background tasks running (his yes 6:34 PM CST 12-04): the header says so, no time; the row is unchanged.
  const busy = row(base, { tasks: 1 });
  assert.deepEqual([...pick(busy), headText(busy)], ["7:30", null, "muted", "Matched 212 rows.", "Idle · task running"]);
  assert.equal(headText(row(base, { tasks: 3 })), "Idle · tasks running");
  assert.equal(headText(row(base, { tasks: 0 })), "Idle · 7:30");

  const helpers = row({ ...base, subagents: [{ id: "a" }] });
  assert.deepEqual(pick(helpers), ["7:30", "Waiting on helpers", "muted", "Matched 212 rows."]);

  const asks = row({ ...base, status: "unread", fromPeer: true, peerFrom: "A", peerAsk: true });
  assert.deepEqual(pick(asks), ["7:30", "Asks you", "blue", "Matched 212 rows."]);
  assert.deepEqual([asks.unread, headText(asks)], [true, "Asks you · 7:30"]);

  const fin = row({ ...base, status: "unread" });
  assert.deepEqual(pick(fin), ["7:30", null, "muted", "Matched 212 rows."]);
  assert.deepEqual([fin.strong, fin.unread, headText(fin)], [true, true, "Finished · 7:30"]);

  const helped = row({ ...base, status: "peer", peerFrom: "A" });
  assert.deepEqual(pick(helped), ["7:30", "Helped A", "muted", "Matched 212 rows."]);
  assert.equal(row({ ...base, status: "peer" }).label, "Helped another lane");

  const back = row({ ...base, flushBack: { n: 1, woke: true } });
  assert.deepEqual([...pick(back), headText(back)], ["7:30", "Back from flush", "muted", "Matched 212 rows.", "Back from flush · 7:30"]);

  const compacted = row({ ...base, status: "compacted", compactedAt: at(5), since: at(5) });
  assert.deepEqual(pick(compacted), ["7:55", "Compacted", "muted", null], "the compact is the newest event; the old conversation shows no preview");
  assert.deepEqual(pick(row({ ...initialRecord(), status: "compacted", compactedAt: at(5), since: at(5) })), ["7:55", "Compacted", "muted", null]);

  const idle = row(base);
  assert.deepEqual([...pick(idle), idle.strong, idle.unread, headText(idle)], ["7:30", null, "muted", "Matched 212 rows.", false, false, "Idle · 7:30"]);
  const mine = row({ ...base, lastPromptAt: at(1), since: at(10) });
  assert.deepEqual([mine.time.text, mine.preview], ["7:59", "You: Match October"], "his prompt is newer: it is the time and the preview");

  const none = row(initialRecord());
  assert.deepEqual([none.time, none.label, none.preview, none.empty, headText(none)], [null, null, "No messages yet", true, "Idle"]);
  assert.equal(row({ ...initialRecord(), status: "unread", since: at(2) }).strong, false, "'No messages yet' is never bold");
  assert.equal(row({ ...base, since: Date.parse("2026-11-04T15:00:00Z"), lastPromptAt: 0, lastReply: null }).time.text, "Yesterday");
});

test("row model: a working lane that also waits on a lane keeps its step and shows the wait pill", () => {
  const now = Date.parse("2026-11-05T14:00:00Z");
  const m = rowModel({ ...initialRecord(), status: "working", since: now - 60000, waitingOn: { E: now - 120000, Integrator: now - 30000 } }, { now, labelOf: (k) => k });
  assert.deepEqual([m.kind, m.label, m.chip.text, m.chip.target, m.chip.more, m.chip.title],
    ["working", "Working", "Waiting on E +1", "E", 1, "Waiting on E, Integrator · 2m (messaged and no reply yet)"]);
  assert.equal(m.time.text, "1m");
});

test("a compacted row shows no preview: never \"Compacted: Ready to compact.\"", () => {
  const { rowModel } = require("../src/lib/state");
  const at = Date.parse("2026-11-05T15:38:00Z");
  const r = { ...initialRecord(), status: "read", compactedAt: at, since: at - 60000, lastReply: { text: "Ready to compact.", at: at - 60000 } };
  const m = rowModel(r, { running: true, now: at + 1000 });
  assert.deepEqual([m.kind, m.label, m.preview], ["compacted", "Compacted", null]);
});

test("a working row's time counts from the start of the turn, not the live step", () => {
  const t0 = Date.parse("2026-11-05T17:00:00Z");
  let r = applyEvent(initialRecord(), { event: "UserPromptSubmit", prompt_head: "go", ts: new Date(t0).toISOString() });
  r = applyEvent(r, { event: "UserPromptSubmit", prompt_head: "also this", ts: new Date(t0 + 60000).toISOString() });
  const m = rowModel(r, { now: t0 + 5 * 60000, live: { label: "Reading a file", since: t0 + 5 * 60000 - 3000 } });
  assert.equal(m.time.since, t0, "a prompt typed mid-turn continues the stretch");
  assert.equal(m.time.text, "5m");
});

test("a peer's reply that lands mid-turn (a transcript note) ends the wait on that peer; an older note or an idle notice does not", () => {
  const { applyPeerNotes } = require("../src/lib/state");
  const { keyFromLabel } = require("./fixtures/roster").roster;
  const r = { ...initialRecord(), status: "working", waitingOn: { E: 1000, Integrator: 1000 } };
  assert.equal(applyPeerNotes(r, [{ kind: "note", peer: true, from: "E: Accounting", ts: 500 }], keyFromLabel), r, "a note from before the ask");
  assert.equal(applyPeerNotes(r, [{ kind: "note", peer: false, from: "E: Accounting", ts: 2000 }], keyFromLabel), r, "an idle notice is no answer");
  const next = applyPeerNotes(r, [{ kind: "note", peer: true, from: "E: Accounting", ts: 2000 }], keyFromLabel);
  assert.deepEqual(next.waitingOn, { Integrator: 1000 });
});

test("'No messages yet' sits in the row's preview line, never in the big centered empty-pane style (Fixer row, 2026-11-07)", () => {
  const fs = require("fs"), path = require("path");
  const app = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "app.js"), "utf8");
  const pv = app.split("\n").find((l) => l.includes('class="pv'));
  assert.ok(pv && pv.includes('" pv-none"') && !/[" ]empty[" ]/.test(pv));
});

test("'Ready to switch.' answers the switch's own note: the row keeps the read or unread it had (field report 2026-12-15)", () => {
  const note = { prompt_head: "[button: Account switch]", from_peer: false };
  let r = run([ev("UserPromptSubmit", { prompt_head: "Match October", from_peer: false }), ev("Stop")]);
  r = markRead(r);
  r = applyEvent(applyEvent(r, ev("UserPromptSubmit", note)), ev("Stop", { signoff: "switch" }));
  assert.equal(r.status, "read", "read before, read after");
  let u = run([ev("UserPromptSubmit", { prompt_head: "Match October", from_peer: false }), ev("Stop"), ev("UserPromptSubmit", note), ev("Stop", { signoff: "switch" })]);
  assert.equal(u.status, "unread", "an unread answer stays unread");
  r = applyEvent(applyEvent(r, ev("UserPromptSubmit", note)), ev("Stop", { signoff: "not_ready" }));
  assert.equal(r.status, "unread", "'Not ready:' is an answer for the user");
  r = applyEvent(applyEvent(markRead(r), ev("UserPromptSubmit", note)), ev("Stop", { signoff: "switch", agent_id: "a1" }));
  assert.equal(r.status, "unread", "a helper's Stop is not the lane's sign-off");
});

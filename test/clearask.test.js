"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const CA = require("../src/lib/clearask");
const PastChats = require("../src/lib/pastchats");

const div = { kind: "note", divider: true, text: "Cleared", ts: 3000 };
const wake = { kind: "user", text: CA.WAKE, ts: 3100 };
const reply = { kind: "assistant", ts: 2000, text: "Done: notes.\n\nFor you\n• Ship the pill change?\n\nReady to clear." };
const time = (ms) => `t${ms}`;

test("the wake line is pastchats' wake line", () => {
  const src = require("fs").readFileSync(require.resolve("../src/lib/pastchats"), "utf8");
  assert.ok(src.includes(JSON.stringify(CA.WAKE)));
  assert.ok(PastChats);
});

test("a question before the newest clear is named in the first line", () => {
  const items = [{ kind: "user", text: "Wrap-up: …", ts: 1000 }, reply, div, wake, { kind: "assistant", text: "Reading my note.", ts: 3200 }];
  assert.deepEqual(CA.askBeforeClear(items), { question: "Ship the pill change?", at: 2000 });
  assert.equal(CA.withAsk("yes", items, time, "Central"),
    '[Control Room · re your question at t2000 Central, before your clear] "Ship the pill change?"\n\nyes');
});

test("no line: nothing asked, already answered, a newer question, a command, no clear", () => {
  const plain = { kind: "assistant", ts: 2000, text: "Done.\n\nReady to clear." };
  assert.equal(CA.askBeforeClear([plain, div, wake]), null);
  assert.equal(CA.askBeforeClear([reply, div, wake, { kind: "user", text: "go on", ts: 4000 }]), null);
  assert.equal(CA.askBeforeClear([reply, div, wake, { kind: "assistant", text: "Which one?", ts: 4000 }]), null);
  assert.equal(CA.askBeforeClear([reply]), null);
  assert.equal(CA.withAsk("/model opus", [reply, div, wake], time, ""), "/model opus");
  assert.equal(CA.askBeforeClear([reply, { kind: "user", text: "ok", ts: 2500 }, div]), null, "he answered before the clear");
});

test("the clear's own /clear row is not his answer; a ? line is a question without For you", () => {
  const q = { kind: "assistant", ts: 2000, text: "Built it.\nTurn it on now?\nReady to clear." };
  assert.deepEqual(CA.askBeforeClear([q, { kind: "user", text: "/clear", ts: 2900 }, div, wake]), { question: "Turn it on now?", at: 2000 });
});

test("quotes in the question become single quotes; long ones are capped", () => {
  assert.equal(CA.questionOf('For you: ship "v2"?'), "ship 'v2'?");
  assert.ok(CA.questionOf("For you\n" + "a".repeat(400) + "?").length <= 300);
});

test("the sign-off lines are no part of the question", () => {
  assert.equal(CA.questionOf("For you\n• Keychain or a file?\n\nClearing now — back on piece 1."), "Keychain or a file?");
  assert.equal(CA.questionOf("Turn it on now?\nClearing now - idle after."), "Turn it on now?");
});

test("the ask line splits from his words: a quiet line above the bubble, the bubble only his words", () => {
  const F = require("../src/lib/fold");
  assert.deepEqual(F.askSplit('[Control Room · re your question at 7:29 AM Central, before your clear] "Ship?"\n\nyes\n\nand more'),
    { at: "7:29 AM Central", question: "Ship?", text: "yes\n\nand more" });
  assert.equal(F.askSplit("yes"), null);
  assert.equal(F.askSplit('He wrote [Control Room · re your question at 7 AM] "x"\n\nyes'), null, "only as the first line");
  // chat.js draws it: the line escaped, the bubble from his words alone.
  const vm = require("vm"), fs = require("fs"), path = require("path");
  const src = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "chat.js"), "utf8");
  const fn = /function askTurnHtml[\s\S]*?\n}\n/.exec(src)[0];
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const html = vm.runInNewContext(fn + "askTurnHtml", { esc })("<b>", { at: "7:29 AM Central", question: "Ship <it>?" });
  assert.equal(html, '<div class="askturn"><div class="note asknote" title="Re your question at 7:29 AM Central: “Ship &lt;it&gt;?”">Re your question at 7:29 AM Central: “Ship &lt;it&gt;?”</div><b></div>');
  assert.match(src, /const as = CRFold\.askSplit\(b\.text\); if \(as\) return askTurnHtml\(blockHtml\(\{ \.\.\.b, text: as\.text \}\), as\);/);
});

test("fold matches a sent text to its row with the ask line", () => {
  const F = require("../src/lib/fold");
  const items = [{ kind: "user", text: '[Control Room · re your question at 7:29 AM Central, before your clear] "Ship?"\n\nyes', ts: 5000, id: "u1" }];
  const blocks = F.fold(items, { pending: [{ text: "yes", at: 4990 }] });
  assert.equal(blocks.filter((b) => b.type === "user").length, 1, "no second bubble for the pending send");
});

test("actions: a signed-off Wrap up clears once; a refusal reads its why, never Not ready; his next answer carries the ask line", async () => {
  const { registerActions } = require("../src/main/actions");
  const wrapText = "Wrap-up: go";
  const items = { A: [{ kind: "user", text: wrapText, ts: 1000 }, reply], B: [{ kind: "user", text: wrapText, ts: 1000 }, { kind: "assistant", text: "Ready to clear.", ts: 1500 }] };
  const data = { broadcasts: [{ id: "w", kind: "wrap", text: wrapText, at: Date.now(), keys: ["A", "B"], results: { A: "sent", B: "sent" } }] };
  const store = { get: (k) => data[k], set: (k, v) => { data[k] = v; } };
  const cleared = [], sent = [];
  const api = registerActions({ ipc: { handle() {}, on() {} }, composer: { sendText: async (k, t) => { sent.push(t); } }, answerer: {}, fromApp: () => true,
    validKey: () => true, records: { A: { status: "read", since: 5000 }, B: { status: "read", since: 5000 } }, isRunning: () => true, transcripts: {}, store,
    chatItems: (k) => items[k], setLiveMode() {}, dialogChanged() {}, clearNeeds() {}, changed() {},
    clearLane: async (k) => { cleared.push(k); return k === "A" ? { code: 0, line: "CLEARED x" } : { code: 65, line: "SKIP note too old", note: "Didn't clear B: note too old." }; } });
  data.broadcasts[0].at = 1000;
  api.wrapClears(2000); api.wrapClears(2001);
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(cleared.sort(), ["A", "B"], "each lane once");
  assert.equal(data.broadcasts[0].clears.A.state, "cleared");
  const roll = api.broadcasts()[0].rollup;
  assert.ok(roll.items.some((i) => i.first === "Didn't clear B: note too old."));
  items.A.push(div, wake);
  await api.send("A", "yes");
  assert.match(sent.pop(), /^\[Control Room · re your question at .+, before your clear\] "Ship the pill change\?"\n\nyes$/);
  await api.send("B", "hi");
  assert.equal(sent.pop(), "hi");
});

"use strict";
// Button-sent messages (SPEC § Button-sent messages): the tag's format, the one door that types it, how the chat draws
// it, and the pin: every place the app sends text into a lane names its button or is listed here with a reason.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const Button = require("../src/lib/buttontag");
const { parseLine } = require("../src/lib/transcript");
const { fold } = require("../src/lib/fold");
const { Composer } = require("../src/main/composer");
const { registerActions } = require("../src/main/actions");

// ---------- the format (locked with the project's hooks) ----------

test("the tag is the first line exactly, then a newline, then the text", () => {
  assert.equal(Button.tag(Button.of("clear"), "Save your notes."), "[Switchboard · button click: Clear]\nSave your notes.");
  assert.equal(Button.tag(Button.of("broadcast", true), "  \nStop now."), "[Switchboard · button click: Broadcast, his words]\nStop now.");
  assert.equal(Button.tag(Button.of("chromeRefused"), "Use launchInBackground."), "[Switchboard · automatic: Chrome refused]\nUse launchInBackground.");
  assert.equal(Button.tag(null, "plain"), "plain");
});

test("every registered name fits the format and round-trips, his words or not", () => {
  const names = Object.values(Button.BUTTONS).map((b) => b.name);
  assert.equal(new Set(names).size, names.length);
  for (const id of Object.keys(Button.BUTTONS)) {
    const b = Button.BUTTONS[id];
    assert.match(b.name, /^[^\[\],\n]{1,40}$/, id);
    assert.ok(b.line, id);
    for (const his of [false, true]) {
      const typed = Button.tag(Button.of(id, his), "line one\nline two");
      assert.match(typed, /^\[Switchboard · (button click|automatic): [^\[\],\n]{1,40}(, his words)?\]\nline one\nline two$/);
      assert.deepEqual(Button.parse(typed), { name: b.name, his, body: "line one\nline two", source: b.source || "button click" });
    }
  }
});

test("parse: only a first-line tag with text under it counts", () => {
  assert.equal(Button.parse("hello [button: Clear]\nx"), null);
  assert.equal(Button.parse("[button: Clear]"), null);
  assert.equal(Button.parse("[button: Clear]\n   "), null);
  assert.equal(Button.parse("[button: Clear] x"), null);
  assert.equal(Button.parse("[button: Cl]ear]\nx"), null);
  assert.equal(Button.parse("[button: Clear, my words]\nx"), null);
  assert.deepEqual(Button.parse("[button: Clear]\r\nx"), { name: "Clear", his: false, body: "x" });
});

test("of() refuses an unknown id; clean() lets only a registered name across a door", () => {
  assert.throws(() => Button.of("nope"), /Unknown button/);
  assert.equal(Button.clean(null), null);
  assert.equal(Button.clean("Clear"), null);
  assert.equal(Button.clean({ name: "Made up" }), null);
  assert.equal(Button.clean({ name: "toString" }), null);
  assert.equal(Button.clean({ name: "Clear]\n[button: Broadcast" }), null);
  assert.deepEqual(Button.clean({ name: "Clear", his: "yes", extra: 1 }), { name: "Clear", his: false });
  assert.deepEqual(Button.clean({ name: "Broadcast", his: true }), { name: "Broadcast", his: true });
});

test("the quiet line: the registry's, or '<name> sent' for a name this version does not know", () => {
  assert.equal(Button.lineOf("Clear"), "Clear requested");
  assert.equal(Button.lineOf("Later button"), "Later button sent");
  // The boards button words its line from what it sent (his 2026-12-04 9:11 PM CST: say how many).
  assert.equal(Button.lineOf("Work board posts", "Work your 3 unread AGos posts on the crm board. Answer…"), "Read and answer 3 unread board posts");
  assert.equal(Button.lineOf("Work board posts", "Work your 1 unread Folio posts…"), "Read and answer 1 unread board post");
  assert.equal(Button.lineOf("Work board posts", "Work your unread AGos posts…"), "Read and answer unread board posts");
  assert.equal(Button.lineOf("Work board posts"), "Read and answer unread board posts");
});

// ---------- the transcript takes the tag off once ----------

const row = (content) => JSON.stringify({ parentUuid: "p", isSidechain: false, userType: "external", cwd: "/x", sessionId: "s1", version: "2.1.285",
  uuid: "u", timestamp: "2026-11-30T15:00:00.000Z", type: "user", message: { role: "user", content } });
const items = (content) => parseLine(row(content)).map(({ ts, id, ...rest }) => rest);

test("a tagged message is the text alone, with its button beside it", () => {
  assert.deepEqual(items("[button: Clear]\nSave your notes, then reply 'Ready to clear.'"),
    [{ kind: "user", text: "Save your notes, then reply 'Ready to clear.'", images: 0, button: { name: "Clear", his: false } }]);
  assert.deepEqual(items("[button: Broadcast, his words]\nStop."), [{ kind: "user", text: "Stop.", images: 0, button: { name: "Broadcast", his: true } }]);
  assert.deepEqual(items("Not a [button: Clear]\ntag"), [{ kind: "user", text: "Not a [button: Clear]\ntag", images: 0 }]);
});

// ---------- the new label, read beside the old (his 12-17 2:54 PM) ----------

test("new label: source, name and his words are read; the text is what the lane got", () => {
  assert.deepEqual(Button.parse("[Switchboard · button click: Clear]\nSave your notes."), { name: "Clear", his: false, body: "Save your notes.", source: "button click" });
  assert.deepEqual(Button.parse("[Switchboard · automatic: Restarted]\nThe Mac restarted."), { name: "Restarted", his: false, body: "The Mac restarted.", source: "automatic" });
  assert.deepEqual(Button.parse("[Switchboard · button click: Broadcast, his words]\nStop."), { name: "Broadcast", his: true, body: "Stop.", source: "button click" });
  assert.deepEqual(Button.crParse("[Switchboard · from W on Laptop: Message]\nhi"), { source: "agent", name: "Message", his: false, body: "hi", from: "W on Laptop" });
  assert.equal(Button.parse("[Switchboard · from W on Laptop: Message]\nhi"), null, "an agent's words are never a button");
  assert.equal(Button.parse("[Switchboard · button click: Clear]"), null, "nothing under it");
  assert.equal(Button.parse("[Switchboard · button click: Clear] x"), null, "text on the label's line");
  assert.equal(Button.parse("[Switchboard · someone: Clear]\nx"), null, "an unknown source");
  assert.equal(Button.parse("hi [Switchboard · automatic: Cleared]\nx"), null, "only a first line");
  assert.equal(Button.lineOf("Restarted", "", "automatic"), "Restarted");
  assert.equal(Button.lineOf("Clear", "", "button click"), "Clear requested");
  assert.equal(Button.lineOf("Later button", "", "button click"), "Later button sent");
});

test("new label: the transcript takes it off once; an agent's message is a peer note", () => {
  assert.deepEqual(items("[Switchboard · automatic: Restarted]\nThe Mac restarted."),
    [{ kind: "user", text: "The Mac restarted.", images: 0, button: { name: "Restarted", his: false, source: "automatic" } }]);
  const [n] = items("[Switchboard · from W on Laptop: Message]\nDone with the build.");
  assert.equal(n.kind, "note"); assert.equal(n.peer, true); assert.equal(n.from, "W on Laptop"); assert.equal(n.body, "Done with the build.");
  const [b] = fold([{ kind: "user", text: "The Mac restarted.", images: 0, id: "u1", ts: 5, button: { name: "Restarted", his: false, source: "automatic" } }]);
  assert.deepEqual(b, { type: "sent", id: "u1", ts: 5, text: "The Mac restarted.", label: "Restarted" });
});

// ---------- the chat ----------

test("fold: a button's text is one quiet line; the user's own words stay a bubble", () => {
  const blocks = fold([
    { kind: "user", text: "Save your notes.", images: 0, id: "u1", ts: 5, button: { name: "Clear", his: false } },
    { kind: "assistant", text: "Ready to clear." },
    { kind: "user", text: "Stop at five.", images: 0, id: "u2", button: { name: "Broadcast", his: true } },
  ]);
  assert.deepEqual(blocks.map((b) => b.type), ["sent", "text", "user"]);
  assert.deepEqual(blocks[0], { type: "sent", id: "u1", ts: 5, text: "Save your notes.", label: "Clear requested" });
  assert.equal(blocks[2].text, "Stop at five.");
});

test("fold: a button's send waits as its line, never first as a bubble, and is not doubled once it arrives", () => {
  const at = Date.now(), button = { name: "Compact", his: false };
  const waiting = fold([{ kind: "assistant", text: "Working." }], { pending: [{ text: "Save state.", at, button }] });
  assert.deepEqual(waiting.map((b) => b.type), ["text", "sent"]);
  assert.deepEqual(waiting[1], { type: "sent", id: "sent:" + at, ts: 0, text: "Save state.", label: "Compact requested", queued: true });
  const arrived = fold([{ kind: "user", text: "Save state.", images: 0, id: "u1", ts: at + 10, button }], { pending: [{ text: "Save  state.\n", at, button }] });
  assert.deepEqual(arrived.map((b) => b.type), ["sent"]);
  assert.equal(arrived[0].id, "u1");
  const his = fold([], { pending: [{ text: "My words.", at, button: { name: "Broadcast", his: true } }] });
  assert.deepEqual(his.map((b) => b.type), ["user"]);
});

// ---------- the one door ----------

const RULE = "─".repeat(60);
function fakePane() {
  const s = { typed: "", submitted: [] };
  s.run = async (args) => {
    const [cmd] = args, key = args[args.length - 1];
    if (cmd === "capture-pane") {
      const [first, ...more] = s.typed.split("\n");
      return [RULE, "\x1b[39m❯ " + first, ...more.map((l) => "  " + l), RULE, "  ⏵⏵ auto mode on", ""].join("\n");
    }
    if (cmd === "send-keys") {
      if (args.includes("-l")) s.typed += key;
      else if (key === "C-j") s.typed += "\n";
      else if (key === "Enter") { s.submitted.push(s.typed); s.typed = ""; }
    }
    if (cmd === "set-buffer") s.buffer = key;
    if (cmd === "paste-buffer") { s.typed += s.buffer; s.buffer = null; }
    return "";
  };
  return s;
}
const composerOn = (s) => new Composer({ run: s.run, sleep: async () => {} });

test("composer.sendText types the tag line above the text, for a registered button only", async () => {
  const s = fakePane();
  await composerOn(s).sendText("A", "Save your notes.", { button: Button.of("clear") });
  await composerOn(s).sendText("A", "Stop at five.", { button: Button.of("broadcast", true) });
  await composerOn(s).sendText("A", "Typed by hand.");
  await composerOn(s).sendText("A", "Made-up name.", { button: { name: "Root]\n[button: Clear" } });
  assert.deepEqual(s.submitted, ["[Switchboard · button click: Clear]\nSave your notes.", "[Switchboard · button click: Broadcast, his words]\nStop at five.", "Typed by hand.", "Made-up name."]);
});

function actionsWith(sent) {
  const data = {};
  return registerActions({ ipc: { handle() {}, on() {} }, composer: { sendText: async (...a) => { sent.push(a); } }, answerer: {}, fromApp: () => true,
    validKey: (k) => k === "A" || k === "B", records: { A: { status: "read" }, B: { status: "read" } }, isRunning: () => true, transcripts: {},
    store: { get: (k) => data[k], set: (k, v) => { data[k] = v; } }, setLiveMode() {}, dialogChanged() {}, clearNeeds() {}, changed() {} });
}

test("actions.send passes a registered button on and drops anything else", async () => {
  const sent = [], api = actionsWith(sent);
  assert.equal((await api.send("A", "Save your notes.", { button: { name: "Clear", his: false } })).ok, true);
  assert.equal((await api.send("A", "typed")).ok, true);
  assert.equal((await api.send("A", "forged", { button: { name: "Nope" } })).ok, true);
  assert.deepEqual(sent, [["A", "Save your notes.", { button: { name: "Clear", his: false } }], ["A", "typed", {}], ["A", "forged", {}]]);
});

test("actions.broadcast always names a button: the card's, or Broadcast (never the user's words unless the page says so)", async () => {
  const sent = [], api = actionsWith(sent);
  await api.broadcast("free", "Stop.", ["A"]);
  await api.broadcast("wrap", "Wrap up.", ["A"], { button: { name: "Wrap up", his: false } });
  await api.broadcast("free", "My own words.", ["A"], { button: { name: "Broadcast", his: true } });
  const each = [];
  await api.broadcast("switch", "Account switch coming.", ["A", "B"], (k, r) => each.push([k, r]), { button: Button.of("switch") });
  assert.deepEqual(sent.map((a) => [a[0], a[2].button]), [
    ["A", { name: "Broadcast", his: false }], ["A", { name: "Wrap up", his: false }], ["A", { name: "Broadcast", his: true }],
    ["A", { name: "Account switch", his: false }], ["B", { name: "Account switch", his: false }]]);
  assert.deepEqual(each, [["A", "sent"], ["B", "sent"]]);
  assert.equal(sent[1][2].interrupt, false);
});

test("every saved broadcast card has its own button", () => {
  const { SAVED } = require("../src/lib/broadcast");
  for (const m of SAVED) assert.equal(Button.of(m.id).name, m.label, m.id);
});

// ---------- a button that fills the composer ----------

test("forDraft: a filled box sent unchanged is the button's; edited, attached or unknown is the user's own", () => {
  const fill = { id: "boards", text: "Work your unread posts.\nTell me only that list." };
  assert.deepEqual(Button.forDraft(fill, "  Work your unread posts.\nTell me only that list.\n"), { name: "Work board posts", his: false });
  assert.equal(Button.forDraft(fill, "Work your unread posts. Tell me only that list. Today."), null);
  assert.equal(Button.forDraft(fill, "Earlier words.\n\n" + fill.text), null);
  assert.equal(Button.forDraft(fill, fill.text, 1), null);
  assert.equal(Button.forDraft(null, fill.text), null);
  assert.equal(Button.forDraft({ id: "nope", text: "x" }, "x"), null);
  assert.equal(Button.forDraft({ id: "toString", text: "x" }, "x"), null);
  assert.equal(Button.forDraft({ id: "boards", text: "" }, ""), null);
});

test("PIN: every fill of the composer goes through fillDraft, or is listed as the user's own", () => {
  const OWN = [
    { file: "renderer/compose.js", has: "function setDraftText(k, text) {", why: "the definition" },
    { file: "renderer/compose.js", has: 'setDraftText(k, cur ? cur + "\\n\\n" + text : text);', why: "fillDraft itself" },
    { file: "renderer/compose.js", has: "setDraftText(k, next.text);", why: "a held message pulled back: keeps its own fill" },
    { file: "renderer/quoteask.js", has: "setDraftText(p.k, next);", why: "a quote of the user's own selection" },
    { file: "renderer/pagenotes.js", has: "setDraftText(k, cur ? `${cur}\\n\\n${add}` : add);", why: "his comments on a page (or the line pointing at their file), his own words" },
    { file: "renderer/picker.js", has: "CRSlash.insertCommand(draft(k).text, c)", why: "a slash command" },
    { file: "renderer/picker.js", has: "CRSlash.insertCommand(draft(k).text, name)", why: "a slash command" },
  ];
  const src = path.join(__dirname, "..", "src"), used = new Set(), loose = [];
  let fills = 0;
  for (const f of sourceFiles(src)) {
    const rel = path.relative(src, f).split(path.sep).join("/");
    fs.readFileSync(f, "utf8").split("\n").forEach((line, i) => {
      if (/fillDraft\(k, [^)]*, [^)]+\)/.test(line) && !/function fillDraft/.test(line) && !rel.startsWith("addons/")) fills++;
      if (!/setDraftText\(/.test(line) || /^\s*\/\//.test(line)) return;
      const ok = OWN.findIndex((u) => u.file === rel && line.includes(u.has));
      if (ok >= 0) used.add(ok); else loose.push(`${rel}:${i + 1}: ${line.trim().slice(0, 140)}`);
    });
  }
  assert.deepEqual(loose, [], "a fill with no button and no listed reason");
  assert.deepEqual(OWN.filter((_, i) => !used.has(i)).map((u) => u.file + ": " + u.has), [], "a listed fill that no longer exists");
  assert.equal(fills, 2, "core's own: the prompt chip and the + menu's prompt (an add-on's fills are its own test's)");
  const compose = fs.readFileSync(path.join(src, "renderer/compose.js"), "utf8");
  assert.match(compose, /CRButton\.forDraft\(fill, d\.text, d\.files\.length\)/);
  assert.match(compose, /window\.cr\.send\(k, text, button \? \{ button \} : undefined\);\n  d\.sending = false;/);
});

// ---------- the pin ----------
// A new send of pre-written text must say which button it is. A site here without `button` fails until it passes one
// or is added below with the reason it goes out untagged.

const SEND_SITE = /window\.cr\.send\(|cr\.broadcast\(|sendText\(|sendToLane\(|lanes\.send\(|actionsApi\.send\(|d\.broadcast\(/;
const UNTAGGED = [
  { file: "renderer/compact.js", has: 'window.cr.send(k, "/compact")', why: "a slash command, not a message" },
  { file: "main/composer.js", has: "sendText(key, text, opts = {}) {", why: "the door's definition" },
  { file: "main/state-api.js", has: "//         notes (notes.js", why: "a comment naming the dep" },
  { file: "main/main.js", has: "send: (key, text) => actionsApi.send(key, text), answer: (key, fp, answer) => actionsApi.answer(key, fp, answer), sessionOf:", why: "the user's own typed words from a linked Mac (the link door takes a key and text, never a button)" },
  { file: "main/main.js", has: "await composer.sendText(key, line, { agent: true });", why: "an agent's message from a linked Mac: tagged by the link's inbox, never the user's click" },
  { file: "main/account.js", has: "d.broadcast(ask.map(", why: "passes through account-lanes.js, which names the switch button" },
  { file: "main/account.js", has: "d.broadcast([key], L.SWITCH_NOTE, null, notesFor([key]))", why: "passes through account-lanes.js, which names the switch button" },
];

function sourceFiles(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) sourceFiles(p, out);
    else if (/\.(js|html)$/.test(e.name)) out.push(p);
  }
  return out;
}

test("PIN: every send into a lane names its button, or is listed with why not", () => {
  const src = path.join(__dirname, "..", "src"), used = new Set(), loose = [];
  let sites = 0;
  for (const f of sourceFiles(src)) {
    const rel = path.relative(src, f).split(path.sep).join("/");
    fs.readFileSync(f, "utf8").split("\n").forEach((line, i) => {
      if (!SEND_SITE.test(line)) return;
      sites++;
      if (/\bbutton\b/i.test(line)) return;
      const ok = UNTAGGED.findIndex((u) => u.file === rel && line.includes(u.has));
      if (ok >= 0) used.add(ok); else loose.push(`${rel}:${i + 1}: ${line.trim().slice(0, 140)}`);
    });
  }
  assert.ok(sites >= 20, "the scan found the send sites");
  assert.deepEqual(loose, [], "a send with no button and no listed reason");
  assert.deepEqual(UNTAGGED.filter((_, i) => !used.has(i)).map((u) => u.file + ": " + u.has), [], "a listed exception that no longer exists");
});

test("only lib/buttontag.js builds the tag text", () => {
  const src = path.join(__dirname, "..", "src");
  const builders = sourceFiles(src).filter((f) => !f.endsWith(path.join("lib", "buttontag.js")))
    .filter((f) => fs.readFileSync(f, "utf8").split("\n").some((l) => /[`"']\[button: /.test(l)));
  assert.deepEqual(builders.map((f) => path.relative(src, f)), []);
});

test("both pages load the tag script before the fold that reads it", () => {
  for (const page of ["renderer/index.html", "phone/index.html"]) {
    const html = fs.readFileSync(path.join(__dirname, "..", "src", page), "utf8");
    const a = html.indexOf("lib/buttontag.js"), b = html.indexOf("lib/fold.js");
    assert.ok(a > 0 && a < b, page);
  }
});

// The move (SPEC § The move: both names read): a Mac that already moved writes "[Switchboard · …]"; a Mac still on the
// old name reads it as its own label everywhere it reads one. It writes the new label, moved or not (0.1.140).
test("both names read: a [Switchboard · …] label is parsed wherever a [Control Room · …] one is", () => {
  const { autoLabel, askSplit } = require("../src/lib/fold");
  const { promptKind } = require("../src/lib/selfclear");
  const Long = require("../src/lib/longmsg");
  const A = require("../src/addons/link/lib-agentsend");
  for (const app of ["Control Room", "Switchboard"]) {
    assert.deepEqual(Button.crParse(`[${app} · button click: Push the queue]\ngo`), Button.crParse("[Control Room · button click: Push the queue]\ngo"));
    assert.equal(Button.crParse(`[${app} · from W on Laptop: Message]\nhello`).from, "W on Laptop");
    assert.deepEqual(A.tagOf(`[${app} · from W on Laptop: Message]\nhello`), { from: "W", mac: "Laptop" });
    assert.equal(autoLabel(`[${app}: restarted] carry on`), "Restarted");
    assert.equal(promptKind(`[${app} · automatic: Cleared]\nRead your handoff note and continue.`), "lifecycle");
    assert.deepEqual(askSplit(`[${app} · re your question at 2:40 PM CST, before your clear] "OK?"\n\nyes`), askSplit('[Control Room · re your question at 2:40 PM CST, before your clear] "OK?"\n\nyes'));
    const body = "x".repeat(12);
    assert.equal(Long.expand(`[${app} · button click: Go]\nMy message is 12 characters, so it is in this file. Read it all:\n/tmp/m.txt`, () => body), `[${app} · button click: Go]\n${body}`);
  }
  assert.equal(Button.crParse("[Switchboards · button click: Go]\ngo"), null);
  assert.match(Button.tag({ name: "Go" }, "x"), /^\[Switchboard · /, "every label is written under the new name");
  assert.match(Button.crLine("automatic", "Restarted", "x"), /^\[Switchboard · /);
});

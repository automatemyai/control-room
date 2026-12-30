"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const H = require("../src/lib/held");

test("cancel takes a held entry out of the list", () => {
  const a = { id: "h1", text: "one" }, b = { id: "h2", text: "two" };
  const r = H.cancel([a, b], "h2");
  assert.deepEqual(r.list, [a]);
  assert.equal(r.entry, b);
});

test("cancel fails gently when the entry is being typed now or is already gone", () => {
  const a = { id: "h1", text: "one" };
  assert.deepEqual(H.cancel([a], "h1", new Set(["h1"])), { error: "Already sent" });
  assert.deepEqual(H.cancel([a], "h7"), { error: "Already sent" });
  assert.deepEqual(H.cancel(undefined, "h1"), { error: "Already sent" });
  // Another entry in flight does not block this one.
  assert.equal(H.cancel([a], "h1", new Set(["h2"])).entry, a);
});

test("putBack appends after a blank line, or fills an empty box", () => {
  assert.equal(H.putBack("", "Back"), "Back");
  assert.equal(H.putBack("  \n", "Back"), "Back");
  assert.equal(H.putBack("Mine\n", "Back"), "Mine\n\nBack");
  assert.equal(H.putBack("Mine", ""), "Mine");
});

test("restore puts the held draft's text and attachments back, without doubling a file", () => {
  const img = { name: "a.png", path: "/u/a.png", src: "data:x" }, pdf = { name: "b.pdf", path: "/u/b.pdf" };
  const entry = { id: "h1", text: "Check this\n\n/u/a.png\n/u/b.pdf", draft: { text: "Check this", files: [img, pdf] } };
  assert.deepEqual(H.restore({ text: "", files: [] }, entry), { text: "Check this", files: [img, pdf] });
  assert.deepEqual(H.restore({ text: "Draft", files: [pdf] }, entry), { text: "Draft\n\nCheck this", files: [pdf, img] });
});

test("restore of a broadcast hold uses its text; a held compact gives nothing back", () => {
  assert.deepEqual(H.restore({ text: "x", files: [] }, { id: "h2", text: "Wrap up now" }), { text: "x\n\nWrap up now", files: [] });
  assert.deepEqual(H.restore({ text: "x", files: [] }, { id: "h3", text: "/compact", note: "notes" }), { text: "x", files: [] });
  assert.equal(H.compactCancelNote("Data Ingest"), "Compact cancelled. Nothing more goes to Data Ingest.");
});

test("a Send while a prompt is open is never refused: held until the prompt is answered", () => {
  const H = require("../src/lib/held");
  assert.deepEqual(H.holdKind({ prompt: true }), { afterPrompt: true });
  assert.deepEqual(H.holdKind({ prompt: true, locked: true }), { whenFree: true }, "a flush lock still wins");
  assert.deepEqual(H.holdKind({ afterTurn: true, working: true }), {});
  assert.equal(H.holdKind({ afterTurn: true }), null);
  assert.equal(H.holdKind({}), null);
  const after = { text: "x", afterPrompt: true }, turn = { text: "y" };
  assert.equal(H.mayFlush(after, { status: "needs", dialog: null }), false, "needs-you: waits");
  assert.equal(H.mayFlush(after, { status: "working", dialog: { kind: "permission" } }), false, "a card still up: waits");
  assert.equal(H.mayFlush(after, { status: "working", dialog: null }), true, "answered, the tool running: goes at once");
  assert.equal(H.mayFlush(after, { status: "read", dialog: null }), true);
  assert.equal(H.mayFlush(turn, { status: "working", dialog: null }), false, "after-the-turn holds still wait for the turn");
  assert.equal(H.mayFlush(turn, { status: "read", dialog: null }), true);
  assert.equal(H.mayFlush(null, { status: "read" }), false);
});

test("compose.js holds on a prompt (also when main refuses for one) and never shows main's refusal", () => {
  const src = require("fs").readFileSync(require("path").join(__dirname, "../src/renderer/compose.js"), "utf8");
  assert.match(src, /CRHeld\.holdKind\(\{ offline, locked: !anyway && !!lockOf\(k\), prompt: promptOpen\(k\)/);
  // Coming up, the refusal is its start screen: held for when it is up instead (SPEC § Coming up).
  assert.match(src, /if \(!r\.ok && PROMPT_REFUSAL\.test\(r\.error \|\| ""\)\) \{[^\n]*\s*removePending\(k, entry\);\s*holdDraft\(k, text, \{ \.\.\.\(rec\(k\)\.coming \? \{ whenUp: true \} : \{ afterPrompt: true \}\), \.\.\.tagged \}, saved\)/);
  const PROMPT_REFUSAL = new RegExp(src.match(/const PROMPT_REFUSAL = \/(.*)\/;/)[1]);
  const actions = require("fs").readFileSync(require("path").join(__dirname, "../src/main/actions.js"), "utf8");
  const composer = require("fs").readFileSync(require("path").join(__dirname, "../src/main/composer.js"), "utf8");
  assert.ok(PROMPT_REFUSAL.test(actions.match(/status === "needs"\) throw new Error\("([^"]+)"/)[1]));
  assert.ok(PROMPT_REFUSAL.test(composer.match(/if \(!b\.found\) throw new SendError\("([^"]+)"/)[1]));
  assert.match(src, /label: "Send after"/);
  // The held Send's words sit in a span the phone hides (it keeps a round clock button; the words squeezed its text box).
  assert.match(src, /icon: afterIcon\("Send after"\)/);
  assert.match(src, /icon: afterIcon\("Send when back"\)/);
  const phoneCss = require("fs").readFileSync(require("path").join(__dirname, "../src/phone/phone.css"), "utf8");
  assert.match(phoneCss, /\.send\.is-after > \.send-words \{ display: none; \}/);
  assert.doesNotMatch(phoneCss, /\.send\.is-after \{[^}]*width: auto/);
});

test("a prompt that opened mid-typing holds only when the typed text was taken back", () => {
  const src = require("fs").readFileSync(require("path").join(__dirname, "../src/renderer/compose.js"), "utf8");
  const PROMPT_REFUSAL = new RegExp(src.match(/const PROMPT_REFUSAL = \/(.*)\/;/)[1]);
  const C = require("../src/main/composer");
  assert.ok(PROMPT_REFUSAL.test(C.PROMPT_OPENED));
  assert.ok(!PROMPT_REFUSAL.test(C.PROMPT_OPENED + " Part of it may still be in its input box in the terminal."));
});

test("held messages are stored without ids, previews or the ring's compact, and come back the same", () => {
  const list = [
    { id: "h1", text: "one", after: 5, afterPrompt: true, draft: { text: "one", files: [{ name: "a.png", path: "/u/a.png", src: "data:x" }] } },
    { id: "h2", text: "/compact", after: 7, note: "notes" },
    { id: "h3", text: "two", after: 0, whenFree: true },
    null, { text: "" },
  ];
  const stored = H.toStore(list);
  assert.deepEqual(stored, [
    { text: "one", after: 5, afterPrompt: true, draft: { text: "one", files: [{ name: "a.png", path: "/u/a.png" }] } },
    { text: "two", after: 0, whenFree: true },
  ]);
  assert.deepEqual(H.fromStore(JSON.stringify(stored)), stored);
  assert.deepEqual(H.fromStore("not json"), []);
  assert.deepEqual(H.fromStore(JSON.stringify({ text: "x" })), []);
});

test("drafts.js puts held messages back on load and saves them on every chat redraw", () => {
  const src = require("fs").readFileSync(require("path").join(__dirname, "../src/phone/drafts.js"), "utf8");
  assert.match(src, /CRHeld\.fromStore\(get\(name\)\)/);
  assert.match(src, /renderLog = function \(k, opts\) \{ const r = deskRender\(k, opts\); saveHeld\(k\); return r; \}/);
});

test("Send now: only a message waiting for free or for the turn's end may be pushed", () => {
  assert.equal(H.mayPush({ text: "a", whenFree: true }), true);
  assert.equal(H.mayPush({ text: "a" }), true);
  for (const h of [null, { note: true }, { whenBack: true }, { afterPrompt: true }, { now: true }]) assert.equal(H.mayPush(h), false);
});

test("Send now moves the entry to the front as a now entry, behind any being typed", () => {
  const a = { id: "h1", text: "one" }, b = { id: "h2", text: "two", whenFree: true, after: 99 }, c = { id: "h3", text: "three" };
  const r = H.sendNow([a, b, c], "h2");
  assert.deepEqual(r.list, [{ id: "h2", text: "two", after: 0, now: true }, a, c]);
  assert.equal(H.mayFlush(r.list[0], { status: "working" }), true);
  const t = H.sendNow([a, b, c], "h3", new Set(["h1"]));
  assert.deepEqual(t.list.map((h) => h.id), ["h1", "h3", "h2"]);
});

test("Send now with a prompt open waits for the answer; one being typed or gone is Already sent", () => {
  const b = { id: "h2", text: "two", whenFree: true };
  const r = H.sendNow([b], "h2", null, { prompt: true });
  assert.deepEqual(r.list, [{ id: "h2", text: "two", after: 0, afterPrompt: true }]);
  assert.deepEqual(H.sendNow([b], "h2", new Set(["h2"])), { error: H.ALREADY });
  assert.deepEqual(H.sendNow([b], "nope"), { error: H.ALREADY });
  const n = { id: "h9", text: "/compact", note: true };
  assert.deepEqual(H.sendNow([n], "h9").list, [n]);
});

test("the bubble draws Send now beside its x, and the click never touches the draft", () => {
  const fs = require("node:fs"), path = require("node:path");
  const read = (f) => fs.readFileSync(path.join(__dirname, "..", "src", "renderer", f), "utf8");
  assert.match(read("chat.js"), /heldNow\(b\.hid\) \+ heldX\(b\.hid\)/);
  assert.match(read("chat.js"), /sendHeldNow\(nowK, nowB\.dataset\.sendnow\)/);
  const fn = read("compose.js").match(/function sendHeldNow[\s\S]*?\n}/)[0];
  assert.doesNotMatch(fn, /setDraftText|draft\(k\)\.text/);
  assert.match(fn, /flushHeld\(k\)/);
  assert.match(read("styles.css"), /:not\(\.held-x\):not\(\.held-now\)/);
});

test("turnBegan: a held clear sees its turn begin by the Mac's own clock, even with the phone's clock ahead", () => {
  const h = { text: "/clear", note: "n", clear: true, after: 10_000, sinceAt: 4_000 };
  assert.equal(H.turnBegan(h, 9_500), true, "the Mac's since moved past the one held: a new turn, whatever the phone's clock says");
  assert.equal(H.turnBegan(h, 4_000), false, "the same since as when held: not begun");
  assert.equal(H.turnBegan({ ...h, sinceAt: undefined }, 9_500), false, "no sinceAt: the page's clock alone, as before");
  assert.equal(H.turnBegan({ text: "hi", after: 10_000, sinceAt: 4_000 }, 9_500), true, "a plain held message reads the Mac's clock too");
  assert.equal(H.turnBegan({ text: "hi", after: 10_000, sinceAt: 4_000 }, 4_000), false, "plain, same since: not begun");
  assert.equal(H.turnBegan({ ...h, sinceAt: 0 }, 9_500), false, "sinceAt 0 (the Mac's since unknown) proves nothing");
  assert.equal(H.turnBegan({ text: "hi" }, 0), true, "nothing to wait for");
  assert.equal(H.turnBegan(h, 10_001), true, "past after: begun");
});

test("coming up: held until its agent is up, then out like a send-now", () => {
  assert.deepEqual(H.holdKind({ coming: true }), { whenUp: true });
  assert.deepEqual(H.holdKind({ coming: true, offline: true }), { whenBack: true });
  assert.deepEqual(H.holdKind({ coming: true, locked: true }), { whenUp: true });
  const h = { id: "1", text: "hi", whenUp: true };
  assert.equal(H.mayPush(h), false);
  assert.equal(H.mayFlush(h, { status: "read", coming: true }), false);
  assert.equal(H.mayFlush(h, { status: "working", coming: false }), true);
  assert.equal(H.mayFlush(h, { status: "read", coming: false, dialog: { kind: "menu" } }), false);
  const back = H.backOnline([{ id: "2", text: "x", whenBack: true }], () => H.holdKind({ coming: true }));
  assert.deepEqual(back[0], { id: "2", text: "x", whenUp: true });
});

test("a typo'd /word's red card: dropped at the next send, and never put back from storage", () => {
  const failed = "Not sent: /claer isn't a command. Did you mean /clear? Send it again to send it anyway.";
  const list = [{ id: "1", text: "/claer", failed }, { id: "2", text: "hi", afterPrompt: true }];
  assert.deepEqual(H.sentDrop(list, "/claer").map((h) => h.id), ["2"]);
  assert.deepEqual(H.sentDrop(list, "/clear").map((h) => h.id), ["2"], "a bare /word's typo card goes with any later send");
  const net = [{ id: "4", text: "/x", failed: "Not sent: the Mac is not reachable." }, { id: "5", text: "/foo bar baz", failed: "Not sent: /foo isn't a command. Send it again to send it anyway." }];
  assert.deepEqual(H.sentDrop(net, "/clear").map((h) => h.id), ["4", "5"], "another refusal, or one with his words, stays");
  assert.deepEqual(H.sentDrop([{ id: "3", text: "hi", afterPrompt: true }], "hi").map((h) => h.id), ["3"], "only a failed card");
  const stored = JSON.stringify([{ text: "/claer", failed }, { text: "/foo bar baz", failed: "Not sent: /foo isn't a command. Send it again to send it anyway." }, { text: "/x", failed: "Not sent: the Mac is not reachable." }]);
  assert.deepEqual(H.fromStore(stored).map((h) => h.text), ["/foo bar baz", "/x"], "a bare /word's typo card is dropped; words or another refusal stay");
});

"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const F = require("../src/lib/askfreeze");

const perm = (fp, body = ["echo hi"], extra = {}) => ({ kind: "permission", fp, answerable: true, title: "Bash command", body, prompt: "Do you want to proceed?",
  options: [{ n: 1, label: "Yes" }, { n: 2, label: "Yes, allow all edits during this session" }, { n: 3, label: "No" }], ...extra });
const UNKNOWN = { kind: "unknown", fp: "", answerable: false };

test("no freeze: draw as usual", () => {
  assert.equal(F.decide(null, perm("A"), 0), "show");
});

test("while the answer call is out, every screen is held, even the prompt gone", () => {
  const f = F.start(perm("A"), { option: 1 }, 1000);
  for (const d of [perm("A"), perm("A2", ["echo h"]), UNKNOWN, null, perm("B", ["rm x"], { title: "Create file" })]) assert.equal(F.decide(f, d, 1500), "hold");
  assert.equal(F.deadline(f), 1000 + 20000);
});

test("after the call: the prompt gone collapses; in-between screens of the same prompt hold until the wait ends", () => {
  const f = F.returned(F.start(perm("A"), { option: 2 }, 1000), 1400);
  assert.equal(F.deadline(f), 1400 + F.WAIT);
  assert.equal(F.decide(f, null, 1500), "gone");
  assert.equal(F.decide(f, perm("A"), 1500), "hold", "same fingerprint");
  assert.equal(F.decide(f, perm("A-half", ["ec"]), 1500), "hold", "same title and options, body mid-redraw");
  assert.equal(F.decide(f, UNKNOWN, 1500), "hold", "a frame this app cannot read");
  assert.equal(F.decide(f, null, 1400 + F.WAIT + 1), "gone");
});

test("a different prompt releases at once", () => {
  const f = F.returned(F.start(perm("A"), { option: 1 }, 0), 100);
  assert.equal(F.decide(f, perm("B", ["rm x"], { title: "Create file" }), 200), "release");
  const other = perm("C", ["echo hi"], { options: [{ n: 1, label: "Yes" }, { n: 2, label: "No" }] });
  assert.equal(F.decide(f, other, 200), "release", "same title, other options");
  assert.equal(F.decide(f, { kind: "question", fp: "Q", answerable: true, questions: [{ question: "Which?" }] }, 200), "release");
});

test("timeout: still the same prompt → failed (try again); an unreadable screen → show the real state", () => {
  const f = F.returned(F.start(perm("A"), { option: 1 }, 0), 100);
  const late = 100 + F.WAIT;
  assert.equal(F.decide(f, perm("A"), late), "failed");
  assert.equal(F.decide(f, perm("A-half", ["ec"]), late), "failed");
  assert.equal(F.decide(f, UNKNOWN, late), "release");
  assert.equal(F.FAILED, "Didn't go through, try again");
});

test("a call that never returns lets go after its limit", () => {
  const f = F.start(perm("A"), { option: 1 }, 0);
  assert.equal(F.decide(f, perm("A"), 20000), "failed");
  assert.equal(F.decide(f, null, 20000), "gone");
  assert.equal(F.decide(f, UNKNOWN, 20000), "release");
});

test("questions: the freeze keeps the card as clicked; another question's card releases", () => {
  const q = { kind: "question", fp: "Q1", answerable: true, questions: [{ question: "Which fruit?" }] };
  const f = F.returned(F.start(q, "send", 0), 2000);
  assert.equal(f.dialog, q);
  assert.equal(F.decide(f, q, 2100), "hold");
  assert.equal(F.decide(f, { ...q, fp: "Q1-moved", answerable: false }, 2100), "release");
  assert.equal(F.decide(f, null, 2100), "gone");
});

test("returned() stamps once and leaves an unfrozen card alone", () => {
  const f = F.returned(F.start(perm("A"), { option: 1 }, 0), 10);
  assert.equal(F.returned(f, 99).back, 10);
  assert.equal(F.returned(null, 5), null);
});

// The card wiring (card.js has no DOM tests here: the renderer runs no jsdom).
test("card.js freezes through CRAskFreeze on both doors, collapses once, respects reduced motion", () => {
  const card = fs.readFileSync(path.join(__dirname, "../src/renderer/card.js"), "utf8");
  assert.match(card, /CRAskFreeze\.decide\(f, rec\(k\)\.dialog \|\| null, Date\.now\(\)\)/);
  assert.match(card, /if \(v === "hold"\) return;/);
  assert.match(card, /prefers-reduced-motion: reduce/);
  assert.match(card, /askFrozen\[k\] \? askFrozen\[k\]\.dialog : rec\(k\)\.dialog/, "a pane rebuild while frozen draws the frozen card");
  for (const html of ["../src/renderer/index.html", "../src/phone/index.html"]) {
    const page = fs.readFileSync(path.join(__dirname, html), "utf8");
    assert.ok(page.indexOf("lib/askfreeze.js") > 0 && page.indexOf("lib/askfreeze.js") < page.indexOf("card.js"), html);
  }
});

test("a bare number in the composer answers the open prompt through the card's own click", () => {
  const p = perm("A");
  assert.deepEqual(F.digitAnswer(p, "1"), { answer: { option: 1 }, choice: { option: 1 } });
  assert.deepEqual(F.digitAnswer(p, " 3 \n"), { answer: { option: 3 }, choice: { option: 3 } });
  assert.deepEqual(F.digitAnswer(p, "4"), { error: "This prompt has no option 4." });
  const one = { kind: "question", fp: "Q", answerable: true, questions: [{ question: "Which?", multiSelect: false, options: [{ label: "A" }, { label: "B" }] }] };
  assert.deepEqual(F.digitAnswer(one, "2"), { answer: { answers: [{ pick: [1] }] }, choice: { q: 0, j: 1 } });
  assert.deepEqual(F.digitAnswer(one, "3"), { error: "This question has no option 3." });
  assert.match(F.digitAnswer({ ...one, questions: [{ ...one.questions[0], multiSelect: true }] }, "1").error, /Send answers/);
  assert.deepEqual(F.digitAnswer(UNKNOWN, "1"), { error: "Answer this one in the terminal." });
  assert.deepEqual(F.digitAnswer({ ...p, answerable: false }, "1"), { error: "Answer this one in the terminal." });
  assert.match(F.digitAnswer(null, "1", { needs: true }).error, /Still reading the prompt/);
  for (const t of ["1", "12", "0", "1.", "yes", "1 please"]) if (t !== "1") assert.equal(F.digitAnswer(p, t), null, t);
  assert.equal(F.digitAnswer(null, "1"), null, "no prompt: an ordinary message");
});

test("compose.js hands a bare number to the card before any send or hold", () => {
  const compose = fs.readFileSync(path.join(__dirname, "../src/renderer/compose.js"), "utf8");
  const at = compose.indexOf("composerAnswer(k, d.text)");
  assert.ok(at > 0 && at < compose.indexOf("(held[k] ||= []).push") && at < compose.indexOf("window.cr.send(k, text,"));
  const card = fs.readFileSync(path.join(__dirname, "../src/renderer/card.js"), "utf8");
  assert.match(card, /function composerAnswer\(k, text\) \{[\s\S]*?sendAnswer\(k, v\.answer, v\.choice\);/);
});

test("stand-in card: from needs-you until the pane is read, never after his own answer went out", () => {
  const needs = { status: "needs", needsKind: "question", since: 100, dialog: null };
  assert.equal(F.standIn(needs), "question");
  assert.equal(F.standIn({ ...needs, needsKind: "permission" }), "permission");
  assert.equal(F.standIn({ ...needs, dialog: { kind: "permission" } }), null, "the card itself replaces it");
  assert.equal(F.standIn({ ...needs, status: "working" }), null);
  assert.equal(F.standIn(needs, 100), null, "his answer went out under this needs-you");
  assert.equal(F.standIn({ ...needs, since: 200 }, 100), "question", "a new needs-you shows it again");
});

test("card.js draws the stand-in in the card's own slot and eases its height into the card", () => {
  const card = fs.readFileSync(path.join(__dirname, "../src/renderer/card.js"), "utf8");
  assert.match(card, /if \(!d\) return placeholderHtml\(k\);/);
  assert.match(card, /CRAskFreeze\.standIn\(rec\(k\), askAnswered\[k\]\)/);
  assert.match(card, /if \(wasWait && el\.querySelector\("\.ask:not\(\.ask-wait\)"\)\) easeHeight\(el, h0\);/);
  assert.match(card, /askAnswered\[k\] = rec\(k\)\.since;/);
});

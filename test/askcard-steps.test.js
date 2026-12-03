"use strict";
// A card of several questions: one at a time, step chips, a Review step (card.js askStepsHtml; his yes 1:35 PM CST
// 2026-12-01). card.js is loaded into a bare context (no DOM): its html functions and its three document listeners
// are driven with stand-in events, so a click here runs the page's own handler.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const F = require("../src/lib/askfreeze");

const SRC = path.join(__dirname, "../src");
const Q4 = () => ({ kind: "question", fp: "Q4", answerable: true, questions: [
  { header: "Scope", question: "Which houses first?", multiSelect: false, options: [{ label: "All houses", description: "Every one" }, { label: "Long term only" }] },
  { header: "Timing", question: "When should it go out?", multiSelect: false, options: [{ label: "Day before" }, { label: "Morning of" }] },
  { header: "", question: "Which extras?", multiSelect: true, options: [{ label: "Map" }, { label: "Photo" }, { label: "Gate code" }] },
  { header: "Fallback", question: "No code on file?", multiSelect: false, options: [{ label: "Skip" }, { label: "Ask office" }] },
] });

// The page, as far as card.js touches it: one lane "g", one slot whose innerHTML the card writes.
function page(dialog) {
  const on = {}, slot = { innerHTML: "", querySelector: () => null, contains: () => false, getBoundingClientRect: () => ({ height: 0 }) };
  const sent = [];
  const ctx = {
    document: { addEventListener: (t, f) => { on[t] = f; }, querySelector: (sel) => (sel.startsWith("[data-ask=") ? slot : null), activeElement: null },
    CSS: { escape: (s) => s }, window: { cr: { answer: async (k, fp, a) => { sent.push(a); return { ok: true }; } } },
    esc: (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])),
    rec: () => ({ dialog, status: "needs", since: 1 }), byKey: { g: { letter: "G" } }, say: () => {},
    setTimeout: () => 0, clearTimeout: () => {}, setInterval: () => 0, clearInterval: () => {}, Date,
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(SRC, "lib/askfreeze.js"), "utf8"), ctx);
  vm.runInContext(fs.readFileSync(path.join(SRC, "renderer/card.js"), "utf8"), ctx);
  const run = (code) => vm.runInContext(code, ctx);
  // An event whose target answers closest() for the pane and for one data attribute.
  const target = (attr, data) => ({ dataset: data, closest: (sel) => (sel === "[data-pane]" ? { dataset: { pane: "g" } } : sel === `[${attr}]` ? target(attr, data) : null) });
  const click = (attr, data) => on.click({ target: target(attr, data) });
  const html = () => { run(`drawAsk("g", true)`); return slot.innerHTML; };
  return { run, click, html, on, sent, slot, state: () => run(`asks.g`) };
}
const cur = (h) => (h.match(/<div class="ask-pane[^"]* cur">[\s\S]*?(?=<div class="ask-pane|<div class="ask-foot)/) || [""])[0];

test("the steps' words: a name per question, what counts as answered, the answer as Review shows it", () => {
  const q = Q4().questions;
  assert.equal(F.stepName(q[0], 0), "Scope");
  assert.equal(F.stepName(q[2], 2), "Question 3", "no header: its number");
  assert.equal(F.answeredAt(q[0], new Set(), ""), false);
  assert.equal(F.answeredAt(q[0], new Set(), "  "), false);
  assert.equal(F.answeredAt(q[0], new Set([1]), ""), true);
  assert.equal(F.answeredAt(q[0], new Set(), "mine"), true);
  assert.equal(F.answeredAt(q[2], new Set(), "typed"), false, "a pick-any question has no typed answer");
  assert.equal(F.answerText(q[0], new Set([1]), ""), "Long term only");
  assert.equal(F.answerText(q[0], new Set([1]), " my own "), "my own", "the typed answer wins, as in answersFrom");
  assert.equal(F.answerText(q[2], new Set([2, 0]), "x"), "Map, Gate code", "in the card's order");
  assert.equal(F.answerText(q[0], new Set(), ""), "");
});

test("a step move never leaves the card: Review only where this app can answer", () => {
  assert.equal(F.stepAt(4, 4, true), 4);
  assert.equal(F.stepAt(4, 9, true), 4);
  assert.equal(F.stepAt(4, 4, false), 3, "answered in the terminal: no Review");
  assert.equal(F.stepAt(4, -2, true), 0);
  assert.equal(F.stepAt(4, "x", true), 0);
  assert.equal(F.stepAt(4, undefined, true), 0);
});

test("four questions open on the first one, with five chips, Dismiss first in the foot and no Send", () => {
  const h = page(Q4()).html();
  assert.match(h, /^<div class="ask ask-stepped">/);
  assert.match(h, /<b>G<\/b> has 4 questions<\/span><span class="ask-count">1 of 4<\/span>/);
  assert.equal((h.match(/class="ask-step[ "]/g) || []).length, 5);
  assert.match(h, /class="ask-step cur" data-ans-go="0" aria-current="step">Scope</);
  assert.match(h, /data-ans-go="2">Question 3</);
  assert.match(h, /data-ans-go="4">Review</);
  assert.equal((h.match(/class="ask-pane[^"]* cur"/g) || []).length, 1, "one step on screen");
  assert.equal((h.match(/ inert>/g) || []).length, 4, "the others cannot be reached");
  assert.match(cur(h), /Which houses first\?/);
  assert.match(h, /<div class="ask-foot ask-foot-steps"><button class="btn quiet ask-drop" data-ans-dismiss="g"/, "Dismiss leads the foot");
  assert.match(h, /<button class="btn primary" data-ans-go="1">Next<\/button><\/div><\/div>$/);
  assert.doesNotMatch(cur(h) + h.slice(h.indexOf("ask-foot")), /data-ans-send|>Back</, "no Send and no Back on the first step");
});

test("a pick moves on; a pick-any question waits for Next; the last question's button says Review", () => {
  const p = page(Q4()); p.html();
  p.click("data-ans-q", { ansQ: "0", ansJ: "1" });
  assert.equal(p.state().at, 1);
  let h = p.slot.innerHTML;
  assert.match(h, /class="ask-step done" data-ans-go="0">Scope</, "the answered step is checked");
  assert.match(h, /<span class="ask-count">2 of 4</);
  assert.match(cur(h), /When should it go out\?/);
  assert.match(h, /data-ans-go="0">Back<\/button><button class="btn primary" data-ans-go="2">Next</);
  assert.equal(p.sent.length, 0, "nothing is sent by a pick");
  p.click("data-ans-q", { ansQ: "1", ansJ: "0" });
  p.click("data-ans-q", { ansQ: "2", ansJ: "0" }); p.click("data-ans-q", { ansQ: "2", ansJ: "2" });
  assert.equal(p.state().at, 2, "pick any: stays");
  assert.match(cur(p.slot.innerHTML), /Pick any/);
  p.click("data-ans-go", { ansGo: "3" });
  assert.match(p.slot.innerHTML, /data-ans-go="4">Review<\/button><\/div><\/div>$/);
});

test("Review lists every answer; Send answers is live only when all are answered, and sends what the old card sent", async () => {
  const p = page(Q4()); p.html();
  p.click("data-ans-q", { ansQ: "0", ansJ: "1" });
  p.click("data-ans-q", { ansQ: "1", ansJ: "0" });
  p.click("data-ans-go", { ansGo: "4" });
  let h = p.slot.innerHTML;
  assert.match(h, /<span class="ask-count">Review</);
  assert.match(cur(h), /<dt>Scope<\/dt><dd>Long term only<\/dd><dt>Timing<\/dt><dd>Day before<\/dd><dt>Question 3<\/dt><dd class="none">Not answered yet<\/dd><dt>Fallback<\/dt><dd class="none">Not answered yet<\/dd>/);
  assert.match(h, /data-ans-go="3">Back<\/button><button class="btn primary" data-ans-send="g" disabled>Send answers</);
  p.click("data-ans-send", {});
  assert.equal(p.sent.length, 0, "not while one is unanswered");
  p.click("data-ans-q", { ansQ: "2", ansJ: "1" });
  // A typed answer: the input handler takes the field's value; Return is Next.
  p.state().other[3] = "Call the owner"; p.state().at = 3;
  p.on.keydown({ key: "Enter", isComposing: false, preventDefault() {}, target: { dataset: { ansOther: "3" }, closest: (sel) => (sel === "[data-ans-other]" ? { dataset: { ansOther: "3" }, closest: () => ({ dataset: { pane: "g" } }) } : null) } });
  assert.equal(p.state().at, 4, "Return in the typed field moves on");
  h = p.slot.innerHTML;
  assert.match(cur(h), /<dt>Fallback<\/dt><dd>Call the owner<\/dd>/);
  assert.match(h, /data-ans-send="g">Send answers</);
  p.click("data-ans-send", {});
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(JSON.parse(JSON.stringify(p.sent)), [{ answers: [{ pick: [1] }, { pick: [0] }, { pick: [1] }, { other: "Call the owner" }] }]);
});

test("Dismiss works from any step; a frozen card takes no step", async () => {
  const p = page(Q4()); p.html();
  p.click("data-ans-go", { ansGo: "2" });
  p.click("data-ans-dismiss", {});
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(JSON.parse(JSON.stringify(p.sent)), [{ dismiss: true }]);
  p.click("data-ans-go", { ansGo: "0" });
  assert.equal(p.state().at, 2, "frozen while the answer goes out");
});

test("a card this app cannot answer still steps, for reading: no Review, no Dismiss, no typed field", () => {
  const p = page({ ...Q4(), answerable: false });
  let h = p.html();
  assert.equal((h.match(/class="ask-step[ "]/g) || []).length, 4);
  assert.doesNotMatch(h, /Review|data-ans-dismiss|data-ans-other|data-ans-send/);
  assert.match(h, /Answer this one in the terminal\./);
  p.click("data-ans-go", { ansGo: "3" });
  h = p.slot.innerHTML;
  assert.match(cur(h), /No code on file\?/);
  assert.match(h, /data-ans-go="2">Back<\/button><\/div><\/div>$/, "the last one has no Next");
  p.click("data-ans-q", { ansQ: "3", ansJ: "0" });
  assert.equal(p.state().picks[3].size, 0, "and no pick is taken");
});

test("one question keeps the card it had: no chips, the pick answers at once", async () => {
  const d = Q4(); d.questions.length = 1;
  const p = page(d), h = p.html();
  assert.doesNotMatch(h, /ask-stepped|ask-step|ask-foot-steps/);
  assert.match(h, /class="ask-block"/);
  p.click("data-ans-q", { ansQ: "0", ansJ: "0" });
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(JSON.parse(JSON.stringify(p.sent)), [{ answers: [{ pick: [0] }] }]);
});

test("both doors style the stepped card: one grid cell for every step, only the question area scrolls", () => {
  const css = fs.readFileSync(path.join(SRC, "renderer/styles.css"), "utf8");
  assert.match(css, /\.ask\.ask-stepped \{ overflow: hidden; \}/);
  assert.match(css, /\.ask-stack \{ display: grid;[^}]*overflow-y: auto; \}/);
  assert.match(css, /\.ask-pane \{ grid-area: 1 \/ 1;[^}]*visibility: hidden; \}/);
  assert.match(css, /\.ask-foot-steps \.ask-drop \{ margin-right: auto; \}/);
  assert.match(css, /\.ask-tight \.ask-pane:not\(\.cur\) \{ display: none; \}/, "a pane too short for the tallest step: only the step on screen takes room");
  const card = fs.readFileSync(path.join(SRC, "renderer/card.js"), "utf8");
  assert.equal((card.match(/el\.innerHTML = askHtml\(k\);\n\s+fitSteps\(el\);/g) || []).length, 2, "after every draw of the card, the frozen one too");
  assert.match(fs.readFileSync(path.join(SRC, "phone/phone.css"), "utf8"), /\.phone \.ask\.ask-stepped \{ max-height:/);
});

// Page scripts share one global scope: a second `function stepsHtml` here once replaced the chat's own (chat.js).
test("no function in card.js shares its name with another script on the page", () => {
  const names = (f) => [...fs.readFileSync(f, "utf8").matchAll(/^(?:async )?function (\w+)/gm)].map((m) => m[1]);
  const mine = new Set(names(path.join(SRC, "renderer/card.js")));
  for (const dir of ["renderer", "phone"]) for (const f of fs.readdirSync(path.join(SRC, dir))) {
    if (!f.endsWith(".js") || f === "card.js") continue;
    for (const n of names(path.join(SRC, dir, f))) assert.ok(!mine.has(n), `${n} is also declared in ${dir}/${f}`);
  }
});

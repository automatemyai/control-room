"use strict";
// A note in the chat (SPEC "Notes" › In the chat): what is sent, read back as a card, and drawn; and the circles' letters.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
const Notes = require("../src/lib/notes"), Btn = require("../src/lib/buttontag"), U = require("../src/lib/ui"), Fold = require("../src/lib/fold");

const LANE = { id: "n21", kind: "lane", lane: "A", text: 'No late fee on "Example St".' };
const MINE = { id: "n3", kind: "mine", text: "Line one\n\nLine two" };
const MAIL = { ...MINE, text: "Email: Roof quote", thread: { id: "1a2b3c4d-0000-4000-8000-00000000abcd" } };

test("noteOf reads back exactly what Notes sends, with and without his words", () => {
  assert.deepEqual(Btn.noteOf("Note", Notes.forLane(MINE)), { from: "you", text: MINE.text, word: "" });
  assert.deepEqual(Btn.noteOf("Note", Notes.forLane(MINE, "Start\nhere")), { from: "you", text: MINE.text, word: "Start here" });
  assert.deepEqual(Btn.noteOf("Note", Notes.forLane(MAIL, "Answer it")), { from: "you", text: MAIL.text, word: "Answer it" });
  assert.deepEqual(Btn.noteOf("Note done", Notes.doneText(LANE)), { from: "lane", text: LANE.text, word: "" });
  assert.deepEqual(Btn.noteOf("Note done", Notes.doneText(LANE, "Look\nat this")), { from: "lane", text: LANE.text, word: "Look\nat this" });
  assert.equal(Btn.noteOf("Broadcast", Notes.doneText(LANE)), null);
  assert.equal(Btn.noteOf("Note done", "some later shape"), null);
});

test("fold: a note carries its card, waiting or arrived; any other message carries none", () => {
  const button = { name: "Note", his: true }, text = Notes.forLane(MINE, "Hi");
  const b = Fold.fold([{ kind: "user", id: "u1", ts: 5, text, images: 0, button }, { kind: "user", id: "u2", ts: 6, text: "typed", images: 0 }], {});
  assert.deepEqual(b.map((x) => [x.type, x.card && x.card.word]), [["user", "Hi"], ["user", undefined]]);
  const p = Fold.fold([], { pending: [{ at: 1, text: Notes.doneText(LANE), button: { name: "Note done", his: false } }] });
  assert.deepEqual([p[0].type, p[0].card.from], ["sent", "lane"]);
});

function draw(card, who, opened = []) {
  const src = fs.readFileSync(path.join(__dirname, "../src/renderer/chat.js"), "utf8");
  const part = src.slice(src.indexOf("const NB_SVG"), src.indexOf("function blockHtml("));
  const ctx = vm.createContext({ CRUi: U, expanded: new Set(opened), md: (t) => `<p>${t}</p>`, esc: (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;") });
  vm.runInContext(part, ctx);
  return ctx.noteCardHtml({ id: "u1", card }, who);
}
test("the card: only his own words get a bubble; Done says so; a long note has See more", () => {
  const who = { letter: "A", name: "Data Ingest" };
  const done = draw({ from: "lane", text: "a <b>", word: "" }, who);
  assert.ok(done.includes("Note from Data Ingest") && done.includes("Done</span>") && done.includes("a &lt;b>") && !done.includes("nb-say") && !done.includes("data-x"));
  const said = draw({ from: "lane", text: "a", word: "Look" }, who);
  assert.ok(said.includes('nb-say md"><p>Look</p>') && !said.includes("Done</span>"));
  const long = { from: "you", text: "word ".repeat(100), word: "" };
  assert.ok(draw(long, who).includes("See more") && draw(long, who).includes("nb-cut"));
  assert.ok(draw(long, who, ["u1:n"]).includes("See less") && !draw(long, who, ["u1:n"]).includes("nb-cut"));
  assert.ok(!draw({ from: "you", text: "short", word: "" }, who).includes("See more"));
});

test("circles: an agent's letter, else two from its name; never one a lane could own", () => {
  const m = (name, letter) => U.mark({ name, letter });
  assert.deepEqual([m("Books", "F"), m("Integrator"), m("Researcher"), m("Assistant", ""), m("fixer"), m("LBC Giving"), m("P"), U.mark(null)], ["F", "In", "Re", "As", "Fi", "LG", "P", "?"]);
  assert.deepEqual(U.filterAgents([{ key: "Assistant", name: "Assistant" }], "a").length, 1);
});

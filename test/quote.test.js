"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const Q = require("../src/lib/quote");

test("quoteLines turns a selection into Markdown quote lines", () => {
  assert.equal(Q.quoteLines("one\ntwo"), "> one\n> two");
  assert.equal(Q.quoteLines("  a  \r\n\n\n\nb c "), "> a\n>\n> b c");
  assert.equal(Q.quoteLines("   \n "), "");
  assert.equal(Q.quoteLines(null), "");
});

test("a huge selection is cut, not sent as a wall", () => {
  const q = Q.quoteLines("x".repeat(Q.MAX_CHARS + 500));
  assert.ok(q.length < Q.MAX_CHARS + 10);
  assert.ok(q.endsWith(" …"));
});

test("withQuote puts the quote under what he typed, then a blank line for his question", () => {
  assert.equal(Q.withQuote("", "hello"), "> hello\n\n");
  assert.equal(Q.withQuote("why?  \n", "hello"), "why?\n\n> hello\n\n");
  assert.equal(Q.withQuote("keep", "  "), null); // nothing to quote: the draft is left alone
});

const view = { top: 0, bottom: 800, left: 0, right: 400 };
test("place: above the selection on the Mac, under it on the phone, flipped when there is no room", () => {
  const mid = { top: 300, bottom: 340, left: 100, right: 300 };
  assert.deepEqual(Q.place(mid, view, { w: 120, h: 30 }), { left: 140, top: 262 });
  assert.equal(Q.place(mid, view, { touch: true, w: 120, h: 30 }).top, 340 + 8 + 18);
  assert.equal(Q.place({ top: 2, bottom: 20, left: 0, right: 50 }, view, { w: 120, h: 30 }).top, 28); // no room above
  assert.equal(Q.place({ top: 760, bottom: 790, left: 0, right: 50 }, view, { touch: true, w: 120, h: 30 }).top, 722); // no room below
  assert.equal(Q.place({ top: 300, bottom: 320, left: 0, right: 20 }, view, { w: 120, h: 30 }).left, 8); // kept inside
});

test("both doors load the quote helper and the button, after compose.js (setDraftText, draft)", () => {
  for (const [page, pre] of [["renderer/index.html", ""], ["phone/index.html", "/"]]) {
    const html = fs.readFileSync(path.join(__dirname, "..", "src", page), "utf8");
    const i = (s) => html.indexOf(`<script src="${s}"></script>`);
    const lib = pre ? "/lib/quote.js" : "../lib/quote.js";
    assert.ok(i(pre + "compose.js") >= 0 && i(lib) > i(pre + "compose.js") && i(pre + "quoteask.js") > i(lib), page);
  }
  const ask = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "quoteask.js"), "utf8");
  assert.match(ask, /setDraftText\(p\.k, next\)/); // fills the box, never sends
  assert.doesNotMatch(ask, /sendDraft/);
  assert.match(ask, /mousedown", \(e\) => e\.preventDefault\(\)/); // the Mac keeps the selection on press
});

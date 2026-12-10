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

// ---------- the button itself, run in a vm with a fake page ----------
const vm = require("vm");
const ASK = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "quoteask.js"), "utf8");

function page({ phone }) {
  const mkEl = (tag) => {
    const on = {};
    const el = { tagName: tag.toUpperCase(), nodeType: 1, className: "", hidden: false, style: {}, kids: [], attrs: {}, isConnected: false, offsetWidth: 300, offsetHeight: 34,
      setAttribute(k, v) { el.attrs[k] = v; }, append(...k) { el.kids.push(...k); },
      addEventListener(t, f) { on[t] = f; }, fire(t) { const e = { preventDefault() {}, stopPropagation() {} }; return on[t] && on[t](e); } };
    return el;
  };
  const docOn = {}, fills = [], toasts = [], copies = [], frames = [];
  const log = { dataset: { log: "H" }, contains: () => false, getBoundingClientRect: () => ({ top: 0, bottom: 800, left: 0, right: 390 }) };
  const turn = (plain, withChrome) => {
    const cls = new Set(), t = { reads: 0, classList: { add: (c) => cls.add(c), remove: (c) => cls.delete(c) },
      get innerText() { t.reads++; return cls.has("qa-plain") ? plain : withChrome; } };
    return t;
  };
  const node = (t) => ({ nodeType: 3, parentElement: { closest: (sel) => (sel === "[data-log]" ? log : sel === ".turn" ? t : null) } });
  let sel = null;
  const ctx = {
    window: phone ? { CR_PHONE: true, cr: { copy: async (x) => { copies.push(x); return { ok: true }; } } } : {},
    document: { createElement: mkEl, addEventListener: (t, f) => { docOn[t] = f; }, activeElement: null, querySelector: () => ({}),
      body: { appendChild: (el) => { el.isConnected = true; ctx.floated = el; } } },
    getSelection: () => sel, matchMedia: () => ({ matches: !!phone }), requestAnimationFrame: (f) => { frames.push(f); return frames.length; },
    addEventListener() {}, innerHeight: 800, innerWidth: 390, CSS: { escape: (x) => x }, CRQuote: Q,
    draft: () => ({ text: "" }), setDraftText: (k, text) => fills.push([k, text]), showToast: (text) => toasts.push(text),
    setTimeout, clearTimeout, Promise,
  };
  vm.runInNewContext(ASK, ctx);
  const select = (text, a, b) => {
    sel = text == null ? null : { isCollapsed: false, rangeCount: 1, anchorNode: node(a), focusNode: node(b), toString: () => text,
      getRangeAt: () => ({ getBoundingClientRect: () => ({ top: 300, bottom: 320, left: 100, right: 160 }) }), removeAllRanges() { sel = null; } };
    docOn.selectionchange(); frames.splice(0).forEach((f) => f());
  };
  return { ctx, turn, select, fills, toasts, copies };
}

test("G9, the phone: a selection inside one message offers Ask about this, Copy message and Quote message in one pill", async () => {
  const p = page({ phone: true }), t = p.turn("Whole message.\n\n\n\nSecond line.", "Whole message.\nCopy\nSecond line.\nSending…");
  p.select("message", t, t);
  const pill = p.ctx.floated, [ask, copy, quote] = pill.kids;
  assert.equal(pill.className, "quote-ask quote-seg");
  assert.deepEqual(pill.kids.map((b) => b.textContent), ["Ask about this", "Copy message", "Quote message"]);
  assert.equal(pill.hidden, false); assert.equal(copy.hidden, false); assert.equal(quote.hidden, false);
  assert.equal(pill.style.top, 320 + 8 + 18 + "px", "under the selection, clear of its end handle");
  p.select("message.", t, t);
  assert.equal(t.reads, 1, "a moving selection in the same message reads it once");

  quote.fire("click");
  assert.deepEqual(p.fills, [["H", "> Whole message.\n>\n> Second line.\n\n"]], "the whole message, without its buttons and status line; never sent");
  assert.equal(pill.hidden, true);

  p.select("Whole", t, t);
  copy.fire("click");
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(p.copies, ["Whole message.\n\nSecond line."]);
  assert.deepEqual(p.toasts, ["Message copied"]);

  p.select("Second", t, t);
  ask.fire("click");
  assert.deepEqual(p.fills[1], ["H", "> Second\n\n"], "Ask about this still quotes only the selection");
});

test("G9: a selection across two messages keeps only Ask about this", () => {
  const p = page({ phone: true }), a = p.turn("One.", "One."), b = p.turn("Two.", "Two.");
  p.select("One.\nTwo.", a, b);
  const [ask, copy, quote] = p.ctx.floated.kids;
  assert.equal(ask.hidden, false); assert.equal(copy.hidden, true); assert.equal(quote.hidden, true);
  copy.fire("click"); quote.fire("click");
  assert.deepEqual(p.copies, []);
  assert.deepEqual(p.fills, [], "a hidden Quote message fills nothing");
  ask.fire("click");
  assert.deepEqual(p.fills, [["H", "> One.\n> Two.\n\n"]]);
});

test("G9: the Mac keeps its one button, and never reads the message", () => {
  const p = page({ phone: false }), t = p.turn("Whole.", "Whole.");
  p.select("Whole", t, t);
  const btn = p.ctx.floated;
  assert.equal(btn.tagName, "BUTTON"); assert.equal(btn.className, "quote-ask"); assert.equal(btn.kids.length, 0);
  assert.equal(btn.style.top, 300 - 8 - 34 + "px", "above the selection");
  assert.equal(t.reads, 0);
  btn.fire("click");
  assert.deepEqual(p.fills, [["H", "> Whole\n\n"]]);
});

test("G9: the one read of a message hides its buttons, cards and status lines", () => {
  const css = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "styles.css"), "utf8");
  const rule = css.split("\n").find((l) => l.startsWith(".turn.qa-plain"));
  for (const part of ["button", ".heldnote", ".heldfail", ".imgnote", ".mf", ".fc-list", ".cb-head", ".cb-run", ".ed-card"]) assert.ok(rule.includes(part), part);
  assert.match(rule, /display: none !important/);
});

"use strict";
// Values to copy (SPEC "Values to copy"): which paragraphs and list items are one inline code span (lib/codevalue.js),
// and md.js's value boxes: only slots this render made become boxes, so raw HTML in a lane's message can't fake one.
// md.js runs in a bare vm context with the real marked and a pass-through DOMPurify stub that records its options.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { marked } = require("marked");
const CV = require("../src/lib/codevalue");

const SRC = path.join(__dirname, "..", "src");
const lex = (src) => marked.lexer(src, { gfm: true, breaks: true });
const para = (src) => CV.loneCode(lex(src)[0].tokens);
const items = (src) => lex(src).find((t) => t.type === "list").items.map((it) => CV.loneItemCode(it));
const ADDR = "acme-website@acme-maintenance-123456.iam.gserviceaccount.com";

test("a paragraph that is only one inline code span is a value; mixed text is not", () => {
  assert.equal(para("`" + ADDR + "`"), ADDR);
  assert.equal(para("  `abc 123`  "), "abc 123");
  assert.equal(para("Share the folder with `" + ADDR + "` as a Viewer"), null);
  assert.equal(para("`a` `b`"), null);
  assert.equal(para("`a`."), null);
  assert.equal(para("**`a`**"), null);
  assert.equal(para("[`a`](https://example.com)"), null);
  assert.equal(para("`a`\n`b`"), null); // two lines (breaks on) are two values, not one
  assert.equal(para("plain words"), null);
  assert.equal(para("`` ` ``"), "`");
  assert.equal(CV.loneCode(null), null);
});

test("a list item that is only one inline code span is a value; tasks, nested lists and mixed items are not", () => {
  assert.deepEqual(items("- `abc`\n- the `abc` key\n- plain\n- `x` `y`"), ["abc", null, null, null]);
  assert.deepEqual(items("1. `one`\n\n2. `two`"), ["one", "two"]); // loose items: one paragraph each
  assert.deepEqual(items("- [ ] `abc`"), [null]);
  assert.deepEqual(items("- `abc`\n  - nested"), [null]);
  assert.equal(CV.loneItemCode(null), null);
});

function loadMd() {
  const opts = [];
  const ctx = {
    console, String, Number, Math, Map, Array, Object, RegExp, JSON, Error,
    marked,
    DOMPurify: { addHook() {}, sanitize: (html, o) => { opts.push(o); return html; } },
    CRShell: { isShellBlock: () => false, isProseBlock: () => false }, CRRunCard: { runGroups: () => [] },
    document: { createElement: () => { const t = { _h: "", content: { querySelectorAll: () => [] } };
      Object.defineProperty(t, "innerHTML", { get() { return this._h; }, set(v) { this._h = v; } }); return t; } },
    esc: (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])),
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(SRC, "lib/codevalue.js"), "utf8"), ctx);
  vm.runInContext(fs.readFileSync(path.join(SRC, "renderer/md.js"), "utf8"), ctx);
  return { md: (t, mine) => vm.runInContext("md", ctx)(t, mine), opts };
}

const boxes = (html) => [...html.matchAll(/<div class="cv"><code class="cv-val">([^<]*)<\/code><button class="cb-btn cv-copy" data-cv-copy/g)].map((m) => m[1]);

test("md draws a lone code paragraph or list item as a value box with Copy, other inline code as is", () => {
  const { md } = loadMd();
  const html = md("Share the folder with this address as a Viewer:\n\n`" + ADDR + "`\n\nThen open `Settings` and:\n\n- `key-one`\n- the `key-two` row");
  assert.deepEqual(boxes(html), [ADDR, "key-one"]);
  assert.match(html, /<p>Then open <code>Settings<\/code> and:<\/p>/);
  assert.match(html, /<li>the <code>key-two<\/code> row<\/li>/);
  assert.match(html, /<p>Share the folder with this address as a Viewer:<\/p>/);
  assert.doesNotMatch(html, /data-cv="/);
});

test("a value is escaped text in the box, never markup", () => {
  const { md } = loadMd();
  assert.deepEqual(boxes(md("`<img src=x onerror=alert(1)>`")), ["&lt;img src=x onerror=alert(1)&gt;"]);
});

test("lane HTML can't fake a value box: only this render's nonce makes one, and data-* stays forbidden", () => {
  const { md, opts } = loadMd();
  const html = md('<div data-cv="abc-0"></div>\n\n<div data-cv="0"></div>\n\nok\n\n`real`');
  assert.deepEqual(boxes(html), ["real"]);
  assert.doesNotMatch(html, /data-cv="/);
  // A code block holding the slot markup is text, not a slot.
  const code = md('```\n<div data-cv="x-0"></div>\n```');
  assert.deepEqual(boxes(code), []);
  const o = opts.at(-1);
  assert.equal(o.ALLOW_DATA_ATTR, false);
  assert.deepEqual([...o.ADD_ATTR], ["data-cb", "data-cv", "data-ci"]); // never data-cv-copy: the button exists only after sanitizing
  assert.ok(o.FORBID_TAGS.includes("button") && o.FORBID_ATTR.includes("class"));
});

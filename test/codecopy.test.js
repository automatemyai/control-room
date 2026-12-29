"use strict";
// Code-block Copy (SPEC "Run and Copy"): every fenced block's header carries Copy (icon + word) beside any Run, the code
// it copies is the block's text exactly, a click that ends a selection / a drag-scroll / a long press never copies
// (lib/codecopy.js bodyClickCopies), and reduced motion drops the pop. md.js runs in a bare vm context with the real
// marked, a pass-through DOMPurify and a tiny fake <template> that does what addCodeButtons asks of the DOM.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { marked } = require("marked");
const CC = require("../src/lib/codecopy");

const SRC = path.join(__dirname, "..", "src");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const unesc = (s) => s.replace(/&(amp|lt|gt|quot|#39);/g, (_m, e) => ({ amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'" }[e]));

// The fake DOM: a template whose content finds `pre[data-cb]` in its html; each pre can be wrapped (replaceWith + the
// wrapper's appendChild) and get a sibling before it; reading innerHTML back splices the result in.
function fakeDocument() {
  const el = () => ({ className: "", innerHTML: "", kids: [], appendChild(c) { this.kids.push(c); }, before(x) { this.prev = x; } });
  return { createElement(tag) {
    if (tag !== "template") return el();
    let html = "", pres = [];
    const t = { content: { querySelectorAll(sel) {
      if (sel !== "pre[data-cb]") return [];
      pres = [...html.matchAll(/<pre data-cb="([^"]*)">([\s\S]*?)<\/pre>/g)].map((m) => ({
        at: m.index, len: m[0].length, attr: m[1], inner: m[2], wrap: null,
        getAttribute() { return this.attr; }, removeAttribute() { this.attr = null; }, replaceWith(w) { this.wrap = w; },
      }));
      return pres;
    } } };
    Object.defineProperty(t, "innerHTML", {
      set(v) { html = String(v); pres = []; },
      get() {
        let out = html;
        for (const p of [...pres].reverse()) {
          const pre = `<pre${p.attr === null ? "" : ` data-cb="${p.attr}"`}>${p.inner}</pre>`;
          const w = p.wrap, before = w && w.prev ? `<div class="${w.prev.className}">${w.prev.innerHTML}</div>` : "";
          out = out.slice(0, p.at) + (w ? `${before}<div class="${w.className}">${w.innerHTML}${pre}</div>` : pre) + out.slice(p.at + p.len);
        }
        return out;
      },
    });
    return t;
  } };
}

function loadMd(isShell = () => false) {
  const ctx = {
    console, String, Number, Math, Map, Array, Object, RegExp, JSON, Error, marked, esc,
    DOMPurify: { addHook() {}, sanitize: (html) => html },
    CRShell: { isShellBlock: isShell, isProseBlock: require("../src/lib/shellcmd").isProseBlock }, CRRunCard: { runGroups: () => [] },
    document: fakeDocument(),
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(SRC, "lib/codevalue.js"), "utf8"), ctx);
  vm.runInContext(fs.readFileSync(path.join(SRC, "renderer/md.js"), "utf8"), ctx);
  return (t, mine) => vm.runInContext("md", ctx)(t, mine);
}

// Each code box: its header html and the code's text as the page would read it (pre.textContent).
const boxesOf = (html) => [...html.matchAll(/<div class="cb(?: cb-wrap)?"><div class="cb-head">([\s\S]*?)<\/div><\/div><pre><code>([\s\S]*?)<\/code><\/pre><\/div>/g)]
  .map((m) => ({ head: m[1], text: unesc(m[2]) }));
const COPY = /<button class="cb-btn cb-copy" data-cb-copy title="Copy code"><svg[^>]*>[\s\S]*?<\/svg><span class="cv-lbl">Copy<\/span><\/button>/;

test("a block of plain writing is marked to wrap, with the same header and the same text to copy; a command is not", () => {
  const md = loadMd((lang) => lang === "bash");
  const words = "Hello,\n\nCan you swing by the house on Main Street tomorrow and check the water heater? Thanks.";
  const html = md("Send this:\n\n```\n" + words + "\n```\n\n```bash\nnpm test\n```");
  const m = /<div class="cb cb-wrap"><div class="cb-head">([\s\S]*?)<\/div><\/div><pre><code>([\s\S]*?)<\/code><\/pre><\/div>/.exec(html);
  assert.ok(m, "the writing's box carries cb-wrap");
  assert.match(m[1], COPY);
  assert.equal(unesc(m[2]).replace(/\n$/, ""), words);
  assert.equal(boxesOf(html).length, 2);
  assert.equal((html.match(/<div class="cb">/g) || []).length, 1, "the command's box is a plain cb");
});

test("every fenced block gets a header with its language and Copy (icon + word); Run only where it is today", () => {
  const md = loadMd((lang) => lang === "bash");
  const html = md("Try:\n\n```bash\nnpm test\n```\n\nThen\n\n```js\nconst a = 1;\n```\n\n```\nplain\n```\n\nand `inline` stays.");
  const b = boxesOf(html);
  assert.equal(b.length, 3);
  for (const x of b) assert.match(x.head, COPY);
  // A block he can Run drops its "bash" label (ruled 2026-11-06 5:22 PM CST); others keep theirs.
  assert.deepEqual(b.map((x) => /<span class="cb-lang">([^<]*)<\/span>/.exec(x.head)[1]), ["", "js", ""]);
  assert.deepEqual(b.map((x) => /data-cb-run/.test(x.head)), [true, false, false]);
  assert.match(html, /and <code>inline<\/code> stays\./, "inline code spans are left as they are");
  // His own bubble: Copy too, never Run.
  const mine = boxesOf(md("```bash\nls\n```", true));
  assert.equal(mine.length, 1);
  assert.match(mine[0].head, COPY);
  assert.doesNotMatch(mine[0].head, /data-cb-run/);
});

test("the code a block copies is its source text exactly: no prompt added, no trailing newline, spacing kept", () => {
  const md = loadMd();
  const sources = [
    "echo \"hi\" && ls -la ~/x",
    "$ npm test\n$ git status",
    "  indented\n\ttabbed   \nlast",
    "<script>alert('x')</script> & \"quotes\"",
    "Tête-à-tête — 3:40 PM · ✓",
    "\nafter a blank first line",
  ];
  for (const s of sources) {
    const b = boxesOf(md("```\n" + s + "\n```"));
    assert.equal(b.length, 1, s);
    assert.equal(b[0].text, s);
    assert.ok(!b[0].text.endsWith("\n"));
  }
  // A lane's raw <pre> (no nonce of ours) gets no header and no Copy.
  assert.equal(boxesOf(md('<pre data-cb="abc-0"><code>x</code></pre>')).length, 0);
});

test("a plain click or tap on the code copies; a selection, double click, drag-scroll, long press or other button does not", () => {
  assert.equal(CC.bodyClickCopies({ button: 0, detail: 1, selection: "", pointer: "mouse", moved: 0 }), true);
  assert.equal(CC.bodyClickCopies({ pointer: "touch", moved: 6, heldMs: 120 }), true, "a finger drifts a little on a tap");
  assert.equal(CC.bodyClickCopies({}), true);
  // Mac: the click that ends a selection inside the block (he selects part of it) never copies.
  assert.equal(CC.bodyClickCopies({ pointer: "mouse", selection: "npm", moved: 40 }), false);
  assert.equal(CC.bodyClickCopies({ pointer: "mouse", selection: "npm" }), false, "a selection alone is enough");
  assert.equal(CC.bodyClickCopies({ pointer: "mouse", selection: "   " }), true, "whitespace is no selection");
  assert.equal(CC.bodyClickCopies({ pointer: "mouse", moved: 5 }), false);
  assert.equal(CC.bodyClickCopies({ detail: 2 }), false, "double click selects a word");
  assert.equal(CC.bodyClickCopies({ button: 2 }), false);
  // Phone: a drag-scroll is never a tap.
  assert.equal(CC.bodyClickCopies({ pointer: "touch", moved: 30 }), false);
  assert.equal(CC.bodyClickCopies({ pointer: "touch", moved: 2, scrolled: true }), false);
  assert.equal(CC.bodyClickCopies({ pointer: "touch", heldMs: CC.LONG_PRESS_MS }), false, "a long press starts a selection");
  assert.equal(CC.bodyClickCopies({ pointer: "mouse", heldMs: 2000 }), true, "a slow mouse click still copies");
});

test("Copied feedback: 1.5 s hold, a border flash, a pop under 200 ms, and no animation under reduced motion", () => {
  const on = CC.copiedFeedback(false), off = CC.copiedFeedback(true);
  assert.equal(on.holdMs, 1500);
  assert.ok(on.flashMs > 0 && on.flashMs <= on.holdMs);
  assert.ok(on.pop && on.pop.dur <= 200 && on.pop.frames.length === 2);
  assert.equal(off.pop, null);
  assert.equal(off.holdMs, on.holdMs, "reduced motion still shows Copied for the same time");
  // The CSS flash fades only when motion is allowed.
  const css = fs.readFileSync(path.join(SRC, "renderer/styles.css"), "utf8");
  assert.match(css, /\.cb-copied \{ border-color: var\(--mint\)/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{ \.md \.cb, \.md \.cv \{ transition: none; \} \}/);
});

test("both doors load the copy rules before the page code that uses them", () => {
  for (const [page, pre] of [["renderer/index.html", "../lib/"], ["phone/index.html", "/lib/"]]) {
    const h = fs.readFileSync(path.join(SRC, page), "utf8");
    const at = h.indexOf(`<script src="${pre}codecopy.js"></script>`), run = h.search(/<script src="\/?run\.js"><\/script>/);
    assert.ok(at > 0 && run > at, page);
  }
});

// His 2:24 PM CST 2026-11-30 report: an email signature's code pasted to a lane drew as a stripped table in his bubble.
test("his own bubble shows pasted HTML as the text he typed; a lane's reply still draws its HTML", () => {
  const md = loadMd(() => false);
  const sig = "<div data-x=\"true\">\n    <table width=\"320\">\n        <tr>\n\n            <td>the user</td>\n\n        </tr>\n    </table>\n</div>";
  const mine = md("First:\n\n" + sig + "\n\nThanks", true);
  const b = boxesOf(mine);
  assert.equal(b.length, 1, "one code block, not a table plus stray indented blocks");
  assert.equal(b[0].text, sig);
  assert.doesNotMatch(mine, /<table|<td/);
  assert.match(mine, /<p>First:<\/p>/);
  assert.match(mine, /<p>Thanks<\/p>/);
  // HTML inside a sentence is escaped where it sits.
  const inline = md("is this true? <table role=\"x\"><td>Alex</td></table> ok", true);
  assert.doesNotMatch(inline, /<table|<td/);
  assert.match(inline, /&lt;table role=&quot;x&quot;&gt;&lt;td&gt;Alex&lt;\/td&gt;&lt;\/table&gt; ok/);
  // His double-tilde strike and his fenced code still work through the lexer + parser path.
  assert.match(md("~~gone~~ and ~/a ~/b", true), /<del>gone<\/del> and ~\/a ~\/b/);
  assert.equal(boxesOf(md("```js\nconst a = 1;\n```", true)).length, 1);
  // A lane's message is unchanged.
  assert.match(md(sig, false), /<table width="320">/);
});

"use strict";
// Each page loads its scripts as classic <script> tags, which share one global scope. Two files declaring the same
// top-level const/let/class stop the second file at load ("Identifier has already been declared"); this happened
// twice on 2026-11-05 (stepsHtml, api) and no test saw it. Two top-level functions of one name do not fail: the
// later one silently replaces the earlier, so those are caught by name.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const SRC = path.join(__dirname, "..", "src");
const PAGES = [
  { html: "renderer/index.html", base: "renderer", root: null },
  { html: "phone/index.html", base: "phone", root: "renderer" },
  { html: "phone/signin.html", base: "phone", root: "renderer" },
  { html: "phone/offline.html", base: "phone", root: "renderer" },
];

// The page's script files in load order. The phone server serves "/x.js" from renderer and "/lib", "/phone" as named.
function scriptsOf(page) {
  const html = fs.readFileSync(path.join(SRC, page.html), "utf8");
  return [...html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)].map((m) => {
    const src = m[1];
    if (src.startsWith("/")) {
      const rel = src.slice(1);
      return path.join(SRC, /^(lib|phone)\//.test(rel) ? rel : path.join(page.root, rel));
    }
    return path.join(SRC, page.base, src);
  });
}

for (const page of PAGES) {
  test(`${page.html}: no two scripts declare the same top-level name`, () => {
    const files = scriptsOf(page);
    for (const f of files) assert.ok(fs.existsSync(f), `${page.html} loads ${path.relative(SRC, f)}, which does not exist`);
    // One script holding every file in order: a clash between files is then an early SyntaxError naming the identifier.
    const whole = files.map((f) => fs.readFileSync(f, "utf8").replace(/^#!.*\n/, "")).join("\n;\n");
    assert.doesNotThrow(() => new vm.Script(whole, { filename: page.html }), (e) => `${page.html}: ${e.message}`);
    const owner = new Map();
    for (const f of files) {
      if (f.includes(`${path.sep}vendor${path.sep}`)) continue;
      for (const m of fs.readFileSync(f, "utf8").matchAll(/^(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/gm)) {
        const was = owner.get(m[1]);
        assert.ok(!was || was === f, `${page.html}: function ${m[1]} is declared in both ${path.relative(SRC, was || "")} and ${path.relative(SRC, f)}`);
        owner.set(m[1], f);
      }
    }
  });
}

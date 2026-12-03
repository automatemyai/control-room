"use strict";
// Every page loads its scripts as classic <script> tags, which share one global scope: two files declaring the same
// top-level name either throw (const/let/class) or silently replace the earlier one (function). It happened twice
// (SPEC "Owed and open", test gap). Vendor bundles are left out.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const SRC = path.join(__dirname, "..", "src");
const PAGES = ["renderer/index.html", "phone/index.html", "phone/offline.html", "phone/signin.html"];

function fileOf(page, src) {
  if (src.includes("vendor/")) return null;
  if (!src.startsWith("/")) return path.join(SRC, path.dirname(page), src);
  const rel = src.slice(1);
  return path.join(SRC, /^(lib|phone)\//.test(rel) ? rel : "renderer/" + rel);
}

// A file wrapped in a block ("{ // block scope") or an IIFE declares nothing global except what it assigns on purpose.
const wrapped = (code) => {
  const first = code.split("\n").find((l) => l.trim() && !/^\s*(\/\/|\/\*|\*|"use strict")/.test(l)) || "";
  return /^(?:\{|\(function|\(\(\) =>|\(async)/.test(first);
};
const topNames = (code) => wrapped(code) ? [] : [...code.matchAll(/^(?:async\s+)?(?:function\*?|const|let|var|class)\s+([A-Za-z_$][\w$]*)/gm)].map((m) => m[1]);

for (const page of PAGES) {
  test(`${page}: no two scripts declare the same top-level name`, () => {
    const html = fs.readFileSync(path.join(SRC, page), "utf8");
    const seen = new Map(), clashes = [];
    for (const [, src] of html.matchAll(/<script[^>]*\bsrc="([^"]+)"/g)) {
      const file = fileOf(page, src);
      if (!file) continue;
      assert.ok(fs.existsSync(file), "script exists: " + src);
      for (const name of new Set(topNames(fs.readFileSync(file, "utf8")))) {
        if (seen.has(name)) clashes.push(`${name}: ${seen.get(name)} and ${src}`);
        else seen.set(name, src);
      }
    }
    assert.deepEqual(clashes, []);
  });
}

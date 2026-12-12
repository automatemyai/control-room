"use strict";
// The ring spinner's three sizes (SPEC § Spinners): every stylesheet rule that sizes a .spin picks 10 px / 1.5 px,
// 14 px / 2 px or 18 px / 2 px, and nothing else; the eight-spoke mark is 20 px. A new place must pick one of them.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const SRC = path.join(__dirname, "..", "src");
const sheets = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? (e.name === "vendor" || e.name === "node_modules" ? [] : sheets(path.join(dir, e.name)))
    : e.name.endsWith(".css") ? [path.join(dir, e.name)] : []);
const STROKE = { 10: "1.5px", 14: "2px", 18: "2px" };

test("every ring spinner is one of the three sizes, with that size's stroke", () => {
  let sized = 0;
  for (const file of sheets(SRC)) {
    const css = fs.readFileSync(file, "utf8");
    for (const m of css.matchAll(/([^{}]*\.spin(?![-\w])[^{}]*)\{([^}]*)\}/g)) {
      const [, sel, body] = m;
      const w = /(?:^|[;\s])width:\s*([\d.]+)px/.exec(body);
      if (!w) continue;
      const where = `${path.relative(SRC, file)} :: ${sel.trim()}`;
      if (/\.spokes/.test(sel)) { assert.equal(w[1], "20", where); continue; }
      sized++;
      assert.ok(STROKE[w[1]], `${where} is ${w[1]}px`);
      assert.match(body, new RegExp(`height:\\s*${w[1]}px`), where);
      const bw = /border-width:\s*([\d.]+px)/.exec(body) || /border:\s*([\d.]+px)/.exec(body);
      if (w[1] === "10") assert.ok(!bw || bw[1] === "1.5px", where);
      else assert.equal(bw && bw[1], STROKE[w[1]], where);
    }
  }
  assert.ok(sized >= 8, "the rules were found");
});

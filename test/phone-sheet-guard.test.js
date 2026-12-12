"use strict";
// While a phone sheet is open, nothing behind it takes a touch (a report 2026-12-12).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", "src", "phone", f), "utf8");
const SHEETS = '.menu.settings-menu, .menu.confirm, .menu.psheet';

test("the screen behind Settings takes no touch", () => {
  assert.ok(read("phone.css").includes("body.phone:has(> .menu.settings-menu) > .app { pointer-events: none; }"));
});

test("the row swipe and the edge swipe do not start while a sheet is open", () => {
  const swipe = read("swipe.js"), back = read("swipeback.js");
  const guard = `document.querySelector("${SHEETS}")`;
  assert.ok(swipe.includes(`if (${guard}) { g = null; return; }`));
  assert.ok(swipe.indexOf(guard) < swipe.indexOf('e.target.closest?.("#rows [data-ag]")'), "before the row is read");
  assert.ok(back.includes(`if (${guard}) return;`));
  assert.ok(back.indexOf(guard) < back.indexOf("const over ="), "before any drag is set up");
});

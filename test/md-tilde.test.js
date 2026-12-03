"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");

// md.js's strikethrough rule, run against the vendored marked: only ~~double~~ strikes; a pasted path never does.
test("strikethrough needs double tildes; ~/paths in a pasted command stay plain", () => {
  const { marked } = require("../src/renderer/vendor/marked.umd.js");
  const src = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "md.js"), "utf8");
  const block = src.slice(src.indexOf("const MD_DEL_RE"), src.indexOf("marked.use({ renderer:"));
  new Function("marked", block)(marked);
  const p = (s) => marked.parse(s, { gfm: true, breaks: true, async: false });
  assert.doesNotMatch(p("cd ~/.local/otp-migration\nD=\"$HOME/Library/Mobile Documents/com~apple~CloudDocs\""), /<del>/);
  assert.doesNotMatch(p("a ~b~ c"), /<del>/);
  assert.match(p("~~gone~~ ok"), /<del>gone<\/del> ok/);
});

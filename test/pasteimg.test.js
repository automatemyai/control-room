"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const P = require("../src/lib/pasteimg");

const PNG = "iVBORw0KGgo=";

test("one <img> with only a link: nothing to attach, and the alt text is not an ordinary paste", () => {
  const html = `<meta charset='utf-8'><img src="https://voice.example.com/a/i/91705?s=3" alt="An attached image"/>`;
  assert.deepEqual(P.pastedImage(html, "An attached image"), { kind: "link" });
  assert.deepEqual(P.pastedImage(html, ""), { kind: "link" });
  assert.deepEqual(P.pastedImage(`<html><body><!--StartFragment--><img alt='x &amp; y' src=https://a.example/b.png><!--EndFragment--></body></html>`, "x & y"), { kind: "link" });
});

test("an inline picture attaches with its type and a name", () => {
  assert.deepEqual(P.pastedImage(`<img src="data:image/png;base64,${PNG}" alt="">`, ""), { kind: "data", mime: "image/png", b64: PNG, name: "pasted.png" });
  assert.equal(P.pastedImage(`<img src="data:image/jpeg;base64,${PNG}">`, "").name, "pasted.jpg");
  assert.deepEqual(P.pastedImage(`<img src="data:image/svg+xml;base64,${PNG}">`, ""), { kind: "link" }); // never an SVG
  assert.deepEqual(P.pastedImage(`<img src="data:image/png;base64,${"A".repeat(Math.ceil(P.MAX_BYTES / 0.75) + 8)}">`, ""), { kind: "link" });
});

test("any other paste is left alone", () => {
  assert.equal(P.pastedImage("", "hello"), null);
  assert.equal(P.pastedImage(null, null), null);
  assert.equal(P.pastedImage(`<p>Look: <img src="https://a.example/b.png" alt="pic"></p>`, "Look:"), null);
  assert.equal(P.pastedImage(`<img src="https://a.example/b.png" alt="pic">`, "his own words"), null);
  assert.equal(P.pastedImage(`<img src="https://a.example/1.png"><img src="https://a.example/2.png">`, ""), null);
  assert.equal(P.pastedImage(`<img alt="no src">`, ""), null);
  assert.equal(P.pastedImage(`<b>bold</b>`, "bold"), null);
});

test("both doors load it before compose.js; the paste handler keeps files first and never types the alt", () => {
  for (const [page, lib, comp] of [["renderer/index.html", "../lib/pasteimg.js", "compose.js"], ["phone/index.html", "/lib/pasteimg.js", "/compose.js"]]) {
    const html = fs.readFileSync(path.join(__dirname, "..", "src", page), "utf8");
    const i = (s) => html.indexOf(`<script src="${s}"></script>`);
    assert.ok(i(lib) >= 0 && i(lib) < i(comp), page);
  }
  const c = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "compose.js"), "utf8");
  const h = c.slice(c.indexOf('document.addEventListener("paste"'), c.indexOf("// Files dropped anywhere"));
  assert.ok(h.indexOf("clipboardData?.files?.length") < h.indexOf("CRPasteImg.pastedImage"));
  assert.match(h, /if \(!pi\) return;\n  e\.preventDefault\(\);/);
  assert.match(h, /say\(ta\.dataset\.ta, CRPasteImg\.LINK_ONLY\)/);
  assert.doesNotMatch(h, /fetch\(/);
});

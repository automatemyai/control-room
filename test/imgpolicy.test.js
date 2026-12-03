"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

// Pages load no image from a remote host: an add-on that shows one fetches it in main and hands the page a data: link.
test("neither door's page policy lets an image load from a remote host", () => {
  for (const f of ["src/renderer/index.html", "src/main/phone/server.js"]) {
    const m = /img-src ([^;"]*)/.exec(fs.readFileSync(path.join(__dirname, "..", f), "utf8"));
    assert.ok(m, f);
    assert.doesNotMatch(m[1], /https?:|wss?:|\*/, f);
  }
});

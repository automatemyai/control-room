"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { safeName, promptPath } = require("../src/main/uploads");

test("upload names are reduced to safe characters; only a path with a space is quoted", () => {
  assert.equal(safeName("/Users/x/Desktop/Owner Statement (Oct).pdf"), "Owner-Statement-Oct-.pdf");
  assert.equal(safeName("../../etc/passwd"), "passwd");
  assert.equal(safeName(".hidden"), "hidden");
  assert.equal(safeName(""), "file");
  assert.equal(promptPath("/a/b.pdf"), "/a/b.pdf");
  assert.equal(promptPath("/a b/c.pdf"), '"/a b/c.pdf"');
});

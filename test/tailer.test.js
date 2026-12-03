"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { LineTailer } = require("../src/lib/tailer");

test("reads only appended complete lines, resumes, and handles truncation", async () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "cr-tail-")), "e.jsonl");
  fs.writeFileSync(f, "old1\nold2\n");
  const t = new LineTailer(f, { tailBytes: 7 }); // window starts mid "old1"... drops the partial first line
  assert.deepEqual((await t.poll()).lines, ["old2"]);
  fs.appendFileSync(f, "new1\npart");
  assert.deepEqual((await t.poll()).lines, ["new1"]);
  assert.equal(t.committedOffset, fs.statSync(f).size - 4);
  fs.appendFileSync(f, "ial é\n");
  assert.deepEqual((await t.poll()).lines, ["partial é"]);
  fs.writeFileSync(f, "fresh\n");
  const r = await t.poll();
  assert.equal(r.reset, true);
  assert.deepEqual(r.lines, ["fresh"]);
  const resumed = new LineTailer(f, { offset: 0 });
  assert.deepEqual((await resumed.poll()).lines, ["fresh"]);
});

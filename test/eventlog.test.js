"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { openEventLog } = require("../src/lib/eventlog");

const tmpLog = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "cr-evlog-")), "events.jsonl");

test("rotation: a hook line appended between the size check and the rename is still read, before the new file's", async () => {
  const f = tmpLog();
  fs.writeFileSync(f, "a".repeat(100) + "\n");
  const read = fs.statSync(f).size;
  let clock = 0;
  const log = openEventLog(f, { offset: read, rotateBytes: 50, drainMs: 1000, now: () => clock,
    beforeRename: () => fs.appendFileSync(f, '{"raced":1}\n') });
  assert.equal(log.rotated, true);
  assert.ok(fs.existsSync(f.replace(/\.jsonl$/, ".1.jsonl")));
  fs.appendFileSync(f, '{"fresh":1}\n'); // the next hook writes the new file
  assert.deepEqual((await log.poll()).lines, ['{"raced":1}', '{"fresh":1}']);
  assert.equal(log.committedOffset, fs.statSync(f).size, "the saved offset is the new file's");
});

test("rotation: a hook that had the old file open across the rename is read too, until the drain window ends", async () => {
  const f = tmpLog();
  fs.writeFileSync(f, "b".repeat(100) + "\n");
  let clock = 0;
  const log = openEventLog(f, { offset: fs.statSync(f).size, rotateBytes: 50, drainMs: 1000, now: () => clock });
  const old = f.replace(/\.jsonl$/, ".1.jsonl");
  assert.deepEqual((await log.poll()).lines, []);
  fs.appendFileSync(old, '{"late":1}\n'); // a write through a file opened before the rename
  clock = 500;
  assert.deepEqual((await log.poll()).lines, ['{"late":1}']);
  clock = 1000;
  fs.appendFileSync(old, '{"last":1}\n');
  assert.deepEqual((await log.poll()).lines, ['{"last":1}'], "one last read when the window closes");
  fs.appendFileSync(old, '{"after":1}\n');
  fs.appendFileSync(f, '{"new":1}\n');
  assert.deepEqual((await log.poll()).lines, ['{"new":1}'], "the rotated file is dropped after that");
});

test("no rotation when small, or not read to the end (the unread lines stay in place)", async () => {
  const f = tmpLog();
  fs.writeFileSync(f, "x\ny\n");
  const small = openEventLog(f, { offset: 2, rotateBytes: 50 });
  assert.equal(small.rotated, false);
  assert.deepEqual((await small.poll()).lines, ["y"]);
  fs.writeFileSync(f, "c".repeat(100) + "\nunread\n");
  const behind = openEventLog(f, { offset: 101, rotateBytes: 50 });
  assert.equal(behind.rotated, false);
  assert.deepEqual((await behind.poll()).lines, ["unread"]);
  const none = openEventLog(path.join(path.dirname(f), "missing.jsonl"), { offset: 0, rotateBytes: 50 });
  assert.deepEqual((await none.poll()).lines, []);
});

"use strict";
// main's feeding-leaderboard store (src/main/aquarium-fed.js): counts land in one JSON file, written through a temp
// file with the replaced store kept as .bak; a torn or emptied file reads back from whichever copy holds more; bad
// counts are skipped one by one; the window's old tally is added once.
const test = require("node:test");
const assert = require("node:assert/strict");
require("../src/lib/aquarium").setAssign(require("./fixtures/fish.json"));   // config fish, as the sample roster has it
const fs = require("fs");
const os = require("os");
const path = require("path");
const A = require("../src/lib/aquarium");
const { createFed } = require("../src/main/aquarium-fed");

const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "cr-fed-")), "nested", "aquarium-fed.json");
const AT = Date.parse("2026-11-13T20:10:00Z");   // 2:10 PM CST

test("eat counts into the file; a restart reads it back", () => {
  const file = tmp(), fed = createFed({ file, delay: 0, now: () => AT });
  const s = fed.eat({ A: 3, B: 1 });
  assert.deepEqual([s.fish.A.all, s.fish.A.day, s.fish.A.last, s.fish.B.all], [3, "2026-11-13", AT, 1]);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.equal(A.fedTotal(createFed({ file }).get()), 4);
});

test("bad counts are skipped by themselves", () => {
  const fed = createFed({ file: tmp(), delay: 0, now: () => AT });
  fed.eat({ A: 2, B: -1, C: 1.5, D: 51, E: "3", "": 1 });
  assert.deepEqual(Object.keys(fed.get().fish), ["A"]);
  for (const bad of [null, 5, "x", [1]]) fed.eat(bad);
  assert.equal(A.fedTotal(fed.get()), 2);
});

test("a torn or emptied store reads back from the copy that holds more", () => {
  const file = tmp(), fed = createFed({ file, delay: 0, now: () => AT });
  fed.eat({ A: 5 }); fed.eat({ A: 1 });   // the second write keeps the first as .bak
  assert.equal(A.fedTotal(JSON.parse(fs.readFileSync(file + ".bak", "utf8")).fish ? A.fedStore(JSON.parse(fs.readFileSync(file + ".bak", "utf8"))) : null), 5);
  fs.writeFileSync(file, "{\"v\":2,\"fish\":{\"A\":{\"al");   // torn
  assert.equal(A.fedTotal(createFed({ file }).get()), 5);
  fs.writeFileSync(file, JSON.stringify({ v: 2, imported: true, fish: {} }));   // emptied
  const back = createFed({ file, delay: 0, now: () => AT });
  assert.deepEqual([A.fedTotal(back.get()), back.get().imported], [5, true]);
  back.eat({ A: 1 });   // an emptied store never replaces the good .bak
  assert.equal(A.fedTotal(A.fedStore(JSON.parse(fs.readFileSync(file + ".bak", "utf8")))), 5);
  assert.equal(A.fedTotal(createFed({ file }).get()), 6);
});

test("the window's old tally is added once", () => {
  const file = tmp(), fed = createFed({ file, delay: 0, now: () => AT });
  fed.eat({ A: 1 });
  const old = { v: 1, day: "2026-11-13", today: { A: 3 }, all: { A: 90, B: 71 } };
  assert.equal(A.fedTotal(fed.importOld(old)), 162);
  assert.equal(A.fedTotal(fed.importOld(old)), 162);
  const again = createFed({ file });
  assert.deepEqual([again.get().imported, A.fedTotal(again.importOld(old))], [true, 162]);
});

test("writes are gathered: several eats, one write on flush", () => {
  const file = tmp(), fed = createFed({ file, delay: 60000, now: () => AT });
  fed.eat({ A: 1 }); fed.eat({ A: 1 });
  assert.equal(fs.existsSync(file), false);
  assert.equal(fed.flush(), true);
  assert.equal(A.fedTotal(createFed({ file }).get()), 2);
});

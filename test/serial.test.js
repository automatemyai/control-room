"use strict";
// Polls never overlap (sweep 2026-11-21: pollDialogs ran from three callbacks around its 300 ms guard; pollTmux had none).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { serial } = require("../src/lib/serial");

const tick = () => new Promise((r) => setImmediate(r));

test("a tick during a run is skipped; a request during a run runs once after it", async () => {
  let running = 0, most = 0, runs = 0, release = [];
  const s = serial(() => new Promise((r) => { running++; runs++; most = Math.max(most, running); release.push(() => { running--; r(); }); }));
  s.tick(); s.tick(); s.request(); s.request();
  assert.equal(runs, 1);
  release.shift()(); await tick(); await tick();
  assert.equal(runs, 2, "the requests coalesce into one rerun");
  s.tick();
  assert.equal(runs, 2, "a tick while the rerun goes is skipped");
  release.shift()(); await tick(); await tick();
  assert.equal(s.busy, false);
  assert.equal(most, 1, "never two at once");
});

test("a throw or a rejection is reported and frees the guard", async () => {
  const errs = [];
  let n = 0;
  const s = serial(() => { n++; if (n === 1) throw new Error("sync"); return Promise.reject(new Error("async")); }, (e) => errs.push(e.message));
  s.tick(); await tick(); await tick();
  s.request(); await tick(); await tick();
  assert.deepEqual(errs, ["sync", "async"]);
  assert.equal(s.busy, false);
});

test("main.js: every pollDialogs and pollTmux after start goes through its guard", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "src", "main", "main.js"), "utf8");
  const bare = src.split("\n").filter((l) => /\bpoll(Dialogs|Tmux)\(\)/.test(l) && !/async function poll/.test(l) && !/= serial\(\(\) => poll/.test(l));
  assert.deepEqual(bare.map((l) => l.trim()), ["await pollTmux(); // pane ids must be known before replaying events"]);
  assert.match(src, /setInterval\(\(\) => tmuxPoll\.tick\(\), 2000\)/);
  assert.match(src, /setInterval\(\(\) => dialogPoll\.tick\(\), 300\)/);
});

test("main.js: only a failed tmux list marks tmux down", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "src", "main", "main.js"), "utf8");
  const body = src.slice(src.indexOf("async function pollTmux()"), src.indexOf("// A chat shows on app open"));
  const down = body.indexOf("tmuxOk = false");
  assert.ok(down > 0);
  assert.ok(body.lastIndexOf("list-panes", down) > 0 && body.indexOf("tmuxOk = true") > down, "the down branch belongs to the list-panes read");
});

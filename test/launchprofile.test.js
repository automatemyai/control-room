"use strict";
// main/launchprofile.js (SPEC § Start button › Launch profile): which --settings file and env a launch carries.
const test = require("node:test");
const assert = require("node:assert/strict");
const { createLaunchProfile } = require("../src/main/launchprofile");

function make({ template = null, lean = null, out = "", fail = null, files = [] } = {}) {
  const runs = [], logs = [];
  const p = createLaunchProfile({ home: "/h", template, lean,
    run: async (argv) => { runs.push(argv); if (fail) throw new Error(fail); return out; },
    exists: (f) => files.includes(f), log: (l) => logs.push(l) });
  return { p, runs, logs };
}

test("a row's own settings wins (~ expanded); the command is not run", async () => {
  const m = make({ template: ["node", "/s.mjs", "{KEY}"], files: ["/h/.p/a.json"] });
  assert.deepEqual(await m.p.of({ key: "a", settings: "~/.p/a.json", env: { M: "1" } }), { env: { M: "1" }, settings: "/h/.p/a.json" });
  assert.equal(m.runs.length, 0);
});

test("the template runs with the key upper case; its last line is the file", async () => {
  const m = make({ template: ["node", "/s.mjs", "--path", "{KEY}"], out: "note\n/h/prof/fixer.json\n", files: ["/h/prof/fixer.json"] });
  assert.deepEqual(await m.p.of({ key: "Fixer" }), { settings: "/h/prof/fixer.json" });
  assert.deepEqual(m.runs, [["node", "/s.mjs", "--path", "FIXER"]]);
  assert.equal(m.logs.length, 0);
});

test("empty output = no --settings, nothing logged", async () => {
  const m = make({ template: ["x"], out: "\n" });
  assert.deepEqual(await m.p.of({ key: "a", env: { M: "1" } }), { env: { M: "1" } });
  assert.equal(m.logs.length, 0);
});

test("a failed command, a missing file or a relative path: launched without --settings, logged, env kept", async () => {
  for (const o of [{ fail: "exit 1" }, { out: "/h/nope.json" }, { out: "rel.json", files: ["rel.json"] }]) {
    const m = make({ template: ["x", "{KEY}"], ...o });
    assert.deepEqual(await m.p.of({ key: "a", env: { M: "1" } }), { env: { M: "1" } });
    assert.equal(m.logs.length, 1);
    assert.match(m.logs[0], /without --settings/);
  }
  const m = make({ files: [] });
  assert.deepEqual(await m.p.of({ key: "a", settings: "/gone.json" }), {});
  assert.match(m.logs[0], /isn't there/);
});

test("no row (the keeper before its row exists) and no template: nothing", async () => {
  assert.deepEqual(await make().p.of(undefined), {});
  assert.deepEqual(await make().p.of({ key: "a" }), {});
});

test("want: what a launch would carry; null when the profile can't be read, with no log line", async () => {
  const ok = make({ template: ["p", "{KEY}"], out: "/s/lean.json\n", files: ["/s/lean.json"] });
  assert.deepEqual(await ok.p.want({ key: "a", env: { M: "1" } }), { env: { M: "1" }, settings: "/s/lean.json" });
  const none = make({ template: ["p", "{KEY}"], out: "" });
  assert.deepEqual(await none.p.want({ key: "a" }), { env: {}, settings: null });
  const bad = make({ template: ["p", "{KEY}"], fail: "boom" });
  assert.equal(await bad.p.want({ key: "a" }), null);
  assert.deepEqual(bad.logs, []);
  const gone = make({ template: ["p", "{KEY}"], out: "/s/gone.json" });
  assert.equal(await gone.p.want({ key: "a" }), null);
  assert.equal(await make().p.want({ key: "a", settings: "/x.json" }), null);
});

test("lean start: with no row settings and no command, the lean file; a command or a row's own still wins", async () => {
  const leanPath = "/h/.control-room/lean-settings.json", lean = () => leanPath;
  const m = make({ lean, files: [leanPath, "/x.json", "/s/p.json"], template: null });
  assert.deepEqual(await m.p.of({ key: "a" }), { settings: leanPath });
  assert.deepEqual(await m.p.want({ key: "a" }), { env: {}, settings: leanPath });
  assert.deepEqual(await m.p.of({ key: "a", settings: "/x.json" }), { settings: "/x.json" });
  const cmd = make({ lean, template: ["p", "{KEY}"], out: "/s/p.json", files: [leanPath, "/s/p.json"] });
  assert.deepEqual(await cmd.p.of({ key: "a" }), { settings: "/s/p.json" });
  const empty = make({ lean, template: ["p", "{KEY}"], out: "", files: [leanPath] });
  assert.deepEqual(await empty.p.of({ key: "a" }), {}, "the project's empty answer = no profile, not lean");
  const gone = make({ lean });
  assert.deepEqual(await gone.p.of({ key: "a" }), {});
  assert.match(gone.logs[0], /lean start file isn't there/);
  assert.equal(await gone.p.want({ key: "a" }), null, "unreadable: drift leaves it alone");
});

test("lean start per agent: the lean(key) answer picks each agent's file (mockups copy or not); null = no profile", async () => {
  const dir = "/h/.control-room", files = [`${dir}/lean-settings.json`, `${dir}/lean-mockups.json`];
  const lean = (key) => require("../src/lib/leanstart").fileFor({ on: true, enforce: true, mockups: ["W"] }, dir, key);
  const m = make({ lean, files });
  assert.deepEqual(await m.p.of({ key: "W" }), { settings: `${dir}/lean-mockups.json` });
  assert.deepEqual(await m.p.want({ key: "X" }), { env: {}, settings: `${dir}/lean-settings.json` });
  assert.deepEqual(await make({ lean: () => null, files }).p.of({ key: "W" }), {});
});

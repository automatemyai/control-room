"use strict";
// The move's rows and their door (src/lib/moveview.js, src/main/movedoor.js; SPEC "The move: the rows"), with fakes:
// no network, no image, no app.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { moveView, MOVE_CONFIRM, BACK_CONFIRM } = require("../src/lib/moveview");
const { createMoveDoor } = require("../src/main/movedoor");
const { menuModel } = require("../src/lib/menubar");
const Identity = require("../src/lib/identity");

const SHA = "a".repeat(64);
const release = (v, over = {}) => ({ tag_name: `v${v}`, assets: [{ name: `Switchboard-${v}.dmg`, browser_download_url: "https://x.test/s.dmg", size: 100, digest: `sha256:${SHA}` }], ...over });

function door(over = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cr-movedoor-")), workDir = path.join(root, "move-download"), log = [], seen = [];
  let said = null, inner = over.inner || "0.2.0";
  const d = { stamp: { release: { version: "0.2.0", feed: "https://x.test/old" } }, bundle: "/Applications/Control Room.app", offered: () => true, feed: "https://x.test/new", workDir,
    busy: () => "", check: async () => { log.push("check"); return { ready: true }; }, ask: async (q) => { log.push("ask " + q.buttons[0]); return true; },
    onChange: () => { const v = m.view(); seen.push(v && v.line); },
    fetchJson: async (u) => { log.push("feed " + u); return release("0.2.0"); },
    download: async (_u, file, { onBytes }) => { fs.writeFileSync(file, "dmg"); onBytes(50); onBytes(100); return SHA; },
    exec: async (cmd, args) => {
      log.push(cmd + (cmd === "hdiutil" ? " " + args[0] : ""));
      if (args[0] === "attach") fs.mkdirSync(path.join(args[args.length - 2], "Switchboard.app"));
      if (cmd === "ditto") { const r = path.join(args[1], "Contents", "Resources", "app"); fs.mkdirSync(r, { recursive: true }); fs.writeFileSync(path.join(r, "build.json"), JSON.stringify({ release: { version: inner, feed: "" } })); }
      return { stdout: "", stderr: "" };
    },
    move: { view: () => said, start: async (o) => { log.push("start " + path.relative(root, o.newApp)); assert.ok(fs.existsSync(o.newApp)); o.placed(); assert.ok(!fs.existsSync(workDir)); o.moving(); return { ok: true }; },
      again: () => { log.push("again"); return { ok: true }; }, goBack: () => { log.push("goBack"); return { ok: true }; } }, ...over };
  const m = createMoveDoor(d);
  return { m, log, seen, workDir, say: (s) => { said = s; } };
}

test("the click: asks, checks this Mac, gets the newest Switchboard from the new feed, hands it over", async () => {
  const { m, log, seen } = door();
  assert.equal(m.view().buttons[0].label, "Move");
  assert.deepEqual(await m.act("go"), { ok: true });
  assert.deepEqual(log, ["ask Move", "check", "feed https://x.test/new", "hdiutil attach", "ditto", "hdiutil detach", "start move-download/Switchboard.app"]);
  assert.deepEqual(seen, ["Checking this Mac…", "Downloading Switchboard… 0%", "Downloading Switchboard… 50%", "Downloading Switchboard… 100%", "Checking the download…", "Moving. Switchboard restarts by itself."]);
});

test("Cancel, or no answer, starts nothing and says nothing", async () => {
  for (const ask of [async () => false, async () => { throw new Error("closed"); }]) {
    const { m, log } = door({ ask });
    assert.deepEqual(await m.act("go"), { ok: false, cancelled: true });
    assert.deepEqual(log, []);
    assert.equal(m.view().buttons[0].label, "Move");
  }
});

test("each reason it stops is one sentence on the row, with Try Again, and the download is gone", async (t) => {
  const cases = {
    "an update under way": [{ busy: () => "An update is under way. Try again when it's done." }, /^An update is under way/],
    "this Mac isn't ready": [{ check: async () => ({ ready: false, fix: "Free up 2 GB on this Mac." }) }, /^Free up 2 GB on this Mac\.$/],
    "no answer from the feed": [{ fetchJson: async () => { throw new Error("getaddrinfo ENOTFOUND x"); } }, /download page didn't answer\. Nothing was changed\.$/],
    "nothing on the feed": [{ fetchJson: async () => release("0.2.0", { assets: [] }) }, /no Switchboard to download/],
    "an older Switchboard": [{ fetchJson: async () => release("0.1.9") }, /this app is newer/],
    "the download breaks off": [{ download: async () => { throw new Error("ECONNRESET"); } }, /download didn't finish/],
    "a wrong checksum": [{ download: async (_u, f) => { fs.writeFileSync(f, "x"); return "b".repeat(64); } }, /didn't arrive whole/],
    "another version inside": [{ inner: "0.1.0" }, /isn't the version/],
    "the switch refuses": [{ move: { view: () => null, start: async () => ({ ok: false, error: "The move stopped: the disk is full. Nothing was changed." }) } }, /disk is full/],
  };
  for (const [name, [over, why]] of Object.entries(cases)) await t.test(name, async () => {
    const { m, workDir } = door(over), r = await m.act("go");
    assert.equal(r.ok, false);
    assert.match(r.error, why);
    assert.doesNotMatch(r.error, /ENOTFOUND|ECONNRESET/);
    const v = m.view();
    assert.equal(v.line, r.error);
    assert.deepEqual(v.buttons, [{ act: "go", label: "Try Again" }]);
    assert.ok(!fs.existsSync(workDir));
  });
});

test("offered only where the setting says so, to a release still on the old identity", () => {
  assert.equal(door({ offered: () => false }).m.view(), null);
  assert.equal(door({ stamp: { id: "x" } }).m.view(), null, "a copy built from source is not offered it");
  assert.equal(door({ bundle: "/Applications/Switchboard.app" }).m.view(), null);
  assert.match(Identity.NEW.feed, /^https:\/\/api\.github\.com\/repos\/[^/]+\/switchboard\/releases\/latest$/);
});

test("Go Back and Check Again: only for a move that stopped short of finishing", async () => {
  const { m, log, say } = door({ bundle: "/Applications/Switchboard.app" });
  assert.equal((await m.act("back")).ok, false);
  say({ state: "taken", why: "x" });
  assert.deepEqual(m.view().buttons, []);
  assert.equal((await m.act("back")).ok, false);
  say({ state: "taken", why: "A hook command still names the old app.", stuck: true });
  assert.deepEqual(m.view().buttons.map((b) => b.act), ["again", "back"]);
  assert.equal(m.view().note, "A hook command still names the old app.");
  await m.act("again");
  assert.deepEqual(await m.act("back"), { ok: true });
  assert.deepEqual(log, ["again", "ask Go Back", "goBack"]);
  say({ state: "done" });
  assert.equal(m.view(), null);
  assert.equal((await m.act("constructor")).ok, false, "only the three named steps");
});

test("put back by the shell: the row says why", () => {
  const v = moveView({ offered: true, said: { state: "back", why: "Switchboard didn't start, so this Mac is back as it was. Nothing was changed." } });
  assert.match(v.line, /^Switchboard didn't start/);
  assert.equal(v.buttons[0].label, "Try Again");
});

test("the menu of a Mac with no window has the row; no other row changes", () => {
  const none = menuModel({}), v = moveView({ offered: true }), rows = menuModel({ move: v });
  assert.deepEqual(rows.filter((r) => r.id !== "move"), none);
  assert.deepEqual(rows.find((r) => r.id === "move"), { id: "move", label: "Move to Switchboard…", enabled: true, act: "go" });
  assert.equal(menuModel({ move: moveView({ offered: true, step: "download", pct: 5 }) }).find((r) => r.id === "move").enabled, false);
  for (const q of [MOVE_CONFIRM, BACK_CONFIRM]) assert.equal(q.buttons[1], "Cancel");
});

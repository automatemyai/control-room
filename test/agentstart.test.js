"use strict";
// main/agentstart.js (SPEC § Start button): the Start and trust steps against a fake tmux and a fake clock.
const test = require("node:test");
const assert = require("node:assert/strict");
const { createAgentStart, SCREEN_WAIT_MS } = require("../src/main/agentstart");

const RULE = "─".repeat(30);
const INPUT = `${RULE}\n❯ \n${RULE}\n  auto mode on`;
const TRUST = "Accessing workspace:\n/home/u/shop\n❯ 1. No, exit\n  2. Yes, I trust this folder";

function make({ roster = [{ key: "shop", dir: "~/shop" }, { key: "bare" }], running = false, claude = "/bin/claude", dir = true,
  history = false, session = true, windows = "", screens = [INPUT], keeper = null, launchOf } = {}) {
  const calls = [], paths = [];
  let t = 0, i = 0;
  const s = createAgentStart({
    roster, keeper, home: "/home/u", appDir: "/App", session: "cc",
    tmux: async (args, opts) => {
      calls.push(args);
      if (args[0] === "new-window" || args[0] === "new-session") paths.push(opts && opts.path);
      if (args[0] === "has-session") { if (!session) throw new Error("no session"); return ""; }
      if (args[0] === "list-windows") return windows;
      if (args[0] === "capture-pane") return screens[Math.min(i++, screens.length - 1)];
      return "";
    },
    findClaude: () => claude, isRunning: () => running, isDir: () => dir, hasHistory: () => history,
    onChange: () => {}, now: () => t, sleep: async (ms) => { t += ms; }, launchOf,
  });
  return { s, calls, paths, launch: () => calls.find((a) => a[0] === "new-window" || a[0] === "new-session") };
}

test("view: a card only for a row with a folder", () => {
  const { s } = make();
  assert.deepEqual(s.view("shop"), { phase: "", error: "", folder: "~/shop" });
  assert.equal(s.view("bare"), null);
  assert.equal(s.view("nope"), null);
});

test("start: a window named by its key in the expanded folder; ready when the input box shows", async () => {
  const { s, launch } = make();
  assert.deepEqual(await s.start("shop"), { ok: true });
  const l = launch();
  assert.ok(l.includes("shop") && l.includes("/home/u/shop"), JSON.stringify(l));
  assert.deepEqual(s.view("shop"), { phase: "", error: "", folder: "~/shop" });
});

test("start: the tmux command carries a full PATH, claude's folder first (a Finder-opened app has a bare one)", async () => {
  const { s, paths } = make({ claude: "/home/u/.local/bin/claude" });
  await s.start("shop");
  assert.equal(paths.length, 1);
  assert.match(paths[0], /^\/home\/u\/\.local\/bin:\/opt\/homebrew\/bin:/);
});

test("start: --continue when the folder has a past chat", async () => {
  const { s, launch } = make({ history: true });
  await s.start("shop");
  assert.ok(launch().some((a) => /--continue/.test(a)), JSON.stringify(launch()));
});

test("start refuses, with a line on the card, and launches nothing", async () => {
  for (const [o, re] of [[{ running: true }, /already running/], [{ claude: null }, /isn't installed/], [{ dir: false }, /folder isn't there/],
    [{ windows: "other\nshop" }, /tmux window named shop is open without Claude Code/]]) {
    const { s, launch } = make(o);
    const r = await s.start("shop");
    assert.equal(r.ok, false);
    assert.match(r.error, re);
    assert.match(s.view("shop").error, re);
    assert.equal(launch(), undefined);
  }
  assert.match((await make().s.start("bare")).error, /no folder/);
});

test("the trust screen: the card asks; only trust() presses, with the keys the screen shows", async () => {
  const { s, calls } = make({ screens: [TRUST, TRUST, INPUT] });
  assert.deepEqual(await s.start("shop"), { ok: true, trust: true });
  assert.equal(s.view("shop").phase, "trust");
  assert.equal(calls.filter((a) => a[0] === "send-keys").length, 0, "nothing pressed before the user's Yes");
  assert.deepEqual(await s.start("shop"), { ok: false, error: "It's already starting." });
  assert.deepEqual(await s.trust("shop"), { ok: true });
  assert.deepEqual(calls.filter((a) => a[0] === "send-keys").map((a) => a.slice(3)), [["Down"], ["Enter"]]);
  assert.equal(s.view("shop").phase, "");
});

test("trust with nothing asking, or a changed screen, presses nothing", async () => {
  assert.deepEqual(await make().s.trust("shop"), { ok: false, error: "Nothing is asking." });
  const { s, calls } = make({ screens: [TRUST, "something else"] });
  await s.start("shop");
  const r = await s.trust("shop");
  assert.match(r.error, /changed, so nothing was pressed/);
  assert.equal(calls.filter((a) => a[0] === "send-keys").length, 0);
});

test("no input box within the wait: the card shows the screen's last line", async () => {
  const { s } = make({ screens: ["loading\nStill thinking  "] });
  const r = await s.start("shop");
  assert.equal(r.ok, false);
  assert.match(r.error, /Its screen ends: "Still thinking"/);
  assert.ok(SCREEN_WAIT_MS >= 20000);
});

// 12-08: a lane started here came back with every tool loaded and its guards off.
test("start: the row's launch profile rides on the command; a failing lookup still starts it plainly", async () => {
  const a = make({ launchOf: async (k) => (k === "shop" ? { env: { SHOP_MARK: "1" }, settings: "/p/shop.json" } : {}) });
  assert.equal((await a.s.start("shop")).ok, true);
  assert.equal(a.launch().slice(-1)[0], "/usr/bin/env SHOP_MARK=1 /bin/claude --name shop --settings /p/shop.json");
  const b = make({ launchOf: async () => { throw new Error("boom"); } });
  assert.equal((await b.s.start("shop")).ok, true);
  assert.equal(b.launch().slice(-1)[0], "/bin/claude --name shop");
});

"use strict";
// The move's switch (SPEC "The move: the switch"): lib/move.js and main/move.js on scratch folders and fakes. Rung 1 of
// the rehearsal ladder: every step's failure branch leaves the old app's folders as they were. No app is opened, no
// launchd job touched, nothing outside the scratch folder written.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");
const H = require("../src/lib/home");
const M = require("../src/lib/move");
const { createMove, firstStart, flagApp } = require("../src/main/move");

const DEAD_PID = 999999; // above macOS's highest pid: never a live process
const NOW = 1800000000000;

// A scratch Mac: a home with the app's two folders as an unmoved Mac has them, and an Applications folder.
function mac() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cr-move-")));
  const home = path.join(root, "home"), appData = path.join(home, "Library", "Application Support"), apps = path.join(root, "Applications");
  const oldHome = path.join(home, H.OLD_HOME), oldData = path.join(appData, H.OLD_DATA);
  for (const d of [path.join(oldHome, "events"), path.join(oldData, "Cache"), path.join(oldData, "Local Storage"), apps, path.join(home, ".claude")]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(oldHome, "config.json"), '{"roster":[]}');
  fs.writeFileSync(path.join(oldHome, "events", "events.jsonl"), "one\n");
  fs.writeFileSync(path.join(oldData, "control-room-state.json"), '{"settings":{}}', { mode: 0o600 });
  fs.writeFileSync(path.join(oldData, "link-peers.json"), "[]", { mode: 0o600 });
  fs.writeFileSync(path.join(oldData, "Local Storage", "leveldb"), "page data");
  fs.writeFileSync(path.join(oldData, "Cache", "big"), "cache");
  fs.writeFileSync(path.join(oldData, "SingletonLock"), "lock");
  const from = path.join(apps, "Control Room.app"), to = path.join(apps, M.NEW_APP);
  for (const b of [from, to]) { fs.mkdirSync(path.join(b, "Contents", "Resources", "app"), { recursive: true }); fs.writeFileSync(path.join(b, "Contents", "Info.plist"), b); }
  const ticket = (over = {}) => ({ v: 1, state: "going", from, to, fromExec: path.join(from, "Contents", "MacOS", "Control Room"), at: NOW, pid: DEAD_PID, uid: 501, port: 1, paused: [], hidden: false, ...over });
  return { root, home, appData, apps, oldHome, oldData, newHome: path.join(home, H.NEW_HOME), newData: path.join(appData, H.NEW_DATA), from, to, ticket,
    appDir: (b) => path.join(b, "Contents", "Resources", "app") };
}
// Every file under dir with its bytes, as one comparable object (links as "→ target").
function tree(dir, base = dir, out = {}) {
  for (const n of fs.readdirSync(dir).sort()) {
    const p = path.join(dir, n), s = fs.lstatSync(p), rel = path.relative(base, p);
    if (s.isSymbolicLink()) out[rel] = "→ " + fs.readlinkSync(p); else if (s.isDirectory()) tree(p, base, out); else out[rel] = fs.readFileSync(p, "utf8");
  }
  return out;
}
const take = (m, over = {}) => M.takeIn({ home: m.home, appData: m.appData, bundle: m.to, version: "9.9.9", alive: () => false, now: () => NOW, ...over });

// ---------- the ticket ----------

test("the ticket: one line, read back whole; anything not whole reads as no ticket", () => {
  const m = mac();
  M.writeTicket(m.home, m.ticket());
  const text = fs.readFileSync(M.ticketFile(m.home), "utf8");
  assert.ok(text.includes('"state":"going"') && !text.includes("\n"), "the shell greps the state from one line");
  assert.equal(fs.statSync(M.ticketFile(m.home)).mode & 0o777, 0o600);
  assert.deepEqual(M.readTicket(m.home), m.ticket());
  for (const bad of [{ state: "gone" }, { to: "Switchboard.app" }, { to: m.from }, { pid: 1 }, { pid: "7; rm -rf ~" }, { port: 70000 }, { uid: -1 }, { at: "now" },
    { paused: [{ label: "x y", plist: "/a" }] }, { paused: [{ label: "x", plist: "a.plist" }] }, { from: "/a\nb.app" }]) {
    assert.equal(M.validTicket(m.ticket(bad)), false, JSON.stringify(bad));
    assert.throws(() => M.writeTicket(m.home, m.ticket(bad)));
    assert.equal(M.shellScript(m.ticket(bad), m), "", "nothing is run from a ticket that does not read whole");
  }
  fs.writeFileSync(M.ticketFile(m.home), "{not json");
  assert.equal(M.readTicket(m.home), null);
});

// ---------- step 2: the backup ----------

test("backup: the config and the settings folder's own files, never a cache or a lock; only the newest three stay", () => {
  const m = mac();
  const dest = M.backup({ home: m.home, appData: m.appData, stamp: 5 });
  assert.equal(dest, path.join(m.oldHome, M.BACKUPS, "5"));
  assert.deepEqual(Object.keys(tree(dest)), ["config.json", "settings/Local Storage/leveldb", "settings/control-room-state.json", "settings/link-peers.json"]);
  assert.equal(fs.statSync(path.join(dest, "settings", "link-peers.json")).mode & 0o777, 0o600, "a secret stays locked");
  for (const s of [6, 7, 8]) M.backup({ home: m.home, appData: m.appData, stamp: s });
  assert.deepEqual(fs.readdirSync(path.join(m.oldHome, M.BACKUPS)).sort(), ["6", "7", "8"]);
});

// ---------- step 7: the take-in ----------

test("take-in: both folders under their new names, marked last; the old settings folder untouched; the old path a link", () => {
  const m = mac();
  M.writeTicket(m.home, m.ticket());
  const before = tree(m.oldData);
  assert.deepEqual(take(m), { ok: true, took: true });
  assert.deepEqual(tree(m.oldData), before, "the settings folder is copied, never moved");
  assert.deepEqual(Object.keys(tree(m.newData)), ["Local Storage/leveldb", "control-room-state.json", "link-peers.json", H.MARK], "no cache, no lock");
  assert.equal(fs.statSync(path.join(m.newData, "link-peers.json")).mode & 0o777, 0o600);
  assert.equal(fs.readlinkSync(m.oldHome), H.NEW_HOME, "the old home path is a link to the new one");
  assert.equal(fs.readFileSync(path.join(m.oldHome, "config.json"), "utf8"), '{"roster":[]}', "a script that names the old path still reads");
  assert.equal(H.crHome(m.home), m.newHome);
  assert.equal(H.movedDataDir(m.appData), m.newData);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(m.newHome, H.MARK), "utf8")), { from: m.from, at: NOW, version: "9.9.9" });
  assert.equal(M.readTicket(m.home).state, "taken");
  assert.deepEqual(take(m), { ok: true, took: false }, "a second start takes nothing in again");
});

test("take-in: no ticket, another app's ticket, a ticket not waiting, a ticket past its time → nothing is touched", () => {
  for (const over of [null, { to: "/Applications/Other.app" }, { state: "taken" }, { state: "done" }, { state: "failed" }, { at: NOW - M.FRESH_MS - 1 }]) {
    const m = mac();
    if (over) M.writeTicket(m.home, m.ticket(over));
    const before = tree(m.home);
    assert.deepEqual(take(m), { ok: true, took: false }, JSON.stringify(over));
    assert.deepEqual(tree(m.home), before);
  }
});

test("take-in: every failure puts back what it changed and says why on the ticket", async (t) => {
  const same = (m, before) => { const now = tree(m.home); delete now[path.join(H.OLD_HOME, M.TICKET)]; delete before[path.join(H.OLD_HOME, M.TICKET)]; assert.deepEqual(now, before); };
  const cases = {
    "the old app still running": { over: { alive: () => true }, why: /still running/ },
    "the copy fails half way": { over: { cp: (from, to) => { fs.mkdirSync(to); fs.writeFileSync(path.join(to, "half"), "x"); throw new Error("disk full"); } }, why: /disk full/ },
    // The copy leaves a folder nothing can be written into: the home is already renamed and linked when the mark fails.
    "the mark cannot be written (after the home was renamed)": { over: { cp: (from, to) => fs.mkdirSync(to, { mode: 0o500 }) }, why: /^this Mac didn't allow the settings to be changed$/, raw: /EACCES/ },
  };
  for (const [name, c] of Object.entries(cases)) await t.test(name, () => {
    const m = mac();
    M.writeTicket(m.home, m.ticket());
    const before = tree(m.home);
    const r = take(m, c.over);
    assert.equal(r.ok, false);
    assert.match(r.error, c.why);
    same(m, before);
    assert.equal(fs.lstatSync(m.oldHome).isDirectory(), true, "the old home is a real folder again");
    assert.equal(H.crHome(m.home), m.oldHome);
    const tk = M.readTicket(m.home);
    assert.equal(tk.state, "failed");
    assert.match(tk.why, c.why);
    if (c.raw) assert.match(tk.raw, c.raw, "the raw line is kept for move.log"); else assert.equal(tk.raw, undefined);
  });
  await t.test("the home folder is missing", () => {
    const m = mac();
    M.writeTicket(m.home, m.ticket());
    const r = M.takeIn({ home: path.join(m.root, "nobody"), appData: m.appData, bundle: m.to });
    assert.deepEqual(r, { ok: true, took: false }, "no ticket to read there: not this start's move");
  });
});

test("take-in: a folder already under a new name with no mark is set aside, never deleted, and put back on a failure", () => {
  const m = mac();
  M.writeTicket(m.home, m.ticket());
  fs.mkdirSync(m.newData); fs.writeFileSync(path.join(m.newData, "theirs"), "other program");
  fs.mkdirSync(m.newHome); fs.writeFileSync(path.join(m.newHome, "theirs"), "other program");
  assert.equal(take(m, { alive: () => false, cp: () => { throw new Error("no"); } }).ok, false);
  assert.equal(fs.readFileSync(path.join(m.newData, "theirs"), "utf8"), "other program", "put back");
  assert.equal(fs.readFileSync(path.join(m.newHome, "theirs"), "utf8"), "other program");
  M.writeTicket(m.home, m.ticket());
  assert.deepEqual(take(m), { ok: true, took: true }, "a left-over folder never wedges the move");
  assert.equal(fs.readFileSync(path.join(m.newData + `.before-move-${NOW}`, "theirs"), "utf8"), "other program");
  assert.equal(fs.readFileSync(path.join(m.newHome + `.before-move-${NOW}`, "theirs"), "utf8"), "other program");
  assert.equal(fs.existsSync(path.join(m.newHome, "theirs")), false);
});

test("the gap: what a hook wrote into a re-made old folder is merged in (new file in, log lines added, the rest kept)", () => {
  const m = mac();
  const stray = path.join(m.root, "stray");
  fs.mkdirSync(path.join(stray, "events"), { recursive: true });
  fs.writeFileSync(path.join(stray, "events", "events.jsonl"), "two\n");
  fs.writeFileSync(path.join(stray, "events", "fresh.json"), "new");
  fs.writeFileSync(path.join(stray, "config.json"), "{}");
  M.mergeStray(stray, m.oldHome);
  assert.equal(fs.existsSync(stray), false);
  assert.equal(fs.readFileSync(path.join(m.oldHome, "events", "events.jsonl"), "utf8"), "one\ntwo\n");
  assert.equal(fs.readFileSync(path.join(m.oldHome, "events", "fresh.json"), "utf8"), "new");
  assert.equal(fs.readFileSync(path.join(m.oldHome, "config.json"), "utf8"), '{"roster":[]}', "the real settings file wins over a seconds-old one");
});

// ---------- steps 6 and R: the shell ----------

test("the shell: waits on THIS pid, opens the new app, then puts everything back unless it answers", () => {
  const m = mac();
  const t = m.ticket({ pid: 4242, port: 4180, paused: [{ label: "local.restarter", plist: "/Users/x/Library/LaunchAgents/local.restarter.plist" }] });
  const s = M.shellScript(t, m);
  execFileSync("/bin/sh", ["-n", "-c", s]); // it parses
  assert.ok(s.startsWith("n=0; while kill -0 4242 2>/dev/null && [ $n -lt 30 ]"), "the new app is opened only after the old pid is gone");
  assert.ok(s.indexOf(`/usr/bin/open '${m.to}'`) < s.indexOf("curl") && s.indexOf("curl") < s.indexOf("pkill"), "open, wait for the answer, only then the put-back");
  assert.ok(s.includes("http://127.0.0.1:4180/ && exit 0"), "an answer ends the shell: nothing is put back");
  assert.ok(s.includes(`/usr/bin/pkill -9 -f '^${m.to.replace(/\./g, "\\.")}/Contents/MacOS/'`), "only what runs from the new app is ended");
  assert.ok(s.includes(`if [ -f '${m.newHome}'/${M.TICKET} ]`), "the new home is renamed back only when the ticket proves it ours");
  assert.ok(s.includes(`[ -f '${m.newData}'/${H.MARK} ] && rm -rf '${m.newData}'`), "the copied settings go only when marked ours");
  assert.equal(s.split("/bin/launchctl bootstrap gui/501 '/Users/x/Library/LaunchAgents/local.restarter.plist'").length, 3, "the paused job starts again on both ways back");
  assert.ok(s.endsWith(`/usr/bin/open '${m.from}'`), "the old app is opened last");
  assert.ok(!s.includes(m.oldData), "the old settings folder is never named: nothing can touch it");
  assert.ok(M.shellScript(m.ticket({ hidden: true }), m).includes(`/usr/bin/open -g -j '${m.to}'`), "a Mac with no window: opened hidden");
  const q = M.shellScript(m.ticket({ from: "/Applications/It's.app" }), m);
  execFileSync("/bin/sh", ["-n", "-c", q]);
  assert.ok(q.endsWith(`/usr/bin/open '/Applications/It'\\''s.app'`), "a quote in a path stays inside its quotes");
});

test("the shell, run for real on a scratch home: a new app that says it failed is undone and the old folders are as they were", () => {
  const m = mac();
  // Paths no app lives at: `open` and `pkill` find nothing. Port 1: nothing answers.
  const t = m.ticket({ from: path.join(m.root, "none", "Old.app"), to: path.join(m.root, "none", M.NEW_APP) });
  M.writeTicket(m.home, t);
  const before = tree(m.oldData), homeBefore = tree(m.oldHome);
  assert.deepEqual(M.takeIn({ home: m.home, appData: m.appData, bundle: t.to, alive: () => false, now: () => NOW }), { ok: true, took: true });
  M.writeTicket(m.home, { ...t, state: "failed", why: "it broke" }); // as the new app would after a later step
  try { execFileSync("/bin/sh", ["-c", M.shellScript(t, m)], { stdio: "ignore", timeout: 30000 }); } catch { /* the last `open` finds no app: non-zero, as expected here */ }
  assert.equal(fs.lstatSync(m.oldHome).isDirectory(), true, "the home folder is back under its old name");
  assert.equal(fs.existsSync(m.newHome), false);
  assert.equal(fs.existsSync(m.newData), false, "the copied settings are gone");
  assert.deepEqual(tree(m.oldData), before);
  const after = tree(m.oldHome);
  assert.ok(after[M.BACK], "the mark the old app reads at its next start");
  delete after[M.BACK]; delete after[M.TICKET]; delete homeBefore[M.TICKET];
  assert.deepEqual(after, homeBefore, "no mark left, nothing lost");
  assert.equal(H.crHome(m.home), m.oldHome);
});

// ---------- step 8: hook commands ----------

test("hook commands: only those run from the old app change, binary name and folder; back again is byte for byte", () => {
  const from = "/Applications/Control Room.app", to = "/Applications/Switchboard.app";
  const fromExec = `${from}/Contents/MacOS/Control Room`, toExec = `${to}/Contents/MacOS/Switchboard`;
  const cmd = (exec, base, s) => `ELECTRON_RUN_AS_NODE=1 ${JSON.stringify(exec)} "${base}/hooks/${s}"`;
  const settings = { model: "x", statusLine: { type: "command", command: cmd(fromExec, `${from}/Contents/Resources/app`, "cr-status.mjs") },
    hooks: { Stop: [{ hooks: [{ type: "command", command: cmd(fromExec, `${from}/Contents/Resources/app`, "cr-hook.mjs"), timeout: 5 },
      { type: "command", command: 'node "/Users/x/src/Control Room/hooks/cr-hook.mjs"' }, { type: "command", command: `"${from}/other-tool"` }] }] } };
  const r = M.repointHooks(settings, { from, to, fromExec, toExec });
  assert.equal(r.repointed, 2);
  assert.equal(r.settings.statusLine.command, cmd(toExec, `${to}/Contents/Resources/app`, "cr-status.mjs"));
  assert.equal(r.settings.hooks.Stop[0].hooks[0].command, cmd(toExec, `${to}/Contents/Resources/app`, "cr-hook.mjs"));
  assert.equal(r.settings.hooks.Stop[0].hooks[1].command, settings.hooks.Stop[0].hooks[1].command, "a source folder's hook is not the app's to move");
  assert.equal(r.settings.hooks.Stop[0].hooks[2].command, settings.hooks.Stop[0].hooks[2].command, "not one of the app's scripts");
  assert.equal(settings.statusLine.command.includes("Control Room.app"), true, "the input is not changed");
  assert.deepEqual(M.repointHooks(r.settings, { from: to, to: from, fromExec: toExec, toExec: fromExec }).settings, settings);
  assert.deepEqual(M.repointHooks(null, { from, to }), { settings: {}, repointed: 0 });
  assert.equal(M.hookCommands(r.settings).length, 3);
});

test("hook commands: the optional hooks (hooks/templates) move too", () => {
  const from = "/Applications/Control Room.app", to = "/Applications/Switchboard.app", c = (b) => `node "${b}/Contents/Resources/app/hooks/templates/web-safety.mjs"`;
  const r = M.repointHooks({ hooks: { PostToolUse: [{ matcher: "*", hooks: [{ type: "command", command: c(from) }] }] } }, { from, to });
  assert.equal(r.repointed, 1);
  assert.equal(r.settings.hooks.PostToolUse[0].hooks[0].command, c(to));
});

test("take-in: the keeper's chats are found under its new folder name, by a link; a name already taken is left alone", () => {
  const m = mac(), projects = path.join(m.home, ".claude", "projects"), enc = (p) => p.replace(/[^a-zA-Z0-9]/g, "-");
  fs.mkdirSync(path.join(m.oldHome, "keeper"));
  const was = path.join(projects, enc(path.join(m.oldHome, "keeper"))), now = path.join(projects, enc(path.join(m.newHome, "keeper")));
  fs.mkdirSync(path.join(was, "memory"), { recursive: true });
  fs.writeFileSync(path.join(was, "a.jsonl"), "chat");
  fs.mkdirSync(path.join(m.oldHome, "signalcheck"));
  const taken = path.join(projects, enc(path.join(m.newHome, "signalcheck")));
  fs.mkdirSync(path.join(projects, enc(path.join(m.oldHome, "signalcheck"))));
  fs.mkdirSync(taken);
  M.writeTicket(m.home, m.ticket());
  assert.equal(take(m).took, true);
  assert.equal(fs.readFileSync(path.join(now, "a.jsonl"), "utf8"), "chat");
  assert.equal(fs.lstatSync(was).isDirectory(), true, "nothing was moved");
  assert.equal(fs.lstatSync(taken).isSymbolicLink(), false);
});

test("the keeper's CLAUDE.md: setup's own text becomes today's; an edited one changes only the app's path", () => {
  const { keeperClaudeMd } = require("../src/lib/onboard"), from = "/Applications/Control Room.app", to = "/Applications/Switchboard.app", dir = (b) => b + "/Contents/Resources/app";
  const older = keeperClaudeMd("@").replace(/Switchboard/g, "Control Room").replace("@", dir(from));
  assert.equal(M.keeperGuide(older, { from, to }), keeperClaudeMd(dir(to)));
  assert.equal(M.keeperGuide(keeperClaudeMd(dir(from)), { from, to }), keeperClaudeMd(dir(to)));
  assert.equal(M.keeperGuide(keeperClaudeMd(dir(to)), { from, to }), null, "already right: no write");
  const mine = `# Mine\nSource: ~/Developer/Control Room\nRead ${dir(from)}/src/keeper/README.md\n`;
  assert.equal(M.keeperGuide(mine, { from, to }), mine.replace(from, to));
});

// ---------- step 9: the old app steps aside ----------

test("settle: the old app is kept under the new home and its old path is a link to the new app", () => {
  const m = mac();
  M.writeTicket(m.home, m.ticket());
  take(m);
  const r = M.settleOld({ home: m.home, from: m.from, to: m.to });
  assert.deepEqual(r, { ok: true, oldApp: path.join(m.newHome, M.OLD_APP, "Control Room.app") });
  assert.equal(fs.readlinkSync(m.from), M.NEW_APP);
  assert.equal(fs.readFileSync(path.join(m.from, "Contents", "Info.plist"), "utf8"), m.to, "the old path opens the new app");
  assert.equal(fs.readFileSync(path.join(r.oldApp, "Contents", "Info.plist"), "utf8"), m.from, "the old app is whole, kept as the way back");
  assert.deepEqual(M.settleOld({ home: m.home, from: m.from, to: m.to }), r, "asked twice: nothing more to do");
  const n = mac();
  assert.equal(M.settleOld({ home: n.home, from: n.from, to: n.to }).ok, false, "no new home to keep it in: the old app stays where it is");
  assert.equal(fs.lstatSync(n.from).isDirectory(), true);
});

// ---------- main's side ----------

test("firstStart: an app that is not a built bundle does nothing; a failed take-in exits non-zero", () => {
  const exits = [];
  assert.deepEqual(firstStart({ home: "/h", appData: "/a", appDir: "/src/control-room", exit: (c) => exits.push(c), take: () => { throw new Error("never"); } }), { ok: true, took: false });
  const m = mac();
  const seen = [];
  firstStart({ home: m.home, appData: m.appData, appDir: m.appDir(m.to), version: "1", exit: (c) => exits.push(c), take: (a) => { seen.push(a); return { ok: true, took: true }; } });
  assert.deepEqual(seen, [{ home: m.home, appData: m.appData, bundle: m.to, version: "1" }]);
  assert.deepEqual(exits, []);
  firstStart({ home: m.home, appData: m.appData, appDir: m.appDir(m.to), exit: (c) => exits.push(c), take: () => ({ ok: false, error: "x" }) });
  firstStart({ home: m.home, appData: m.appData, appDir: m.appDir(m.to), exit: (c) => exits.push(c), take: () => { throw new Error("boom"); } });
  assert.deepEqual(exits, [1, 1], "the shell sees no answer and puts the old app back");
});

test("the hidden flag names an absolute .app and nothing else", () => {
  assert.equal(flagApp(["/x/app", "--cr-move-from=/tmp/b/Switchboard.app"]), "/tmp/b/Switchboard.app");
  for (const argv of [[], ["--cr-move-from="], ["--cr-move-from=Switchboard.app"], ["--cr-move-from=/tmp/x"], ["--cr-move-from", "/tmp/Switchboard.app"], null]) assert.equal(flagApp(argv), "");
});

// The old app's deps, every call logged in order.
function oldApp(m, over = {}) {
  const log = [], built = path.join(m.root, "built", M.NEW_APP);
  fs.mkdirSync(built, { recursive: true });
  const d = { home: m.home, appData: m.appData, appDir: m.appDir(m.from), execPath: path.join(m.from, "Contents", "MacOS", "Control Room"), uid: 501, port: 4180, pid: 4242,
    settingsFile: path.join(m.home, ".claude", "settings.json"), now: () => NOW,
    check: async () => { log.push("check"); return { ready: true }; },
    verify: async (p) => { log.push("verify " + path.basename(p)); },
    swap: (src, dest) => { log.push("swap → " + path.relative(m.root, dest)); },
    hold: (b) => { log.push("hold " + path.basename(b)); return { jobs: [{ label: "local.restarter", plist: "/l/local.restarter.plist" }], release: () => log.push("release") }; },
    spawn: (cmd, args) => { log.push(args[1].includes("kill -9 4242") && args[1].startsWith("sleep") ? "backstop" : "shell"); d.scripts.push(args[1]); return { unref() {} }; },
    onMoving: () => log.push("moving"), save: () => log.push("save"), exit: (c) => log.push("exit " + c), scripts: [], ...over };
  return { d, log, built, move: createMove(d) };
}

test("start: check, backup, verify, place, pause, ticket, shell, save, backstop, exit: in that order", async () => {
  const m = mac(), { d, log, built, move } = oldApp(m);
  assert.deepEqual(await move.start({ newApp: built }), { ok: true });
  assert.deepEqual(log, ["check", "verify Switchboard.app", "swap → Applications/Switchboard.app", "hold Control Room.app", "shell", "moving", "save", "backstop", "exit 0"]);
  assert.ok(fs.existsSync(path.join(m.oldHome, M.BACKUPS, String(NOW), "config.json")), "the backup was written before anything was placed");
  const t = M.readTicket(m.home);
  assert.deepEqual(t, { v: 1, state: "going", from: m.from, to: m.to, fromExec: d.execPath, at: NOW, pid: 4242, uid: 501, port: 4180, paused: [{ label: "local.restarter", plist: "/l/local.restarter.plist" }], hidden: false });
  assert.equal(d.scripts[0], M.shellScript(t, m), "the shell runs exactly what the ticket says");
  assert.ok(!log.includes("release"), "handed over: the jobs are the shell's to start again");
});

test("start: every refusal says one thing, changes nothing and leaves no ticket", async (t) => {
  const cases = {
    "not ready": [{ check: async () => ({ ready: false, fix: "Free up 2 GB on this Mac." }) }, "Free up 2 GB on this Mac.", []],
    "the check fails": [{ check: async () => { throw new Error("no answer"); } }, /^The move stopped: no answer\. Nothing was changed\.$/, []],
    "the new app is not ours": [{ verify: async () => { throw new Error("the new app is signed by someone else"); } }, /signed by someone else/, ["check"]],
    "placing it fails": [{ swap: () => { throw new Error("EACCES: Applications"); } }, /EACCES/, ["check", "verify Switchboard.app"]],
    "the shell cannot start": [{ spawn: () => { throw new Error("spawn EAGAIN"); } }, /EAGAIN/, ["check", "verify Switchboard.app", "swap → Applications/Switchboard.app", "hold Control Room.app", "release"]],
  };
  for (const [name, [over, why, calls]] of Object.entries(cases)) await t.test(name, async () => {
    const m = mac(), { log, built, move } = oldApp(m, over);
    const r = await move.start({ newApp: built });
    assert.equal(r.ok, false);
    if (typeof why === "string") assert.equal(r.error, why); else assert.match(r.error, why);
    assert.deepEqual(log, calls);
    if (name !== "the shell cannot start") assert.equal(M.readTicket(m.home), null);
    assert.ok(!log.includes("exit 0") && !log.includes("save"), "the old app keeps running");
    assert.equal(fs.lstatSync(m.oldHome).isDirectory(), true);
  });
  await t.test("no new app, a moved Mac, an app outside Applications", async () => {
    const m = mac();
    assert.match((await oldApp(m).move.start({})).error, /no new app/);
    assert.match((await createMove({ ...oldApp(m).d, appDir: m.appDir(m.to) }).start({ newApp: m.to })).error, /already moved/);
    assert.match((await createMove({ ...oldApp(m).d, appDir: "/Volumes/Control Room/Control Room.app/Contents/Resources/app" }).start({ newApp: m.to })).error, /Applications/);
    assert.match((await createMove({ ...oldApp(m).d, appDir: "/src/control-room" }).start({ newApp: m.to })).error, /Applications/);
  });
});

// The new app after a take-in, with settings whose hooks name the old app.
function newApp(m, healthy) {
  M.writeTicket(m.home, m.ticket());
  assert.equal(take(m).took, true);
  const fromExec = path.join(m.from, "Contents", "MacOS", "Control Room"), toExec = path.join(m.to, "Contents", "MacOS", "Switchboard");
  const settingsFile = path.join(m.home, ".claude", "settings.json");
  const hook = (exec, b) => `ELECTRON_RUN_AS_NODE=1 ${JSON.stringify(exec)} "${b}/Contents/Resources/app/hooks/cr-hook.mjs"`;
  fs.writeFileSync(settingsFile, JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: "command", command: hook(fromExec, m.from) }] }] } }));
  const pending = [];
  const d = { home: m.home, appData: m.appData, appDir: m.appDir(m.to), execPath: toExec, settingsFile, now: () => NOW, healthy,
    timers: { setTimeout: (fn) => { pending.push(fn); return pending.length; }, clearTimeout: () => {} } };
  return { d, pending, settingsFile, hook, fromExec, toExec, move: createMove(d) };
}

test("the new app's start: hook commands name it (a backup beside the file), and the old app steps aside only once healthy", () => {
  const m = mac();
  let ok = false;
  const n = newApp(m, () => (ok ? { ok: true } : { ok: false, why: "No agent has reported yet." }));
  assert.equal(n.move.afterStart(), true);
  assert.equal(JSON.parse(fs.readFileSync(n.settingsFile, "utf8")).hooks.Stop[0].hooks[0].command, n.hook(n.toExec, m.to));
  assert.ok(fs.readFileSync(`${n.settingsFile}.before-cr-move-${NOW}`, "utf8").includes("Control Room.app"), "the settings as they were, kept beside");
  assert.deepEqual(n.move.view(), { state: "taken", why: "No agent has reported yet." });
  assert.equal(fs.lstatSync(m.from).isDirectory(), true, "not healthy: the old app stays in Applications");
  assert.equal(n.pending.length, 1, "it looks again");
  ok = true; n.pending.pop()();
  assert.deepEqual(n.move.view(), { state: "done" });
  assert.equal(fs.readlinkSync(m.from), M.NEW_APP);
  const t = M.readTicket(m.home);
  assert.equal(t.state, "done");
  assert.equal(t.oldApp, path.join(m.newHome, M.OLD_APP, "Control Room.app"));
  assert.equal(t.toExec, n.toExec, "the way back knows this app's binary");
  assert.equal(createMove({ ...n.d, appDir: t.oldApp + "/Contents/Resources/app" }).supersededBy(), m.to, "the kept old app, opened by hand, hands over to the new one");
  assert.equal(n.move.supersededBy(), "");
  assert.equal(n.move.afterStart(), false, "done: a later start does nothing");
});

test("a Mac that already moved: a later start fixes what still names the old app, once", () => {
  const m = mac(), n = newApp(m, () => ({ ok: true }));
  n.move.afterStart();
  const { keeperClaudeMd } = require("../src/lib/onboard"), guide = path.join(m.newHome, "keeper", "CLAUDE.md");
  fs.mkdirSync(path.dirname(guide), { recursive: true });
  fs.writeFileSync(guide, keeperClaudeMd(m.appDir(m.from)));
  const cmd = (b) => `node "${m.appDir(b)}/hooks/templates/no-blanks.mjs"`;
  fs.writeFileSync(n.settingsFile, JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: "command", command: cmd(m.from) }] }] } }));
  const lines = [], again = createMove({ ...n.d, log: (l) => lines.push(l) });
  assert.equal(again.afterStart(), false);
  assert.equal(JSON.parse(fs.readFileSync(n.settingsFile, "utf8")).hooks.Stop[0].hooks[0].command, cmd(m.to));
  assert.equal(fs.readFileSync(guide, "utf8"), keeperClaudeMd(m.appDir(m.to)));
  assert.equal(lines.length, 2);
  again.afterStart();
  assert.equal(lines.length, 2, "nothing left to fix: nothing written");
});

test("the new app's start: another app's ticket, or none, is not acted on", () => {
  const m = mac(), n = newApp(m, () => ({ ok: true }));
  assert.equal(createMove({ ...n.d, appDir: m.appDir(m.from) }).afterStart(), false);
  assert.ok(fs.readFileSync(n.settingsFile, "utf8").includes("Control Room.app"));
  M.dropTicket(m.home);
  assert.equal(n.move.afterStart(), false);
});

test("the old app's start after the shell put it back: one sentence, the hook commands name it again, the ticket is gone", () => {
  const m = mac(), n = newApp(m, () => ({ ok: false }));
  n.move.afterStart(); // the hooks now name the new app, then it died
  const t = M.readTicket(m.home);
  // What the shell does (the real text is run in its own test above).
  fs.unlinkSync(m.oldHome); fs.renameSync(m.newHome, m.oldHome); fs.rmSync(path.join(m.oldHome, H.MARK)); fs.rmSync(m.newData, { recursive: true });
  const old = createMove({ ...n.d, appDir: m.appDir(m.from), execPath: n.fromExec });
  assert.equal(old.cameBack(), null, "no mark from the shell and the ticket says taken: not this start's to undo");
  fs.writeFileSync(M.backFile(m.home), "now");
  assert.equal(old.cameBack(), "Switchboard didn't start, so this Mac is back as it was. Nothing was changed.");
  assert.equal(JSON.parse(fs.readFileSync(n.settingsFile, "utf8")).hooks.Stop[0].hooks[0].command, n.hook(n.fromExec, m.from));
  assert.equal(M.readTicket(m.home), null);
  assert.equal(fs.existsSync(M.backFile(m.home)), false);
  assert.equal(old.cameBack(), null, "said once");
  assert.equal(t.state, "taken");
});

test("the old app's start: the new app's own reason is the sentence; a move under way is left alone; a dead try is cleared", () => {
  const m = mac(), { d } = oldApp(m);
  M.writeTicket(m.home, m.ticket());
  assert.equal(createMove(d).cameBack(), null, "a fresh ticket with no mark: the move is under way");
  assert.ok(M.readTicket(m.home));
  M.writeTicket(m.home, m.ticket({ state: "failed", why: "the old app was still running" }));
  fs.writeFileSync(M.backFile(m.home), "now");
  assert.equal(createMove(d).cameBack(), "The old app was still running, so this Mac is back as it was. Nothing was changed.");
  M.writeTicket(m.home, m.ticket({ at: NOW - M.FRESH_MS - 1 }));
  assert.equal(createMove(d).cameBack(), "The move didn't finish, so this Mac is back as it was. Nothing was changed.");
  assert.equal(M.readTicket(m.home), null);
  M.writeTicket(m.home, m.ticket({ from: "/Applications/Else.app" }));
  assert.equal(createMove(d).cameBack(), null, "another app's ticket");
});

test("the scripts a hook command names: quoted either way or bare, never the runtime before them", () => {
  assert.deepEqual(M.hookScripts('/opt/homebrew/bin/node "/srv/a b/Control Room/hooks/cr-hook.mjs" Stop'), ["/srv/a b/Control Room/hooks/cr-hook.mjs"]);
  assert.deepEqual(M.hookScripts("ELECTRON_RUN_AS_NODE=1 '/Applications/Control Room.app/Contents/MacOS/Control Room' '/Applications/Control Room.app/Contents/Resources/app/hooks/cr-status.mjs'"),
    ["/Applications/Control Room.app/Contents/Resources/app/hooks/cr-status.mjs"]);
  assert.deepEqual(M.hookScripts("/usr/bin/node /srv/app/hooks/cr-message.mjs && /usr/bin/node /srv/app/hooks/cr-hook.mjs"), ["/srv/app/hooks/cr-message.mjs", "/srv/app/hooks/cr-hook.mjs"]);
  assert.deepEqual(M.hookScripts("echo hello"), []);
  assert.deepEqual(M.hookScripts(null), []);
  assert.deepEqual(M.hookScripts('node "/a b/hooks/templates/read-first.mjs"'), ["/a b/hooks/templates/read-first.mjs"]);
});

test("a move that never settles offers Go Back: jobs paused, the shell undoes it, the old app's start says so", () => {
  const m = mac(), a = newApp(m, () => ({ ok: false, why: "None of your agents has shown up here yet." })), log = [];
  let t = NOW;
  Object.assign(a.d, { now: () => t, pid: 777, spawn: (_c, args) => { log.push("shell"); a.script = args[1]; return { unref() {} }; }, hold: () => { log.push("hold"); return { jobs: [], release: () => log.push("release") }; },
    save: () => log.push("save"), exit: (c) => log.push("exit " + c) });
  const move = createMove(a.d);
  move.afterStart();
  assert.ok(!move.view().stuck, "still looking");
  assert.equal(move.again().ok, false);
  t += 5 * 60 * 1000 + 1; a.pending.pop()();
  assert.equal(move.view().stuck, true);
  assert.equal(move.again().ok, true, "Check Again looks for its full time again");
  assert.ok(!move.view().stuck);
  if (!fs.existsSync(m.from)) fs.mkdirSync(m.from, { recursive: true });
  assert.deepEqual(move.goBack(), { ok: true });
  assert.deepEqual(log, ["hold", "shell", "save", "exit 0"]);
  assert.match(a.script, /^n=0; while kill -0 777 /);
  assert.ok(a.script.endsWith(`/usr/bin/open '${m.from}'`));
  assert.ok(!a.script.includes("launchctl") && !a.script.includes("curl"), "no job started, no waiting for an answer");
  assert.equal(M.readTicket(m.home).why, "You chose to go back");
});

test("Go Back is refused once the old app has stepped aside, and a shell that cannot start changes nothing", () => {
  const m = mac(), a = newApp(m, () => ({ ok: true })), move = createMove(a.d);
  if (!fs.existsSync(m.from)) fs.mkdirSync(m.from, { recursive: true });
  move.afterStart();
  assert.equal(move.goBack().ok, false);
  const n = mac(), b = newApp(n, () => ({ ok: false })), log = [];
  if (!fs.existsSync(n.from)) fs.mkdirSync(n.from, { recursive: true });
  Object.assign(b.d, { pid: 777, spawn: () => { throw new Error("spawn EAGAIN"); }, hold: () => ({ jobs: [], release: () => log.push("release") }), save: () => log.push("save"), exit: () => log.push("exit") });
  const back = createMove(b.d);
  back.afterStart();
  assert.equal(back.goBack().ok, false);
  assert.deepEqual(log, ["release"]);
  assert.equal(M.readTicket(n.home).state, "taken");
});

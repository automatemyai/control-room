"use strict";
// The move's readiness check (src/lib/movecheck.js, hooks/cr-move.mjs, guide src/keeper/move.md): rows from facts,
// and the real script against a scratch home, which it must leave exactly as it found it.
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const MC = require("../src/lib/movecheck.js");

const CLI = path.join(__dirname, "..", "hooks", "cr-move.mjs");
const read = (rel) => fs.readFileSync(path.join(__dirname, "..", rel), "utf8");

// A Mac with nothing in the way.
const good = (over = {}) => ({
  macos: "27.3.1", appleSilicon: true,
  app: { path: "/Applications/Control Room.app", version: "0.1.117", bundleId: "local.controlroom", signature: { kind: "named", authority: "Control Room Local" }, fromImage: false, fromSource: false },
  freeKb: 50 * 1024 * 1024, dataKb: 4000, homeKb: 600000, updateWaiting: 0, busyAgents: 0, claude: "2.1.352",
  config: { keys: 12, agents: 3, addons: [], deviceOnly: false, appIdPrefix: null, macName: null, phone: false },
  data: { files: ["control-room-state.json"], tokens: 0, phones: 0, peers: 0, folderAccess: 0, keychainStore: false },
  hooks: { commands: 14, bases: [{ count: 14, kind: "the installed app" }], missing: 0 },
  jobs: [], permissions: { granted: null, folders: [] },
  ...over,
});
const byId = (rs, id) => rs.find((r) => r.id === id);

test("a Mac with nothing in the way is ready, and every row has a name and a reason", () => {
  const rs = MC.rows(good());
  assert.deepEqual(MC.verdict(rs), { ready: true });
  assert.deepEqual(rs.map((r) => r.id), ["mac", "app", "disk", "quiet", "claude", "config", "data", "hooks", "jobs", "permissions"]);
  for (const r of rs) { assert.ok(r.name && r.reason, r.id); assert.ok(["ready", "note", "unknown"].includes(r.result), r.id); }
  assert.match(MC.render(rs), /\nReady: nothing is in the way of a move on this Mac\. Nothing was changed\.$/);
});

test("every not-ready row carries one sentence saying what to do, and the verdict gives the first", () => {
  const cases = [
    [{ macos: "15.6" }, "mac", /Update macOS to 26/],
    [{ appleSilicon: false }, "mac", /cannot take the move/],
    [{ app: { path: null } }, "app", /Install the app in Applications/],
    [{ app: { path: "/Volumes/Switchboard/Control Room.app", fromImage: true } }, "app", /Drag the app into Applications/],
    [{ freeKb: 1000 }, "disk", /^Free \d+\.\d GB/],
    [{ updateWaiting: 2 }, "quiet", /queued restarts finish/],
    [{ config: null }, "config", /Restore the settings file/],
    [{ hooks: { commands: 14, bases: [{ count: 14, kind: "another copy of the app" }], missing: 14 } }, "hooks", /Wire the hooks again/],
    [{ jobs: [{ label: "local.login", targetMissing: true }] }, "jobs", /off and on again/],
  ];
  for (const [over, id, fix] of cases) {
    const rs = MC.rows(good(over)), r = byId(rs, id);
    assert.equal(r.result, "fix", id);
    assert.match(r.fix, fix, id);
    assert.match(r.fix, /\.$/, "one sentence");
    const v = MC.verdict(rs);
    assert.equal(v.ready, false);
    assert.equal(v.row, id);
    assert.match(MC.render(rs), /\nNot ready: .+ Nothing was changed\.$/);
  }
});

test("what a move must carry is a note, never in the way", () => {
  const rs = MC.rows(good({
    busyAgents: 3,
    config: { keys: 46, agents: 12, addons: ["link", "robots"], deviceOnly: true, appIdPrefix: "com.example", macName: "Desk", phone: true },
    data: { files: ["control-room-state.json", "link-peers.json", "phone-sessions.json"], tokens: 1, phones: 2, peers: 1, folderAccess: 3, keychainStore: true },
    hooks: { commands: 22, bases: [{ count: 22, kind: "the source folder" }], missing: 0 },
    jobs: [{ label: "com.example.restarter", targetMissing: false }],
    permissions: { granted: null, folders: ["Documents folder"] },
  }));
  assert.equal(MC.verdict(rs).ready, true);
  assert.match(byId(rs, "quiet").reason, /^3 agents are working now; a move does not wait for them, and they keep running through it$/);
  assert.match(byId(rs, "config").reason, /46 settings, 12 agents, add-ons: link, robots, a Mac with no window, its own app id prefix \(com\.example\), named "Desk"/);
  assert.equal(byId(rs, "data").result, "note");
  assert.match(byId(rs, "data").reason, /linked Macs, phone sign-ins, 1 add-on token, 2 phone passkeys .*1 linked Mac, 3 saved folder grants, an add-on token still in the keychain/);
  assert.match(byId(rs, "hooks").reason, /22 hook commands name the app's folder \(22 under the source folder\)/);
  assert.match(byId(rs, "jobs").reason, /1 job: com\.example\.restarter; a move rewrites each/);
  assert.match(byId(rs, "permissions").reason, /did not let the list be read.*Documents folder, Local Network, Notifications/);
});

test("permissions: macOS's own list wins when it could be read", () => {
  const rs = MC.rows(good({ permissions: { granted: ["Automation", "Desktop folder"], folders: ["Documents folder"] } }));
  assert.equal(byId(rs, "permissions").reason, "read from this Mac: Automation, Desktop folder, Notifications");
  assert.deepEqual(MC.parseGrants("kTCCServiceSystemPolicyDesktopFolder|2\nkTCCServiceAppleEvents|2\nkTCCServiceAppleEvents|2\nkTCCServiceCamera|0\nkTCCServiceNewThing|2\n"),
    ["Automation", "Desktop folder", "NewThing"]);
  assert.deepEqual(MC.parseGrants(""), []);
});

test("the small readers", () => {
  assert.deepEqual(MC.parseVersion("27.3.1\n"), [27, 3, 1]);
  assert.deepEqual(MC.parseVersion("26"), [26, 0, 0]);
  assert.equal(MC.parseVersion("beta"), null);
  assert.deepEqual(MC.parseSignature("Identifier=local.controlroom\nSignature=adhoc\n"), { kind: "adhoc", authority: null });
  assert.deepEqual(MC.parseSignature("Identifier=x\nAuthority=Control Room Local\n"), { kind: "named", authority: "Control Room Local" });
  assert.deepEqual(MC.parseSignature("/x.app: code object is not signed at all"), { kind: "unsigned", authority: null });
  assert.deepEqual(MC.parseSignature(""), { kind: null, authority: null });
  assert.deepEqual(MC.guardedFolders(["~/Documents/a", "/Users/x/Desktop/b", "~/Developer/c", "~/Library/Mobile Documents/com~apple~CloudDocs/d", "/Volumes/Big/e", null, "~/Documents/z"], "/Users/x"),
    ["Desktop folder", "Documents folder", "Removable or network volumes", "iCloud Drive"]);
  assert.equal(MC.hookBase('/opt/homebrew/bin/node "/Users/x/Developer/Control Room/hooks/cr-hook.mjs"'), "/Users/x/Developer/Control Room");
  assert.equal(MC.hookBase('ELECTRON_RUN_AS_NODE=1 "/Applications/Control Room.app/Contents/MacOS/Electron" "/Applications/Control Room.app/Contents/Resources/app/hooks/cr-status.mjs"'),
    "/Applications/Control Room.app/Contents/Resources/app");
  assert.equal(MC.hookBase("node /somewhere/else/guard.mjs"), null);
  assert.equal(MC.hookBase('node "/a b/hooks/templates/read-first.mjs"'), "/a b", "an optional hook is the app's too");
  assert.deepEqual(MC.hookCommands({ statusLine: { command: 'node "/a b/hooks/cr-status.mjs"' }, hooks: { Stop: [{ hooks: [{ command: 'node "/a b/hooks/cr-hook.mjs"' }, { command: "node /other/x.mjs" }] }], Bad: "x" } }),
    [{ base: "/a b" }, { base: "/a b" }]);
});

// Every file under `dir` → "path size mtime", so a second listing shows any write.
function listing(dir) {
  const out = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); const s = fs.lstatSync(p); out.push(`${path.relative(dir, p)} ${e.isDirectory() ? "dir" : s.size} ${s.mtimeMs}`); if (e.isDirectory()) walk(p); } };
  walk(dir);
  return out.sort();
}

test("the Claude Code row reads the copy the app runs, not a second list of its own", () => {
  const src = fs.readFileSync(CLI, "utf8");
  assert.match(src, /claudeBins\(HOME, readJson\(path\.join\(HOME, "\.claude\.json"\)\)\)/);
  assert.doesNotMatch(src, /homebrew\/bin\/claude/);
});

test("the script reads a scratch Mac, prints its rows, and writes nothing", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "cr-move-"));
  const app = path.join(home, "Applications", "Control Room.app");
  const mk = (rel, text) => { const p = path.join(home, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); };
  mk("Applications/Control Room.app/Contents/Info.plist", "<plist/>");
  mk("Applications/Control Room.app/Contents/Resources/app/package.json", JSON.stringify({ version: "9.9.9" }));
  mk("Applications/Control Room.app/Contents/Resources/app/hooks/cr-hook.mjs", "");
  mk(".control-room/config.json", JSON.stringify({ roster: [{ key: "a", name: "A", dir: "~/Documents/a" }, { key: "b", name: "B" }], addons: ["link"], macName: "Scratch", phoneHost: "secret-host.example.ts.net" }));
  mk(".control-room/update-wait/3.json", "{}");
  mk("Library/Application Support/Control Room/control-room-state.json", JSON.stringify({ phoneCredentials: [{ id: "SECRETCRED" }], folderAccess: { folders: { Documents: true } } }));
  mk("Library/Application Support/Control Room/link-peers.json", JSON.stringify([{ name: "Other", host: "other-host.example", key: "SECRETKEY" }]));
  mk("Library/Application Support/Control Room/unrelated.txt", "x");
  mk("Library/Application Support/Control Room/some-sidebar.token", "SECRETTOKEN");
  mk("Library/LaunchAgents/local.login.plist", `<plist><array><string>/usr/bin/open</string><string>${home}/Gone.app</string></array></plist>`);
  mk(".claude/settings.json", JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: "command", command: `node "${app}/Contents/Resources/app/hooks/cr-hook.mjs"` }] }] } }));
  const env = { ...process.env, CR_MOVE_HOME: home, CR_MOVE_APP: app, CR_MOVE_NO_SYSTEM: "1", CR_CONFIG_FILE: "", CR_SESSIONS_DIR: path.join(home, "none") };
  const before = listing(home);

  const r = spawnSync(process.execPath, [CLI, "check", "--json"], { env, timeout: 20000 });
  assert.equal(r.status, 0, r.stderr.toString());
  const out = JSON.parse(r.stdout.toString());
  const row = (id) => out.rows.find((x) => x.id === id);
  assert.equal(out.ready, false);
  assert.match(out.fix, /queued restarts finish/);
  assert.match(row("app").reason, /version 9\.9\.9/);
  assert.match(row("config").reason, /4 settings, 2 agents, add-ons: link, named "Scratch"/);
  assert.match(row("data").reason, /the app's saved state, linked Macs, 1 add-on token, 1 phone passkey .*1 linked Mac, 1 saved folder grant/);
  assert.match(row("hooks").reason, /1 hook command name the app's folder \(1 under the installed app\)/);
  assert.equal(row("jobs").result, "fix");
  assert.match(row("permissions").reason, /Documents folder, Local Network, Notifications/);
  assert.doesNotMatch(r.stdout.toString(), /SECRET|secret-host|other-host/, "no key, credential or host is printed");

  const plain = spawnSync(process.execPath, [CLI, "check"], { env, timeout: 20000 });
  assert.equal(plain.status, 0);
  assert.match(plain.stdout.toString(), /\nNot ready: .+ Nothing was changed\.\n$/);
  assert.deepEqual(listing(home), before, "nothing in the home folder was written, moved or touched");

  const bad = spawnSync(process.execPath, [CLI, "go"], { env, timeout: 20000 });
  assert.equal(bad.status, 1);
  assert.match(bad.stderr.toString(), /^usage: cr-move check/);
  fs.rmSync(home, { recursive: true, force: true });
});

test("the script cannot write: it imports no writer and runs no shell", () => {
  const src = read("hooks/cr-move.mjs");
  assert.doesNotMatch(src, /writeFile|appendFile|mkdir|rmSync|unlink|rename|copyFile|cpSync|chmod|utimes|execSync|execFile|shell:/);
  assert.match(src, /"-readonly"/, "macOS's list is opened read-only");
});

test("the guide and its index name the check", () => {
  const guide = read("src/keeper/move.md");
  assert.match(guide, /cr-move\.mjs check/);
  assert.match(guide, /off until the user asks for it on this\s+Mac/);
  assert.match(read("src/keeper/README.md"), /`move\.md`/);
  assert.match(read("src/keeper/hooks.md"), /`cr-move\.mjs` is not a hook/);
});

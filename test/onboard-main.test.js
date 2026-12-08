const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { createOnboard } = require("../src/main/onboard");
const { hookWiringCheck } = require("../src/lib/selfcheck");

const HOME = "/home/sam";
const APP = "/Applications/Control Room.app/Contents/Resources/app";
const SNIPPET = fs.readFileSync(path.join(__dirname, "..", "hooks", "settings-snippet.json"), "utf8");
const CONFIG = `${HOME}/.control-room/config.json`;
const INPUT = "Welcome\n" + "─".repeat(40) + "\n❯ \n" + "─".repeat(40) + "\n  ? for shortcuts";
const TRUST = "Accessing workspace:\n/home/sam/.control-room/keeper\n❯ 1. No, exit\n  2. Yes, I trust this folder";
const SETTINGS = `${HOME}/.claude/settings.json`;

function fake(over = {}) {
  const disk = new Map([[`${APP}/hooks/settings-snippet.json`, SNIPPET], ...(over.disk || [])]);
  const calls = [];
  let clock = 1000;
  let screenText = over.screen || "";
  const d = {
    home: HOME, appDir: over.appDir || APP, execPath: "/Applications/Control Room.app/Contents/MacOS/Electron", configFile: CONFIG,
    tmuxBin: "tmuxBin" in over ? over.tmuxBin : "/x/tmux", intel: false, session: "cc",
    findClaude: () => ("claude" in over ? over.claude : "/u/claude"),
    signedIn: async () => ("signed" in over ? over.signed : true),
    startLogin: over.startLogin || (() => ({ url: Promise.resolve(null), done: Promise.resolve({ ok: false }), send() {}, kill() {} })),
    run: async (bin, args) => {
      calls.push([bin, ...args]);
      if (args[0] === "-V") { if (over.tmuxV === null) throw new Error("dyld: Symbol not found"); return over.tmuxV || "tmux 3.7c"; }
      if (args[0] === "has-session") { if (over.windows) return ""; throw new Error("no session"); }
      if (args[0] === "list-windows") return (over.windows || []).join("\n");
      if (args[0] === "capture-pane") return screenText;
      if (args[0] === "send-keys" && args.at(-1) === "Enter" && over.afterEnter) screenText = over.afterEnter;
      return over.runOut || "";
    },
    files: { read: (p) => { if (!disk.has(p)) throw new Error("ENOENT"); return disk.get(p); }, writeAtomic: (p, t) => disk.set(p, t) },
    exists: (p) => disk.has(p), mkdir: () => {},
    hookWired: (s) => hookWiringCheck(s).result === "pass",
    relaunch: () => calls.push(["relaunch"]), onChange: () => {},
    now: () => clock, sleep: async (ms) => { clock += ms; },
    readDir: async (p) => { calls.push(["readDir", p]); const c = (over.folderCodes || {})[p.split("/").pop()]; if (c) throw Object.assign(new Error(c), { code: c }); return []; },
    openSettings: (u) => calls.push(["openSettings", u]),
  };
  return { d, disk, calls, setScreen: (s) => { screenText = s; } };
}

test("a new Mac: no settings file → hooks written, no backup made, the check passes", async () => {
  const { d, disk } = fake();
  const ob = createOnboard(d);
  await ob.refresh();
  assert.equal(ob.view().hooksWired, false);
  const r = await ob.wireHooks();
  assert.deepEqual(r, { ok: true });
  assert.equal(ob.view().hooksWired, true);
  assert.ok(JSON.parse(disk.get(SETTINGS)).hooks.Stop);
  assert.equal([...disk.keys()].some((k) => k.includes("before-cr-onboard")), false);
});

test("existing settings are backed up and the user's own keys kept", async () => {
  const mine = JSON.stringify({ model: "opus", hooks: { Stop: [{ hooks: [{ type: "command", command: "say hi" }] }] } });
  const { d, disk } = fake({ disk: [[SETTINGS, mine]] });
  const ob = createOnboard(d);
  assert.deepEqual(await ob.wireHooks(), { ok: true });
  const s = JSON.parse(disk.get(SETTINGS));
  assert.equal(s.model, "opus");
  assert.equal(s.hooks.Stop[0].hooks[0].command, "say hi");
  assert.equal(disk.get(`${SETTINGS}.before-cr-onboard-1000`), mine);
});

test("broken settings JSON: nothing is written over it", async () => {
  const { d, disk } = fake({ disk: [[SETTINGS, "{ nope"]] });
  const ob = createOnboard(d);
  const r = await ob.wireHooks();
  assert.equal(r.ok, false);
  assert.match(r.error, /isn't valid JSON/);
  assert.equal(disk.get(SETTINGS), "{ nope");
});

test("start keeper: the trust screen waits for Yes, then Down Enter, config saved and the app restarts", async () => {
  const { d, disk, calls } = fake({ screen: TRUST, afterEnter: INPUT });
  const ob = createOnboard(d);
  await ob.refresh();
  await ob.wireHooks();
  assert.deepEqual(await ob.startKeeper(), { ok: true });
  assert.equal(ob.view().phase, "trust");
  assert.equal(ob.view().trust, "~/.control-room/keeper");
  const launch = calls.find((c) => c[1] === "new-session");
  assert.ok(launch, "a new session when cc is absent");
  assert.ok(launch.includes("/home/sam/.control-room/keeper"));
  assert.deepEqual(await ob.trustYes(), { ok: true });
  const keys = calls.filter((c) => c[1] === "send-keys").map((c) => c.at(-1));
  assert.deepEqual(keys, ["Down", "Enter"]);
  assert.equal(JSON.parse(disk.get(CONFIG)).keeper, "keeper");
  assert.equal(ob.view().phase, "done");
  await new Promise((r) => setTimeout(r, 900));
  assert.ok(calls.some((c) => c[0] === "relaunch"));
});

test("start keeper refuses before sign-in, tmux, or hooks", async () => {
  let ob = createOnboard(fake({ signed: false }).d); await ob.refresh();
  assert.match((await ob.startKeeper()).error, /sign in/);
  ob = createOnboard(fake({ tmuxBin: null }).d); await ob.refresh();
  assert.match((await ob.startKeeper()).error, /tmux/);
  ob = createOnboard(fake().d); await ob.refresh();
  assert.match((await ob.startKeeper()).error, /see your agents/);
});

test("an existing config is backed up, its rows kept, the keeper added once", async () => {
  const before = JSON.stringify({ roster: [{ key: "A", name: "Alpha" }], userName: "Sam" });
  const { d, disk } = fake({ disk: [[CONFIG, before]], screen: INPUT });
  const ob = createOnboard(d);
  await ob.refresh(); await ob.wireHooks();
  assert.deepEqual(await ob.startKeeper(), { ok: true });
  const c = JSON.parse(disk.get(CONFIG));
  assert.deepEqual(c.roster.map((r) => r.key), ["A", "keeper"]);
  assert.equal(c.userName, "Sam");
  assert.equal(disk.get(`${CONFIG}.before-cr-onboard-1000`), before);
});

test("a keeper that never reaches its message box is not saved", async () => {
  const sel = "Choose the text style\n❯ 1. Dark mode\n  2. Light mode";
  const { d, disk } = fake({ screen: sel });
  const ob = createOnboard(d);
  await ob.refresh(); await ob.wireHooks();
  const r = await ob.startKeeper();
  assert.equal(r.ok, false);
  assert.match(r.error, /didn't reach its message box/);
  assert.equal(disk.has(CONFIG), false);
  const blank = fake({ screen: "" });
  const ob2 = createOnboard(blank.d); await ob2.refresh(); await ob2.wireHooks();
  assert.match((await ob2.startKeeper()).error, /isn't showing anything/);
  assert.equal(blank.disk.has(CONFIG), false);
});

test("a second Start reuses the keeper's window", async () => {
  const { d, calls } = fake({ screen: INPUT, windows: ["A", "keeper"] });
  const ob = createOnboard(d);
  await ob.refresh(); await ob.wireHooks();
  assert.deepEqual(await ob.startKeeper(), { ok: true });
  assert.equal(calls.some((c) => c[1] === "new-window" || c[1] === "new-session"), false);
});

test("Yes is not pressed when the trust question changed", async () => {
  const { d, calls, setScreen } = fake({ screen: TRUST });
  const ob = createOnboard(d);
  await ob.refresh(); await ob.wireHooks();
  await ob.startKeeper();
  setScreen("something else");
  assert.equal((await ob.trustYes()).ok, false);
  assert.equal(calls.some((c) => c[1] === "send-keys"), false);
});

test("sign-in: the address shows, a code is sent, and success re-reads signed in", async () => {
  let sent = null, finish;
  const startLogin = () => ({ url: Promise.resolve("https://claude.ai/oauth/x"), done: new Promise((r) => { finish = r; }), send: (c) => { sent = c; }, kill() {} });
  let signed = false;
  const { d } = fake({ startLogin });
  d.signedIn = async () => signed;
  const ob = createOnboard(d);
  await ob.refresh();
  assert.deepEqual(ob.signIn(), { ok: true });
  await new Promise((r) => setImmediate(r));
  assert.equal(ob.view().phase, "signin-open");
  assert.equal(ob.view().url, "https://claude.ai/oauth/x");
  assert.match(ob.signInCode("a b").error, /whole code/);
  assert.deepEqual(ob.signInCode("abc123"), { ok: true });
  assert.equal(sent, "abc123");
  signed = true; finish({ ok: true });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(ob.view().signedIn, true);
  assert.equal(ob.view().phase, "idle");
  assert.equal(ob.view().url, "");
});

test("install: a failing installer shows its last lines", async () => {
  const { d } = fake({ claude: null });
  d.run = async () => { const e = new Error("exit 1"); e.stderr = "line1\nboom: no network"; throw e; };
  const ob = createOnboard(d);
  const r = await ob.installClaude();
  assert.equal(r.ok, false);
  assert.match(ob.view().installOut, /boom: no network/);
});

test("from the disk image: the page asks for Applications and refuses hooks and Start", async () => {
  const VOL = "/Volumes/Control Room/Control Room.app/Contents/Resources/app";
  const { d, disk } = fake({ appDir: VOL, disk: [[`${VOL}/hooks/settings-snippet.json`, SNIPPET]] });
  const ob = createOnboard(d);
  await ob.refresh();
  assert.equal(ob.view().misplaced, true);
  const r = await ob.wireHooks();
  assert.equal(r.ok, false);
  assert.match(r.error, /Drag Control Room to Applications/);
  assert.equal(disk.has(SETTINGS), false);
  assert.match((await ob.startKeeper()).error, /Drag Control Room to Applications|first/);
});

test("hooks left pointing at the disk image read as not wired, and Allow re-points them", async () => {
  const VOL = "/Volumes/Control Room/Control Room.app/Contents/Resources/app";
  const stale = SNIPPET.split("{{node}}").join("ELECTRON_RUN_AS_NODE=1 \\\"/Volumes/Control Room/Control Room.app/Contents/MacOS/Electron\\\"").split("{{crDir}}").join(VOL);
  const { d, disk } = fake({ disk: [[SETTINGS, JSON.stringify(JSON.parse(stale))]] });
  const ob = createOnboard(d);
  await ob.refresh();
  assert.equal(ob.view().hooksWired, false);
  assert.deepEqual(await ob.wireHooks(), { ok: true });
  assert.equal(ob.view().hooksWired, true);
  assert.ok(!disk.get(SETTINGS).includes("/Volumes/"));
  assert.ok(disk.has(`${SETTINGS}.before-cr-onboard-1000`));
});

test("tmux that won't run (`tmux -V` fails) is not a tick, and Start refuses", async () => {
  const { d } = fake({ tmuxV: null });
  const ob = createOnboard(d);
  await ob.refresh();
  assert.equal(ob.view().tmux, null);
  assert.equal(ob.view().tmuxBroken, true);
  await ob.wireHooks();
  assert.match((await ob.startKeeper()).error, /tmux isn't working/);
});

test("Start writes the keeper's CLAUDE.md once, never over the user's own", async () => {
  const guide = `${HOME}/.control-room/keeper/CLAUDE.md`;
  const { d, disk } = fake({ screen: INPUT });
  const ob = createOnboard(d);
  await ob.refresh();
  await ob.wireHooks();
  await ob.startKeeper();
  assert.match(disk.get(guide), /src\/keeper\/README\.md in full/);
  const mine = fake({ screen: INPUT, disk: [[guide, "my own"]] });
  const ob2 = createOnboard(mine.d);
  await ob2.refresh();
  await ob2.wireHooks();
  await ob2.startKeeper();
  assert.equal(mine.disk.get(guide), "my own");
});

test("folders: nothing read until the click; then each folder in turn, a no is false, a missing folder is fine", async () => {
  const { d, calls } = fake({ folderCodes: { Documents: "EPERM", Downloads: "ENOENT" } });
  const ob = createOnboard(d);
  await ob.refresh();
  assert.deepEqual(ob.view().folders, { desktop: null, documents: null, downloads: null });
  assert.equal(calls.some((c) => c[0] === "readDir"), false);
  assert.deepEqual(await ob.askFolders(), { ok: true });
  assert.deepEqual(calls.filter((c) => c[0] === "readDir").map((c) => c[1]), [`${HOME}/Desktop`, `${HOME}/Documents`, `${HOME}/Downloads`]);
  assert.deepEqual(ob.view().folders, { desktop: true, documents: false, downloads: true });
  assert.equal(ob.view().phase, "idle");
});

test("folders: Open System Settings opens the Files and Folders pane", async () => {
  const { d, calls } = fake();
  const ob = createOnboard(d);
  assert.deepEqual(ob.openFolderSettings(), { ok: true });
  assert.deepEqual(calls.at(-1), ["openSettings", "x-apple.systempreferences:com.apple.preference.security?Privacy_FilesAndFolders"]);
});

test("install: the switch reports a copy that still doesn't update itself, and the view carries why", async () => {
  const { d } = fake({});
  let st = { ok: false, why: "npm" };
  d.install = () => st;
  d.run = async () => "installed";
  const ob = createOnboard(d);
  await ob.refresh();
  assert.equal(ob.view().selfUpdating, false);
  assert.equal(ob.view().updateWhy, "npm");
  assert.equal((await ob.installClaude()).ok, false);
  assert.match(ob.view().error, /doesn't update itself/);
  st = { ok: true, why: null };
  assert.equal((await ob.installClaude()).ok, true);
  assert.equal(ob.view().selfUpdating, true);
});

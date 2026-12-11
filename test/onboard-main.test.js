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

// ---- The question, and "This Mac only runs agents" (SPEC "First open" › The question) ----
const HOST = "mac.example.ts.net", TS = "/Applications/Tailscale.app/Contents/MacOS/Tailscale";
const SERVE = `https://${HOST} (tailnet only)\n|-- / proxy http://127.0.0.1:4180\n\n`;
const STATUS = JSON.stringify({ BackendState: "Running", Self: { DNSName: HOST + "." } });
// One `tmux list-panes -a -F PANES` line (addons/link/test/setup.test.js has the same).
const pane = (session, n, name, { auto = 0, cmd = "zsh", dir = "/home/sam/x" } = {}) => [session, `@${n}`, `%${n}`, name, auto, cmd, dir].join("\t");
const ADOPT = [pane("Studio Graphics Mac", 1, "2.1.336", { auto: 1, cmd: "2.1.336", dir: "/home/sam/songs" }), pane("Studio Graphics Mac", 2, "web", { cmd: "claude", dir: "/home/sam/web" })].join("\n") + "\n";

// fake() plus a Mac with Tailscale and tmux windows. over: ts (false = no Tailscale), status, serve (answers in turn,
// one step per `serve --bg`), panes, keepName, savedMode, and fake()'s own. `log` is every change in order.
function mac(over = {}) {
  const f = fake(over), log = [], names = {}, autoOff = {};
  let serveAt = 0;
  const serve = over.serve || [SERVE], base = f.d.run, write = f.d.files.writeAtomic;
  if (over.ts !== false) f.disk.set(TS, "");
  f.d.tsBins = [TS];
  f.d.savedMode = over.savedMode;
  f.d.saveMode = (m) => log.push(`mode ${m}`);
  f.d.pairOnStart = () => log.push("pairOnStart");
  f.d.relaunch = () => log.push("relaunch");
  f.d.files.writeAtomic = (p, t) => { log.push(`write ${p.replace(HOME, "~")}`); write(p, over.garble === p ? t + " " : t); };
  f.d.run = async (bin, args) => {
    const a = args.join(" ");
    if (bin === TS && args[0] === "status") return over.status || STATUS;
    if (bin === TS && a === "serve status") return serve[Math.min(serveAt, serve.length - 1)];
    if (bin === TS && args[0] === "serve") { log.push(`tailscale ${a}`); serveAt += 1; return ""; }
    if (/scutil$/.test(bin)) return "Studio Mac\n";
    if (args[0] === "list-panes") return over.panes || "";
    if (args[0] === "rename-window") { log.push(`tmux ${a}`); names[args[2]] = args[3]; return ""; }
    if (args[0] === "set-option") { log.push(`tmux ${a}`); autoOff[args[3]] = true; return ""; }
    if (args[0] === "display-message") return over.keepName === false ? "2.1.337\t1\n" : `${names[args[3]]}\t${autoOff[args[3]] ? 0 : 1}\n`;
    return base(bin, args);
  };
  return { ...f, log };
}
const FORM = { name: "Studio Mac", restarter: true, picks: [{ id: "k:web", key: "web" }, { id: "%1", key: "songs" }] };

test("the question: no answer at first, each answer kept, Back clears it, a kept answer opens where it was", async () => {
  const m = mac();
  const ob = createOnboard(m.d);
  await ob.refresh();
  assert.equal(ob.view().mode, null);
  assert.equal(ob.view().device, null);
  assert.deepEqual(await ob.choose("full"), { ok: true });
  assert.equal(ob.view().mode, "full");
  assert.deepEqual(await ob.choose(null), { ok: true });
  assert.equal((await ob.choose("both")).ok, false);
  assert.deepEqual(await ob.choose("device"), { ok: true });
  assert.equal(ob.view().device.name, "Studio Mac", "picking it reads the Mac");
  assert.equal(ob.view().phase, "idle");
  assert.deepEqual(m.log, ["mode full", "mode null", "mode device"]);
  assert.equal((await ob.deviceCheck()).ok, true);
  const again = createOnboard(mac({ savedMode: "device" }).d);
  assert.equal(again.view().mode, "device");
  await again.refresh();
  assert.equal(again.view().device.host, HOST);
  const full = createOnboard(mac({ savedMode: "full" }).d);
  assert.equal((await full.deviceCheck()).ok, false);
  assert.match((await full.deviceSetUp(FORM)).error, /Pick how you use this Mac first/);
});

test("only runs agents: what the form shows of a Mac with agents already running", async () => {
  const m = mac({ panes: ADOPT, serve: ["No serve config\n"] });
  const ob = createOnboard(m.d);
  await ob.refresh();
  await ob.choose("device");
  assert.deepEqual(ob.view().device, { problem: "", host: HOST, name: "Studio Mac", session: "Studio Graphics Mac", sessions: [], odd: [], restarter: false, serve: true, hooks: true,
    rows: [{ id: "%1", key: "songs", was: "2.1.336", dir: "/home/sam/songs", rename: true, on: true }, { id: "k:web", key: "web", dir: "/home/sam/web", rename: false, on: true }] });
  assert.deepEqual(m.log, ["mode device"], "reading changes nothing");
});

test("only runs agents: each thing that stops it is one sentence, and Set Up then changes nothing", async () => {
  const stops = async (over, re) => {
    const m = mac(over);
    const before = new Map(m.disk);
    const ob = createOnboard(m.d);
    await ob.refresh();
    await ob.choose("device");
    assert.match(ob.view().device.problem, re);
    const r = await ob.deviceSetUp(FORM);
    assert.equal(r.ok, false);
    assert.match(r.error, re);
    assert.equal(ob.view().phase, "idle");
    assert.deepEqual([...m.disk], [...before], "no file written");
    assert.deepEqual(m.log, ["mode device"], "nothing run");
  };
  await stops({ ts: false }, /Tailscale isn't on this Mac/);
  await stops({ status: JSON.stringify({ BackendState: "NeedsLogin" }) }, /Tailscale is signed out/);
  await stops({ status: JSON.stringify({ BackendState: "Stopped", Self: { DNSName: HOST } }) }, /Tailscale is off/);
  await stops({ status: JSON.stringify({ BackendState: "Running", Self: { DNSName: "" } }) }, /no private https name yet/);
  await stops({ serve: [`https://${HOST} (tailnet only)\n|-- / proxy http://127.0.0.1:3000\n`] }, /already goes somewhere else/);
  await stops({ disk: [[CONFIG, "{oops"]] }, /config\.json isn't valid JSON, so nothing was changed/);
  await stops({ disk: [[CONFIG, "[]"]] }, /config\.json isn't valid JSON/);
  await stops({ disk: [[SETTINGS, "{ nope"]] }, /settings\.json isn't valid JSON, so nothing was changed/);
  await stops({ disk: [[CONFIG, '{"watchdogDir":"/x"}']] }, /its own program that restarts agents/);
  await stops({ appDir: "/home/sam/src/control-room", disk: [["/home/sam/src/control-room/hooks/settings-snippet.json", SNIPPET]] }, /Drag Control Room to Applications/);
});

test("Set Up on a fresh Mac: address, hooks, window names, settings, in that order; then no window and the code once", async () => {
  const m = mac({ panes: ADOPT, serve: ["No serve config\n", SERVE] });
  const ob = createOnboard(m.d);
  await ob.refresh();
  await ob.choose("device");
  assert.deepEqual(await ob.deviceSetUp(FORM), { ok: true });
  assert.deepEqual(m.log, ["mode device", "tailscale serve --bg 4180", "write ~/.claude/settings.json",
    "tmux rename-window -t %1 songs", "tmux set-option -w -t %1 automatic-rename off", "write ~/.control-room/config.json", "mode null", "pairOnStart"]);
  assert.deepEqual(JSON.parse(m.disk.get(CONFIG)), { addons: ["link"], deviceOnly: true, phoneHost: HOST, macName: "Studio Mac", deviceRestarter: true, tmuxSession: "Studio Graphics Mac",
    roster: [{ key: "web", name: "web", dir: "/home/sam/web" }, { key: "songs", name: "songs", dir: "/home/sam/songs" }] });
  assert.equal("keeper" in JSON.parse(m.disk.get(CONFIG)), false, "no keeper, ever");
  assert.ok(JSON.parse(m.disk.get(SETTINGS)).hooks.Stop);
  assert.equal([...m.disk.keys()].some((k) => k.includes("before-cr-onboard")), false, "nothing was there to back up");
  assert.equal(ob.view().phase, "done");
  assert.ok(!m.calls.some((c) => /kill|respawn|send-keys|new-window|new-session/.test(String(c[1]))), "an agent is never stopped, typed into or started");
  await new Promise((r) => setTimeout(r, 900));
  assert.equal(m.log.at(-1), "relaunch");
});

test("Set Up keeps the user's own settings: both files backed up, other keys kept, only what is left is changed", async () => {
  const cfg = JSON.stringify({ userName: "Sam", roster: [{ key: "a" }], macName: "Church Mac" }), mine = JSON.stringify({ model: "opus" });
  const m = mac({ disk: [[CONFIG, cfg], [SETTINGS, mine]], panes: pane("cc", 1, "web", { cmd: "claude", dir: "/home/sam/web" }) + "\n" });
  const ob = createOnboard(m.d);
  await ob.refresh();
  await ob.choose("device");
  assert.equal(ob.view().device.name, "Church Mac");
  assert.equal(ob.view().device.serve, false);
  assert.deepEqual(await ob.deviceSetUp({ name: "Church Mac", restarter: false, picks: [{ id: "k:web", key: "web" }] }), { ok: true });
  assert.deepEqual(m.log.slice(1), ["write ~/.claude/settings.json.before-cr-onboard-1000", "write ~/.claude/settings.json", "write ~/.control-room/config.json.before-cr-onboard-1000", "write ~/.control-room/config.json", "mode null", "pairOnStart"]);
  assert.equal(m.disk.get(`${CONFIG}.before-cr-onboard-1000`), cfg);
  assert.equal(m.disk.get(`${SETTINGS}.before-cr-onboard-1000`), mine);
  assert.deepEqual(JSON.parse(m.disk.get(CONFIG)), { userName: "Sam", roster: [{ key: "a" }, { key: "web", name: "web", dir: "/home/sam/web" }], macName: "Church Mac", addons: ["link"], deviceOnly: true, phoneHost: HOST, deviceRestarter: false });
  assert.equal(JSON.parse(m.disk.get(SETTINGS)).model, "opus");
});

test("Set Up refuses before the first change: a name, a row that is gone, a window name that can't be used", async () => {
  const refuses = async (form, re) => {
    const m = mac({ panes: ADOPT, serve: ["No serve config\n", SERVE] });
    const ob = createOnboard(m.d);
    await ob.refresh();
    await ob.choose("device");
    const r = await ob.deviceSetUp(form);
    assert.equal(r.ok, false);
    assert.match(r.error, re);
    assert.equal(ob.view().error, r.error);
    assert.equal(ob.view().phase, "idle");
    assert.deepEqual(m.log, ["mode device"], "nothing changed");
    assert.equal(m.disk.has(CONFIG) || m.disk.has(SETTINGS), false);
  };
  await refuses({ ...FORM, name: "" }, /Name this Mac/);
  await refuses({ ...FORM, name: "a/b" }, /Name this Mac/);
  await refuses(null, /Name this Mac/);
  await refuses({ ...FORM, picks: [{ id: "k:gone", key: "gone" }] }, /The agents on this Mac changed/);
  await refuses({ ...FORM, picks: [{ id: "%1", key: "web" }] }, /needs another window name\. "web" is taken here/);
  await refuses({ ...FORM, picks: [{ id: "%1", key: "" }] }, /needs another window name\. Letters, digits/);
});

test("Set Up stops where a step fails: nothing after it is done, and nothing restarts", async () => {
  const run = async (over) => { const m = mac({ panes: ADOPT, ...over }); const ob = createOnboard(m.d); await ob.refresh(); await ob.choose("device"); const r = await ob.deviceSetUp(FORM); await new Promise((res) => setTimeout(res, 900)); return { m, ob, r }; };
  const serve = await run({ serve: ["No serve config\n"] });
  assert.match(serve.r.error, /didn't turn on this Mac's private https address\. Nothing else was changed/);
  assert.deepEqual(serve.m.log, ["mode device", "tailscale serve --bg 4180"]);
  const name = await run({ keepName: false });
  assert.match(name.r.error, /tmux didn't keep the window name "songs", so this Mac's settings were not saved/);
  assert.equal(name.m.disk.has(CONFIG), false);
  const garbled = await run({ garble: CONFIG });
  assert.match(garbled.r.error, /didn't save as written, so nothing was restarted/);
  for (const x of [serve, name, garbled]) {
    assert.equal(x.ob.view().phase, "idle");
    assert.ok(!x.m.log.includes("relaunch") && !x.m.log.includes("pairOnStart") && !x.m.log.includes("mode null"));
  }
  // The click after the stop picks up from there: the hooks are in, so only the name and the settings are left.
  const m = mac({ panes: ADOPT, keepName: false });
  const ob = createOnboard(m.d);
  await ob.refresh(); await ob.choose("device"); await ob.deviceSetUp(FORM);
  assert.equal(ob.view().device.hooks, false, "re-read after the stop");
});

test("agents in two tmux sessions: the list follows the picked one, and it is the one saved", async () => {
  const m = mac({ panes: ADOPT + pane("team", 3, "api", { cmd: "claude", dir: "/home/sam/api" }) + "\n" + pane("a.b", 4, "x", { cmd: "claude" }) + "\n" });
  const ob = createOnboard(m.d);
  await ob.refresh();
  await ob.choose("device");
  assert.deepEqual(ob.view().device.sessions, ["Studio Graphics Mac", "team"]);
  assert.deepEqual(ob.view().device.odd, ["a.b"]);
  assert.equal(ob.deviceSession("nope").ok, false);
  assert.deepEqual(ob.deviceSession("team"), { ok: true });
  assert.deepEqual(ob.view().device.rows.map((r) => r.id), ["k:api"]);
  await ob.deviceCheck();
  assert.equal(ob.view().device.session, "team", "a re-read keeps the pick");
  assert.deepEqual(await ob.deviceSetUp({ name: "Studio Mac", restarter: false, picks: [{ id: "k:api", key: "api" }] }), { ok: true });
  const c = JSON.parse(m.disk.get(CONFIG));
  assert.equal(c.tmuxSession, "team");
  assert.deepEqual(c.roster, [{ key: "api", name: "api", dir: "/home/sam/api" }]);
});

"use strict";
// A Mac nobody sits at, set up from its own Terminal (SPEC "Device-only mode" › The setup command, › Start at
// login): the named steps' rules (lib-setup.js), the command with a fake Mac (setup-cli.js), the login job
// (main/loginjob.js) and the pasted install line (install.sh). No Electron, no network, nothing run for real.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const S = require("../lib-setup");
const { main } = require("../setup-cli");
const { createLoginJob } = require("../../../main/loginjob");

const ROOT = path.join(__dirname, "..", "..", "..", "..");
const HOST = "mac.example.ts.net";
const SERVE = `https://${HOST} (tailnet only)\n|-- / proxy http://127.0.0.1:4180\n\n`;
const STATUS = JSON.stringify({ BackendState: "Running", Self: { DNSName: HOST + "." } });

test("the steps are a fixed, named list", () => {
  assert.deepEqual(S.STEPS.map((s) => s.id), ["tailscale", "serve", "name", "hooks", "agents", "restarter", "config", "start", "pair"]);
});

test("Tailscale's answers", () => {
  assert.deepEqual(S.tailnetOf(STATUS), { state: "Running", host: HOST });
  assert.deepEqual(S.tailnetOf("{}"), { state: null, host: "" });
  assert.deepEqual(S.tailnetOf("not json"), { state: null, host: "" });
  assert.equal(S.tailnetOf(JSON.stringify({ BackendState: "Running", Self: { DNSName: "bad host/x." } })).host, "");
  assert.equal(S.serveOk(SERVE, HOST), true);
  assert.equal(S.serveOk(SERVE, "other.example.ts.net"), false);
  assert.equal(S.serveOk(`https://${HOST}:8443 (tailnet only)\n|-- / proxy http://127.0.0.1:4180\n`, HOST), false, "another port is not the door");
  assert.equal(S.serveOk(`https://${HOST} (tailnet only)\n|-- /x proxy http://127.0.0.1:4180\n`, HOST), false, "a path is not the door");
  const other = `https://${HOST} (tailnet only)\n|-- / proxy http://127.0.0.1:3000\n`;
  assert.equal(S.serveOk(other, HOST), false);
  assert.equal(S.serveTaken(other, HOST), true, "something else is served there: never replaced");
  assert.equal(S.serveTaken("No serve config\n", HOST), false);
  assert.equal(S.serveTaken(SERVE, HOST), false);
});

test("tmux windows become roster rows only when they can", () => {
  const panes = "cc\tgraphics\t/home/sam/church\ncc\tgraphics\t/home/sam/church\ncc\tbad name\t/home/sam/x\ncc\tInbox\t/home/sam/x\nother\tw\t/home/sam/y\ncc\told\t/home/sam/o\ncc\trel\tnot/abs\n";
  assert.deepEqual(S.windowsOf(panes, "cc", [{ key: "old" }]), [{ key: "graphics", name: "graphics", dir: "/home/sam/church" }]);
  assert.deepEqual(S.windowsOf("", "cc", null), []);
});

test("the config keeps every other key", () => {
  const c = S.mergeConfig({ userName: "Sam", addons: ["robots"], roster: [{ key: "a" }] }, { host: HOST, name: "Studio Mac", restarter: true, rows: [{ key: "b", name: "b", dir: "/x" }] });
  assert.deepEqual(c, { userName: "Sam", addons: ["robots", "link"], roster: [{ key: "a" }, { key: "b", name: "b", dir: "/x" }], deviceOnly: true, phoneHost: HOST, macName: "Studio Mac", deviceRestarter: true });
  assert.deepEqual(S.mergeConfig({ addons: ["link"] }, { host: HOST, name: "M", restarter: false, rows: [] }), { addons: ["link"], deviceOnly: true, phoneHost: HOST, macName: "M", deviceRestarter: false });
  assert.match(S.refusal({ watchdogDir: "/x" }), /its own program that restarts agents/);
  assert.equal(S.refusal({}), "");
});

test("the app's own process, never a script run with its binary", () => {
  const B = "/Applications/Control Room.app";
  const ps = `  10 ${B}/Contents/MacOS/Electron\n  11 ${B}/Contents/MacOS/Electron --cr-updated\n  12 ${B}/Contents/MacOS/Electron ${B}/Contents/Resources/app/hooks/cr-hook.mjs\n  13 ${B}/Contents/Frameworks/Electron Helper.app/Contents/MacOS/Electron Helper --type=gpu\n  14 /Applications/Other.app/Contents/MacOS/Electron\n`;
  assert.deepEqual(S.appPids(ps, B), [10, 11]);
  assert.equal(S.bundleOf(`${B}/Contents/Resources/app`), B);
  assert.equal(S.bundleOf("/home/sam/src/control-room"), "");
});

// A fake Mac: answers typed in order, files in a Map, commands by name.
function fakeMac({ answers, files = {}, serve = [SERVE], status = STATUS, ps = "", sockAfterOpen = true, pairExit = 0, panes = "" }) {
  const disk = new Map(Object.entries(files)), said = [], ran = [], asked = [];
  const B = "/Applications/Control Room.app", APP = `${B}/Contents/Resources/app`;
  disk.set("/Applications/Tailscale.app/Contents/MacOS/Tailscale", "");
  disk.set(`${APP}/hooks/settings-snippet.json`, fs.readFileSync(path.join(ROOT, "hooks", "settings-snippet.json"), "utf8"));
  let serveAt = 0, t = 1000;
  const d = {
    home: "/home/sam", appDir: APP, execPath: `${B}/Contents/MacOS/Electron`, tty: true, tmuxBin: "/usr/bin/tmux", now: () => t++,
    out: (s) => said.push(s), ask: async (q) => { asked.push(q); if (!answers.length) throw new Error("asked past the script: " + q); return answers.shift(); },
    done() {}, exists: (p) => disk.has(p), read: (p) => { if (!disk.has(p)) throw new Error("ENOENT " + p); return disk.get(p); },
    write: (p, text, mode) => { disk.set(p, text); d.modes[p] = mode; }, modes: {}, wait: async () => {},
    pair: async () => { ran.push("pair"); return pairExit; },
    run: async (bin, args) => {
      ran.push([path.basename(bin), ...args].join(" "));
      if (/Tailscale$/.test(bin) && args[0] === "status") return status;
      if (/Tailscale$/.test(bin) && args.join(" ") === "serve status") return serve[Math.min(serveAt, serve.length - 1)];
      if (/Tailscale$/.test(bin) && args[0] === "serve") { serveAt += 1; return ""; }
      if (/scutil$/.test(bin)) return "Studio Mac\n";
      if (/tmux$/.test(bin)) return panes;
      if (/ps$/.test(bin)) return ps;
      if (/open$/.test(bin)) { if (sockAfterOpen) disk.set("/home/sam/.control-room/link-pair.sock", ""); return ""; }
      return "";
    },
  };
  return { d, disk, said, ran, asked, text: () => said.join("\n") };
}
const CFG = "/home/sam/.control-room/config.json", SET = "/home/sam/.claude/settings.json";

test("a fresh Mac: every step on its y, then linked", async () => {
  const m = fakeMac({ answers: ["y", "", "y", "y", "y", "y", "y"], serve: ["No serve config\n", SERVE], panes: "cc\tgraphics\t/home/sam/church\n" });
  assert.equal(await main(m.d), 0);
  const c = JSON.parse(m.disk.get(CFG));
  assert.deepEqual(c, { addons: ["link"], deviceOnly: true, phoneHost: HOST, macName: "Studio Mac", deviceRestarter: true, roster: [{ key: "graphics", name: "graphics", dir: "/home/sam/church" }] });
  assert.equal(m.d.modes[CFG], 0o600);
  assert.ok(m.ran.includes("Tailscale serve --bg 4180"));
  assert.ok(JSON.parse(m.disk.get(SET)).hooks, "the hooks were added");
  assert.ok(m.ran.includes("open -g -j -a /Applications/Control Room.app"));
  assert.equal(m.ran.at(-1), "pair");
  assert.match(m.text(), /Set up and linked\.$/);
  assert.equal(m.asked.length, 7, "one question per step that changes something");
});

test("a no leaves that step undone and writes nothing it guards", async () => {
  const serveNo = fakeMac({ answers: ["n"], serve: ["No serve config\n"] });
  assert.equal(await main(serveNo.d), 1);
  assert.ok(!serveNo.ran.some((r) => /serve --bg/.test(r)) && !serveNo.disk.has(CFG));
  const saveNo = fakeMac({ answers: ["", "n", "n", "n"], files: { [CFG]: '{"userName":"Sam"}' } });
  assert.equal(await main(saveNo.d), 1);
  assert.equal(saveNo.disk.get(CFG), '{"userName":"Sam"}');
  assert.ok(!saveNo.disk.has(SET) && !saveNo.ran.some((r) => /^open/.test(r)), "no hooks, no start");
  assert.match(saveNo.text(), /Your settings file was not changed\.$/);
});

test("the old settings are backed up, and a second run asks only what is left", async () => {
  const m = fakeMac({ answers: ["Studio", "y", "y", "y", "n"], files: { [CFG]: '{"userName":"Sam"}' } });
  assert.equal(await main(m.d), 0);
  assert.equal(m.disk.get([...m.disk.keys()].find((k) => k.startsWith(CFG + ".before-link-setup-"))), '{"userName":"Sam"}');
  assert.equal(JSON.parse(m.disk.get(CFG)).macName, "Studio");
  assert.match(m.text(), /Set up\. To link later, run this again\.$/);
  const again = fakeMac({ answers: ["", "y", "y"], files: Object.fromEntries(m.disk) });
  assert.equal(await main(again.d), 0);
  assert.match(again.text(), /Already set\.[\s\S]*Already set\.[\s\S]*Already saved\./);
  assert.ok(!again.ran.some((r) => /^open/.test(r)), "already running with no window: not started again");
  assert.equal(again.ran.at(-1), "pair");
});

test("what stops it before anything changes", async () => {
  const stops = async (over, re) => { const m = fakeMac({ answers: [], ...over }); assert.equal(await main(m.d), 1); assert.match(m.text(), re); assert.ok(!m.disk.has(CFG) || over.files, "nothing saved"); return m; };
  await stops({ status: JSON.stringify({ BackendState: "NeedsLogin" }) }, /Tailscale is signed out/);
  await stops({ status: JSON.stringify({ BackendState: "Stopped", Self: { DNSName: HOST } }) }, /Tailscale is off/);
  await stops({ status: JSON.stringify({ BackendState: "Running", Self: { DNSName: "" } }) }, /no private https name yet/);
  await stops({ serve: [`https://${HOST} (tailnet only)\n|-- / proxy http://127.0.0.1:3000\n`] }, /already goes somewhere else/);
  await stops({ files: { [CFG]: "{oops" } }, /isn't valid JSON, so nothing was changed/);
  await stops({ files: { [CFG]: '{"watchdogDir":"/x"}' } }, /its own program that restarts agents/);
  const noTty = fakeMac({ answers: [] }); noTty.d.tty = false;
  assert.equal(await main(noTty.d), 1);
  assert.match(noTty.text(), /Run this yourself in a Terminal window/);
  const src = fakeMac({ answers: [] }); src.d.appDir = "/home/sam/src/control-room";
  assert.equal(await main(src.d), 1);
  assert.match(src.text(), /Put Control Room in Applications first/);
});

test("a Control Room with a window is restarted only on a y", async () => {
  const B = "/Applications/Control Room.app";
  const no = fakeMac({ answers: ["", "n", "n", "y", "n"], ps: `  10 ${B}/Contents/MacOS/Electron\n` });
  assert.equal(await main(no.d), 1);
  assert.ok(!no.ran.some((r) => /^osascript|^open/.test(r)));
  assert.match(no.text(), /Quit Control Room and open it again when you are ready/);
});

test("the code never passes through the setup command", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "setup-cli.js"), "utf8");
  assert.ok(!/link-peers|openPairing|require\("\.\/(door|store|client|main|pairdoor)"\)/.test(src), "it reads no key and opens no pairing itself");
  assert.match(src, /require\("\.\/pair-cli"\)\.main\(/, "it asks pair-cli, which only waits");
});

// The login job, with a fake launchd.
function fakeLaunchd() {
  const disk = new Map(), ran = [], loaded = new Set();
  const d = { home: "/home/sam", appDir: "/Applications/Control Room.app/Contents/Resources/app", cfg: {}, uid: 501,
    run: async (bin, args) => { ran.push(args.join(" ")); const l = args.at(-1);
      if (args[0] === "print") { if (!loaded.has(args[1])) throw new Error("not loaded"); return ""; }
      if (args[0] === "bootstrap") { loaded.add("gui/501/local.device"); return ""; }
      if (args[0] === "bootout") { if (!loaded.delete(l)) throw new Error("none"); return ""; }
      return ""; },
    files: { read: (p) => { if (!disk.has(p)) { const e = new Error("none"); e.code = "ENOENT"; throw e; } return disk.get(p); }, write: (p, t) => disk.set(p, t), unlink: (p) => { if (!disk.delete(p)) { const e = new Error("none"); e.code = "ENOENT"; throw e; } }, mkdir() {} } };
  return { d, disk, ran, loaded };
}

test("start at login follows device-only mode", async () => {
  const f = fakeLaunchd(), job = createLoginJob(f.d);
  assert.equal(job.label, "local.device");
  assert.deepEqual(await job.reconcile(false), { ok: true });
  assert.equal(f.ran.length, 0, "a Mac with a window and no job: nothing run");
  assert.deepEqual(await job.reconcile(true), { ok: true });
  const text = f.disk.get("/home/sam/Library/LaunchAgents/local.device.plist");
  assert.match(text, /<string>\/usr\/bin\/open<\/string><string>-g<\/string><string>-j<\/string><string>-a<\/string><string>\/Applications\/Control Room\.app<\/string>/);
  assert.match(text, /<key>RunAtLoad<\/key><true\/>/);
  assert.ok(!/KeepAlive|StartInterval/.test(text), "once at login, never kept alive");
  const n = f.ran.length;
  assert.deepEqual(await job.reconcile(true), { ok: true });
  assert.deepEqual(f.ran.slice(n), ["print gui/501/local.device"], "unchanged and loaded: nothing rewritten");
  assert.deepEqual(await job.reconcile(false), { ok: true });
  assert.equal(f.disk.size, 0);
  assert.equal(f.loaded.size, 0);
  const src = createLoginJob({ ...f.d, appDir: "/home/sam/src/control-room" });
  assert.equal((await src.on()).ok, false, "a source folder has no app to open");
});

test("main wires both: the login job and the no-window restarter switch", () => {
  const src = fs.readFileSync(path.join(ROOT, "src", "main", "main.js"), "utf8");
  assert.match(src, /createLoginJob\([\s\S]{0,700}\.reconcile\(DEVICE_ONLY\)/);
  assert.match(src, /const restarterOn = \(\) => !MODEL_REQ_DIR && \(DEVICE_ONLY \? CONFIG\.deviceRestarter\(\) : /);
});

test("the install line: https only, checked before it is copied, no sudo", () => {
  const sh = fs.readFileSync(path.join(ROOT, "install.sh"), "utf8");
  assert.match(sh, /^set -euo pipefail$/m);
  assert.ok(!/\bsudo\b(?! *\.)/.test(sh.replace(/^#.*$/gm, "")), "no sudo outside comments");
  const order = ["shasum -a 256", "hdiutil verify", "codesign --verify --deep --strict", 'mv "$TMP/Control Room.app" "$APP"'].map((s) => sh.indexOf(s));
  assert.ok(order.every((n, i) => n > 0 && (i === 0 || n > order[i - 1])), "SHA-256, image, signature, then the copy");
  assert.match(sh, /if \[ -d "\$APP" \]; then\n  say "Control Room is already in Applications; left as it is\."/);
  assert.match(fs.readFileSync(path.join(ROOT, "README.md"), "utf8"), /raw\.githubusercontent\.com\/automatemyai\/control-room\/main\/install\.sh/);
});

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

// One `tmux list-panes -a -F PANES` line: session, window id, pane id, window name, auto-rename, command, folder.
const pane = (session, n, name, { auto = 0, cmd = "zsh", dir = "/home/sam/x" } = {}) => [session, `@${n}`, `%${n}`, name, auto, cmd, dir].join("\t");

test("tmux windows become roster rows only when they can", () => {
  const wins = S.panesOf([
    pane("cc", 1, "graphics", { dir: "/home/sam/church" }), [ "cc", "@1", "%9", "graphics", 0, "zsh", "/home/sam/church" ].join("\t"),
    pane("cc", 2, "bad name"), pane("cc", 3, "Inbox"), pane("other", 4, "w", { dir: "/home/sam/y" }), pane("cc", 5, "old", { dir: "/home/sam/o" }),
    pane("cc", 6, "rel", { dir: "not/abs" }), pane("cc", 7, "zsh", { auto: 1 }), "junk", "",
  ].join("\n"));
  assert.equal(wins.length, 7, "one entry per window: a second pane and a line that is no pane are dropped");
  assert.deepEqual(S.windowsOf(wins, "cc", [{ key: "old" }]), [{ key: "graphics", name: "graphics", dir: "/home/sam/church" }]);
  assert.deepEqual(S.windowsOf(S.panesOf(""), "cc", null), []);
});

test("an agent that was there first: any session, and a window name tmux changes by itself", () => {
  const wins = S.panesOf([
    pane("Studio Graphics Mac", 1, "2.1.336", { auto: 1, cmd: "2.1.336", dir: "/home/sam/Pro Songs" }),
    pane("Studio Graphics Mac", 2, "claude", { auto: 1, cmd: "claude", dir: "/home/sam/web" }),
    pane("Studio Graphics Mac", 3, "notes", { cmd: "vim" }), pane("a.b", 4, "x", { cmd: "claude" }), pane("idle", 5, "sh"),
  ].join("\n"));
  assert.deepEqual(S.sessionsOf(wins), { names: ["Studio Graphics Mac"], odd: ["a.b"] }, "only sessions with an agent; a name Switchboard can't use is told apart");
  const found = S.windowsOf(wins, "Studio Graphics Mac", []);
  assert.deepEqual(found, [{ pane: "%1", was: "2.1.336", dir: "/home/sam/Pro Songs" }, { pane: "%2", was: "claude", dir: "/home/sam/web" }, { key: "notes", name: "notes", dir: "/home/sam/x" }]);
  const taken = S.takenOf(wins, "Studio Graphics Mac", [{ key: "listed" }]);
  assert.deepEqual([...taken].sort(), ["listed", "notes"]);
  assert.equal(S.suggestKey(found[0], taken), "Pro-Songs", "a version number is never offered; the folder's name is");
  assert.equal(S.suggestKey(found[1], taken), "claude", "its own name when that can be a key");
  assert.equal(S.suggestKey({ was: "1.2", dir: "/" }, taken), "");
  assert.equal(S.keyRefusal("Graphics", taken), "");
  for (const bad of ["", "a b", "Inbox", "notes", "listed", "x".repeat(33)]) assert.notEqual(S.keyRefusal(bad, taken), "", bad);
  assert.equal(S.plain("a\u001b[31mb"), "a?[31mb");
});

test("the config keeps every other key", () => {
  const c = S.mergeConfig({ userName: "Sam", addons: ["robots"], roster: [{ key: "a" }] }, { host: HOST, name: "Studio Mac", restarter: true, rows: [{ key: "b", name: "b", dir: "/x" }] });
  assert.deepEqual(c, { userName: "Sam", addons: ["robots", "link"], roster: [{ key: "a" }, { key: "b", name: "b", dir: "/x" }], deviceOnly: true, phoneHost: HOST, macName: "Studio Mac", deviceRestarter: true });
  assert.deepEqual(S.mergeConfig({ addons: ["link"] }, { host: HOST, name: "M", restarter: false, rows: [] }), { addons: ["link"], deviceOnly: true, phoneHost: HOST, macName: "M", deviceRestarter: false });
  assert.equal(S.mergeConfig({}, { host: HOST, name: "M", restarter: false, rows: [], session: "Studio Graphics Mac" }).tmuxSession, "Studio Graphics Mac");
  assert.equal("tmuxSession" in S.mergeConfig({}, { host: HOST, name: "M", restarter: false, rows: [], session: "cc" }), false, "the default session is never written");
  assert.equal(S.mergeConfig({ tmuxSession: "team" }, { host: HOST, name: "M", restarter: false, rows: [], session: "team" }).tmuxSession, "team");
  assert.match(S.refusal({ watchdogDir: "/x" }), /its own program that restarts agents/);
  assert.equal(S.refusal({}), "");
});

test("the first-open page's form: what stops it, which session, the checklist, and the ticks", () => {
  const ok = { bundle: "/Applications/Control Room.app", temp: false, cfg: {}, ts: "/x/tailscale", net: { state: "Running", host: HOST }, serve: SERVE };
  assert.equal(S.problemOf(ok), "");
  assert.equal(S.problemOf({ ...ok, serve: "No serve config\n" }), "", "an address not served yet is Set Up's own step");
  assert.match(S.problemOf({ ...ok, bundle: "" }), /Drag Switchboard to Applications/);
  assert.match(S.problemOf({ ...ok, temp: true }), /Drag Switchboard to Applications/);
  assert.match(S.problemOf({ ...ok, cfg: { watchdogDir: "/x" } }), /its own program that restarts agents/);
  assert.match(S.problemOf({ ...ok, ts: "" }), /Tailscale isn't on this Mac/);
  assert.match(S.problemOf({ ...ok, net: { state: "NeedsLogin", host: "" } }), /signed out/);
  assert.match(S.problemOf({ ...ok, net: { state: "Stopped", host: HOST } }), /Tailscale is off/);
  assert.match(S.problemOf({ ...ok, net: null }), /Tailscale is off/);
  assert.match(S.problemOf({ ...ok, net: { state: "Running", host: "" } }), /no private https name yet/);
  assert.match(S.problemOf({ ...ok, serve: `https://${HOST} (tailnet only)\n|-- / proxy http://127.0.0.1:3000\n` }), /already goes somewhere else/);

  const wins = S.panesOf([
    pane("Studio Graphics Mac", 1, "2.1.336", { auto: 1, cmd: "2.1.336", dir: "/home/sam/Pro Songs" }), pane("Studio Graphics Mac", 2, "web", { cmd: "claude", dir: "/home/sam/web" }),
    pane("Studio Graphics Mac", 3, "notes", { cmd: "vim" }), pane("Studio Graphics Mac", 4, "1.2", { auto: 1, cmd: "claude", dir: "/" }), pane("team", 5, "api", { cmd: "claude" }), pane("a.b", 6, "x", { cmd: "claude" }),
  ].join("\n"));
  assert.deepEqual(S.sessionChoice({}, wins), { session: "Studio Graphics Mac", names: ["Studio Graphics Mac", "team"], odd: ["a.b"] });
  assert.deepEqual(S.sessionChoice({ tmuxSession: "team" }, wins), { session: "team", names: ["team"], odd: [] }, "the settings' own session is not asked again");
  assert.deepEqual(S.sessionChoice({ roster: [{ key: "a" }] }, wins), { session: "cc", names: ["cc"], odd: [] }, "a Mac with agents listed keeps its session");
  assert.deepEqual(S.sessionChoice(null, []), { session: "cc", names: ["cc"], odd: [] });

  const offers = S.offersOf(wins, "Studio Graphics Mac", [{ key: "listed" }]);
  assert.deepEqual(offers, [
    { id: "%1", key: "Pro-Songs", was: "2.1.336", dir: "/home/sam/Pro Songs", rename: true, on: true },
    { id: "k:web", key: "web", dir: "/home/sam/web", rename: false, on: true },
    { id: "k:notes", key: "notes", dir: "/home/sam/x", rename: false, on: false },
    { id: "%4", key: "", was: "1.2", dir: "/", rename: true, on: true }], "a window with no agent starts unticked; one with no name to offer gets an empty box");
  assert.deepEqual(S.offersOf(null, "cc", null), []);

  assert.deepEqual(S.picksOf(wins, "Studio Graphics Mac", [], [{ id: "k:web", key: "ignored" }, { id: "%1", key: " Songs " }, { id: "k:web", key: "web" }]),
    { rows: [{ key: "web", name: "web", dir: "/home/sam/web" }], renames: [{ pane: "%1", key: "Songs", dir: "/home/sam/Pro Songs" }] }, "a row's own key is the Mac's, never the page's; a second tick of one row is dropped");
  assert.deepEqual(S.picksOf(wins, "Studio Graphics Mac", [], []), { rows: [], renames: [] });
  assert.deepEqual(S.picksOf(wins, "Studio Graphics Mac", [], null), { rows: [], renames: [] });
  assert.match(S.picksOf(wins, "Studio Graphics Mac", [], [{ id: "%9", key: "x" }]).error, /The agents on this Mac changed/);
  assert.match(S.picksOf(wins, "Studio Graphics Mac", [], [null]).error, /The agents on this Mac changed/);
  assert.match(S.picksOf(wins, "Studio Graphics Mac", [], [{ id: "%1", key: "notes" }]).error, /The agent in \/home\/sam\/Pro Songs needs another window name\. "notes" is taken here\./);
  assert.match(S.picksOf(wins, "Studio Graphics Mac", [{ key: "listed" }], [{ id: "%1", key: "listed" }]).error, /"listed" is taken here/);
  assert.match(S.picksOf(wins, "Studio Graphics Mac", [], [{ id: "%1", key: "same" }, { id: "%4", key: "same" }]).error, /"same" is taken here/, "two windows can't take one name");
  assert.match(S.picksOf(wins, "Studio Graphics Mac", [], [{ id: "%4" }]).error, /Letters, digits, _ and - only/);
});

test("the app's own process, never a script run with its binary", () => {
  const B = "/Applications/Control Room.app";
  const ps = `  10 ${B}/Contents/MacOS/Electron\n  11 ${B}/Contents/MacOS/Electron --cr-updated\n  12 ${B}/Contents/MacOS/Electron ${B}/Contents/Resources/app/hooks/cr-hook.mjs\n  13 ${B}/Contents/Frameworks/Electron Helper.app/Contents/MacOS/Electron Helper --type=gpu\n  14 /Applications/Other.app/Contents/MacOS/Electron\n`;
  assert.deepEqual(S.appPids(ps, B), [10, 11]);
  assert.equal(S.bundleOf(`${B}/Contents/Resources/app`), B);
  assert.equal(S.bundleOf("/home/sam/src/control-room"), "");
});

const RUNNING = "  77 /Applications/Control Room.app/Contents/MacOS/Electron\n";
// A fake Mac: answers typed in order, files in a Map, commands by name.
function fakeMac({ answers, files = {}, serve = [SERVE], status = STATUS, ps = "", sockAfterOpen = true, pairExit = 0, panes = "", keepName = true, quits = true }) {
  const disk = new Map(Object.entries(files)), said = [], ran = [], asked = [], names = {}, autoOff = {};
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
      if (/tmux$/.test(bin) && args[0] === "rename-window") { names[args[2]] = args[3]; return ""; }
      if (/tmux$/.test(bin) && args[0] === "set-option") { autoOff[args[3]] = true; return ""; }
      if (/tmux$/.test(bin) && args[0] === "display-message") return keepName ? `${names[args[3]]}\t${autoOff[args[3]] ? 0 : 1}\n` : "2.1.337\t1\n";
      if (/tmux$/.test(bin)) return panes;
      if (/osascript$/.test(bin)) { if (quits) { ps = ""; disk.delete("/home/sam/.control-room/link-pair.sock"); } return ""; }
      if (/ps$/.test(bin)) return ps;
      if (/open$/.test(bin)) { if (sockAfterOpen) { disk.set("/home/sam/.control-room/link-pair.sock", ""); ps = RUNNING; } return ""; }
      return "";
    },
  };
  return { d, disk, said, ran, asked, text: () => said.join("\n") };
}
const CFG = "/home/sam/.control-room/config.json", SET = "/home/sam/.claude/settings.json";

test("a fresh Mac: every step on its y, then linked", async () => {
  const m = fakeMac({ answers: ["y", "", "y", "y", "y", "y", "y"], serve: ["No serve config\n", SERVE], panes: pane("cc", 1, "graphics", { cmd: "claude", dir: "/home/sam/church" }) + "\n" });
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

test("an agent already running in its own session is adopted: named, never restarted", async () => {
  const panes = pane("Studio Graphics Mac", 1, "2.1.336", { auto: 1, cmd: "2.1.336", dir: "/home/sam/songs" }) + "\n";
  // serve y, name (kept), hooks y, show it y, window name (the offer), restarter n, save y, link n
  const m = fakeMac({ answers: ["y", "", "y", "y", "", "n", "y", "n"], serve: ["No serve config\n", SERVE], panes });
  assert.equal(await main(m.d), 0);
  const c = JSON.parse(m.disk.get(CFG));
  assert.equal(c.tmuxSession, "Studio Graphics Mac");
  assert.deepEqual(c.roster, [{ key: "songs", name: "songs", dir: "/home/sam/songs" }]);
  const tm = m.ran.filter((r) => /^tmux /.test(r));
  assert.deepEqual(tm.slice(1), ["tmux rename-window -t %1 songs", "tmux set-option -w -t %1 automatic-rename off", "tmux display-message -p -t %1 #{window_name}\t#{automatic-rename}"], "by pane id; the only tmux changes");
  assert.ok(!m.ran.some((r) => /kill|respawn|send-keys|new-window|new-session/.test(r)), "the agent is never stopped, typed into or started");
  assert.match(m.text(), /a name tmux changes by itself[\s\S]*Named "songs"\.[\s\S]*tmux session "Studio Graphics Mac", 1 agent added/);

  const unkept = fakeMac({ answers: ["y", "", "y", "y", "Songs", "n", "y", "n"], serve: ["No serve config\n", SERVE], panes, keepName: false });
  assert.equal(await main(unkept.d), 0);
  assert.equal("roster" in JSON.parse(unkept.disk.get(CFG)), false, "a name tmux didn't keep is not added");
  assert.match(unkept.text(), /tmux didn't keep that name/);

  const two = fakeMac({ answers: ["y", "", "y", "x", "2", "y", "n", "y", "n"], serve: ["No serve config\n", SERVE],
    panes: panes + pane("team", 2, "web", { cmd: "claude", dir: "/home/sam/web" }) + "\n" });
  assert.equal(await main(two.d), 0);
  assert.match(two.text(), /shows the agents of one tmux session[\s\S]*1 {2}Studio Graphics Mac\n {5}2 {2}team/);
  const t = JSON.parse(two.disk.get(CFG));
  assert.equal(t.tmuxSession, "team");
  assert.deepEqual(t.roster, [{ key: "web", name: "web", dir: "/home/sam/web" }]);

  const listed = fakeMac({ answers: ["y", "", "y", "n", "y", "n"], serve: ["No serve config\n", SERVE], panes, files: { [CFG]: '{"roster":[{"key":"a"}]}' } });
  assert.equal(await main(listed.d), 0);
  assert.equal("tmuxSession" in JSON.parse(listed.disk.get(CFG)), false, "a Mac with agents listed keeps its session");
});

test("agents added while it already runs with no window: it starts again only on a y", async () => {
  const files = { [CFG]: JSON.stringify({ addons: ["link"], deviceOnly: true, phoneHost: HOST, macName: "Studio Mac", deviceRestarter: false }), "/home/sam/.control-room/link-pair.sock": "" };
  const panes = pane("cc", 1, "web", { cmd: "claude", dir: "/home/sam/web" }) + "\n";
  // name (kept), hooks y, show y, restarter n, save y, restart y, link n
  const m = fakeMac({ answers: ["", "y", "y", "n", "y", "y", "n"], files, panes, ps: RUNNING });
  assert.equal(await main(m.d), 0);
  assert.match(m.text(), /has to start again to show what you added/);
  assert.ok(m.ran.some((r) => /^osascript/.test(r)) && m.ran.includes("open -g -j -a /Applications/Control Room.app"));
  const no = fakeMac({ answers: ["", "y", "y", "n", "y", "n", "n"], files, panes, ps: RUNNING });
  assert.equal(await main(no.d), 0);
  assert.ok(!no.ran.some((r) => /^osascript|^open/.test(r)), "a no leaves it running as it was");
  assert.match(no.text(), /shows after Restart in its menu bar icon/);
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
  assert.match(src.text(), /Put Switchboard in Applications first/);
});

test("a Mac older than the app's oldest macOS stops before step 1, with nothing changed", async () => {
  assert.equal(S.tooOld("27.0", "26.6.2"), "Switchboard needs macOS 27 or newer. This Mac has macOS 26.6.2. Nothing was changed.");
  assert.equal(S.tooOld("26.0", "15.7.3"), "Switchboard needs macOS 26 or newer. This Mac has macOS 15.7.3. Nothing was changed.");
  assert.equal(S.tooOld("26.0", "26.6.2"), "", "the Mac of the 2026-12-11 report is new enough now");
  assert.equal(S.tooOld("27.1", "27.0\n"), "Switchboard needs macOS 27.1 or newer. This Mac has macOS 27.0. Nothing was changed.");
  for (const [min, have] of [["27.0", "27.0"], ["27.0", "27.2.1\n"], ["27.0", "28"], ["27.1", "27.1"], ["", "26.0"], ["27.0", ""], [null, undefined], ["x", "26"], ["27.0", "beta"]]) assert.equal(S.tooOld(min, have), "", `${min} / ${have}`);
  const withOs = (have, min = "26.0\n") => { const m = fakeMac({ answers: ["y", "", "y", "y", "y", "y", "y"], serve: ["No serve config\n", SERVE] }); const run = m.d.run;
    m.d.run = async (bin, args) => { if (/plutil$/.test(bin)) { m.ran.push(args.join(" ")); return min; } if (/sw_vers$/.test(bin)) return have; return run(bin, args); }; return m; };
  const old = withOs("15.7.3\n");
  assert.equal(await main(old.d), 1);
  assert.match(old.text(), /^Switchboard needs macOS 26 or newer\. This Mac has macOS 15\.7\.3\. Nothing was changed\.$/, "the only line said");
  assert.deepEqual(old.ran, ["-extract LSMinimumSystemVersion raw -o - /Applications/Control Room.app/Contents/Info.plist"], "the app's own number; nothing else run");
  assert.ok(!old.disk.has(CFG) && !old.disk.has(SET) && old.asked.length === 0);
  const ok = withOs("26.6.2\n");
  assert.equal(await main(ok.d), 0);
  assert.match(ok.text(), /Set up and linked\.$/);
  const unread = withOs("15.7.3\n", "");
  assert.equal(await main(unread.d), 0, "an app with no stated minimum goes on");
});

test("a Switchboard with a window is restarted only on a y", async () => {
  const B = "/Applications/Control Room.app";
  const no = fakeMac({ answers: ["", "n", "n", "y", "n"], ps: `  10 ${B}/Contents/MacOS/Electron\n` });
  assert.equal(await main(no.d), 1);
  assert.ok(!no.ran.some((r) => /^osascript|^open/.test(r)));
  assert.match(no.text(), /Quit Switchboard and open it again when you are ready/);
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
  const order = ["shasum -a 256", "hdiutil verify", 'codesign --verify --deep --strict "$MNT', 'mv "$TMP/$NAME.app" "$APP"'].map((s) => sh.indexOf(s));
  assert.ok(order.every((n, i) => n > 0 && (i === 0 || n > order[i - 1])), "SHA-256, image, signature, then the copy");
  // An app already there is never replaced; one that cannot open (built for a newer macOS, or damaged) stops with the remedy.
  assert.match(sh, /\n  say "\$NAME is already in Applications; left as it is\. If it won't open: \$REDO"\nelse\n/);
  const there = sh.slice(sh.indexOf('if [ -d "$APP" ]; then'), sh.lastIndexOf("left as it is"));
  assert.match(there, /LSMinimumSystemVersion[\s\S]*stop "[^"]*\$REDO"[\s\S]*-x "\$APP\/Contents\/MacOS\/Electron" \]? ?\|\| stop "[^"]*\$REDO"/);
  assert.ok(!/\brm\b|\bmv\b/.test(there), "the existing app is never removed or moved by the line");
  // The macOS check: the app's own number (build-app.mjs), asked before the first download.
  const min = /"LSMinimumSystemVersion", "-string", "(\d+)\.0"/.exec(fs.readFileSync(path.join(ROOT, "scripts", "build-app.mjs"), "utf8"))[1];
  assert.equal(/^MIN_OS=(\d+)$/m.exec(sh)[1], min, "install.sh and the built app name the same oldest macOS");
  assert.equal(min, "26");
  assert.equal(/^const MIN_MACOS = "(\d+)\.0";$/m.exec(fs.readFileSync(path.join(ROOT, "scripts", "build-app.mjs"), "utf8"))[1], min, "and nothing put inside the app may need a newer one");
  assert.ok(sh.indexOf("sw_vers -productVersion") > 0 && sh.indexOf("sw_vers -productVersion") < sh.indexOf("curl -fsSL -H"), "before anything is downloaded");
  assert.match(sh, /stop "\$NAME needs macOS \$MIN_OS or newer\. This Mac has macOS \$HAVE_OS\. Nothing was installed or changed\."/);
  assert.match(fs.readFileSync(path.join(ROOT, "README.md"), "utf8"), /raw\.githubusercontent\.com\/automatemyai\/control-room\/main\/install\.sh/);
  // Either identity by one word (SPEC "The move: two builds"): the old name unless `switchboard` is given, and never beside an unmoved Control Room.
  assert.match(sh, /^NAME="Control Room"; REPO="control-room"; MODE=""$/m);
  assert.match(sh, /switchboard\) NAME="Switchboard"; REPO="switchboard";;/);
  assert.ok(sh.indexOf('[ -d "$DIR/Control Room.app" ] && [ ! -L "$DIR/Control Room.app" ]') > 0 && sh.indexOf('[ ! -L "$DIR/Control Room.app" ]') < sh.indexOf("curl -fsSL -H"), "refused before anything is downloaded");
});

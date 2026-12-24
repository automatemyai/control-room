"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const CA = require("../src/main/claudeact");

const SID = "0123abcd-0123-4567-89ab-0123456789ab";
function fakeTmux({ start = "", afterExit = "zsh" } = {}) {
  const calls = []; let exited = false;
  const tmux = async (args) => {
    calls.push(args);
    if (args[0] === "send-keys" && args.includes("/exit")) exited = true;
    if (args[0] === "display-message") {
      const f = args[args.length - 1];
      if (f === "#{pane_start_command}") return start + "\n";
      if (f === "#{pane_current_command}") return (exited ? afterExit : "2.1.322") + "\n";
      if (f === "#{pane_dead}") return exited ? "1\n" : "0\n";
    }
    return "";
  };
  let t = 0;
  return { calls, deps: { tmux, now: () => t, sleep: async (ms) => { t += ms; }, lock: (key, fn) => fn() } };
}

test("restart: a shell pane exits, then the resume line names its own session (never --continue)", async () => {
  const f = fakeTmux();
  await CA.restartOne({ key: "h", pane: "%3", sessionId: SID, cwd: "/w" }, "/Users/x/.local/bin/claude", f.deps);
  const typed = f.calls.filter((c) => c[0] === "send-keys" && c.includes("-l")).map((c) => c[c.length - 1]);
  assert.deepEqual(typed, ["/exit", `/Users/x/.local/bin/claude --resume ${SID}`]);
  assert.ok(!f.calls.some((c) => c[0] === "respawn-pane"));
});

test("restart: a window running claude directly keeps its pane (remain-on-exit) and respawns it in its folder", async () => {
  const f = fakeTmux({ start: "claude" });
  await CA.restartOne({ key: "g", pane: "%9", sessionId: SID, cwd: "/w g" }, "/opt/c laude", f.deps);
  assert.ok(f.calls.some((c) => c.join(" ") === "set-option -p -t %9 remain-on-exit on"));
  const re = f.calls.find((c) => c[0] === "respawn-pane");
  assert.deepEqual(re, ["respawn-pane", "-t", "%9", "-c", "/w g", `'/opt/c laude' --resume ${SID}`]);
  assert.ok(f.calls.some((c) => c.join(" ") === "set-option -p -u -t %9 remain-on-exit"));
});

test("restart: a pane that never exits fails", async () => {
  await assert.rejects(CA.restartOne({ key: "c", pane: "%4", sessionId: SID, cwd: "/w" }, "claude", fakeTmux({ afterExit: "2.1.322" }).deps), /it didn't exit/);
});

test("switch: the installer's result decides the words; a failure keeps its last lines", async () => {
  const ok = await CA.switchInstall({ run: async () => "done", install: () => ({ bin: "/b", ok: true }) }, "x");
  assert.equal(ok.ok, true);
  const still = await CA.switchInstall({ run: async () => "", install: () => ({ bin: "/b", ok: false, why: "npm" }) }, "x");
  assert.match(still.error, /still runs a copy that doesn't update itself/);
  const bad = await CA.switchInstall({ run: async () => { throw Object.assign(new Error("x"), { stderr: "a\nb" }); }, install: () => ({}) }, "x");
  assert.equal(bad.ok, false); assert.equal(bad.out, "a\nb");
});

test("model switch without a watchdog: the resume line carries --model; a lane with no session is refused", async () => {
  const f = fakeTmux();
  await CA.restartOne({ key: "k", pane: "%4", sessionId: SID, cwd: "/w" }, "/Users/x/.local/bin/claude", f.deps, ["--model", "opus"]);
  const typed = f.calls.filter((c) => c[0] === "send-keys" && c.includes("-l")).map((c) => c[c.length - 1]);
  assert.deepEqual(typed, ["/exit", `/Users/x/.local/bin/claude --resume ${SID} --model opus`]);
  await assert.rejects(CA.restartOne({ key: "k", pane: "%4", sessionId: "" }, "/c", fakeTmux().deps), /no pane or session/);
  await assert.rejects(CA.restartOne({ key: "k", pane: "%4", sessionId: "Fixer" }, "/c", fakeTmux().deps), /no pane or session/, "#12 a name in place of a session id");
});

// 12-08: Mail had a scheduled task; /exit opened "Background work is running … Exit and stop tasks / Stay" and the
// restart left it open, so the account switch could not ask the lane. Now: Esc ("Stay"), reported, nothing stopped.
test("restart: a lane whose /exit asks to stop background work is left as is (Esc), never told to stop its tasks", async () => {
  for (const start of ["", "claude"]) {
    const f = fakeTmux({ start, afterExit: "2.1.322" });
    const base = f.deps.tmux;
    f.deps.tmux = async (args) => (args[0] === "capture-pane" && f.calls.some((c) => c.includes("/exit"))
      ? (f.calls.push(args), "Background work is running\n ❯ 1. Exit and stop tasks\n   2. Stay\n Enter to confirm · Esc to cancel")
      : base(args));
    await assert.rejects(CA.restartOne({ key: "c", pane: "%4", sessionId: SID, cwd: "/w" }, "claude", f.deps), /^Error: background work running$/);
    const keys = f.calls.filter((c) => c[0] === "send-keys").map((c) => c[c.length - 1]);
    assert.deepEqual(keys, ["/exit", "Enter", "Escape"], "Esc once; Enter never answers the dialog");
    assert.ok(!f.calls.some((c) => c[0] === "respawn-pane"));
  }
});

test("restart re-applies the roster's session name as --name, before any extra flags", async () => {
  const f = fakeTmux();
  await CA.restartOne({ key: "k", pane: "%4", sessionId: SID, cwd: "/w", name: "B: Platform & Invoicing" }, "/c", f.deps, ["--model", "opus"]);
  const typed = f.calls.filter((c) => c[0] === "send-keys" && c.includes("-l")).map((c) => c[c.length - 1]);
  assert.equal(typed[1], `/c --name 'B: Platform & Invoicing' --resume ${SID} --model opus`);
});

// 12-08: a restart from here brought a lane back with every tool loaded and the Fixer's and Assistant's guards off.
test("restart keeps the row's launch profile: env markers before claude, --settings after --name, both pane shapes", async () => {
  const lane = { key: "Fixer", pane: "%4", sessionId: SID, cwd: "/w", name: "Fixer", env: { SHOP_MARK: "1" }, settings: "/h/.p/fixer one.json" };
  const want = `/usr/bin/env SHOP_MARK=1 /c --name Fixer --settings '/h/.p/fixer one.json' --resume ${SID} --model opus`;
  const f = fakeTmux();
  await CA.restartOne(lane, "/c", f.deps, ["--model", "opus"]);
  assert.equal(f.calls.filter((c) => c[0] === "send-keys" && c.includes("-l")).map((c) => c[c.length - 1])[1], want);
  const g = fakeTmux({ start: "claude" });
  await CA.restartOne(lane, "/c", g.deps, ["--model", "opus"]);
  assert.equal(g.calls.find((c) => c[0] === "respawn-pane").slice(-1)[0], want);
  const plain = fakeTmux();
  await CA.restartOne({ ...lane, env: undefined, settings: undefined, name: undefined }, "/c", plain.deps);
  assert.equal(plain.calls.filter((c) => c[0] === "send-keys" && c.includes("-l")).map((c) => c[c.length - 1])[1], `/c --resume ${SID}`);
});

// The background restarter's account switch, an agent held 5 min only by background work: its tasks are stopped.
test("restart with stopTasks answers \"Exit and stop tasks\" once and goes on", async () => {
  for (const start of ["", "claude"]) {
    const f = fakeTmux({ start });
    const base = f.deps.tmux;
    let answered = false;
    f.deps.tmux = async (args) => {
      if (args[0] === "send-keys" && args[args.length - 1] === "Enter" && f.calls.some((c) => c.includes("/exit")) && f.calls.filter((c) => c[c.length - 1] === "Enter").length >= 1) answered = true;
      if (args[0] === "capture-pane" && f.calls.some((c) => c.includes("/exit")) && !answered) { f.calls.push(args); return "Background work is running\n ❯ 1. Exit and stop tasks\n   2. Stay"; }
      return base(args);
    };
    await CA.restartOne({ key: "c", pane: "%4", sessionId: SID, cwd: "/w", stopTasks: true }, "claude", f.deps);
    const keys = f.calls.filter((c) => c[0] === "send-keys").map((c) => c[c.length - 1]);
    assert.ok(!keys.includes("Escape"), "never Stay");
    assert.equal(keys.filter((k) => k === "Enter").length, start ? 2 : 3, `${start}: /exit's Enter, the dialog's Enter${start ? "" : ", the launch line's Enter"}`);
  }
});

test("boxClear (fix 2, the model switch's gate): only an on-screen, empty box is clear", async () => {
  const RULE = "─".repeat(40), E = "\x1b";
  const at = (scr) => ({ tmux: async () => scr });
  assert.equal(await CA.boxClear(at(`x\n${RULE}\n${E}[39m❯ \n${RULE}\n  ⏵⏵ auto mode on\n`), "%1"), true);
  assert.equal(await CA.boxClear(at(`x\n${RULE}\n${E}[39m❯ half-typed\n${RULE}\n  ⏵⏵ auto mode on\n`), "%1"), false);
  assert.equal(await CA.boxClear(at(" Do you want to proceed?\n ❯ 1. Yes\n   2. No\n"), "%1"), false);
  assert.equal(await CA.boxClear({ tmux: async () => { throw new Error("no pane"); } }, "%1"), false);
  // Claude Code's grey suggested reply is dim text, not the user's: the box is clear, and the capture must keep styling.
  let asked = null;
  const dim = { tmux: async (args) => { asked = args; return args.includes("-e") ? `x\n${RULE}\n${E}[39m❯ ${E}[2mrun the tests${E}[22m\n${RULE}\n  ⏵⏵ auto mode on\n` : `x\n${RULE}\n❯ run the tests\n${RULE}\n  ⏵⏵ auto mode on\n`; } };
  assert.equal(await CA.boxClear(dim, "%1"), true);
  assert.deepEqual(asked, ["capture-pane", "-p", "-e", "-t", "%1"]);
});

test("the model switch waits out a busy pane lock, as it waits on a box that is not clear", () => {
  const src = require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "src", "main", "main.js"), "utf8");
  assert.match(src, /if \(why === WAIT \|\| \/\^busy \\\(\/\.test\(why\)\) return;/);
});

// Start yourself over (SPEC "Restart agent" › Start yourself over): the same line without --resume, both pane shapes.
test("restart fresh: no --resume, same --name, profile and extra flags; needs no session id", async () => {
  const lane = { key: "keeper", pane: "%7", sessionId: "", cwd: "/k", name: "Keeper", fresh: true, settings: "/h/k.json" };
  const want = "/c --name Keeper --settings /h/k.json --remote-control Keeper";
  const g = fakeTmux({ start: "claude" });
  await CA.restartOne(lane, "/c", g.deps, ["--remote-control", "Keeper"]);
  assert.deepEqual(g.calls.find((c) => c[0] === "respawn-pane"), ["respawn-pane", "-t", "%7", "-c", "/k", want]);
  const f = fakeTmux();
  await CA.restartOne({ ...lane, sessionId: SID }, "/c", f.deps, ["--remote-control", "Keeper"]);
  assert.equal(f.calls.filter((c) => c[0] === "send-keys" && c.includes("-l")).map((c) => c[c.length - 1])[1], want);
  await assert.rejects(CA.restartOne({ ...lane, pane: "7" }, "/c", fakeTmux().deps), /no pane or session/);
});

test("update: an npm copy is updated where it is, to the exact newest stable version, with its own npm", async () => {
  const calls = [];
  const d = (over = {}) => ({ install: () => ({ bin: "/opt/x/bin/claude", ok: false, why: "npm" }), realpath: () => "/opt/x/lib/node_modules/@anthropic-ai/claude-code/bin/claude.exe",
    isFile: (p) => p === "/opt/x/bin/npm", newest: async () => "2.1.345", run: async (bin, args, opts) => { calls.push([bin, args, opts.env.PATH]); return ""; }, ...over });
  assert.deepEqual(await CA.updateNpm(d(), { PATH: "/usr/bin" }), { ok: true, version: "2.1.345" });
  assert.deepEqual(calls, [["/opt/x/bin/npm", ["install", "-g", "@anthropic-ai/claude-code@2.1.345"], "/opt/x/bin:/usr/bin"]]);
  calls.length = 0;
  assert.match((await CA.updateNpm(d({ realpath: () => "/opt/x/share/claude/versions/2.1.339" }))).error, /isn't an npm copy/);
  assert.match((await CA.updateNpm(d({ isFile: () => false }))).error, /npm wasn't found/);
  assert.match((await CA.updateNpm(d({ newest: async () => null }))).error, /couldn't be fetched/);
  assert.match((await CA.updateNpm(d({ newest: async () => "2.1.345; rm -rf x" }))).error, /couldn't be fetched/, "only a plain version reaches npm");
  assert.deepEqual(calls, [], "nothing ran");
  const bad = await CA.updateNpm(d({ run: async () => { throw Object.assign(new Error("x"), { stderr: "a\nb" }); } }));
  assert.deepEqual([bad.ok, bad.out], [false, "a\nb"]);
});

// Field report 2026-12-15: the card's "Update Claude Code" answered "Unknown action." because main kept its own list.
test("every action a card can ask for is one main accepts: the check's, main's branches, one shared list", () => {
  const fs = require("node:fs"), path = require("node:path");
  const read = (f) => fs.readFileSync(path.join(__dirname, "..", "src", f), "utf8");
  const lib = read("lib/selfcheck.js"), main = read("main/main.js");
  const asked = [...lib.matchAll(/\bc\.act = "([a-z]+)"/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(asked)].sort(), ["restart", "switch", "update"]);
  const body = main.slice(main.indexOf("claudeAct = async (act) => {"));
  const branches = [...body.slice(0, body.indexOf("\n  };")).matchAll(/\bact === "([a-z]+)"/g)].map((m) => m[1]);
  assert.ok(branches.includes("update"));
  for (const a of [...asked, ...branches]) assert.ok(CA.ACTS.includes(a), a);
  assert.match(body.slice(0, 400), /if \(!CA\.ACTS\.includes\(act\)\) return \{ ok: false, error: "Unknown action\." \};/);
  assert.doesNotMatch(body.slice(0, 400), /\]\.includes\(act\)/);
});

// The switch's second half (field report 2026-12-15): a launcher still running npm's copy is pointed at the native one.
function fakeFs(links) {
  const calls = [];
  const d = {
    home: "/H", env: { PATH: "/usr/bin" },
    launchers: ["/opt/homebrew/bin/claude", "/usr/local/bin/claude", "/H/.local/bin/claude"],
    realpath: (p) => { if (!(p in links)) throw new Error("ENOENT"); return links[p]; },
    isFile: (p) => p === "/opt/homebrew/bin/npm",
    symlink: (target, p) => { calls.push(["ln", target, p]); links[p] = links[target]; },
    run: async (bin, args) => { calls.push([bin, ...args]); return ""; },
    install: () => ({ bin: "/opt/homebrew/bin/claude", ok: true }),
  };
  return { d, calls };
}
const NATIVE = "/H/.local/share/claude/versions/2.1.356";
const NPM = "/opt/homebrew/lib/node_modules/@anthropic-ai/claude-code/bin/claude.exe";

test("repointLaunchers: npm's launcher is uninstalled, then linked to the native copy and read back", async () => {
  const { d, calls } = fakeFs({ "/opt/homebrew/bin/claude": NPM, "/H/.local/bin/claude": NATIVE });
  const r = await CA.repointLaunchers(d);
  assert.deepEqual(r, { ok: true, moved: ["/opt/homebrew/bin/claude"] });
  assert.deepEqual(calls, [["/opt/homebrew/bin/npm", "uninstall", "-g", "@anthropic-ai/claude-code"], ["ln", "/H/.local/bin/claude", "/opt/homebrew/bin/claude"]]);
});

test("repointLaunchers: no native copy → refused, nothing touched; a non-npm launcher is left alone", async () => {
  const a = fakeFs({ "/opt/homebrew/bin/claude": NPM });
  assert.equal((await CA.repointLaunchers(a.d)).ok, false);
  assert.deepEqual(a.calls, []);
  const b = fakeFs({ "/opt/homebrew/bin/claude": "/opt/homebrew/Caskroom/claude-code/claude", "/H/.local/bin/claude": NATIVE });
  assert.deepEqual(await CA.repointLaunchers(b.d), { ok: true, moved: [] });
  assert.deepEqual(b.calls, []);
});

test("repointLaunchers: a link that doesn't read back as the native copy is an error", async () => {
  const { d } = fakeFs({ "/opt/homebrew/bin/claude": NPM, "/H/.local/bin/claude": NATIVE });
  d.symlink = () => {};
  const r = await CA.repointLaunchers(d);
  assert.equal(r.ok, false);
  assert.match(r.error, /still doesn't run the self-updating copy/);
});

test("switchInstall runs the installer, then the launchers, then checks", async () => {
  const { d, calls } = fakeFs({ "/opt/homebrew/bin/claude": NPM, "/H/.local/bin/claude": NATIVE });
  const r = await CA.switchInstall(d, "curl x | bash -s stable");
  assert.equal(r.ok, true);
  assert.deepEqual(calls[0], ["/bin/bash", "-c", "curl x | bash -s stable"]);
  assert.equal(calls.length, 3);
});

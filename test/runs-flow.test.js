"use strict";
// Runs through main's setup (SPEC "Run"): run-actions.js startRuns as main.js calls it, with the real runner.js over a
// temp folder and a fake tmux on the app's own server (-L crrun). Terminal is a fake osascript: no window opens, no
// tmux or Terminal is touched. Only the Run all script runs for real, under zsh in a temp folder.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");
const { startRuns, MAINTAIN_MS } = require("../src/main/run-actions");
const { files } = require("../src/main/runner");

const MIN = 60 * 1000, DAY = 24 * 60 * MIN;

function fakeCrrun() {
  const s = { raw: [], session: false, windows: new Set(), clients: [] };
  s.run = async (argv) => {
    s.raw.push(argv);
    assert.deepEqual(argv.slice(0, 2), ["-L", "crrun"], "never the default tmux server that holds cc");
    const args = argv.slice(2), [cmd] = args;
    if (cmd === "has-session") { if (!s.session) throw new Error("no server running"); return ""; }
    if (cmd === "new-session") { s.session = true; s.windows.add(args[args.indexOf("-n") + 1]); return ""; }
    if (cmd === "new-window") { s.windows.add(args[args.indexOf("-n") + 1]); return ""; }
    if (cmd === "list-windows") { if (!s.session) throw new Error("no server running"); return [...s.windows].join("\n") + "\n"; }
    if (cmd === "list-clients") return s.clients.map((w) => `crrun\t${w}`).join("\n") + "\n";
    if (cmd === "kill-window") { s.windows.delete(args[args.length - 1].split(":=")[1]); return ""; }
    return "";
  };
  s.started = () => s.raw.filter((a) => a[2] === "new-session" || a[2] === "new-window").length;
  return s;
}

function world(t, { phone = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cr-runsflow-")), cwd = fs.mkdtempSync(path.join(os.tmpdir(), "cr-runcwd-"));
  t.after(() => { fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(cwd, { recursive: true, force: true }); });
  const w = { dir, cwd, tmux: fakeCrrun(), clock: { now: 1e12 }, intervals: [], logs: [], opened: [], verified: [] };
  // A fake phone door: the Face ID challenge is bound to the token; only a user-verified assertion over it passes.
  const auth = { runOptions: async (token) => ({ challenge: "c-" + token, userVerification: "required" }),
    runVerify: async (token, a) => { w.verified.push(token); return a.challenge === "c-" + token && a.uv !== false; } };
  const app = { sender: {} };
  w.app = app;
  w.out = startRuns({ run: w.tmux.run, dir, now: () => w.clock.now, log: (m) => w.logs.push(m),
    timers: { setInterval: (fn, ms) => { w.intervals.push({ fn, ms }); return 1; }, clearInterval: () => {} },
    ipc: { handle() {} }, fromApp: (e) => e === app, validKey: (k) => ["E", "A"].includes(k), cwdOf: () => cwd, nameOf: (k) => k + " Lane",
    tmuxBin: "/opt/homebrew/bin/tmux", clipboard: { writeText() {} }, osascript: async (a) => w.opened.push(a),
    phoneAuth: () => (phone ? auth : null) });
  w.api = w.out.api;
  w.finish = (id) => { const f = files(dir, id).exit; fs.writeFileSync(f, "0\n"); fs.utimesSync(f, w.clock.now / 1000, w.clock.now / 1000); };
  w.macRun = async (k, text) => { const p = await w.api.runPrepare(k, text); assert.equal(p.ok, true, p.error); return w.api.runStart(p.token); };
  w.tick = async (ms) => { w.clock.now += ms; await w.out.runner.maintain(); };
  return w;
}

test("startup: earlier launches' records read back, cleanup at once and every minute, a failed cleanup logged and never thrown", async (t) => {
  const w = world(t);
  assert.deepEqual(w.tmux.raw.map((a) => a[2]), ["list-windows"], "cleanup ran at once, asked for windows only, and started no tmux");
  const r = await w.macRun("E", "ls");
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(w.intervals.map((x) => x.ms), [MAINTAIN_MS]);
  assert.equal(MAINTAIN_MS, 60 * 1000);
  // The next launch, same folder: its record is back before any tmux call.
  const next = startRuns({ run: w.tmux.run, dir: w.dir, now: () => w.clock.now, log: (m) => w.logs.push(m), timers: { setInterval() {}, clearInterval() {} },
    ipc: { handle() {} }, fromApp: () => false, validKey: () => true, cwdOf: () => w.cwd, nameOf: (k) => k, tmuxBin: "tmux", clipboard: {} });
  assert.ok(next.runner.runs.has(r.run.id));
  w.out.runner.maintain = async () => { throw new Error("tmux said no"); };
  await w.intervals[0].fn();
  await new Promise((res) => setImmediate(res));
  assert.deepEqual(w.logs, ["tmux said no"]);
});

test("a phone Run needs its own Face ID assertion: none, a refused one or another run's starts nothing; the token is single use", async (t) => {
  const w = world(t);
  let p = await w.api.phoneRunPrepare("E", "git status");
  assert.equal(p.ok, true, p.error);
  assert.deepEqual(p.webauthn, { challenge: "c-" + p.token, userVerification: "required" });
  assert.match((await w.api.phoneRunStart(p.token)).error, /Face ID did not confirm/);
  assert.equal((await w.api.phoneRunStart(p.token, { challenge: "c-" + p.token })).ok, false, "spent by the failed try");
  p = await w.api.phoneRunPrepare("E", "git status");
  assert.equal((await w.api.phoneRunStart(p.token, { challenge: "c-" + p.token, uv: false })).ok, false, "a passkey without Face ID");
  const a = await w.api.phoneRunPrepare("E", "ls"), b = await w.api.phoneRunPrepare("E", "rm -rf build");
  assert.equal((await w.api.phoneRunStart(b.token, { challenge: "c-" + a.token })).ok, false, "another run's check");
  assert.equal(w.tmux.started(), 0, "nothing ran");
  p = await w.api.phoneRunPrepare("E", "git status");
  const r = await w.api.phoneRunStart(p.token, { challenge: "c-" + p.token });
  assert.equal(r.ok, true, r.error);
  assert.equal(w.tmux.started(), 1);
  assert.equal(fs.readFileSync(files(w.dir, r.run.id).sh, "utf8"), "git status\n");
  assert.equal((fs.statSync(files(w.dir, r.run.id).sh).mode & 0o777).toString(8), "600");
  assert.equal((await w.api.phoneRunStart(p.token, { challenge: "c-" + p.token })).ok, false, "single use");
  assert.equal(w.tmux.started(), 1);
  // A phone token at the Mac's door, and no phone door at all.
  p = await w.api.phoneRunPrepare("E", "ls");
  assert.equal((await w.api.runStart(p.token)).ok, false);
  const off = world(t, { phone: false });
  assert.deepEqual(await off.api.phoneRunPrepare("E", "ls"), { ok: false, error: "Phone access is off." });
});

test("cleanup and retention: a finished window goes 15 min after it ended; 10 runs kept per lane; finished runs' files go after 14 days", async (t) => {
  const w = world(t);
  const ids = [];
  for (let i = 0; i < 12; i++) { w.clock.now += 1000; ids.push((await w.macRun("E", `echo ${i}`)).run.id); }
  const live = (await w.macRun("A", "sleep 9999")).run.id; // lane A: still running
  for (const id of ids) w.finish(id);
  await w.tick(14 * MIN);
  assert.equal(w.tmux.windows.size, 13, "14 minutes: every window still open");
  assert.equal((await w.api.runs("E")).runs.length, 10, "a lane lists its newest 10");
  await w.tick(2 * MIN);
  assert.deepEqual([...w.tmux.windows], [`run-${live}`], "16 minutes: the finished windows are gone, the running one stays");
  const kept = (await w.api.runs("E")).runs.map((r) => r.id);
  assert.deepEqual(kept, ids.slice(2).reverse(), "the newest 10 of lane E");
  for (const id of ids.slice(0, 2)) assert.ok(!fs.existsSync(files(w.dir, id).json), "the 2 oldest runs' files are deleted");
  await w.tick(15 * DAY);
  assert.deepEqual((await w.api.runs("E")).runs, [], "14 days: every finished run's files are gone");
  assert.deepEqual(fs.readdirSync(w.dir).filter((n) => n.startsWith(ids[11])), []);
  assert.deepEqual((await w.api.runs("A")).runs.map((r) => [r.id, r.status]), [[live, "running"]], "a running one is never deleted");
});

test("Run all through the Mac's confirm: one window, the commands main stored, stopping at the first failure (zsh in a temp folder)", async (t) => {
  const w = world(t);
  const p = await w.api.runPrepare("E", ["echo one > a.txt", "false", "echo three > c.txt"]);
  assert.equal(p.ok, true, p.error);
  assert.equal((await w.api.runStart(p.token, "rm -rf ~")).ok, true, "extra arguments are ignored");
  assert.equal(w.tmux.started(), 1, "one window for the group");
  const rec = w.out.runner.runs.values().next().value;
  assert.deepEqual(rec.steps, ["echo one > a.txt", "false", "echo three > c.txt"]);
  // What that window would run: the batch script, here under zsh with no tmux.
  let code = 0;
  try { execFileSync("/bin/zsh", ["-f", files(w.dir, rec.id).sh], { cwd: w.cwd, stdio: "ignore" }); } catch (e) { code = e.status; }
  assert.equal(code, 1, "the failing command's code");
  assert.equal(fs.readFileSync(files(w.dir, rec.id).steps, "utf8"), "1 0\n2 1\n");
  assert.equal(fs.readFileSync(path.join(w.cwd, "a.txt"), "utf8"), "one\n");
  assert.equal(fs.existsSync(path.join(w.cwd, "c.txt")), false, "stopped at the first failure");
  // Open in Terminal is the Mac's click only and goes through osascript (a fake here): never from a phone token.
  assert.equal((await w.api.runOpen(rec.id)).ok, true);
  assert.equal(w.opened.length, 1);
  assert.ok(w.opened[0].join(" ").includes(`attach-session -t '=crrun:=run-${rec.id}'`));
});

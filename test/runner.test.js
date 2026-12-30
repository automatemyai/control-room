"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { Runner, WRAPPER, windowArgs, laneMarks, pipeArgs, terminalScript, parseRecord, parseExit, stripAnsi, files, validId,
  waitingForInput, secretPrompt, hiddenPrompt, printedAnew, echoOff, cleanupDue, pruneSelect, replyArgs } = require("../src/main/runner");

// A fake tmux; no real tmux is touched here.
function fakeTmux({ session = true } = {}) {
  const s = { calls: [], session, windows: new Set() };
  s.raw = [];
  s.run = async (argv) => {
    s.raw.push(argv);
    // every runner call goes to the app's own server, never the default one that holds cc
    assert.deepEqual(argv.slice(0, 2), ["-L", "crrun"], argv.join(" "));
    const args = argv.slice(2);
    s.calls.push(args);
    const [cmd] = args;
    if (cmd === "has-session") { if (!s.session) throw new Error("no session"); return ""; }
    if (cmd === "new-session") { s.session = true; s.windows.add(args[args.indexOf("-n") + 1]); return ""; }
    if (cmd === "new-window") { s.windows.add(args[args.indexOf("-n") + 1]); return ""; }
    if (cmd === "list-windows") { if (!s.session) throw new Error("no session"); return [...s.windows].join("\n") + "\n"; }
    if (cmd === "capture-pane") return "hello   \nworld\n\n\n";
    return "";
  };
  return s;
}
const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), "cr-runs-"));
const EVIL = `echo "it's $(whoami)"; printf '%s\\n' \`date\` # ; tmux kill-server`;

test("the command text is written to a 0600 file and appears in no tmux argument", async () => {
  const dir = path.join(tmpDir(), "runs"), s = fakeTmux({ session: false });
  const r = new Runner({ run: s.run, dir });
  const run = await r.start({ key: "E", lane: "E Accounting", cwd: os.tmpdir(), command: EVIL + "\n\n" });
  const p = files(dir, run.id);
  assert.equal(fs.readFileSync(p.sh, "utf8"), EVIL + "\n");
  assert.equal(fs.statSync(p.sh).mode & 0o777, 0o600);
  assert.equal(fs.statSync(p.log).mode & 0o777, 0o600);
  assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
  assert.ok(fs.existsSync(p.go), "go flag written after the log pipe");
  for (const args of s.calls) for (const a of args) assert.ok(!a.includes("whoami") && !a.includes("kill-server"), a);
  // session created with the run as its first window, never session cc
  const create = s.calls.find((c) => c[0] === "new-session");
  assert.deepEqual(create.slice(0, 4), ["new-session", "-d", "-s", "crrun"]);
  assert.ok(s.calls.every((c) => !c.join(" ").includes("cc:")));
  assert.equal(run.status, "running");
  assert.equal(run.head, `echo "it's $(whoami)"; printf '%s\\n' \`date\` # ; tmux kill-server`);
});

test("a second run opens a window in the existing crrun session", async () => {
  const s = fakeTmux({ session: true }), r = new Runner({ run: s.run, dir: tmpDir() });
  const run = await r.start({ key: "A", cwd: os.tmpdir(), command: "ls" });
  const nw = s.calls.find((c) => c[0] === "new-window");
  assert.deepEqual(nw.slice(0, 6), ["new-window", "-d", "-t", "=crrun:", "-n", `run-${run.id}`]);
  assert.ok(!s.calls.some((c) => c[0] === "new-session"));
});

test("window args: fixed wrapper, paths only, # in the folder doubled", () => {
  const a = windowArgs({ id: "abcd1234ef", cwd: "/x/#{pane}/y", dir: "/d", create: false });
  assert.equal(a[a.indexOf("-c") + 1], "/x/##{pane}/y");
  const i = a.indexOf("--");
  assert.deepEqual(a.slice(i + 1), ["/bin/zsh", "-l", "-c", WRAPPER, "crrun-abcd1234ef", "/d/abcd1234ef.sh", "/d/abcd1234ef.exit", "/d/abcd1234ef.go", "", "", "", "", ""]);
  assert.equal(windowArgs({ id: "abcd1234ef", cwd: "/x", dir: "/d", create: false, pane: "%28" }).at(-5), "%28");
  assert.equal(windowArgs({ id: "abcd1234ef", cwd: "/x", dir: "/d", create: false, pane: "%1; rm" }).at(-5), "");
  const sid = "0a1b2c3d-1111-2222-3333-444455556666";
  assert.equal(windowArgs({ id: "abcd1234ef", cwd: "/x", dir: "/d", create: false, session: sid }).at(-4), sid);
  assert.equal(windowArgs({ id: "abcd1234ef", cwd: "/x", dir: "/d", create: false, session: sid + "; rm" }).at(-4), "");
  const m = windowArgs({ id: "abcd1234ef", cwd: "/x", dir: "/d", create: false, env: { APP_FIXER: "1", HOME: "/h" }, marks: ["APP_FIXER", "bad name"] });
  assert.deepEqual(m.slice(-3, -1), ["APP_FIXER=1", "APP_FIXER"], "only the configured names, each checked");
  assert.equal(windowArgs({ id: "abcd1234ef", cwd: "/x", dir: "/d", create: false, env: { APP_FIXER: "1" } }).at(-3), "", "no names set: no markers");
  assert.equal(laneMarks({ APP_FIXER: "1; rm -rf ~" }, ["APP_FIXER"]), "");
  assert.equal(laneMarks({ APP_FIXER: "1" }), "", "no names: none");
  assert.equal(laneMarks(null, ["APP_FIXER"]), "");
  assert.match(WRAPPER, /trap : INT/);
  assert.match(WRAPPER, /echo \$\? >> "\$2"/);
  assert.match(WRAPPER, /exec cat > \/dev\/null$/); // shows output, never an interactive shell (security review 2026-11-05)
  assert.deepEqual(pipeArgs("abcd1234ef", "/d"), ["pipe-pane", "-o", "-t", "=crrun:=run-abcd1234ef", "cat >> '/d/abcd1234ef.log'"]);
  assert.equal(pipeArgs("abcd1234ef", "/it's")[4], "cat >> '/it'\\''s/abcd1234ef.log'");
});

test("bad ids, missing folders and empty commands are refused", async () => {
  assert.throws(() => files("/d", "../etc"), /Bad run id/);
  assert.throws(() => terminalScript("x;rm", "/opt/homebrew/bin/tmux"), /Bad run id/);
  assert.throws(() => terminalScript("abcd1234ef", "/bin/tmux; rm"), /Bad tmux path/);
  assert.equal(validId("ABCD1234"), false);
  const r = new Runner({ run: fakeTmux().run, dir: tmpDir() });
  await assert.rejects(r.start({ key: "A", cwd: "/no/such/folder", command: "ls" }), /does not exist/);
  await assert.rejects(r.start({ key: "A", cwd: "relative", command: "ls" }), /No folder/);
  await assert.rejects(r.start({ key: "A", cwd: os.tmpdir(), command: "  " }), /Nothing to run/);
});

test("Terminal script attaches to exactly that window", () => {
  const a = terminalScript("abcd1234ef", "/opt/homebrew/bin/tmux");
  assert.deepEqual(a, ["-e", 'tell application "Terminal"', "-e", "do script \"exec /opt/homebrew/bin/tmux -L crrun attach-session -t '=crrun:=run-abcd1234ef'\"", "-e", "activate", "-e", "end tell"]);
});

test("run records and exit files parse defensively", () => {
  const ok = { id: "abcd1234ef", key: "E", lane: "E Accounting", cwd: "/x", startedAt: 5, head: "ls" };
  assert.deepEqual(parseRecord(JSON.stringify(ok)), ok);
  assert.equal(parseRecord("{"), null);
  assert.equal(parseRecord(JSON.stringify({ ...ok, id: "../x" })), null);
  assert.equal(parseRecord(JSON.stringify({ ...ok, cwd: "x" })), null);
  assert.equal(parseRecord(JSON.stringify({ ...ok, startedAt: "5" })), null);
  assert.equal(parseRecord(JSON.stringify({ ...ok, key: "" })), null);
  assert.equal(parseRecord(JSON.stringify({ ...ok, lane: 3 })).lane, "E");
  assert.equal(parseExit(""), null);
  assert.equal(parseExit("0\n"), 0);
  assert.equal(parseExit("3"), 3);
  assert.equal(parseExit("1\n130\n"), 130);
  assert.equal(parseExit("x"), null);
  assert.equal(stripAnsi("\x1b[31mred\x1b[0m\r\nok\rbar"), "red\nok\nbar");
});

test("status follows the exit file and the window; records reload on launch", async () => {
  const dir = tmpDir(), s = fakeTmux();
  const r = new Runner({ run: s.run, dir });
  const run = await r.start({ key: "E", cwd: os.tmpdir(), command: "exit 3" });
  assert.equal(run.command, "exit 3");
  let out = await r.output(run.id);
  assert.equal(out.status, "running");
  assert.equal(out.text, "hello\nworld");
  assert.equal(out.command, "exit 3");
  fs.writeFileSync(files(dir, run.id).exit, "3\n");
  out = await r.output(run.id);
  assert.deepEqual([out.status, out.exit], ["done", 3]);
  await assert.rejects(r.stop(run.id), /not running/);
  // next launch: the window closed, the log remains
  s.windows.clear();
  fs.unlinkSync(files(dir, run.id).exit);
  fs.writeFileSync(files(dir, run.id).log, "\x1b[32mline1\x1b[0m\r\nline2\r\n");
  fs.writeFileSync(path.join(dir, "zzzzzzzzzz.json"), "not json");
  const r2 = new Runner({ run: s.run, dir });
  r2.load();
  const list = await r2.list("E");
  assert.equal(list.length, 1);
  assert.equal(list[0].status, "gone");
  assert.equal(list[0].command, "exit 3", "each run's exact command text, so a chat block finds its own runs");
  assert.equal((await r2.output(run.id)).text, "line1\nline2");
  assert.deepEqual(await r2.list("A"), []);
  await assert.rejects(r2.output("nosuchrun1"), /Unknown run/);
});

test("Stop sends C-c to that window only while it runs", async () => {
  const s = fakeTmux(), r = new Runner({ run: s.run, dir: tmpDir() });
  const run = await r.start({ key: "E", cwd: os.tmpdir(), command: "sleep 9" });
  await r.stop(run.id);
  assert.deepEqual(s.calls.at(-1), ["send-keys", "-t", `=crrun:=run-${run.id}`, "C-c"]);
});

test("every runner tmux call starts with -L crrun (start, list, output, stop, unpipe)", async () => {
  const s = fakeTmux({ session: false }), dir = tmpDir(), r = new Runner({ run: s.run, dir });
  const run = await r.start({ key: "A", cwd: os.tmpdir(), command: "ls" });
  await r.start({ key: "A", cwd: os.tmpdir(), command: "pwd" });
  await r.list("A"); await r.output(run.id); await r.stop(run.id);
  fs.writeFileSync(files(dir, run.id).exit, "0\n"); await r.list("A");
  const verbs = new Set(s.calls.map((c) => c[0]));
  for (const v of ["new-session", "new-window", "pipe-pane", "capture-pane", "send-keys", "has-session", "list-windows"]) assert.ok(verbs.has(v), v);
  assert.ok(s.raw.length >= 9 && s.raw.every((a) => a[0] === "-L" && a[1] === "crrun"));
});

// ---------- waiting for input, cleanup, retention, reply ----------

const MIN = 60 * 1000;

test("waiting for input: a running command with no new output for 2 minutes, never anything else", () => {
  const now = 1e12;
  assert.equal(waitingForInput({ status: "running", lastOutputAt: now - 2 * MIN }, now), true);
  assert.equal(waitingForInput({ status: "running", lastOutputAt: now - 2 * MIN + 1 }, now), false);
  assert.equal(waitingForInput({ status: "done", lastOutputAt: now - 60 * MIN }, now), false);
  assert.equal(waitingForInput({ status: "gone", lastOutputAt: now - 60 * MIN }, now), false);
  assert.equal(waitingForInput({ status: "running" }, now), false);
  assert.equal(waitingForInput(null, now), false);
});

test("cleanup: a finished window goes 15 min after it ended or a client last looked; never while running or attached", () => {
  const now = 1e12, done = { status: "done", window: true, endedAt: now - 15 * MIN };
  assert.equal(cleanupDue(done, now), true);
  assert.equal(cleanupDue({ ...done, endedAt: now - 15 * MIN + 1 }, now), false);
  assert.equal(cleanupDue({ ...done, attached: true }, now), false, "a client is on it");
  assert.equal(cleanupDue({ ...done, seenAttachedAt: now - 14 * MIN }, now), false, "detached 14 min ago");
  assert.equal(cleanupDue({ ...done, seenAttachedAt: now - 15 * MIN }, now), true, "detached 15 min ago");
  assert.equal(cleanupDue({ ...done, status: "running", endedAt: now - 99 * MIN }, now), false, "running: never");
  assert.equal(cleanupDue({ ...done, status: "gone" }, now), false, "no window to kill");
  assert.equal(cleanupDue({ ...done, window: false }, now), false);
  assert.equal(cleanupDue({ ...done, endedAt: undefined }, now), false, "no end time: never");
});

test("retention: newest 10 per lane and 14 days, finished runs only", () => {
  const now = 1e12, DAY = 24 * 60 * MIN;
  const runs = [];
  for (let i = 0; i < 13; i++) runs.push({ id: `e${i}`, key: "E", startedAt: now - i * MIN, endedAt: now - i * MIN, status: "done", window: false });
  runs[11].status = "running"; runs[11].window = true; // a running one past the 10th is kept
  runs[12].window = true;                                 // a finished one whose window is still open is kept
  runs.push({ id: "a0", key: "A", startedAt: now - 20 * DAY, endedAt: now - 15 * DAY, status: "gone", window: false });
  runs.push({ id: "a1", key: "A", startedAt: now - 20 * DAY, endedAt: now - 13 * DAY, status: "done", window: false });
  runs.push({ id: "a2", key: "A", startedAt: now - 20 * DAY, status: "running", window: true });
  runs.push({ id: "a3", key: "A", startedAt: now - 15 * DAY, status: "gone", window: false }); // no end: its start counts
  assert.deepEqual(pruneSelect(runs, now).sort(), ["a0", "a3", "e10"]);
});

test("reply: one line typed literally, then Enter, into that crrun window only", () => {
  assert.deepEqual(replyArgs("abcd1234ef", "-y"), [
    ["send-keys", "-t", "=crrun:=run-abcd1234ef", "-l", "--", "-y"],
    ["send-keys", "-t", "=crrun:=run-abcd1234ef", "Enter"],
  ]);
  assert.deepEqual(replyArgs("abcd1234ef", ""), [["send-keys", "-t", "=crrun:=run-abcd1234ef", "Enter"]]);
  assert.deepEqual(replyArgs("abcd1234ef", "y;"), [
    ["send-keys", "-t", "=crrun:=run-abcd1234ef", "-l", "--", "y"],
    ["send-keys", "-t", "=crrun:=run-abcd1234ef", "-H", "3b"],
    ["send-keys", "-t", "=crrun:=run-abcd1234ef", "Enter"],
  ]);
  assert.equal(replyArgs("abcd1234ef", "x".repeat(200))[0][5].length, 200);
  assert.throws(() => replyArgs("abcd1234ef", "x".repeat(201)), /at most 200/);
  for (const bad of ["a\nrm -rf ~", "a\r", "\x1b[A", "\x03", "\x7f"]) assert.throws(() => replyArgs("abcd1234ef", bad), /one line/, JSON.stringify(bad));
  assert.throws(() => replyArgs("abcd1234ef", 5), /one line/);
  assert.throws(() => replyArgs("cc:0", "y"), /Bad run id/);
  assert.throws(() => replyArgs("%3", "y"), /Bad run id/);
});

test("Runner.reply: only while that run runs, every call on -L crrun, never a cc pane", async () => {
  const s = fakeTmux(), dir = tmpDir(), r = new Runner({ run: s.run, dir });
  const run = await r.start({ key: "E", cwd: os.tmpdir(), command: "read x" });
  const before = s.raw.length;
  await r.reply(run.id, "yes");
  const sent = s.raw.slice(before).filter((a) => a[2] === "send-keys");
  assert.deepEqual(sent, [["-L", "crrun", "send-keys", "-t", `=crrun:=run-${run.id}`, "-l", "--", "yes"], ["-L", "crrun", "send-keys", "-t", `=crrun:=run-${run.id}`, "Enter"]]);
  await assert.rejects(r.reply("nosuchrun1", "y"), /Unknown run/);
  await assert.rejects(r.reply(run.id, "a\nb"), /one line/);
  fs.writeFileSync(files(dir, run.id).exit, "0\n");
  const n = s.raw.length;
  await assert.rejects(r.reply(run.id, "y"), /not running/);
  assert.ok(!s.raw.slice(n).some((a) => a[2] === "send-keys"));
  assert.ok(s.raw.every((a) => a[0] === "-L" && a[1] === "crrun" && !a.join(" ").includes("cc:")));
});

test("maintain: kills a finished unattached window after 15 min, keeps running and attached ones, prunes files, survives a relaunch", async () => {
  const s = fakeTmux(), dir = tmpDir(), clock = { now: 1e12 };
  s.clients = [];
  const base = s.run;
  s.run = async (argv) => {
    const cmd = argv[2];
    if (cmd === "list-clients") { s.raw.push(argv); return s.clients.map((w) => `crrun\t${w}`).join("\n") + "\n"; }
    if (cmd === "kill-window") { s.raw.push(argv); s.windows.delete(argv[argv.length - 1].split(":=")[1]); return ""; }
    return base(argv);
  };
  const r = new Runner({ run: s.run, dir, now: () => clock.now });
  const live = await r.start({ key: "E", cwd: os.tmpdir(), command: "sleep 9999" });
  const done = await r.start({ key: "E", cwd: os.tmpdir(), command: "ls" });
  const watched = await r.start({ key: "E", cwd: os.tmpdir(), command: "pwd" });
  for (const x of [done, watched]) {
    fs.writeFileSync(files(dir, x.id).exit, "0\n");
    fs.utimesSync(files(dir, x.id).exit, clock.now / 1000, clock.now / 1000);
  }
  s.clients = [`run-${watched.id}`];
  await r.maintain();
  const killed = () => s.raw.filter((a) => a[2] === "kill-window").map((a) => a[4]);
  assert.deepEqual(killed(), []);
  // 16 minutes on: the unwatched finished one goes; the running one stays however long; the watched one stays.
  clock.now += 16 * MIN;
  await r.maintain();
  assert.deepEqual(killed(), [`=crrun:=run-${done.id}`]);
  assert.ok(s.windows.has(`run-${live.id}`) && s.windows.has(`run-${watched.id}`));
  // The client detaches; the record keeps when it was last seen, so a relaunch resumes the 15 minutes from there.
  s.clients = [];
  const r2 = new Runner({ run: s.run, dir, now: () => clock.now });
  r2.load();
  assert.equal(r2.runs.get(watched.id).seenAttachedAt, clock.now);
  clock.now += 14 * MIN; await r2.maintain();
  assert.equal(killed().length, 1);
  clock.now += 2 * MIN; await r2.maintain();
  assert.deepEqual(killed(), [`=crrun:=run-${done.id}`, `=crrun:=run-${watched.id}`]);
  assert.ok(s.windows.has(`run-${live.id}`), "a running command is never killed");
  // 14 days on, the finished runs' files go; the running one's stay.
  clock.now += 15 * 24 * 60 * MIN;
  await r2.maintain();
  for (const x of [done, watched]) assert.deepEqual(Object.values(files(dir, x.id)).filter((f) => fs.existsSync(f)), [], x.id);
  assert.ok(fs.existsSync(files(dir, live.id).sh) && fs.existsSync(files(dir, live.id).json));
  assert.deepEqual((await r2.list("E")).map((x) => x.id), [live.id]);
  assert.ok(s.raw.every((a) => a[0] === "-L" && a[1] === "crrun"));
});

test("maintain: with no crrun server it neither starts one nor asks for clients; unreadable clients kill nothing", async () => {
  const s = fakeTmux({ session: false }), dir = tmpDir();
  const r = new Runner({ run: s.run, dir });
  await r.maintain();
  assert.ok(!s.calls.some((c) => ["new-session", "list-clients", "kill-window", "start-server"].includes(c[0])));
  // A server whose clients can't be read: nothing is killed.
  const t = fakeTmux(), clock = { now: 1e12 };
  const run2 = t.run;
  t.run = async (argv) => { if (argv[2] === "list-clients") throw new Error("boom"); if (argv[2] === "kill-window") assert.fail("killed"); return run2(argv); };
  const r2 = new Runner({ run: t.run, dir: tmpDir(), now: () => clock.now });
  const x = await r2.start({ key: "E", cwd: os.tmpdir(), command: "ls" });
  fs.writeFileSync(files(r2.dir, x.id).exit, "0\n");
  fs.utimesSync(files(r2.dir, x.id).exit, clock.now / 1000, clock.now / 1000);
  clock.now += 60 * MIN;
  await r2.maintain();
});

test("output carries the waiting hint from the log's last write", async () => {
  const s = fakeTmux(), dir = tmpDir(), clock = { now: Date.now() };
  const r = new Runner({ run: s.run, dir, now: () => clock.now });
  const run = await r.start({ key: "E", cwd: os.tmpdir(), command: "read x" });
  fs.utimesSync(files(dir, run.id).log, clock.now / 1000, clock.now / 1000);
  assert.equal((await r.output(run.id)).waiting, false);
  clock.now += 2 * MIN + 1000;
  const out = await r.output(run.id);
  assert.equal(out.waiting, true);
  assert.equal(out.status, "running");
  assert.ok(!s.calls.some((c) => c[0] === "kill-window" || (c[0] === "send-keys" && c.includes("C-c"))), "never stopped for waiting");
});

test("security review 2026-11-05: the window never ends in an interactive shell, and a silent tmux kills or deletes nothing", async () => {
  const { WRAPPER } = require("../src/main/runner");
  assert.ok(!/exec \/bin\/zsh -l\s*$/m.test(WRAPPER), "no interactive shell after the command");
  assert.match(WRAPPER.split("\n").pop(), /^exec cat > \/dev\/null$/);
});

test("Run all: one window runs the commands in order and stops at the first failure (real zsh, temp dir)", async () => {
  const { batchScript } = require("../src/main/runner");
  const { execFileSync } = require("child_process");
  const dir = tmpDir(), steps = path.join(dir, "x.steps"), drv = path.join(dir, "x.sh");
  const cmds = ["echo one", "echo 'it''s' && (exit 3)", "echo three > " + path.join(dir, "three")];
  fs.writeFileSync(drv, batchScript(cmds, steps, "/bin/zsh"));
  let code = 0, out = "";
  try { out = execFileSync("/bin/zsh", [drv], { encoding: "utf8" }); } catch (e) { code = e.status; out = e.stdout; }
  assert.equal(code, 3, "the failure's code");
  assert.equal(fs.readFileSync(steps, "utf8"), "1 0\n2 3\n");
  assert.ok(!fs.existsSync(path.join(dir, "three")), "the third never ran");
  assert.match(out, /── 1 of 3 ──\none\n\n── 2 of 3 ──\nits\n/);
  // a command holding the here-doc's end word cannot end it early: the tag is random and checked
  fs.writeFileSync(drv, batchScript(["echo CR_STEP_", "echo ok"], steps + "2", "/bin/zsh"));
  assert.match(execFileSync("/bin/zsh", [drv], { encoding: "utf8" }), /CR_STEP_\n[\s\S]*ok/);
});

test("Run all through the runner: steps kept in the record (0600 steps file), per-command exits read back", async () => {
  const dir = tmpDir(), s = fakeTmux(), r = new Runner({ run: s.run, dir });
  const run = await r.start({ key: "B", cwd: os.tmpdir(), steps: ["echo one", "echo two"] });
  const p = files(dir, run.id);
  assert.deepEqual(run.steps, ["echo one", "echo two"]);
  assert.equal(fs.statSync(p.steps).mode & 0o777, 0o600);
  assert.match(fs.readFileSync(p.sh, "utf8"), /── 2 of 2 ──/);
  assert.deepEqual(parseRecord(fs.readFileSync(p.json, "utf8")).steps, ["echo one", "echo two"]);
  fs.writeFileSync(p.steps, "1 0\n");
  assert.deepEqual(r.info(r.get(run.id), new Set([`run-${run.id}`])).stepExits, [0]);
  await assert.rejects(r.start({ key: "B", cwd: os.tmpdir(), steps: ["echo one"] }), /Nothing to run/);
  await assert.rejects(r.start({ key: "B", cwd: os.tmpdir(), steps: ["echo one", "  "] }), /Nothing to run/);
});

test("a run acts as in the lane's pane: TMUX_PANE is the lane's, TMUX unset; no pane, neither (2026-11-06: crrun's %1 read as B's)", () => {
  const { execFileSync } = require("child_process");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "crwrap-"));
  const sh = path.join(dir, "c.sh"), exit = path.join(dir, "c.exit"), go = path.join(dir, "c.go");
  fs.writeFileSync(sh, 'echo "pane=${TMUX_PANE-none} tmux=${TMUX-none}"\n');
  fs.writeFileSync(go, "");
  const env = { ...process.env, TMUX: "/private/tmp/tmux-501/crrun,1,0", TMUX_PANE: "%1" };
  const out = (pane) => execFileSync("/bin/zsh", ["-c", WRAPPER, "crrun-t", sh, exit, go, pane], { env, input: "" }).toString().trim();
  assert.equal(out("%28"), "pane=%28 tmux=none");
  assert.equal(out(""), "pane=none tmux=none");
  assert.equal(fs.readFileSync(exit, "utf8").trim().split("\n").pop(), "0");
  // And as the lane's Claude session (2026-11-13: E's held browser refused its own line run from its chat): the id is
  // the lane's, never one inherited from whatever started tmux; unknown, none at all.
  fs.writeFileSync(sh, 'echo "sid=${CLAUDE_CODE_SESSION_ID-none}"\n');
  const as = (sid) => execFileSync("/bin/zsh", ["-c", WRAPPER, "crrun-t", sh, exit, go, "", sid], { env: { ...env, CLAUDE_CODE_SESSION_ID: "someone-else" }, input: "" }).toString().trim();
  assert.equal(as("0a1b2c3d-1111-2222-3333-444455556666"), "sid=0a1b2c3d-1111-2222-3333-444455556666");
  assert.equal(as(""), "sid=none");
  // And with the lane's launch marker (2026-11-20: a Run in Fixer's chat had no APP_FIXER, so its file-hold lend refused).
  fs.writeFileSync(sh, 'echo "fixer=${APP_FIXER-none}"\n');
  const marked = (m, names = "APP_FIXER") => execFileSync("/bin/zsh", ["-c", WRAPPER, "crrun-t", sh, exit, go, "", "", m, names], { env: { ...env, APP_FIXER: "inherited" }, input: "" }).toString().trim();
  assert.equal(marked(laneMarks({ APP_FIXER: "1" }, ["APP_FIXER"])), "fixer=1");
  assert.equal(marked(""), "fixer=none", "a configured name is never inherited");
  assert.equal(marked("", ""), "fixer=inherited", "no names configured: the wrapper unsets nothing");
  fs.rmSync(dir, { recursive: true, force: true });
});

test("laneEnv: the manifest row's env for a pane, only when seen in the last 10 minutes (2026-11-20 Fixer lend)", () => {
  const { laneEnv } = require("../src/main/account-io");
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "crman-")), "manifest.json"), now = Date.parse("2026-11-20T19:10:00Z");
  fs.writeFileSync(f, JSON.stringify({ rows: { "%9": { env: { APP_FIXER: "1" }, seenAt: "2026-11-20T19:07:12Z" }, "%6": { env: { APP_FIXER: "1" }, seenAt: "2026-11-20T18:00:00Z" } } }));
  assert.deepEqual(laneEnv("%9", now, f), { APP_FIXER: "1" });
  assert.equal(laneEnv("%6", now, f), null);
  assert.equal(laneEnv("%7", now, f), null);
  assert.equal(laneEnv("9; rm", now, f), null);
  assert.equal(laneEnv("%9", now, f + ".missing"), null);
});

test("a log pipe that fails kills the window before the go, so the failed start ran nothing and is not tracked", async () => {
  const s = fakeTmux(), dir = tmpDir(), r = new Runner({ run: async (argv) => { if (argv[2] === "pipe-pane") throw new Error("pipe broke"); return s.run(argv); }, dir });
  await assert.rejects(r.start({ key: "A", cwd: os.tmpdir(), command: "ls" }), /Not started: its output log could not be opened \(pipe broke\)/);
  const kill = s.calls.find((c) => c[0] === "kill-window");
  assert.ok(kill, "the window was killed");
  assert.equal(fs.readdirSync(dir).filter((n) => n.endsWith(".go")).length, 0, "no go file: the command never got its start");
  assert.equal(r.runs.size, 0);
});

test("a log pipe that fails and a window that will not die: the run goes and is tracked, never reported as failed", async () => {
  const s = fakeTmux(), dir = tmpDir();
  const r = new Runner({ run: async (argv) => { if (argv[2] === "pipe-pane" || argv[2] === "kill-window") throw new Error("tmux busy"); return s.run(argv); }, dir });
  const run = await r.start({ key: "A", cwd: os.tmpdir(), command: "ls" });
  assert.ok(run.id);
  assert.ok(fs.existsSync(files(dir, run.id).go));
  assert.equal(r.runs.size, 1);
});

// ---------- a secret prompt (sudo's "Password:"): the card says so, the Reply box is hidden, nothing is kept ----------
const STTY_OFF = "lflags: icanon isig iexten -echo echoe echok echoke -echonl";
const STTY_ON = "lflags: icanon isig iexten echo echoe echok echoke -echonl";

test("secretPrompt / echoOff: the last line asks for a secret; the terminal's echo is off", () => {
  for (const t of ["Password:", "x\n[sudo] password for jon: \n", "Enter passphrase for key '/Users/x/.ssh/id':", "jon@host's password:", "Enter PIN:"]) assert.equal(secretPrompt(t), true, t);
  for (const t of ["", "Building...", "Password: ok\nDone", "token refreshed\n", "Continue? [y/N]"]) assert.equal(secretPrompt(t), false, t);
  assert.equal(echoOff(STTY_OFF), true);
  assert.equal(echoOff(STTY_ON), false);
  assert.equal(echoOff("garbage"), null);
});

test("secretPrompt takes a named key; hiddenPrompt (echo already off) takes any prompt-shaped line", () => {
  for (const t of ["Enter private key:", "Surfshark WireGuard private key (secret): ", "API key?"]) assert.equal(secretPrompt(t), true, t);
  for (const t of ["Press any key to continue", "Enter WireGuard key:"]) assert.equal(secretPrompt(t), false, t);
  for (const t of ["Enter WireGuard key:", "Value?", "Password:"]) assert.equal(hiddenPrompt(t), true, t);
  for (const t of ["", "Building...", "Saving key"]) assert.equal(hiddenPrompt(t), false, t);
});

function secretRig({ stty = STTY_OFF, pane = "Password:\n" } = {}) {
  const s = fakeTmux(), dir = tmpDir(), st = { text: stty, pane };
  const run = async (argv) => {
    const a = argv.slice(2);
    if (a[0] === "display-message") { s.raw.push(argv); return "/dev/ttys042\n"; }
    if (a[0] === "capture-pane") { s.raw.push(argv); return st.pane; }
    return s.run(argv);
  };
  return { s, st, r: new Runner({ run, dir, stty: async () => st.text }) };
}

test("Runner: a running command asking for a password carries secret + waiting, only while echo is off", async () => {
  const { r, st } = secretRig();
  const run = await r.start({ key: "E", cwd: os.tmpdir(), command: "sudo true" });
  const out = await r.output(run.id);
  assert.equal(out.secret, true); assert.equal(out.waiting, true);
  assert.equal((await r.list("E"))[0].secret, true);
  st.text = STTY_ON; // the same last line with echo on is not a secret prompt
  assert.equal((await r.output(run.id)).secret, undefined);
});

test("Runner.reply(secret): typed only while echo is off; never otherwise, and the text is not in any error", async () => {
  const { s, r, st } = secretRig();
  const run = await r.start({ key: "E", cwd: os.tmpdir(), command: "sudo true" });
  const before = s.raw.length;
  await r.reply(run.id, "hunter2", true);
  assert.equal(s.raw.slice(before).filter((a) => a[2] === "send-keys").length, 2);
  st.text = STTY_ON;
  const n = s.raw.length;
  await assert.rejects(r.reply(run.id, "hunter2", true), (e) => /hidden answer/.test(e.message) && !e.message.includes("hunter2"));
  assert.ok(!s.raw.slice(n).some((a) => a[2] === "send-keys"));
});

test("after a hidden answer the same line is never asked in the open, and a plain reply to it is refused until new output", async () => {
  for (const line of ["Server password (secret): ", "Enter WireGuard key: "]) { // the second only reads as a secret while echo is off
    const { s, r, st } = secretRig({ pane: line });
    const run = await r.start({ key: "E", cwd: os.tmpdir(), command: "x" });
    assert.equal((await r.output(run.id)).secret, true);
    await r.reply(run.id, "hunter2", true);
    st.text = STTY_ON; // `read -s` is done; it printed no newline
    const out = await r.output(run.id);
    assert.equal(out.secret, undefined); assert.equal(out.answered, true);
    assert.equal((await r.list("E"))[0].answered, true);
    const n = s.raw.length;
    await assert.rejects(r.reply(run.id, "hunter2"), (e) => /nothing was typed/.test(e.message) && !e.message.includes("hunter2"));
    assert.ok(!s.raw.slice(n).some((a) => a[2] === "send-keys"));
    st.pane = line + "\nContinue? ";
    fs.appendFileSync(files(r.dir, run.id).log, "\r\nContinue? "); // the log pipe carries what the window shows
    assert.equal((await r.output(run.id)).answered, undefined);
    await r.reply(run.id, "sure");
    assert.ok(s.raw.slice(n).some((a) => a[2] === "send-keys"));
  }
});

// ---------- a hidden answer is taken once (a keeper report 2026-12-29: `ssh -t host sudo` keeps this terminal's echo off) ----------
test("printedAnew: stars, their erasing, blank lines and color codes are not new output; words are", () => {
  for (const t of ["", "********", "****\b \b\b \b\b \b\b \b", "\r\n", "\x1b[0m\r\n", "**\x1b[3", "\x1b"]) assert.equal(printedAnew(t), false, JSON.stringify(t));
  for (const t of ["\r\nSorry, try again.\r\nPassword: ", "Password: ", "***\b \b\r\nok"]) assert.equal(printedAnew(t), true, JSON.stringify(t));
});

test("echo off for the whole run: after one hidden answer no box takes another until something new prints", async () => {
  const line = "[sudo: authenticate] Password: ", { s, r, st } = secretRig({ pane: line });
  const run = await r.start({ key: "E", cwd: os.tmpdir(), command: "x" }), log = files(r.dir, run.id).log;
  fs.appendFileSync(log, line);
  assert.equal((await r.output(run.id)).secret, true);
  await r.reply(run.id, "hunter22", true);
  fs.appendFileSync(log, "********" + "\b \b".repeat(8));
  for (const runner of [r, (() => { const x = new Runner({ run: s.run, dir: r.dir, stty: r.stty }); x.run = r.run; x.load(); return x; })()]) { // the second: a relaunch
    const out = await runner.output(run.id);
    assert.equal(out.secret, undefined); assert.equal(out.answered, true); assert.equal(out.answerAt, undefined);
    const n = s.raw.length;
    for (const secret of [true, false]) await assert.rejects(runner.reply(run.id, "hunter22", secret), (e) => /nothing was typed/.test(e.message) && !e.message.includes("hunter22"));
    assert.ok(!s.raw.slice(n).some((a) => a[2] === "send-keys"));
  }
  fs.appendFileSync(log, "\r\nSorry, try again.\r\n" + line);
  st.pane = line + "\nSorry, try again.\n" + line;
  assert.equal((await r.output(run.id)).secret, true, "a wrong password asks again");
  await r.reply(run.id, "hunter23", true);
  r.typed.clear();
});

test("two doors answering the same hidden prompt at once type once; a send that failed can be tried again", async () => {
  const { s, r } = secretRig(), run = await r.start({ key: "E", cwd: os.tmpdir(), command: "x" }), n = s.raw.length;
  const res = await Promise.allSettled([r.reply(run.id, "hunter22", true), r.reply(run.id, "hunter22", true)]);
  assert.deepEqual(res.map((x) => x.status).sort(), ["fulfilled", "rejected"]);
  assert.equal(s.raw.slice(n).filter((a) => a[2] === "send-keys").length, 2);
  const b = await r.start({ key: "E", cwd: os.tmpdir(), command: "y" }), real = r.run;
  r.run = async (a) => { if (a[0] === "send-keys") throw new Error("busy"); return real(a); };
  await assert.rejects(r.reply(b.id, "hunter22", true), /busy/);
  r.run = real;
  await r.reply(b.id, "hunter22", true);
  r.typed.clear();
});

test("a hidden answer the program prints back is starred in the log and the window's text, and that window closes at the end", async () => {
  const { s, r, st } = secretRig(), run = await r.start({ key: "E", cwd: os.tmpdir(), command: "x" }), p = files(r.dir, run.id);
  fs.appendFileSync(p.log, "hunter22 before\nPassword:");
  await r.reply(run.id, "hunter22", true);
  fs.appendFileSync(p.log, "\r\nhunt"); r.scrub(r.get(run.id)); // split over two writes
  fs.appendFileSync(p.log, "er22\r\nstep one hunter22\r\n");
  st.pane = "Password:\nhunter22\nstep one hunter22\n";
  assert.equal((await r.output(run.id)).text, "Password:\n********\nstep one ********");
  assert.equal(fs.readFileSync(p.log, "utf8"), "hunter22 before\nPassword:\r\n********\r\nstep one ********\r\n");
  assert.ok(!fs.readFileSync(p.json, "utf8").includes("hunter22"));
  // a relaunch no longer knows the word: the starred log is shown, never the window
  const again = new Runner({ run: s.run, dir: r.dir, stty: r.stty }); again.run = r.run; again.load();
  assert.ok(!(await again.output(run.id)).text.includes("\nhunter22"));
  fs.writeFileSync(p.exit, "0\n");
  await r.scrubAll();
  r.typed.get(run.id).endedAt -= 5000;
  await r.scrubAll();
  assert.ok(s.calls.some((c) => c[0] === "kill-window" && c.at(-1).endsWith(run.id)));
  assert.equal(r.typed.size, 0); assert.equal(r.scrubTimer, null);
});

test("a short answer is not masked, and a run that printed nothing back keeps its window", async () => {
  const { s, r } = secretRig(), run = await r.start({ key: "E", cwd: os.tmpdir(), command: "x" }), p = files(r.dir, run.id);
  await r.reply(run.id, "y", true);
  assert.equal(r.typed.size, 0);
  fs.appendFileSync(p.log, "\nyes\nPassword:");
  await r.reply(run.id, "hunter22", true);
  fs.appendFileSync(p.log, "\nfine\n"); fs.writeFileSync(p.exit, "0\n");
  await r.scrubAll(); r.typed.get(run.id).endedAt -= 5000; await r.scrubAll();
  assert.equal(fs.readFileSync(p.log, "utf8"), "\nyes\nPassword:\nfine\n");
  assert.ok(!s.calls.some((c) => c[0] === "kill-window"));
});

"use strict";
// The account switch through main's glue (SPEC "Account switch"): account.js wired as main.js wires it, its lane reads
// from account-lanes.js over main-shaped state, and its note typed by the real Broadcast path (actions.js → composer.js)
// into a fake tmux of session cc. The keychain, the .claude.json files and `claude auth status` are fakes: no real
// keychain item, file or claude is touched.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");
const L = require("../src/lib/account");
const { createAccountSwitch } = require("../src/main/account");
const { accountLaneDeps } = require("../src/main/account-lanes");
const { registerActions } = require("../src/main/actions");
const { Composer } = require("../src/main/composer");
const { Answerer } = require("../src/main/answerer");
const { PaneLocks } = require("../src/main/panelock");
const { initialRecord } = require("../src/lib/state");
const { projectDirName } = require("../src/lib/sessions");
const { fakeCc } = require("./fixtures/fake-cc");

const HOME = "/Users/t", PARK = "/Users/t/.control-room/claude-me", PROJECTS = "/Users/t/.claude/projects";
const LIVE_FILE = path.join(HOME, ".claude.json"), PARK_FILE = path.join(PARK, ".claude.json");
const ME = "work@example.com", JG = "me@example.com", ACCT = "tuser";
const AGENTS = [{ key: "A", letter: "A", name: "Data Ingest" }, { key: "Integrator", name: "Integrator" }, { key: "B", letter: "B", name: "Platform" }];
const oauth = (email) => ({ accountUuid: "u-" + email, emailAddress: email });
// Fake sign-ins in Claude Code's shape (no real token).
const blob = (who, expiresAt) => JSON.stringify({ claudeAiOauth: { accessToken: `fake-access-${who}`, refreshToken: `fake-refresh-${who}`, expiresAt } });

// main.js's state, the way the glue reads it: sessionInfo, records, transcripts (items + background shells), tmux panes.
function world({ running = ["A", "Integrator"], words = null } = {}) {
  const w = { now: Date.parse("2026-11-05T17:00:00Z"), log: [], limit: null, pause: {} };
  const clock = () => w.now;
  w.tmux = fakeCc(AGENTS.map((a) => a.key));
  // Every key that reaches a pane and every keychain write, in one order.
  const run = w.tmux.run;
  w.tmux.run = async (args) => { if (args[0] === "send-keys" && args[args.length - 1] === "Enter") w.log.push("enter " + args[args.indexOf("-t") + 1]); return run(args); };
  w.blobs = { me: blob("me", w.now + 8 * 3600000), jg: blob("jg", w.now + 8 * 3600000) };
  w.kc = new Map([[`${L.LIVE_SERVICE}|${ACCT}`, w.blobs.me], [`${L.serviceFor(PARK)}|${ACCT}`, w.blobs.jg]]);
  w.files = new Map([[LIVE_FILE, JSON.stringify({ oauthAccount: oauth(ME) }, null, 2)], [PARK_FILE, JSON.stringify({ oauthAccount: oauth(JG) }, null, 2)]]);
  w.sessionInfo = new Map(running.map((k, i) => [k, { pid: 100 + i * 10, sessionId: "s-" + k, cwd: "/Users/t/acme", startedAt: w.now - 3600000 }]));
  w.sessions = running.map((k) => ({ ...w.sessionInfo.get(k), bridgeSessionId: true, status: "idle" }));
  w.alive = new Set(w.sessions.map((s) => s.pid));
  w.records = Object.fromEntries(AGENTS.map((a) => [a.key, { ...initialRecord(), status: "read", since: w.now - 600000 }]));
  w.transcripts = Object.fromEntries(running.map((k) => [k, { path: `/t/s-${k}.jsonl`, items: [], bg: new Map() }]));
  const store = { data: {}, get: (k) => store.data[k], set: (k, v) => { store.data[k] = v; } };
  w.store = store;
  const locks = new PaneLocks();
  w.actions = registerActions({ ipc: { handle() {} }, composer: new Composer({ run: w.tmux.run, sleep: async () => {}, locks }),
    answerer: new Answerer({ run: w.tmux.run, sleep: async () => {}, locks }), fromApp: () => true,
    validKey: (k) => AGENTS.some((a) => a.key === k), records: w.records, isRunning: (k) => running.includes(k),
    transcripts: w.transcripts, store, setLiveMode() {}, dialogChanged() {}, clearNeeds() {} });
  w.glue = accountLaneDeps({ agents: AGENTS, nameOf: (k) => (k === "Integrator" ? k : `${k} Lane`), sessionOf: (k) => w.sessionInfo.get(k),
    isRunning: (k) => running.includes(k), projectsDir: PROJECTS, records: w.records, transcripts: w.transcripts,
    capture: (k) => w.tmux.run(["capture-pane", "-p", "-e", "-t", `=cc:=${k}`]), statusOf: () => "idle",
    broadcast: w.actions.broadcast, store, lanePause: (k) => w.pause[k] || null, liveOf: () => null, now: clock });
  w.sw = createAccountSwitch({
    words: () => words,
    home: HOME, parkedDirs: [PARK], files: { read: (p) => w.files.get(p), writeAtomic: (p, t) => { w.log.push("file " + p); w.files.set(p, t); } },
    keychain: {
      async read(s, a) { return w.kc.get(`${s}|${a}`) ?? null; },
      async write(s, a, v) { w.log.push("keychain " + s); w.kc.set(`${s}|${a}`, v); },
      async accountOf(s) { return [...w.kc.keys()].some((k) => k.startsWith(s + "|")) ? ACCT : null; },
    },
    authStatus: async (dir) => L.emailOf(w.files.get(dir ? path.join(dir, ".claude.json") : LIVE_FILE)), // never the real `claude auth`
    sessions: () => w.sessions, alive: (pid) => w.alive.has(pid), watchdog: () => ({ at: w.now - 30000 }), watchdogLine: () => "",
    statusReadings: () => [], scheduleLines: async () => [],
    ...w.glue,
    usage: () => null, phoneAuth: () => null, store, onChange() {}, flushView: () => null, limit: () => w.limit,
    now: clock, log: () => {},
  });
  w.sw.start(); w.sw.stop(); // read the accounts; the test drives tick()
  w.tick = async (ms) => { w.now += ms; await w.sw.tick(); };
  // A lane's answer arrives in its transcript as main's tailer would add it.
  w.answer = (k, reply) => w.transcripts[k].items.push({ kind: "user", text: L.SWITCH_NOTE, ts: w.now }, { kind: "assistant", text: reply, ts: w.now + 1 },
    { kind: "stophook", blocked: false, ts: w.now + 2 });
  // The watchdog's part: a new process on the same session, Remote Control on.
  w.restart = (k) => { const s = w.sessions.find((x) => x.sessionId === "s-" + k && w.alive.has(x.pid)); w.alive.delete(s.pid);
    w.sessions.push({ ...s, pid: s.pid + 1, startedAt: w.now }); w.alive.add(s.pid + 1); };
  w.phase = () => (w.sw.view().switch || {}).phase || null;
  w.live = () => L.emailOf(w.files.get(LIVE_FILE));
  return w;
}

test("prepare → the note is typed into each running lane → ready read from their final replies → swap → the watchdog's restarts → done", async () => {
  const w = world();
  const r = await w.sw.prepare(JG, "mac");
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(w.tmux.panes.A.submitted, ["[Control Room · button click: Account switch]\n" + L.SWITCH_NOTE]);
  assert.deepEqual(w.tmux.panes.Integrator.submitted, ["[Control Room · button click: Account switch]\n" + L.SWITCH_NOTE]);
  assert.deepEqual(w.tmux.keysTo("B"), [], "a lane not running is never typed into");
  assert.deepEqual(w.actions.broadcasts(), [], "the note stays out of the replies pill");
  await w.tick(2000);
  assert.equal(w.phase(), "preparing", "no answer yet");
  w.answer("A", "Saved my notes.\n\nReady to switch.");
  await w.tick(2000);
  assert.equal(w.phase(), "preparing", "one lane still to answer");
  assert.ok(!w.log.some((x) => x.startsWith("keychain")), "nothing swapped while a lane has not answered");
  w.answer("Integrator", "Ready to switch.");
  await w.tick(2000);
  assert.equal(w.phase(), "watching");
  assert.equal(w.live(), JG);
  assert.equal(w.kc.get(`${L.LIVE_SERVICE}|${ACCT}`), w.blobs.jg);
  // Order: both notes went out (their Enter) before the first keychain write.
  const firstWrite = w.log.findIndex((x) => x.startsWith("keychain"));
  assert.ok(w.log.indexOf("enter =cc:=A") < firstWrite && w.log.indexOf("enter =cc:=Integrator") < firstWrite);
  // Control Room never restarts a lane: it watches the watchdog do it, Integrator last.
  assert.equal(w.tmux.calls.filter((c) => c[0] === "send-keys").length, w.tmux.keysTo("A").length + w.tmux.keysTo("Integrator").length);
  w.restart("A"); await w.tick(5000);
  assert.equal(w.phase(), "watching");
  w.restart("Integrator"); await w.tick(5000);
  assert.equal(w.phase(), "done");
  assert.match(w.sw.view().switch.result.text, /^Switched to me@\. 2 of 2 agents back with Remote Control on\./);
});

test("Cancel mid-way: one lane ready, one not; nothing is swapped and a later Ready changes nothing", async () => {
  const w = world();
  await w.sw.prepare(JG, "mac");
  w.answer("A", "Ready to switch.");
  await w.tick(2000);
  assert.equal(w.phase(), "preparing");
  const c = await w.sw.cancel();
  assert.equal(c.ok, true);
  assert.match(c.note, /^Cancelled\. The agents were asked to stop at a safe point/);
  assert.equal(w.sw.view().switch, null);
  w.answer("Integrator", "Ready to switch.");
  await w.tick(2000); await w.tick(30000);
  assert.equal(w.live(), ME);
  assert.deepEqual(w.log.filter((x) => !x.startsWith("enter")), [], "no keychain item or file was written");
  assert.equal((await w.sw.prepare(JG, "mac")).ok, true, "a new switch can start");
});

test("a lane busy only with a background shell (read off its transcript's shells) holds the swap until the shell ends", async () => {
  const w = world();
  await w.sw.prepare(JG, "mac");
  w.transcripts.A.bg.set("bash-1", { started: w.now });
  w.answer("A", "Ready to switch."); w.answer("Integrator", "Ready to switch.");
  await w.tick(2000);
  assert.equal(w.phase(), "preparing", "said Ready, but a background shell is running");
  w.transcripts.A.bg.clear();
  await w.tick(2000);
  assert.equal(w.phase(), "watching");
});

test("at the limit: Prepare types no note anywhere; a lane the limit stopped is ready, a lane busy only with a shell holds it", async () => {
  const w = world();
  w.limit = { scope: "session", resetsAt: w.now + 1800000, since: w.now - 60000 };
  w.pause.A = { at: w.now - 60000 }; // A's turn ended at the limit (its record still says working)
  w.records.A = { ...w.records.A, status: "working", since: w.now - 120000 };
  w.transcripts.Integrator.bg.set("bash-1", {});
  assert.deepEqual(w.glue.laneNow("A"), { paused: true, status: "working", needs: false, bg: 0, step: "" });
  assert.deepEqual(w.glue.laneNow("Integrator"), { paused: false, status: "read", needs: false, bg: 1, step: "" });
  const r = await w.sw.prepare(JG, "mac");
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(w.tmux.calls.filter((c) => c[0] === "send-keys"), [], "no note: the stopped lanes cannot answer");
  assert.equal(w.phase(), "preparing");
  assert.deepEqual(w.sw.view().switch.lanes.map((l) => [l.key, l.state, l.reason]),
    [["A", "paused", ""], ["Integrator", "busy", "Background task running"], ["B", "offline", ""]]);
  w.transcripts.Integrator.bg.clear();
  await w.tick(2000);
  assert.equal(w.phase(), "watching");
  assert.equal(w.live(), JG);
  assert.deepEqual(w.sw.view().switch.cutOff, ["A"]);
});

test("the glue's reads: lanes and their transcript paths, the idle read never types, the note's result is read off the stored broadcast", async () => {
  const w = world();
  const lanes = w.glue.lanes();
  assert.deepEqual(lanes.map((l) => [l.key, l.short, l.wdName, l.running, l.pid]),
    [["A", "A", "A: Data Ingest", true, 100], ["Integrator", "Integrator", "Integrator", true, 110], ["B", "B", "B: Platform", false, null]]);
  assert.equal(lanes[0].transcriptPath, path.join(PROJECTS, projectDirName("/Users/t/acme"), "s-A.jsonl"));
  assert.equal(lanes[2].transcriptPath, null);
  w.tmux.panes.A.typed = "his draft";
  const idle = await w.glue.idleOf("A");
  assert.deepEqual([idle.status, idle.box.found, idle.box.empty, idle.needs], ["idle", true, false, false]);
  assert.deepEqual(w.tmux.keysTo("A"), [], "read only");
  w.tmux.panes.B.dialog = true;
  assert.equal((await w.glue.idleOf("B")).box.found, false);
  assert.equal(w.glue.quietMsOf("A"), 600000);
  // A lane whose box holds leftover text: one Ctrl+C clears it first; an empty tick list throws.
  assert.deepEqual(await w.glue.broadcast(["A", "Integrator"], L.SWITCH_NOTE), { A: "sent", Integrator: "sent" });
  await assert.rejects(w.glue.broadcast([], L.SWITCH_NOTE), /Tick at least one agent/);
});

test("the lanes' own Stop (sign-off) and SessionStart (restart) move the switch with no reply row and no new pid", async () => {
  const w = world();
  await w.sw.prepare(JG, "mac");
  for (const k of ["A", "Integrator"]) w.transcripts[k].items.push({ kind: "user", text: L.SWITCH_NOTE, ts: w.now });
  await w.tick(2000);
  assert.equal(w.phase(), "preparing", "no Stop yet: waiting, as before");
  for (const k of ["A", "Integrator"]) w.records[k] = { ...w.records[k], lastStop: { at: w.now, sessionId: "s-" + k, signoff: "switch" } };
  await w.tick(1000);
  assert.equal(w.phase(), "watching", "both Stops said Ready to switch: swapped with no reply row in the transcript");
  await w.tick(5000);
  assert.equal(w.phase(), "watching", "no restart seen yet");
  // The watchdog resumed each lane (SessionStart resume after its SessionEnd); the sessions file still shows the old pid.
  for (const k of ["A", "Integrator"]) w.records[k] = { ...w.records[k], lastStart: { at: w.now, source: "resume", sessionId: "s-" + k, fresh: true } };
  await w.tick(5000);
  assert.equal(w.phase(), "done");
  assert.match(w.sw.view().switch.result.text, /2 of 2 agents back/);
});

// Both lanes answered and the swap ran: the state every after-the-swap test starts from.
async function swapped() {
  const w = world();
  assert.equal((await w.sw.prepare(JG, "mac")).ok, true);
  w.answer("A", "Ready to switch."); w.answer("Integrator", "Ready to switch.");
  await w.tick(2000);
  assert.equal(w.phase(), "watching");
  return w;
}
// The lane cleared (same process, a new session id), as every lane does when a flush ends.
function clearLane(w, k, id) {
  const info = w.sessionInfo.get(k), rec = w.sessions.find((x) => x.pid === info.pid);
  info.sessionId = id; rec.sessionId = id;
}
// The watchdog's restart of a lane on the session it is on now.
function restartOn(w, k) {
  const info = w.sessionInfo.get(k), s = w.sessions.find((x) => x.pid === info.pid);
  w.alive.delete(s.pid);
  w.sessions.push({ ...s, pid: s.pid + 1, startedAt: w.now }); w.alive.add(s.pid + 1);
  info.pid = s.pid + 1;
}

test("a lane that cleared between Prepare and its restart is read under its new session: Back with Remote Control, not 'Remote Control off'", async () => {
  const w = await swapped();
  clearLane(w, "A", "s2-A");
  await w.tick(5000);
  assert.equal(w.sw.view().switch.lanes.find((l) => l.key === "A").restarted, false, "a clear is not the restart");
  restartOn(w, "A"); await w.tick(5000);
  const a = w.sw.view().switch.lanes.find((l) => l.key === "A");
  assert.deepEqual([a.restarted, a.rc, a.account], [true, true, true]);
  w.restart("Integrator"); await w.tick(5000);
  assert.equal(w.phase(), "done");
  assert.match(w.sw.view().switch.result.text, /^Switched to me@\. 2 of 2 agents back with Remote Control on\./);
});

test("a switch that gave up waiting keeps following the lanes: the count moves, and it ends Switched once all are back", async () => {
  const w = await swapped();
  w.restart("A");
  await w.tick(31 * 60 * 1000);
  assert.equal(w.phase(), "failed");
  assert.match(w.sw.view().switch.result.text, /^Switched to me@, but 1 of 2 agents did not come back\./);
  await w.tick(30000);
  assert.equal(w.phase(), "failed", "still one lane out");
  w.restart("Integrator"); await w.tick(30000);
  assert.equal(w.phase(), "done");
  assert.match(w.sw.view().switch.result.text, /^Switched to me@\. 2 of 2 agents back with Remote Control on\./);
  assert.equal(w.sw.dismiss("result").ok, true);
  assert.equal(w.sw.view().switch, null);
});

test("the switch's own sentences use the team's word for an agent; unset, they say agent", async () => {
  const w = world({ words: { one: "lane", many: "lanes" } });
  assert.equal((await w.sw.askAgain("A")).error, "No switch is waiting on the lanes.");
  assert.equal(w.sw.skip("A").error, "No switch is waiting on the lanes.");
  await w.sw.prepare(JG, "mac");
  assert.equal(w.sw.skip("Nobody").error, "That lane isn't in this switch.");
  assert.match((await w.sw.cancel()).note, /^Cancelled\. The lanes were asked to stop at a safe point/);
  const n = world();
  assert.equal((await n.sw.askAgain("A")).error, "No switch is waiting on the agents.");
  await n.sw.prepare(JG, "mac");
  assert.equal(n.sw.skip("Nobody").error, "That agent isn't in this switch.");
  const src = require("fs").readFileSync(path.join(__dirname, "..", "src", "main", "account.js"), "utf8");
  const said = src.split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n").match(/["`][^"`\n]*\blanes?\b[^"`\n]*["`]/g) || [];
  assert.deepEqual(said, [], "no sentence in the switch still says lane");
});

test("the note and Ask again name the background tasks that lane runs; a lane with none gets the plain note", async () => {
  const w = world();
  w.transcripts.A.bg.set("toolu_1", { toolId: "toolu_1", taskId: "b1", description: "Dev server on 3000", since: w.now - 5000 });
  w.records.A = { ...w.records.A, lastStop: { at: w.now, sessionId: "s-A", bgTasks: 2, bgIds: ["b1", "b2"], bgNames: { b2: "Watch the deploy" } } };
  assert.deepEqual(w.glue.bgNamesOf("A"), ["Dev server on 3000", "Watch the deploy"]);
  assert.deepEqual(w.glue.bgNamesOf("Integrator"), []);
  const r = await w.sw.prepare(JG, "mac");
  assert.equal(r.ok, true, r.error);
  const named = L.switchNote(["Dev server on 3000", "Watch the deploy"]);
  assert.match(named, /running now: "Dev server on 3000", "Watch the deploy"; /);
  assert.deepEqual(w.tmux.panes.A.submitted, ["[Control Room · button click: Account switch]\n" + named]);
  assert.deepEqual(w.tmux.panes.Integrator.submitted, ["[Control Room · button click: Account switch]\n" + L.SWITCH_NOTE]);
  assert.equal(w.store.get("broadcasts")[0].text, L.SWITCH_NOTE, "the stored text stays the shared one");
  assert.deepEqual(w.actions.broadcasts(), [], "still out of the replies pill");
  // One task ended since: Ask again names only what still runs.
  w.transcripts.A.bg.delete("toolu_1");
  w.transcripts.A.bg.ended = new Map([["b1", w.now + 1]]);
  w.now += 1000;
  const again = await w.sw.askAgain("A");
  assert.equal(again.ok, true, again.error);
  assert.equal(w.tmux.panes.A.submitted[1], "[Control Room · button click: Account switch]\n" + L.switchNote(["Watch the deploy"]));
  // Its answer to the named note is read like any other.
  w.transcripts.A.items.push({ kind: "user", text: L.switchNote(["Watch the deploy"]), ts: w.now }, { kind: "assistant", text: "Ready to switch.", ts: w.now + 1 }, { kind: "stophook", blocked: false, ts: w.now + 2 });
  w.records.A = { ...w.records.A, lastStop: { at: w.now + 2, sessionId: "s-A", signoff: "switch", bgTasks: 0 } };
  await w.tick(1000);
  assert.equal(w.sw.view().switch.lanes.find((l) => l.key === "A").state, "ready");
});

test("a door cannot hand the broadcast one agent's own text", async () => {
  const w = world();
  const r = await w.actions.broadcast("free", "hello", ["A"], { textOf: "other words", button: "Broadcast" });
  assert.equal(r.ok, true, r.error);
  assert.match(w.tmux.panes.A.submitted[0], /hello$/);
});

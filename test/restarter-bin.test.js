"use strict";
// The background restarter's tick (src/bin/restarter.js) with a fake Mac.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const B = require("../src/bin/restarter");
const R = require("../src/lib/restarter");
const { createRoster } = require("../src/lib/agents");

const SID = "11111111-1111-1111-1111-111111111111";
const KEEP = { whenQuit: "keep", afterRestart: "resume" };
const T0 = Date.parse("2026-12-09T03:00:00Z");
const EMPTY_BOX = "────────────\n❯ \n────────────\n  ⏵⏵ auto mode on";

function fakeMac(o = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rs-"));
  const calls = [];
  // The box: what was typed and not yet sent (o.stuck: Enter never sends; o.deaf: typed keys never arrive).
  let buf = "";
  // The clock moves only when the code sleeps, so a wait for a box that never comes ends at its deadline.
  let clock = o.now || T0;
  const d = {
    tmux: async (args, opts) => {
      calls.push({ args, path: opts && opts.path });
      if (args[0] === "has-session") { if (!o.up) throw new Error("no session"); return ""; }
      if (args[0] === "list-windows") return (o.windows || []).join("\n");
      if (args[0] === "capture-pane") return o.screen || EMPTY_BOX.replace("❯\u00a0", `❯\u00a0${buf}`);
      if (args[0] === "send-keys") {
        const k = args[args.length - 1];
        if (args.includes("-l")) { if (!o.deaf) buf += k; } else if (k === "C-u" || (k === "Enter" && !o.stuck)) buf = "";
        if (o.onKeys) o.onKeys(args);
        return "";
      }
      if (args[0] === "display-message") return o.cmd || "zsh";
      return "";
    },
    session: "cc", roster: createRoster([{ key: "a", letter: "A", name: "Alpha", env: { LANE: "a" } }]), claude: "/bin/claude",
    profile: { of: async (row) => (row.env ? { env: row.env } : {}) }, restartOne: async (...a) => { calls.push({ restart: a }); },
    now: () => clock, sleep: async (ms) => { clock += ms || 0; }, statePath: path.join(dir, "state.json"), logPath: path.join(dir, "log.txt"),
    read: async () => ({ now: o.now || T0, boot: o.boot || 1, crUp: true, power: KEEP, account: o.account || "x@y.z", sessionUp: !!o.up, live: o.live || [], turns: {} }),
  };
  if (o.prev) fs.writeFileSync(d.statePath, JSON.stringify(o.prev));
  return { d, calls, dir };
}
const live = (o = {}) => ({ key: "a", pane: "%3", pid: 100, sessionId: SID, cwd: os.tmpdir(), name: "A: Alpha", rc: false, idle: true, empty: true, ...o });

test("bootOf, accountOf", () => {
  assert.equal(B.bootOf("{ sec = 1765160000, usec = 1 } Mon Dec  8 08:00:00 2026"), 1765160000);
  assert.equal(B.bootOf(""), null);
  assert.equal(B.accountOf('{"oauthAccount":{"emailAddress":"a@b.c"}}'), "a@b.c");
  assert.equal(B.accountOf("{"), null);
});

test("resetFromTranscript: the last limit notice, unless a prompt came after it", () => {
  const notice = JSON.stringify({ type: "assistant", isApiErrorMessage: true, error: "rate_limit", timestamp: "2026-12-09T02:00:00Z",
    quotaLimits: { status: "rejected", resetsAt: 1765249200, rateLimitType: "five_hour" }, message: { content: [{ type: "text", text: "You've hit your session limit" }] } });
  assert.equal(B.resetFromTranscript([notice]), 1765249200 * 1000);
  assert.equal(B.resetFromTranscript([notice, JSON.stringify({ type: "user", message: { content: "go" } })]), null);
  // A finished background task's notification after the notice is not a prompt; one the agent replied to is.
  const note = JSON.stringify({ type: "user", isSidechain: false, message: { content: "<task-notification>\n<task-id>a1</task-id>" } });
  assert.equal(B.resetFromTranscript([notice, note, note]), 1765249200 * 1000);
  assert.equal(B.resetFromTranscript([notice, note, JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "done" }] } })]), null);
});

test("takeLock: one at a time; a stale lock is taken over", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rs-"));
  const rel = B.takeLock(dir, Date.now());
  assert.ok(rel);
  assert.equal(B.takeLock(dir, Date.now()), null);
  assert.ok(B.takeLock(dir, Date.now() + 6 * 60 * 1000));
  rel();
});

test("the session gone after a reboot: a new session resuming its id with its profile, then one wake line", async () => {
  const prev = { boot: 1, crSeen: true, rows: { a: { sessionId: SID, cwd: os.tmpdir(), name: "A: Alpha", rc: true, account: "x@y.z", pid: 100 } } };
  const m = fakeMac({ prev, boot: 2, up: false });
  const r = await B.tick(m.d);
  const ns = m.calls.find((c) => c.args && c.args[0] === "new-session");
  assert.ok(ns, JSON.stringify(m.calls));
  const line = ns.args[ns.args.length - 1];
  assert.match(line, /^\/usr\/bin\/env LANE=a \/bin\/claude --name 'A: Alpha' --resume 11111111-1111-1111-1111-111111111111 --remote-control 'A: Alpha'$/);
  assert.match(ns.path, /\/bin\b/);
  assert.match(fs.readFileSync(m.d.logPath, "utf8"), /a: started again/);
  // Next tick: it is live, idle and empty → the reboot wake line, typed once.
  const st = JSON.parse(fs.readFileSync(m.d.statePath, "utf8"));
  assert.equal(st.wakeDue.a, "reboot");
  const m2 = fakeMac({ prev: st, boot: 2, up: true, live: [live({ pid: 200 })] });
  await B.tick(m2.d);
  const typed = m2.calls.filter((c) => c.args && c.args[0] === "send-keys" && c.args.includes("-l")).map((c) => c.args[c.args.length - 1]);
  assert.deepEqual(typed, R.WAKE.reboot.split("\n"), "the label line and the words, a C-j between (lib/prompt.js typeKeys)");
  assert.equal(r.mode, "run");
});

test("an open shell window gets the line typed; one still running claude is left alone", async () => {
  const prev = { boot: 1, crSeen: true, wins: 0, stopped: ["a"], rows: { a: { sessionId: SID, cwd: os.tmpdir(), name: "A: Alpha", rc: false, account: "x@y.z", pid: 100 } } };
  const m = fakeMac({ prev, up: true, windows: ["a"], cmd: "zsh" });
  await B.tick(m.d);
  assert.ok(m.calls.some((c) => c.args && c.args[0] === "send-keys" && /--resume/.test(c.args[c.args.length - 1])));
  const m2 = fakeMac({ prev, up: true, windows: ["a"], cmd: "2.1.340" });
  await B.tick(m2.d);
  assert.ok(!m2.calls.some((c) => c.args && c.args[0] === "send-keys"));
  assert.match(fs.readFileSync(m2.d.logPath, "utf8"), /not started/);
});

test("an account switch hands restartOne its profile and --remote-control when it had one", async () => {
  const prev = { boot: 1, crSeen: true, rows: { a: { sessionId: SID, cwd: os.tmpdir(), name: "A: Alpha", rc: true, account: "old@y.z", pid: 100 } } };
  const m = fakeMac({ prev, up: true, account: "new@y.z", live: [live({ rc: true })] });
  await B.tick(m.d);
  const r = m.calls.find((c) => c.restart);
  assert.equal(r.restart[0].name, "A: Alpha");
  assert.deepEqual(r.restart[0].env, { LANE: "a" });
  assert.deepEqual(r.restart[3], ["--remote-control", "A: Alpha"]);
  // Its tmux calls carry the agent's PATH (respawn-pane gives the pane the caller's; launchd's is bare).
  await r.restart[2].tmux(["respawn-pane", "-t", "%3", "x"]);
  const sent = m.calls[m.calls.length - 1];
  assert.equal(sent.args[0], "respawn-pane");
  assert.match(sent.path, /(^|:)\/opt\/homebrew\/bin(:|$)/);
  assert.match(sent.path, /(^|:)\/bin(:|$)/);
});

test("a wake skips a box that filled since the read", async () => {
  const prev = { boot: 2, crSeen: true, wakeDue: { a: "reboot" }, rows: {} };
  const m = fakeMac({ prev, boot: 2, up: true, live: [live()], screen: "────────────\n❯ hello\n────────────\n" });
  await B.tick(m.d);
  assert.ok(!m.calls.some((c) => c.args && c.args[0] === "send-keys"));
  assert.match(fs.readFileSync(m.d.logPath, "utf8"), /not woken/);
});

test("capLog: a log over 256 KB keeps its newer half from a line start; a small one is left alone", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rs-cap-")), f = path.join(dir, "launchd.log");
  fs.writeFileSync(f, "short\n");
  B.capLog(f);
  assert.equal(fs.readFileSync(f, "utf8"), "short\n");
  const line = "x".repeat(99) + "\n";
  fs.writeFileSync(f, line.repeat(3000) + "LAST\n");
  B.capLog(f);
  const after = fs.readFileSync(f, "utf8");
  assert.ok(after.length <= 128 * 1024 && after.length > 100 * 1024);
  assert.ok(after.endsWith("LAST\n") && after.startsWith("x".repeat(99) + "\n"));
  B.capLog(path.join(dir, "none.log")); // no file: nothing thrown
});

test("accountOf: email|organization; email alone when no organization", () => {
  assert.equal(B.accountOf('{"oauthAccount":{"emailAddress":"a@b.c","organizationUuid":"o-1"}}'), "a@b.c|o-1");
  assert.equal(B.accountOf('{"oauthAccount":{"emailAddress":"a@b.c"}}'), "a@b.c");
});

test("boxOf and bgOnlyScreen read the box and the footer as the watchdog did", () => {
  assert.equal(B.boxOf({ found: true, empty: true, text: "", rows: 1 }), "");
  assert.equal(B.boxOf({ found: true, empty: false, text: "half", rows: 1 }), "half");
  assert.equal(B.boxOf({ found: true, empty: false, text: "a\nb", rows: 2 }), null);
  assert.equal(B.boxOf({ found: true, empty: false, text: "x", rows: 1, chips: true }), null);
  assert.equal(B.boxOf({ found: false }), null);
  assert.equal(B.boxOf({ found: false, card: true }), null);
  assert.equal(B.bgOnlyScreen("❯ \n  ⏵⏵ auto mode on · 1 shell · ⧉ 4", ""), true);
  assert.equal(B.bgOnlyScreen("❯ \n  Opus 5.5 · 11% context\n  ⏵⏵ auto mode on · 1 monitor", ""), true);
  assert.equal(B.bgOnlyScreen("✻ Working… (esc to interrupt)\n  ⏵⏵ auto mode on · 1 shell", ""), false);
  assert.equal(B.bgOnlyScreen("❯ \n  ⏵⏵ auto mode on · 2 shells", "his text"), false);
  assert.equal(B.bgOnlyScreen("❯ \n  ⏵⏵ auto mode on (shift+tab to cycle)", ""), false);
  assert.ok(B.LOGIN_DONE.test("Login successful. Press Enter to continue…"));
});

test("a restart with kept text: C-u first, then after Claude Code is back the text typed with no Enter", async () => {
  const prev = { boot: 1, crSeen: true, rows: { a: { sessionId: SID, cwd: os.tmpdir(), name: "A: Alpha", rc: false, account: "old@y.z", pid: 100, boxSum: R.sum("half") } } };
  const m = fakeMac({ prev, up: true, account: "new@y.z", live: [live({ box: "half", empty: false })], cmd: "2.1.340" });
  await B.tick(m.d);
  const i = m.calls.findIndex((c) => c.restart);
  assert.ok(i > 0, JSON.stringify(m.calls));
  const before = m.calls.slice(0, i).filter((c) => c.args && c.args[0] === "send-keys").map((c) => c.args[c.args.length - 1]);
  assert.deepEqual(before, ["C-u"]);
  const after = m.calls.slice(i).filter((c) => c.args && c.args[0] === "send-keys").map((c) => c.args.slice(-2));
  assert.deepEqual(after, [["-l", "half"]], "typed back, never sent");
  assert.match(fs.readFileSync(m.d.logPath, "utf8"), /typed back unsent/);
});

test("a cut-off agent moved to the new account is woken once its box is back", async () => {
  const prev = { boot: 1, crSeen: true, rows: { a: { sessionId: SID, cwd: os.tmpdir(), name: "A: Alpha", rc: false, account: "old@y.z", pid: 100 } } };
  const m = fakeMac({ prev, up: true, account: "new@y.z", live: [live()], cmd: "2.1.340" });
  m.d.read = async () => ({ now: T0, boot: 1, crUp: true, power: KEEP, account: "new@y.z", sessionUp: true, live: [live()],
    turns: { [SID]: { event: "StopFailure", ts: "t", planLimit: true, resetsAt: T0 + 3600000 } } });
  await B.tick(m.d);
  const typed = m.calls.filter((c) => c.args && c.args[0] === "send-keys").map((c) => c.args[c.args.length - 1]);
  assert.deepEqual(typed, [...R.WAKE.limitSwitched.split("\n").flatMap((l, i) => (i ? ["C-j", l] : [l])), "Enter"]);
});

test("the login-done screen: Enter is pressed in its pane", async () => {
  const prev = { boot: 1, crSeen: true, loginSeen: { a: 100 }, rows: { a: { sessionId: SID, cwd: os.tmpdir(), name: "A: Alpha", rc: false, account: "x@y.z", pid: 100 } } };
  const m = fakeMac({ prev, up: true, live: [live({ idle: false, login: true })] });
  await B.tick(m.d);
  assert.deepEqual(m.calls.filter((c) => c.args && c.args[0] === "send-keys").map((c) => c.args), [["send-keys", "-t", "%3", "Enter"]]);
});

test("restartOne gets stopTasks for a background-only agent on a switch", async () => {
  const prev = { boot: 1, crSeen: true, bgSince: { a: T0 - R.BG_GRACE_MS }, rows: { a: { sessionId: SID, cwd: os.tmpdir(), name: "A: Alpha", rc: false, account: "old@y.z", pid: 100 } } };
  const m = fakeMac({ prev, up: true, account: "new@y.z", live: [live({ idle: false, bgOnly: true, box: "" })] });
  await B.tick(m.d);
  assert.equal(m.calls.find((c) => c.restart).restart[0].stopTasks, true);
});

test("signedOutPlan: alert once on the second failing tick, once when it clears; a blip or no answer says nothing", () => {
  const t0 = Date.parse("2026-12-09T04:00:00Z");
  const s1 = R.signedOutPlan(null, false, t0);
  assert.deepEqual(s1, { state: { since: new Date(t0).toISOString(), count: 1, alertedAt: null }, alert: null });
  const s2 = R.signedOutPlan(s1.state, false, t0 + 60000);
  assert.equal(s2.alert, "out");
  assert.equal(s2.state.alertedAt, new Date(t0 + 60000).toISOString());
  assert.equal(s2.state.since, s1.state.since);
  const s3 = R.signedOutPlan(s2.state, false, t0 + 120000);
  assert.equal(s3.alert, null, "one alert per outage");
  assert.equal(s3.state.count, 3);
  assert.deepEqual(R.signedOutPlan(s3.state, null, t0 + 180000), { state: s3.state, alert: null }, "no answer: nothing changes");
  assert.deepEqual(R.signedOutPlan(null, null, t0), { state: null, alert: null });
  assert.deepEqual(R.signedOutPlan(s3.state, true, t0 + 180000), { state: null, alert: "back" });
  assert.deepEqual(R.signedOutPlan(s1.state, true, t0 + 60000), { state: null, alert: null }, "a one-tick blip says nothing");
  assert.deepEqual(R.signedOutPlan(null, true, t0), { state: null, alert: null });
});

function signedOutMac(readings) {
  const m = fakeMac({ up: true });
  const notes = [];
  let i = 0, now = T0;
  m.d.signedOutPath = path.join(m.dir, "signed-out.json");
  m.d.notify = async (title, body) => { notes.push([title, body]); return true; };
  m.d.now = () => now;
  const inner = m.d.read;
  m.d.read = async (d) => ({ ...(await inner(d)), now, signedIn: readings[i++] });
  return { ...m, notes, step: async () => { await B.tick(m.d); now += 60000; } };
}

test("tick: signed out two ticks → one notification and the file in the watchdog's shape; signed in → file gone, one note", async () => {
  const m = signedOutMac([false, false, false, null, true, true]);
  await m.step();
  assert.equal(m.notes.length, 0);
  assert.equal(JSON.parse(fs.readFileSync(m.d.signedOutPath, "utf8")).alertedAt, null);
  await m.step();
  assert.deepEqual(m.notes, [[B.SIGNED_OUT_TITLE, B.SIGNED_OUT_BODY]]);
  const f = JSON.parse(fs.readFileSync(m.d.signedOutPath, "utf8"));
  assert.deepEqual(Object.keys(f).sort(), ["alertedAt", "count", "since"]);
  assert.equal(f.since, new Date(T0).toISOString());
  await m.step(); await m.step(); // still out, then no answer
  assert.equal(m.notes.length, 1);
  assert.ok(fs.existsSync(m.d.signedOutPath));
  await m.step();
  assert.equal(fs.existsSync(m.d.signedOutPath), false);
  assert.deepEqual(m.notes[1], [B.SIGNED_IN_TITLE, "Signed out for 4 min. The agents can work again."]);
  await m.step();
  assert.equal(m.notes.length, 2);
  assert.match(fs.readFileSync(m.d.logPath, "utf8"), /signed out since .*notified[\s\S]*signed in again after 4 min; notified/);
});

test("tick: the file the restarter writes is what Control Room's reader takes as an outage", async () => {
  const m = signedOutMac([false, false]);
  await m.step(); await m.step();
  const io = require("../src/main/account-io");
  const o = io.signedOutFile(m.d.signedOutPath);
  assert.equal(o.since, T0);
  assert.equal(o.alertedAt, new Date(T0 + 60000).toISOString());
});

test("signedOutPath: the watchdog's file where watchdogDir is set; else the restarter's only while it is on", () => {
  const io = require("../src/main/account-io");
  const CONFIG = require("../src/main/config");
  if (CONFIG.watchdogDir()) { assert.equal(io.signedOutPath(true), path.join(CONFIG.watchdogDir(), "signed-out.json")); return; }
  assert.equal(io.signedOutPath(false), "");
  assert.equal(io.signedOutPath(true), path.join(os.homedir(), ".control-room", "restarter", "signed-out.json"));
  assert.equal(io.signedOutFile(""), null);
});

// Stage 3b.

test("authAccountOf: email|orgId from claude auth status; signed out or unreadable → null", () => {
  assert.equal(B.authAccountOf('{"loggedIn":true,"email":"a@b.c","orgId":"o-1"}'), "a@b.c|o-1");
  assert.equal(B.authAccountOf('{"loggedIn":true,"email":"a@b.c"}'), "a@b.c");
  assert.equal(B.authAccountOf('{"loggedIn":false,"email":"a@b.c","orgId":"o"}'), null);
  assert.equal(B.authAccountOf("nope"), null);
});

const keysTyped = (calls) => calls.filter((c) => c.args && c.args[0] === "send-keys").map((c) => (c.args.includes("-l") ? c.args[c.args.length - 1] : `<${c.args[c.args.length - 1]}>`));

test("typeLine: landed when the box empties after Enter; Enter twice then C-u when it won't; nothing typed over text", async () => {
  const ok = fakeMac({ up: true });
  assert.equal(await B.typeLine(ok.d, "%3", "go"), "landed");
  assert.deepEqual(keysTyped(ok.calls), ["go", "<Enter>"]);
  const stuck = fakeMac({ up: true, stuck: true });
  assert.equal(await B.typeLine(stuck.d, "%3", "go"), "missed");
  assert.deepEqual(keysTyped(stuck.calls), ["go", "<Enter>", "<Enter>", "<C-u>"]);
  const deaf = fakeMac({ up: true, deaf: true });
  assert.equal(await B.typeLine(deaf.d, "%3", "go"), "missed");
  assert.deepEqual(keysTyped(deaf.calls), ["go"], "keys never arrived: no Enter into an empty box");
  const his = fakeMac({ up: true, screen: "────────────\n❯ his\n────────────\n" });
  assert.equal(await B.typeLine(his.d, "%3", "go"), "busy");
  assert.deepEqual(keysTyped(his.calls), []);
});

test("tick: a reboot wake that didn't land stays owed; the next tick's lands and clears it", async () => {
  const prev = { boot: 2, crSeen: true, wakeDue: { a: "reboot" }, rows: {} };
  const m = fakeMac({ prev, boot: 2, up: true, live: [live()], stuck: true });
  await B.tick(m.d);
  let st = JSON.parse(fs.readFileSync(m.d.statePath, "utf8"));
  assert.equal(st.wakeDue.a, "reboot");
  assert.match(fs.readFileSync(m.d.logPath, "utf8"), /didn't land; tried again next tick/);
  const m2 = fakeMac({ prev: st, boot: 2, up: true, live: [live()] });
  await B.tick(m2.d);
  st = JSON.parse(fs.readFileSync(m2.d.statePath, "utf8"));
  assert.equal(st.wakeDue.a, undefined);
});

test("tick: a switched cut-off agent whose wake didn't land is owed a limitSwitched wake", async () => {
  const prev = { boot: 1, crSeen: true, rows: { a: { sessionId: SID, cwd: os.tmpdir(), name: "A: Alpha", rc: false, account: "old@y.z", pid: 100 } } };
  const m = fakeMac({ prev, up: true, account: "new@y.z", live: [live()], cmd: "2.1.340", stuck: true });
  m.d.read = async () => ({ now: T0, boot: 1, crUp: true, power: KEEP, account: "new@y.z", sessionUp: true, live: [live()],
    turns: { [SID]: { event: "StopFailure", ts: "t", planLimit: true, resetsAt: T0 + 3600000 } } });
  await B.tick(m.d);
  const st = JSON.parse(fs.readFileSync(m.d.statePath, "utf8"));
  assert.equal(st.wakeDue.a, "limitSwitched");
  assert.ok(st.woke[`${SID}|t`], "the old account's reset never wakes it too");
});

test("tick: restarts run together, the team's lead last", async () => {
  const SID2 = "22222222-2222-2222-2222-222222222222", SID3 = "33333333-3333-3333-3333-333333333333";
  const row = (sid, pid) => ({ sessionId: sid, cwd: os.tmpdir(), name: "", rc: false, account: "old@y.z", pid });
  const prev = { boot: 1, crSeen: true, rows: { a: row(SID, 100), b: row(SID2, 101), lead: row(SID3, 102) } };
  const ag = [live(), live({ key: "b", pane: "%4", pid: 101, sessionId: SID2 }), live({ key: "lead", pane: "%5", pid: 102, sessionId: SID3 })];
  const m = fakeMac({ prev, up: true, account: "new@y.z", live: ag });
  m.d.read = async () => ({ now: T0, boot: 1, crUp: true, power: KEEP, account: "new@y.z", sessionUp: true, live: ag, turns: {}, team: { lead: "lead" } });
  const events = [];
  let release;
  const gate = new Promise((r) => { release = r; });
  m.d.restartOne = async (a) => {
    events.push(`start:${a.key}`);
    if (a.key === "a") await gate; // a is slow: b must start before a ends
    if (a.key === "b") release();
    events.push(`end:${a.key}`);
  };
  await B.tick(m.d);
  assert.deepEqual(events.slice(0, 2).sort(), ["start:a", "start:b"]);
  assert.deepEqual(events.slice(-2), ["start:lead", "end:lead"]);
  assert.match(fs.readFileSync(m.d.logPath, "utf8"), /a: restarted[\s\S]*b: restarted[\s\S]*lead: restarted/);
});

test("#29 bgOnlyScreen: a monitor mid-turn is never background-only", () => {
  assert.equal(B.bgOnlyScreen("✻ Working… (esc to interrupt)\n  ⏵⏵ auto mode on · 2 monitors", ""), false);
});

test("#51 resetFromTranscript: two notices, the last wins", () => {
  const n = (sec) => JSON.stringify({ type: "assistant", isApiErrorMessage: true, error: "rate_limit", timestamp: "2026-12-09T02:00:00Z",
    quotaLimits: { status: "rejected", resetsAt: sec, rateLimitType: "five_hour" }, message: { content: [{ type: "text", text: "You've hit your session limit" }] } });
  assert.equal(B.resetFromTranscript([n(1765249200), n(1765260000)]), 1765260000 * 1000);
});

test("the account-moved menu: ↓ to Continue, Enter only once ❯ is on it; ❯ that never moves → nothing pressed", async () => {
  const scr = fs.readFileSync(path.join(__dirname, "fixtures", "menu-account-moved.txt"), "utf8");
  const { parseDialog } = require("../src/lib/dialog");
  const lines = scr.split("\n"), opts = lines.map((l, i) => (/^ {2}(❯| ) \S/.test(l) && i > lines.findIndex((x) => /Logged in as/.test(x)) ? i : -1)).filter((i) => i >= 0);
  const at = (n) => lines.map((l, i) => (opts.includes(i) ? (i === opts[n] ? "  ❯ " : "    ") + l.slice(4) : l)).join("\n");
  const prev = { boot: 1, crSeen: true, rows: { a: { sessionId: SID, cwd: os.tmpdir(), name: "A: Alpha", rc: false, account: "b@example.com", pid: 100 } } };
  let pos = 0;
  const o = { prev, up: true, account: "a@example.com", screen: at(0), live: [live({ idle: false, empty: false, moved: parseDialog(at(0)) })] };
  o.onKeys = (args) => { const k = args[args.length - 1]; if (k === "Down") { pos++; o.screen = at(pos); } };
  const m = fakeMac(o);
  await B.tick(m.d);
  assert.deepEqual(m.calls.filter((c) => c.args && c.args[0] === "send-keys").map((c) => c.args[c.args.length - 1]), ["Down", "Down", "Down", "Enter"]);
  const o2 = { prev, up: true, account: "a@example.com", screen: at(0), live: [live({ idle: false, empty: false, moved: parseDialog(at(0)) })] };
  const m2 = fakeMac(o2);
  await B.tick(m2.d);
  assert.deepEqual(m2.calls.filter((c) => c.args && c.args[0] === "send-keys").map((c) => c.args[c.args.length - 1]), ["Down", "Down", "Down"], "no Enter when ❯ stayed on Exit");
});

test("the consent question: ↑ to Continue, Enter only once ❯ is on it", async () => {
  const scr = fs.readFileSync(path.join(__dirname, "fixtures", "menu-account-consent.txt"), "utf8");
  const up = scr.replace("    Continue\n  ❯ Go Back", "  ❯ Continue\n    Go Back");
  const prev = { boot: 1, crSeen: true, rows: { a: { sessionId: SID, cwd: os.tmpdir(), name: "A: Alpha", rc: true, account: "a@example.com|org1", pid: 200 } },
    switched: { a: { from: "b@example.com|org1", to: "a@example.com|org1", at: T0 } } };
  const o = { prev, up: true, account: "a@example.com|org1", screen: scr, live: [live({ pid: 200, idle: false, empty: false, consent: R.consentOf(scr) })] };
  o.onKeys = (args) => { if (args[args.length - 1] === "Up") o.screen = up; };
  const m = fakeMac(o);
  await B.tick(m.d);
  assert.deepEqual(m.calls.filter((c) => c.args && c.args[0] === "send-keys").map((c) => c.args[c.args.length - 1]), ["Up", "Enter"]);
  assert.match(fs.readFileSync(m.d.logPath, "utf8"), /answered "Continue this session as a@example.com\?" with Continue/);
  const o2 = { ...o, screen: scr, onKeys: null };
  const m2 = fakeMac(o2);
  await B.tick(m2.d);
  assert.deepEqual(m2.calls.filter((c) => c.args && c.args[0] === "send-keys").map((c) => c.args[c.args.length - 1]), ["Up"], "❯ never moved: no Enter");
});

test("Remote Control off: /remote-control, Enable picked once ❯ is on it, the link read back; linked → nothing typed; another menu → Esc", async () => {
  const prev = { boot: 1, crSeen: true, rows: { a: { sessionId: SID, cwd: os.tmpdir(), name: "A: Alpha", rc: true, account: "x@y.z", pid: 100 } } };
  const MENU = "❯ /remote-control\n  Remote Control\n\n  ❯ 1. Enable Remote Control\n    2. Never mind\n\n  enter to confirm · esc to cancel";
  let rec = {};
  const o = { prev, up: true, live: [live({ rc: false, age: 600000 })] };
  o.onKeys = (args) => { const k = args[args.length - 1]; if (k === "Enter" && !o.screen) o.screen = MENU; else if (k === "Enter") rec = { bridgeSessionId: "s", name: "A: Alpha" }; };
  const m = fakeMac(o);
  m.d.rec = () => rec;
  await B.tick(m.d);
  const keys = m.calls.filter((c) => c.args && c.args[0] === "send-keys").map((c) => c.args[c.args.length - 1]);
  assert.deepEqual(keys, ["/remote-control", "Enter", "Enter"]);
  assert.match(fs.readFileSync(m.d.logPath, "utf8"), /a: Remote Control turned on/);
  // Linked already: nothing typed.
  const m2 = fakeMac({ prev, up: true, live: [live({ rc: false, age: 600000 })] });
  m2.d.rec = () => ({ bridgeSessionId: "s" });
  await B.tick(m2.d);
  assert.ok(!m2.calls.some((c) => c.args && c.args[0] === "send-keys"));
  // A menu without Enable: Esc, nothing picked.
  const o3 = { prev, up: true, live: [live({ rc: false, age: 600000 })] };
  o3.onKeys = (args) => { if (args[args.length - 1] === "Enter") o3.screen = "❯ /remote-control\n    Never mind"; };
  const m3 = fakeMac(o3);
  m3.d.rec = () => ({});
  await B.tick(m3.d);
  assert.deepEqual(m3.calls.filter((c) => c.args && c.args[0] === "send-keys").map((c) => c.args[c.args.length - 1]), ["/remote-control", "Enter", "Escape"]);
});

// A pane whose box wraps at 40 columns and loses ONE row per C-u (Claude Code 2.1.341, measured 2026-12-10).
function wrapMac(o = {}) {
  const m = fakeMac({ up: true, ...o });
  let rows = (o.rows || []).slice();
  const keys = [];
  m.d.tmux = async (args) => {
    if (args[0] === "capture-pane") return `────────────\n❯ ${rows[0] || ""}\n${rows.slice(1).map((r) => `  ${r}\n`).join("")}────────────\n  ⏵⏵ auto mode on`;
    if (args[0] === "send-keys") {
      const k = args[args.length - 1];
      keys.push(args.includes("-l") ? k : `<${k}>`);
      if (args.includes("-l")) { const all = rows.join(" ") + k; rows = all.match(/.{1,40}(?:\s|$)/g).map((r) => r.trim()); }
      else if (k === "C-u") { rows.pop(); if (o.afterCu) rows = o.afterCu(rows); }
      else if (k === "Enter" && !o.stuck) rows = [];
    }
    return "";
  };
  return { ...m, keys, rows: () => rows };
}
const wrap = (line) => line.match(/.{1,40}(?:\s|$)/g).map((r) => r.trim());

test("clearOwn: one C-u per row until the box is empty; never a key into text that is not its own", async () => {
  const own = wrapMac({ rows: wrap(R.WAKE.limit) });
  const n = wrap(R.WAKE.limit).length;
  assert.ok(n >= 3);
  assert.equal(await B.clearOwn(own.d, "%3", R.ownLines(null)), n);
  assert.deepEqual(own.keys, new Array(n).fill("<C-u>"));
  const left = wrapMac({ rows: wrap(R.WAKE.limit).slice(0, 2) });
  assert.equal(await B.clearOwn(left.d, "%3", R.ownLines(null)), 2, "the rows one C-u left behind are still its own");
  const his = wrapMac({ rows: ["a note the user is typing to the agent now"] });
  assert.equal(await B.clearOwn(his.d, "%3", R.ownLines(null)), -1);
  assert.deepEqual(his.keys, []);
  const moved = wrapMac({ rows: wrap(R.WAKE.limit), afterCu: () => ["the user typed this in the meantime"] });
  assert.equal(await B.clearOwn(moved.d, "%3", R.ownLines(null)), -1);
  assert.deepEqual(moved.keys, ["<C-u>"], "the box changed under it: nothing more pressed");
  const empty = wrapMac({ rows: [] });
  assert.equal(await B.clearOwn(empty.d, "%3", R.ownLines(null)), 0);
});

test("typeLine: a wrapped line whose Enter never takes is cleared row by row, none left behind", async () => {
  const m = wrapMac({ stuck: true });
  assert.equal(await B.typeLine(m.d, "%3", R.WAKE.limit), "missed");
  assert.deepEqual(m.rows(), []);
  const [head, words] = R.WAKE.limit.split("\n");
  assert.deepEqual(m.keys.slice(0, 5), [head, "<C-j>", words, "<Enter>", "<Enter>"]);
  assert.equal(m.keys.filter((k) => k === "<C-u>").length, wrap(R.WAKE.limit).length);
});

test("tick: an idle agent whose box holds the restarter's own unsent line is cleared, and woken on the next tick", async () => {
  const prev = { boot: 1, crSeen: true, wakeDue: { a: "reboot" }, rows: {} };
  const m = wrapMac({ rows: wrap(R.WAKE.reboot).slice(0, 1), prev, live: [live({ empty: false, box: wrap(R.WAKE.reboot)[0], own: true, hasText: true })] });
  const out = await B.tick(m.d);
  assert.deepEqual(out.acts.map((x) => x.do), ["clear"]);
  assert.match(out.log.join("\n"), /a: cleared this restarter's own unsent line from its box \(1 C-u\)/);
  assert.deepEqual(m.rows(), []);
  assert.equal(JSON.parse(fs.readFileSync(m.d.statePath, "utf8")).wakeDue.a, "reboot", "the wake is still owed");
  assert.equal(B.actWords(out.acts[0]), "clear a's box (its box held this restarter's own unsent line)");
});

test("wholeTyped: only a box whose every row is on screen and typed", () => {
  assert.equal(B.wholeTyped({ found: true, empty: false, typed: "abc" }), "abc");
  for (const more of [{ card: true }, { chips: true }, { clipped: true }, { scrolled: true }, { hidden: 2 }, { empty: true }, { found: false }]) assert.equal(B.wholeTyped({ found: true, empty: false, typed: "abc", ...more }), "");
});

// One launchd run: every 15 s while a boot is being handled, over before launchd's next start a minute later.
test("ticks: one tick when no boot is owed; every 15 s while one is, the last starting by 45 s", async () => {
  const run = async (states, cost = 0) => {
    let clock = T0; const at = [];
    const d = { now: () => clock, sleep: async (ms) => { assert.ok(ms >= 0); clock += ms; } };
    const n = await B.ticks(d, async () => { at.push(clock - T0); clock += typeof cost === "function" ? cost(at.length) : cost; return { state: states[Math.min(at.length - 1, states.length - 1)] }; });
    return { n, at };
  };
  const boot = Math.floor(T0 / 1000) - 60;
  const owed = { boot, bootDue: true, wakeDue: {} }, wake = { boot, bootDue: false, wakeDue: { a: "reboot" } }, done = { boot, bootDue: false, wakeDue: {} };
  assert.deepEqual(await run([done]), { n: 1, at: [0] });
  assert.deepEqual(await run([owed]), { n: 4, at: [0, 15000, 30000, 45000] });
  assert.deepEqual(await run([owed, wake, done]), { n: 3, at: [0, 15000, 30000] }, "stops as soon as the boot is handled");
  assert.deepEqual(await run([owed], 4000), { n: 4, at: [0, 15000, 30000, 45000] }, "a tick's own time does not push the marks");
  assert.deepEqual(await run([owed], (i) => (i === 1 ? 20000 : 1000)), { n: 3, at: [0, 30000, 45000] }, "a tick that overran a mark waits for the next");
  assert.deepEqual(await run([owed], 40000), { n: 2, at: [0, 45000] });
  assert.deepEqual(await run([owed], 50000), { n: 1, at: [0] }, "nothing starts after 45 s");
  assert.deepEqual(await run([{ ...owed, boot: boot - 600 }]), { n: 1, at: [0] }, "past the 10 minute cap");
  assert.equal(B.RUN_LAST_MS + R.FAST_TICK_MS, 60000);
  // Only the run's first tick does the sign-in check (it counts minutes).
  let clock = T0; const extra = [];
  await B.ticks({ now: () => clock, sleep: async (ms) => { clock += ms; } }, async (d) => { extra.push(!!d.extra); return { state: owed }; });
  assert.deepEqual(extra, [false, true, true, true]);
});

"use strict";
// The Claude account switch (SPEC "Account switch"): src/lib/account.js, src/main/account.js and src/main/keychain.js,
// with a fake keychain, fake files and fake commands only. No real keychain item, file or claude is touched.

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");
const { EventEmitter } = require("events");
const L = require("../src/lib/account");
const { createAccountSwitch, PHONE_PREFIX } = require("../src/main/account");
const { createKeychain } = require("../src/main/keychain");

const HOME = "/Users/t";
const PARK = "/Users/t/.control-room/claude-me";
const LIVE_FILE = path.join(HOME, ".claude.json"), PARK_FILE = path.join(PARK, ".claude.json");
const ME = "work@example.com", JG = "me@example.com";
const ACCT = "tuser";
// Fake sign-ins. Every value carries a marker no payload, log or file may ever hold.
const MARK = "S3CRET";
const blob = (who, expiresAt) => JSON.stringify({ claudeAiOauth: { accessToken: `${MARK}-access-${who}`, refreshToken: `${MARK}-refresh-${who}`,
  expiresAt, scopes: ["user:inference"], subscriptionType: "team" } });

const oauth = (email) => ({ accountUuid: "u-" + email, emailAddress: email, organizationName: "Acme", displayName: email.split("@")[0] });
const LIVE_TEXT = JSON.stringify({ numStartups: 330, installMethod: "global", oauthAccount: oauth(ME), projects: { "/x": { a: 1 } }, userID: "abc" }, null, 2);
const PARK_TEXT = JSON.stringify({ firstStartTime: "2026-11-05", oauthAccount: oauth(JG), userID: "def" }, null, 2) + "\n";

function world({ now = Date.parse("2026-11-05T17:00:00Z"), incomingExpires, lanes, answers = {}, auth = null } = {}) {
  const w = { now, logs: [], views: [], returns: [], writes: [], items: {}, sessions: [], alivePids: new Set(), sent: [], bg: {}, flush: null,
    idle: {}, schedLines: {}, schedReads: [], loginCalls: [] };
  const exp = incomingExpires ?? now + 8 * 3600 * 1000;
  w.kc = new Map([[`${L.LIVE_SERVICE}|${ACCT}`, blob("me", now + 8 * 3600 * 1000)], [`${L.serviceFor(PARK)}|${ACCT}`, blob("jg", exp)]]);
  w.files = new Map([[LIVE_FILE, LIVE_TEXT], [PARK_FILE, PARK_TEXT]]);
  w.failWrite = null;
  const keychain = {
    async read(s, a) { return w.kc.has(`${s}|${a}`) ? w.kc.get(`${s}|${a}`) : null; },
    async write(s, a, v) { if (w.failWrite && w.failWrite(s)) throw new Error("Keychain write failed (status 1)."); w.kc.set(`${s}|${a}`, v); },
    async accountOf(s) { return [...w.kc.keys()].some((k) => k.startsWith(s + "|")) ? ACCT : null; },
  };
  const files = {
    read: (p) => { if (!w.files.has(p)) throw new Error("ENOENT"); return w.files.get(p); },
    writeAtomic: (p, t) => { if (w.failFile && w.failFile(p)) throw new Error("EACCES: file write failed"); w.writes.push({ p, t }); w.files.set(p, t); },
  };
  w.lanes = lanes || [
    { key: "A", name: "A Data Ingest", short: "A", wdName: "A: Data Ingest", running: true, pid: 100, sessionId: "s-a", startedAt: now - 3600000, transcriptPath: "/t/s-a.jsonl" },
    { key: "Integrator", name: "Integrator", short: "Integrator", wdName: "Integrator", running: true, pid: 200, sessionId: "s-i", startedAt: now - 3600000, transcriptPath: "/t/s-i.jsonl" },
    { key: "B", name: "B Platform & Invoicing", short: "B", wdName: "B: Platform & Invoicing", running: false, pid: null, sessionId: null },
  ];
  for (const l of w.lanes) if (l.running) { w.alivePids.add(l.pid); w.sessions.push({ pid: l.pid, sessionId: l.sessionId, startedAt: now - 3600000, bridgeSessionId: true, status: "idle" }); }
  const store = { data: {}, get: (k) => store.data[k], set: (k, v) => { store.data[k] = v; } };
  w.store = store;
  w.sw = createAccountSwitch({
    home: HOME, parkedDirs: [PARK], keychain, files,
    // "Add an account": a fresh folder per call (account-io.js newParkedDir) and the config's parkedDirs (rememberParked).
    newParkedDir: (email) => { w.made = (w.made || []).concat(email); return `${HOME}/.control-room/claude-new`; },
    rememberParked: (dir) => { if (w.keepFails) throw new Error("disk full"); w.kept = (w.kept || []).concat(dir); },
    authStatus: async (dir) => w.authWrong ? "someone@example.org" : L.emailOf(w.files.get(dir ? path.join(dir, ".claude.json") : LIVE_FILE)),
    // The real request (account-io.js loginWorks): works unless a test sets w.login(dir) → { ok, why }.
    loginWorks: async (dir) => { w.loginCalls.push(dir); return w.login ? w.login(dir) : { ok: true }; },
    // Sign in from the card (account-io.js startLogin): a fake run the test drives (w.run.page / w.run.exit).
    startLogin: (dir, email) => {
      let page, exit; const run = { dir, email, sent: [], killed: false };
      run.url = new Promise((r) => { page = r; }); run.done = new Promise((r) => { exit = r; });
      run.page = page; run.exit = exit; run.send = (c) => run.sent.push(c); run.kill = () => { run.killed = true; exit({ ok: false, why: "killed" }); };
      w.run = run; return run;
    },
    lanes: () => w.lanes,
    // One pane at a time, as actions.js types it: onEach after each lane's send.
    broadcast: async (keys, text, onEach) => {
      w.sent.push({ keys, text });
      for (const k of keys) { if (onEach) onEach(k, "sent"); if (w.afterEach) w.afterEach(k); }
      return Object.fromEntries(keys.map((k) => [k, "sent"]));
    },
    kickWatchdog: () => { w.kicks = (w.kicks || 0) + 1; },
    itemsOf: (key) => w.items[key] || [], quietMsOf: () => 0,
    sessions: () => w.sessions, alive: (pid) => w.alivePids.has(pid),
    watchdog: () => ({ at: w.now - 30000 }), watchdogLine: () => "",
    usage: () => w.usage || null, phoneAuth: () => auth, store,
    bgOf: (key) => w.bg[key] || 0, flushView: () => w.flush,
    // Every lane idle with an empty prompt unless a test says otherwise (lib/armwait.js).
    idleOf: async (key) => ({ status: "idle", box: { found: true, empty: true }, needs: false, sig: "s0", ...(w.idle[key] || {}) }),
    scheduleLines: async (file, since) => { w.schedReads.push({ file, since }); if (w.schedLines[file] === "fail") throw new Error("unreadable"); return w.schedLines[file] || []; },
    statusReadings: () => { w.statusReads = (w.statusReads || 0) + 1; return w.statusFiles || []; },
    limit: () => w.limit || null, laneNow: (key) => (w.laneState || {})[key] || null, // the at-limit switch
    onChange: () => { w.views.push(JSON.stringify(w.sw.view())); },
    now: () => w.now, log: (m) => w.logs.push(String(m)),
  });
  w.sw.start(); w.sw.stop(); // read the accounts; the test drives tick() itself
  w.answer = (key, reply, at = w.now) => {
    w.items[key] = [{ kind: "user", text: L.SWITCH_NOTE, ts: at }, { kind: "assistant", text: reply, ts: at + 1000 }, { kind: "stophook", blocked: false, ts: at + 2000 }];
  };
  w.call = async (p) => { const r = await p; w.returns.push(JSON.stringify(r)); return r; };
  w.tick = async (ms = 0) => { w.now += ms; await w.sw.tick(); };
  // The watchdog's part: each lane comes back as a new process on the same session, Remote Control on.
  w.restart = (key, rc = true) => {
    const l = w.lanes.find((x) => x.key === key), rec = w.sessions.find((r) => r.sessionId === l.sessionId);
    w.alivePids.delete(rec.pid);
    w.sessions.push({ pid: rec.pid + 1, sessionId: l.sessionId, startedAt: w.now, bridgeSessionId: rc, status: "idle" });
    w.alivePids.add(rec.pid + 1);
  };
  return w;
}
const kcGet = (w, service) => w.kc.get(`${service}|${ACCT}`);

async function preparedAndReady(w, door = "mac") {
  const r = await w.call(w.sw.prepare(JG, door));
  assert.equal(r.ok, true, r.error);
  w.answer("A", "Ready to switch."); w.answer("Integrator", "Ready to switch.");
  return r;
}

test("service names: the bare live item; a config dir adds SHA-256's first 8 hex (SHA-256 of the folder as given)", () => {
  assert.equal(L.serviceFor(null), "Claude Code-credentials");
  assert.equal(L.serviceFor("/Users/jane/.control-room/claude-me"), "Claude Code-credentials-48a30f53");
  assert.equal(L.copyService(JG), "Control Room · Claude me@example.com");
  assert.equal(L.shortEmail(ME), "work@");
});

test("swapOauth exchanges only the oauthAccount blocks; every other key, the key order, indent and trailing newline stay", () => {
  const out = L.swapOauth(LIVE_TEXT, PARK_TEXT);
  const a = JSON.parse(out.live), b = JSON.parse(out.parked);
  assert.equal(a.oauthAccount.emailAddress, JG); assert.equal(b.oauthAccount.emailAddress, ME);
  assert.deepEqual(Object.keys(a), Object.keys(JSON.parse(LIVE_TEXT)));
  assert.deepEqual({ ...a, oauthAccount: null }, { ...JSON.parse(LIVE_TEXT), oauthAccount: null });
  assert.deepEqual({ ...b, oauthAccount: null }, { ...JSON.parse(PARK_TEXT), oauthAccount: null });
  assert.ok(!out.live.endsWith("\n")); assert.ok(out.parked.endsWith("\n"));
  assert.match(out.live, /^\{\n  "numStartups"/);
  assert.throws(() => L.swapOauth(JSON.stringify({ x: 1 }), PARK_TEXT), /no oauthAccount/);
});

test("Prepare flips each lane as its own send finishes and reads its answer at once (no 'Sending…' while the rest are typed)", async () => {
  const w = world();
  const seen = {};
  // A answers the moment its note lands; the Integrator's send is still to come.
  w.afterEach = (k) => {
    if (k === "A") w.answer("A", "Ready to switch.", w.now);
    seen[k] = Object.fromEntries(w.sw.view().switch.lanes.map((l) => [l.key, l.state]));
  };
  w.items.A = []; // nothing before the note
  const r = await w.call(w.sw.prepare(JG, "mac"));
  assert.equal(r.ok, true, r.error);
  assert.equal(seen.A.A, "waiting", "A's own send done: no longer Sending");
  assert.equal(seen.A.Integrator, "sending", "the Integrator's note is not typed yet");
  assert.equal(seen.Integrator.A, "ready", "A's answer read as soon as it was there");
  assert.equal(seen.Integrator.Integrator, "waiting");
});

test("the view: who is live, who is parked, never a sign-in", () => {
  const w = world();
  const v = w.sw.view();
  assert.equal(v.live, ME); assert.equal(v.liveShort, "work@");
  assert.deepEqual(v.others, [{ email: JG, short: "me@" }]);
  assert.equal(v.switch, null);
  assert.ok(!JSON.stringify(v).includes(MARK));
});

test("Prepare → every running lane gets the note; all 'Ready to switch.' → the swap exchanges both items and both oauthAccount blocks", async () => {
  const w = world();
  const meBlob = kcGet(w, L.LIVE_SERVICE), jgBlob = kcGet(w, L.serviceFor(PARK));
  await preparedAndReady(w);
  assert.deepEqual(w.sent, [{ keys: ["A", "Integrator"], text: L.SWITCH_NOTE }]);
  let v = w.sw.view().switch;
  assert.equal(v.phase, "preparing");
  assert.deepEqual(v.lanes.map((l) => [l.key, l.state]), [["A", "waiting"], ["Integrator", "waiting"], ["B", "offline"]]);
  await w.tick(2000);
  v = w.sw.view().switch;
  assert.equal(v.phase, "watching", v.error);
  assert.equal(w.kicks, 1, "the watchdog's first pass is started at the swap");
  assert.equal(kcGet(w, L.LIVE_SERVICE), jgBlob);
  assert.equal(kcGet(w, L.serviceFor(PARK)), meBlob);
  assert.equal(kcGet(w, L.copyService(JG)), jgBlob, "rollback copy of the incoming account");
  assert.equal(kcGet(w, L.copyService(ME)), meBlob, "and of the outgoing one");
  const live = JSON.parse(w.files.get(LIVE_FILE)), park = JSON.parse(w.files.get(PARK_FILE));
  assert.deepEqual(live.oauthAccount, oauth(JG)); assert.deepEqual(park.oauthAccount, oauth(ME));
  assert.equal(live.numStartups, 330); assert.deepEqual(live.projects, { "/x": { a: 1 } }); assert.equal(live.userID, "abc");
  assert.equal(park.userID, "def"); assert.equal(park.firstStartTime, "2026-11-05");
  assert.equal(w.sw.view().live, JG);
  // The watchdog brings both back on new processes with Remote Control: done.
  w.restart("A"); await w.tick(5000);
  v = w.sw.view().switch;
  assert.equal(v.phase, "watching");
  assert.deepEqual(v.lanes.find((l) => l.key === "A"), { ...v.lanes.find((l) => l.key === "A"), restarted: true, rc: true, account: true });
  w.restart("Integrator"); await w.tick(5000);
  v = w.sw.view().switch;
  assert.equal(v.phase, "done");
  assert.equal(v.result.ok, true);
  assert.match(v.result.text, /^Switched to me@\. 2 of 2 agents back with Remote Control on\./);
  // The finished summary goes away on his Done.
  await w.call(w.sw.dismiss("result"));
  assert.equal(w.sw.view().switch, null);
});

test("a lane restarted without Remote Control is not done; past 5 minutes the flow says which and why", async () => {
  const w = world();
  await preparedAndReady(w); await w.tick(2000);
  w.restart("A", false);
  await w.tick(5000);
  let a = w.sw.view().switch.lanes.find((l) => l.key === "A");
  assert.deepEqual([a.restarted, a.rc, a.account, a.why], [true, false, true, ""]);
  w.sessions.find((r) => r.sessionId === "s-i" && r.pid === 200).status = "busy";
  await w.tick(5 * 60 * 1000);
  const i = w.sw.view().switch.lanes.find((l) => l.key === "Integrator");
  assert.equal(i.restarted, false);
  assert.match(i.why, /Still busy/);
  assert.equal(w.sw.view().switch.phase, "watching");
});

test("clobber guard: an old session writing its account back is undone from the rollback copy and its fresh sign-in parked", async () => {
  const w = world();
  const jgBlob = kcGet(w, L.serviceFor(PARK));
  await preparedAndReady(w); await w.tick(2000);
  const meFresh = blob("me-refreshed", w.now + 8 * 3600 * 1000);
  w.kc.set(`${L.LIVE_SERVICE}|${ACCT}`, meFresh);                     // an old process refreshed and wrote it back
  w.files.set(LIVE_FILE, L.withOauth(w.files.get(LIVE_FILE), oauth(ME))); // and rewrote its config
  await w.tick(10000);
  assert.equal(kcGet(w, L.LIVE_SERVICE), jgBlob, "live item back to the incoming account");
  assert.equal(kcGet(w, L.serviceFor(PARK)), meFresh, "the old account's fresh sign-in is the parked one now");
  assert.equal(L.emailOf(w.files.get(LIVE_FILE)), JG);
  assert.equal(w.sw.view().switch.restores, 2);
  w.restart("A"); w.restart("Integrator"); await w.tick(10000);
  const v = w.sw.view().switch;
  assert.equal(v.phase, "done");
  assert.match(v.result.text, /written back 2 times and put right/);
});

test("guard: a change close to the incoming token's expiry is taken as its own refresh (kept, with a warning)", async () => {
  const w = world({ incomingExpires: Date.parse("2026-11-05T17:03:00Z") });
  await preparedAndReady(w); await w.tick(2000);
  const jgFresh = blob("jg-refreshed", w.now + 8 * 3600 * 1000);
  w.kc.set(`${L.LIVE_SERVICE}|${ACCT}`, jgFresh);
  await w.tick(10000);
  assert.equal(kcGet(w, L.LIVE_SERVICE), jgFresh);
  const v = w.sw.view().switch;
  assert.equal(v.restores, 0);
  assert.match(v.warnings.join(" "), /refreshed during the switch/);
  assert.equal(L.guardCall({ expectedFp: "a", liveFp: "a", expiresAt: 0, now: 0 }), "ok");
  assert.equal(L.guardCall({ expectedFp: "a", liveFp: "b", expiresAt: 10 * 60000, now: 0 }), "clobber");
  assert.equal(L.guardCall({ expectedFp: "a", liveFp: "b", expiresAt: 4 * 60000, now: 0 }), "refreshed");
});

test("more than 5 restores ends the switch as failed and says why", async () => {
  const w = world();
  await preparedAndReady(w); await w.tick(2000);
  for (let n = 0; n < 7 && w.sw.view().switch.phase === "watching"; n++) {
    w.files.set(LIVE_FILE, L.withOauth(w.files.get(LIVE_FILE), oauth(ME)));
    await w.tick(5000);
  }
  const v = w.sw.view().switch;
  assert.equal(v.phase, "failed");
  assert.match(v.result.text, /keeps writing work@'s sign-in back/);
});

test("refusals: a second switch while one runs, a wrong token, cancel after the swap; cancel before it", async () => {
  const w = world();
  const r = await preparedAndReady(w);
  assert.deepEqual(await w.sw.prepare(JG, "mac"), { ok: false, error: "A switch is already in progress." });
  assert.equal((await w.sw.switchNow("nope", null, false)).ok, false);
  await w.tick(2000);
  assert.equal(w.sw.view().switch.phase, "watching");
  assert.deepEqual(await w.sw.prepare(ME, "mac"), { ok: false, error: "A switch is already in progress." });
  assert.equal((await w.sw.cancel()).ok, false);
  assert.equal((await w.sw.switchNow(r.token, null, false)).ok, false);
  // A fresh world: Cancel before the swap writes nothing and lets a new one start.
  const w2 = world();
  await w2.call(w2.sw.prepare(JG, "mac"));
  const c = await w2.call(w2.sw.cancel());
  assert.equal(c.ok, true);
  assert.equal(w2.sw.view().switch, null);
  assert.equal(L.emailOf(w2.files.get(LIVE_FILE)), ME);
  assert.equal(w2.writes.length, 0);
  assert.equal((await w2.sw.prepare("nobody@example.com", "mac")).ok, false);
});

test("a failed write puts both sign-ins and both files back", async () => {
  const w = world();
  const meBlob = kcGet(w, L.LIVE_SERVICE), jgBlob = kcGet(w, L.serviceFor(PARK));
  await preparedAndReady(w);
  // Fail the live write once (after the parked one landed), then let the undo through.
  let once = true;
  w.failWrite = (s) => { if (s === L.LIVE_SERVICE && once) { once = false; return true; } return false; };
  await w.tick(2000);
  const v = w.sw.view().switch;
  assert.equal(v.phase, "failed");
  assert.match(v.error, /Both sign-ins were put back/);
  assert.equal(kcGet(w, L.LIVE_SERVICE), meBlob);
  assert.equal(kcGet(w, L.serviceFor(PARK)), jgBlob);
  assert.equal(L.emailOf(w.files.get(LIVE_FILE)), ME);
  assert.equal(L.emailOf(w.files.get(PARK_FILE)), JG);
  assert.equal(w.files.get(LIVE_FILE), LIVE_TEXT);
});

test("a switch prepared on the phone never swaps by itself; its Switch now needs a Face ID assertion bound to the token", async () => {
  const seen = [];
  let verdict = false;
  const auth = { runOptions: async (t) => { seen.push(["opts", t]); return { challenge: "c" }; }, runVerify: async (t, a) => { seen.push(["verify", t, a.id]); return verdict; } };
  const w = world({ auth });
  const r = await preparedAndReady(w, "phone");
  await w.tick(2000);
  assert.equal(w.sw.view().switch.phase, "preparing", "every lane ready, still waiting for his Face ID'd tap");
  assert.deepEqual(await w.sw.phoneCheck(r.token), { ok: true, webauthn: { challenge: "c" } });
  assert.equal((await w.sw.phoneCheck("other")).ok, false);
  assert.equal((await w.sw.switchNow(r.token, null, true)).ok, false, "no assertion");
  assert.equal((await w.sw.switchNow(r.token, { id: "cred" }, true)).ok, false, "Face ID said no");
  assert.equal(L.emailOf(w.files.get(LIVE_FILE)), ME);
  verdict = true;
  assert.equal((await w.sw.switchNow(r.token, { id: "cred" }, true)).ok, true);
  assert.equal(L.emailOf(w.files.get(LIVE_FILE)), JG);
  assert.deepEqual(seen, [["opts", PHONE_PREFIX + r.token], ["verify", PHONE_PREFIX + r.token, "cred"], ["verify", PHONE_PREFIX + r.token, "cred"]]);
});

test("ready detection: Ready, Not ready with its reason, anything else, still working, a new message first", () => {
  const at = 1000, note = { kind: "user", text: L.SWITCH_NOTE, ts: at };
  const end = { kind: "stophook", blocked: false };
  assert.deepEqual(L.laneAnswer([note, { kind: "assistant", text: "Ready to switch." }, end], { after: at }), { state: "ready" });
  assert.deepEqual(L.laneAnswer([note, { kind: "assistant", text: "Ready to switch" }, end], { after: at }), { state: "ready" });
  assert.deepEqual(L.laneAnswer([note, { kind: "assistant", text: "not ready: mid-migration, 2 min" }, end], { after: at }), { state: "notready", reason: "mid-migration, 2 min" });
  assert.equal(L.laneAnswer([note, { kind: "assistant", text: "Saved notes. Ready to compact." }, end], { after: at }).state, "replied");
  assert.equal(L.laneAnswer([note, { kind: "assistant", text: "Ready to switch." }], { after: at }).state, "waiting");
  assert.equal(L.laneAnswer([note, { kind: "assistant", text: "Ready to switch." }, { kind: "stophook", blocked: true }], { after: at }).state, "waiting");
  assert.equal(L.laneAnswer([note, { kind: "user", text: "wait" }], { after: at }).state, "interrupted");
  assert.equal(L.laneAnswer([], { after: at }).state, "waiting");
  assert.equal(L.laneAnswer([{ ...note, ts: at - 60000 }, { kind: "assistant", text: "Ready to switch." }, end], { after: at }).state, "waiting", "an older copy of the note is not this one");
});

test("a lane answering Not ready keeps the switch waiting; Switch now still goes", async () => {
  const w = world();
  const r = await w.call(w.sw.prepare(JG, "mac"));
  w.answer("A", "Ready to switch."); w.answer("Integrator", "Not ready: flush step 6 is running");
  await w.tick(2000);
  const v = w.sw.view().switch;
  assert.equal(v.phase, "preparing");
  assert.deepEqual(v.lanes.find((l) => l.key === "Integrator"), { ...v.lanes.find((l) => l.key === "Integrator"), state: "notready", reason: "flush step 6 is running" });
  assert.equal((await w.call(w.sw.switchNow(r.token, null, false))).ok, true);
  assert.equal(w.sw.view().switch.phase, "watching");
});

test("suggestion: week ≥ 98%, or session ≥ 95% only when it resets more than 30 minutes out; never dismissed, busy or just switched", () => {
  const now = Date.parse("2026-11-05T17:00:00Z"), sec = (ms) => Math.round(ms / 1000);
  const U = (week, sess, resetMin) => ({ seven_day: week === null ? null : { pct: week, resetsAt: sec(now + 3 * 86400000) },
    five_hour: sess === null ? null : { pct: sess, resetsAt: sec(now + resetMin * 60000) } });
  const s = (u, o = {}) => L.suggestion(u, { now, target: JG, ...o });
  assert.equal(s(U(98, 10, 120)).text, "Week is at 98% · Switch to me@?");
  assert.equal(s(U(99.6, 10, 120)).kind, "week");
  assert.equal(s(U(97.9, 10, 120)), null);
  assert.equal(s(U(50, 95, 31)).text, "Session is at 95% · Switch to me@?");
  assert.equal(s(U(50, 95, 29)), null, "the session resets within 30 minutes: wait it out");
  assert.equal(s(U(50, 94.9, 120)), null);
  assert.equal(s(U(null, 96, 200)).kind, "session");
  assert.equal(s({ five_hour: { pct: 0, resetsAt: null, justReset: true }, seven_day: null }), null);
  const k = s(U(98, 10, 120)).key;
  assert.equal(s(U(98, 10, 120), { dismissed: k }), null);
  assert.equal(s(U(98, 10, 120), { busy: true }), null);
  assert.equal(s(U(98, 10, 120), { quietUntil: now + 1 }), null);
  assert.equal(s(U(98, 10, 120), { target: null }), null);
  assert.equal(s(null), null);
  // The view carries it; × stores that window's key, so the next window can suggest again.
  const w = world();
  w.usage = U(98.4, 10, 120);
  assert.equal(w.sw.view().suggest.text, "Week is at 98% · Switch to me@?");
  w.sw.dismiss("suggest");
  assert.equal(w.sw.view().suggest, null);
  assert.equal(w.store.data.accountSuggestDismissed, k);
});

test("🚨 no sign-in reaches a view, a return value, a log line, a file or a lane", async () => {
  const w = world();
  await preparedAndReady(w); await w.tick(2000);
  w.kc.set(`${L.LIVE_SERVICE}|${ACCT}`, blob("me-refreshed", w.now + 8 * 3600 * 1000)); // a clobber, restored
  await w.tick(10000);
  w.restart("A"); w.restart("Integrator"); await w.tick(10000);
  assert.equal(w.sw.view().switch.phase, "done");
  // A failing world too: errors carry statuses, never values.
  const w2 = world();
  await preparedAndReady(w2);
  w2.failWrite = (s) => s === L.LIVE_SERVICE;
  await w2.tick(2000);
  for (const x of [w, w2]) {
    const all = [...x.views, ...x.returns, ...x.logs, JSON.stringify(x.sw.view()), ...x.writes.map((f) => f.t), ...x.sent.map((s) => s.text),
      JSON.stringify(x.store.data)];
    assert.ok(all.length > 5);
    for (const s of all) assert.ok(!String(s).includes(MARK), `leak: ${String(s).slice(0, 120)}`);
  }
});

// ---------- keychain.js ----------

function fakeSecurity(store) {
  const runs = [], spawns = [];
  const execFile = (bin, args, opts, cb) => {
    runs.push(args);
    const s = args[args.indexOf("-s") + 1];
    if (!store.has(s)) { const e = new Error("security: SecKeychainSearchCopyNext: The specified item could not be found. " + MARK); e.code = 44; cb(e); return; }
    if (args.includes("-w")) cb(null, store.get(s) + "\n");
    else cb(null, `keychain: "/x"\nattributes:\n    "acct"<blob>="${ACCT}"\n    "svce"<blob>="${s}"\n`);
  };
  const spawn = (bin, args) => {
    const child = new EventEmitter();
    let input = "";
    child.stdin = { on() {}, end(t) {
      input = t;
      const m = /^add-generic-password -U -a "([^"]*)" -s "([^"]*)" -X ([0-9a-f]+)\n$/.exec(t);
      if (m) store.set(m[2], Buffer.from(m[3], "hex").toString("utf8"));
      setImmediate(() => child.emit("exit", 0));
    } };
    child.kill = () => {};
    spawns.push({ bin, args, get input() { return input; } });
    return child;
  };
  return { runs, spawns, execFile, spawn };
}

test("keychain.js: reads -w, writes hex on `security -i` stdin (never argv), verifies by reading back; errors carry a status only", async () => {
  const store = new Map([["Claude Code-credentials", blob("me", 1)]]);
  const f = fakeSecurity(store);
  const kc = createKeychain({ execFile: f.execFile, spawn: f.spawn });
  assert.equal(await kc.read("Claude Code-credentials", ACCT), blob("me", 1));
  assert.equal(await kc.read("nope", ACCT), null);
  assert.equal(await kc.accountOf("Claude Code-credentials"), ACCT);
  const secret = blob("jg", 2);
  await kc.write("Control Room · Claude me@example.com", ACCT, secret);
  assert.equal(store.get("Control Room · Claude me@example.com"), secret);
  assert.deepEqual(f.spawns[0].args, ["-i"]);
  assert.equal(f.spawns[0].bin, "/usr/bin/security");
  for (const args of [...f.runs, ...f.spawns.map((s) => s.args)]) {
    assert.ok(!args.join(" ").includes(MARK) && !args.join(" ").includes(Buffer.from(secret).toString("hex")), "no secret on a command line");
  }
  assert.ok(!f.spawns[0].input.includes(MARK), "stdin carries hex, not the text");
  // A write that does not take is an error; so is a name with a quote.
  const bad = createKeychain({ execFile: f.execFile, spawn: (b, a) => { const c = f.spawn(b, a); const end = c.stdin.end; c.stdin.end = () => end("noop\n"); return c; } });
  await assert.rejects(bad.write("Other item", ACCT, secret), (e) => /did not take/.test(e.message) && !e.message.includes(MARK));
  await assert.rejects(kc.write('a"b', ACCT, secret), /character/);
  const failing = createKeychain({ execFile: (b, a, o, cb) => { const e = new Error("boom " + MARK); e.code = 51; cb(e); }, spawn: f.spawn });
  await assert.rejects(failing.read("x", ACCT), (e) => e.message === "Keychain read failed (status 51)." );
});

test("keychain.js: a sign-in past security -i's line limit goes on argv (as Claude Code's does), read back; failures carry a status only", async () => {
  const store = new Map();
  const f = fakeSecurity(store);
  const argvWrites = [];
  const execFile = (bin, args, opts, cb) => {
    if (args[0] === "add-generic-password") {
      argvWrites.push({ bin, args });
      store.set(args[args.indexOf("-s") + 1], Buffer.from(args[args.indexOf("-X") + 1], "hex").toString("utf8"));
      cb(null, ""); return;
    }
    f.execFile(bin, args, opts, cb);
  };
  const kc = createKeychain({ execFile, spawn: f.spawn });
  const big = JSON.stringify({ claudeAiOauth: { accessToken: MARK + "x".repeat(3000) } }); // ~6,000 hex: the laptop's case (12-09)
  await kc.write("Claude Code-credentials", ACCT, big);
  assert.equal(store.get("Claude Code-credentials"), big);
  assert.equal(f.spawns.length, 0, "no security -i for a line it would drop");
  assert.equal(argvWrites[0].bin, "/usr/bin/security");
  assert.deepEqual(argvWrites[0].args.slice(0, 6), ["add-generic-password", "-U", "-a", ACCT, "-s", "Claude Code-credentials"]);
  assert.ok(!argvWrites[0].args.join(" ").includes(MARK), "hex on argv, never the text");
  // A small one still goes on stdin.
  await kc.write("small", ACCT, blob("me", 1));
  assert.equal(f.spawns.length, 1);
  // A failed argv write is an error with a status, never the tool's output; an absurd size is refused unwritten.
  const failing = createKeychain({ execFile: (b, a, o, cb) => { const e = new Error("boom " + a.join(" ")); e.code = 45; cb(e); }, spawn: f.spawn });
  await assert.rejects(failing.write("x", ACCT, big), (e) => e.message === "Keychain write failed (status 45).");
  await assert.rejects(kc.write("x", ACCT, "y".repeat(150000)), /too large/);
  assert.equal(store.has("x"), false);
});

// ---------- the rethought flow (ruled 2026-11-05 after the first real switch) ----------

test("the note asks for background tasks to stop, in one sentence, and keeps the reply words", () => {
  assert.match(L.SWITCH_NOTE, /stop any background tasks/);
  assert.match(L.SWITCH_NOTE, /start again after the switch, only if they are still needed/);
  assert.match(L.SWITCH_NOTE, /reply only 'Ready to switch\.' \(or 'Not ready:' and why\)\.$/);
  assert.equal(L.SWITCH_NOTE.split(/\.\s+[A-Z]/).length, 1, "one sentence");
  assert.equal(L.replyHead("**Saved notes.**\n\nMore"), "Saved notes.");
  assert.equal(L.replyHead("x".repeat(200)).length, 140);
  const at = 1000, note = { kind: "user", text: L.SWITCH_NOTE, ts: at };
  assert.deepEqual(L.laneAnswer([note, { kind: "assistant", text: "Saved notes.\nMore" }, { kind: "stophook", blocked: false }], { after: at }),
    { state: "replied", reason: "Saved notes." });
});

test("autoSwapDue: every asked lane he did not skip is Ready with no background task; skipping them all leaves it to Switch now", () => {
  const l = (key, state, skipped = false) => ({ key, state, skipped });
  assert.equal(L.autoSwapDue([l("A", "ready"), l("B", "ready"), l("F", "offline")]), true);
  assert.equal(L.autoSwapDue([l("A", "ready"), l("B", "waiting")]), false);
  assert.equal(L.autoSwapDue([l("A", "ready"), l("B", "waiting", true)]), true);
  assert.equal(L.autoSwapDue([l("A", "ready"), l("B", "ready")], (k) => (k === "B" ? 1 : 0)), false);
  assert.equal(L.autoSwapDue([l("A", "waiting", true)]), false);
  assert.equal(L.autoSwapDue([l("A", "notsent")]), false);
});

test("Ask again re-sends to that lane only; Skip stops waiting (the swap goes), and the skipped lane is still watched", async () => {
  const w = world();
  await w.call(w.sw.prepare(JG, "mac"));
  w.answer("A", "Ready to switch.");
  w.answer("Integrator", "On it, one sec");
  await w.tick(2000);
  let v = w.sw.view().switch;
  assert.deepEqual(v.lanes.find((l) => l.key === "Integrator"), { ...v.lanes.find((l) => l.key === "Integrator"), state: "replied", reason: "On it, one sec" });
  assert.equal(v.phase, "preparing");
  // His Ask again: the note to the Integrator only, never to A again.
  w.now += 5000;
  assert.equal((await w.call(w.sw.askAgain("Integrator"))).ok, true);
  assert.deepEqual(w.sent.map((s) => s.keys), [["A", "Integrator"], ["Integrator"]]);
  v = w.sw.view().switch;
  assert.deepEqual([v.lanes.find((l) => l.key === "Integrator").state, v.lanes.find((l) => l.key === "Integrator").asks], ["waiting", 2]);
  await w.tick(2000);
  assert.equal(w.sw.view().switch.phase, "preparing", "the old reply is not the answer to the new note");
  // Skip: the swap no longer waits for it.
  assert.equal(w.sw.skip("Integrator").ok, true);
  await w.tick(2000);
  v = w.sw.view().switch;
  assert.equal(v.phase, "watching");
  assert.equal(v.lanes.find((l) => l.key === "Integrator").skipped, true);
  w.restart("A"); await w.tick(5000);
  assert.equal(w.sw.view().switch.phase, "watching", "a skipped lane is still watched: not done until it is back");
  w.restart("Integrator"); await w.tick(5000);
  assert.equal(w.sw.view().switch.phase, "done");
  // Refusals: no switch waiting on the lanes, an offline lane.
  assert.equal((await w.sw.askAgain("A")).ok, false);
  assert.equal(w.sw.skip("A").ok, false);
  const w2 = world();
  await w2.call(w2.sw.prepare(JG, "mac"));
  assert.equal((await w2.sw.askAgain("B")).ok, false, "B is not running");
  assert.equal(w2.sw.skip("B").ok, false);
});

test("a lane that said Ready with a background shell running holds the swap; when the shell ends the swap goes", async () => {
  const w = world();
  await preparedAndReady(w);
  w.bg.A = 1;
  await w.tick(2000);
  assert.equal(w.sw.view().switch.phase, "preparing");
  w.bg.A = 0;
  await w.tick(2000);
  assert.equal(w.sw.view().switch.phase, "watching");
  // After the swap, a lane not back past 5 minutes with a shell running says so.
  w.bg.Integrator = 2;
  await w.tick(5 * 60 * 1000 + 5000);
  assert.match(w.sw.view().switch.lanes.find((l) => l.key === "Integrator").why, /^Background task running: the watchdog restarts it once its 2 tasks end\.$/);
});

test("a lane that said Not ready and later Ready (a turn started by its task's notification) counts as ready", async () => {
  const w = world();
  await w.call(w.sw.prepare(JG, "mac"));
  w.answer("A", "Ready to switch.");
  w.answer("Integrator", "Not ready: my watcher runs 2 more minutes");
  await w.tick(2000);
  assert.equal(w.sw.view().switch.lanes.find((l) => l.key === "Integrator").state, "notready");
  w.items.Integrator.push({ kind: "assistant", text: "Ready to switch.", ts: w.now }, { kind: "stophook", blocked: false, ts: w.now });
  await w.tick(2000);
  assert.equal(w.sw.view().switch.phase, "watching");
});

test("the swap is logged per switch; every chat's note line reads it from the view", async () => {
  const w = world();
  await preparedAndReady(w); await w.tick(2000);
  const at = w.sw.view().switch.swapAt;
  assert.deepEqual(w.store.data.accountSwitches, [{ at, from: ME, to: JG }]);
  assert.deepEqual(w.sw.view().switches, [{ at, to: JG, toShort: "me@" }]);
  assert.equal(L.addSwitch(Array.from({ length: 25 }, (_, i) => ({ at: i, from: "a", to: "b" })), { at: 99, from: "a", to: "b" }).length, L.MAX_SWITCHES);
});

test("usage per account: after a switch only readings from processes started since count; a reading is kept per email", async () => {
  const w = world();
  const win = (pct, h = 3) => ({ pct, resetsAt: Math.round((w.now + h * 3600000) / 1000) });
  const st = (pct, ts, startedAt) => ({ usage: { five_hour: win(pct), seven_day: win(pct + 10, 50) }, ts, startedAt });
  // Before any switch: every reading is the live account's, and it is kept for work@.
  let u = w.sw.usageFor([st(40, w.now - 1000, w.now - 3600000)]);
  assert.equal(u.five_hour.pct, 40);
  assert.equal(w.store.data.accountUsage[ME].five_hour.pct, 40);
  assert.deepEqual(w.sw.view().accounts.map((a) => [a.email, a.live, a.reading && a.reading.session && a.reading.session.pct]), [[ME, true, 40], [JG, false, null]]);
  await preparedAndReady(w); await w.tick(2000);
  const swapAt = w.sw.view().switch.swapAt;
  // An old process (started before the swap) writes 95%: never me@'s. me@ has no reading yet.
  assert.equal(w.sw.usageFor([st(95, w.now, swapAt - 3600000)]), null);
  assert.deepEqual(w.sw.view().accounts.map((a) => [a.email, a.live, a.reading && a.reading.session && a.reading.session.pct]), [[JG, true, null], [ME, false, 40]]);
  // A restarted process's status file from before it wrote anything (resumed session, old file): still not me@'s.
  assert.equal(w.sw.usageFor([st(95, swapAt - 10, swapAt + 1000)]), null);
  // Its own first reading counts and is kept for me@.
  u = w.sw.usageFor([st(95, w.now, swapAt - 3600000), st(7, swapAt + 2000, swapAt + 1000)]);
  assert.equal(u.five_hour.pct, 7);
  assert.equal(w.store.data.accountUsage[JG].five_hour.pct, 7);
  // No fresh reading: me@'s own last one, marked kept (the meters say "as of").
  const kept = w.sw.usageFor([]);
  assert.equal(kept.five_hour.pct, 7); assert.equal(kept.kept, true);
  assert.equal(L.keptUsage(null), null);
  assert.deepEqual(L.readingOf({ five_hour: { pct: 41.7, resetsAt: null }, seven_day: null, ts: 5 }), { session: { pct: 41, resetsAt: null, reset: false }, week: null, ts: 5 });
  assert.equal(L.readingOf({ five_hour: null, seven_day: null }), null);
  // A window past its reset reads as reset since the reading (0%); one still open keeps its reset time.
  const t = Date.parse("2026-11-05T20:21:00Z"), past = Math.round(t / 1000) - 60, later = Math.round(t / 1000) + 86400;
  assert.deepEqual(L.readingOf({ five_hour: { pct: 62, resetsAt: past }, seven_day: { pct: 96.4, resetsAt: later }, ts: t - 3600000 }, t),
    { session: { pct: 0, resetsAt: null, reset: true }, week: { pct: 96, resetsAt: later, reset: false }, ts: t - 3600000 });
});

test("backfill: an account with no kept reading gets the newest status reading from before the switch that moved it out", async () => {
  const sec = (ms) => Math.round(ms / 1000);
  const rd = (pct, ts, resetIn = 3600000) => ({ usage: { five_hour: { pct, resetsAt: sec(ts + resetIn) }, seven_day: { pct: pct + 30, resetsAt: sec(ts + 4 * 86400000) } }, ts });
  // Pure: the log's `from` wins; a switch TO it bounds the span below; the store's accountSwitchedAt only for the one
  // other account of exactly two, when the log never names it.
  const log = [{ at: 1000, from: ME, to: JG }, { at: 5000, from: JG, to: ME }, { at: 9000, from: ME, to: JG }];
  assert.deepEqual(L.leftLiveAt(ME, { switches: log, live: JG }), { before: 9000, after: 5000 });
  assert.deepEqual(L.leftLiveAt(JG, { switches: log, live: JG }), { before: 5000, after: 1000 });
  assert.deepEqual(L.leftLiveAt(ME, { switches: [], switchedAt: 7000, emails: [ME, JG], live: JG }), { before: 7000, after: 0 });
  assert.equal(L.leftLiveAt(JG, { switches: [], switchedAt: 7000, emails: [ME, JG], live: JG }), null, "never the live one");
  assert.equal(L.leftLiveAt(ME, { switches: [], switchedAt: 7000, emails: [ME, JG, "x@example.com"], live: JG }), null, "three accounts: can't tell which");
  assert.equal(L.leftLiveAt(ME, { switches: [] }), null);
  assert.deepEqual(L.backfillReading([rd(10, 4000), rd(62, 8500), rd(5, 9000), rd(7, 9500), { usage: null, ts: 8900 }], { before: 9000, after: 5000 }),
    { ...rd(62, 8500).usage, ts: 8500 });
  assert.equal(L.backfillReading([rd(10, 4000)], { before: 9000, after: 5000 }), null);

  // Main: today's case. The 1:13 PM switch predates the log: accountSwitchedAt and two accounts. work@ is the one
  // moved out; me@ is live with a reading of its own.
  const w = world({ now: Date.parse("2026-11-05T19:00:00Z") });
  await preparedAndReady(w); await w.tick(2000);
  w.store.data.accountSwitches = [];
  const switchedAt = w.now - 5000; // stamped when that switch ended
  w.store.data.accountSwitchedAt = switchedAt;
  w.store.data.accountUsage = { [JG]: { ...rd(28, w.now + 60000).usage, ts: w.now + 60000 } };
  w.statusFiles = [rd(22, switchedAt - 3 * 3600000), rd(62, switchedAt - 18 * 60000, 75 * 60000), rd(28, switchedAt + 60000)];
  let me = w.sw.view().accounts.find((a) => a.email === ME);
  assert.equal(me.reading.session.pct, 62);
  assert.equal(me.reading.week.pct, 92);
  assert.equal(me.reading.ts, switchedAt - 18 * 60000);
  assert.equal(w.store.data.accountUsage[ME].ts, switchedAt - 18 * 60000, "kept like any other reading");
  // Its session window ended since: read as reset; the week still open.
  w.now += 2 * 3600000;
  me = w.sw.view().accounts.find((a) => a.email === ME);
  assert.deepEqual([me.reading.session.reset, me.reading.session.pct, me.reading.week.reset, me.reading.week.pct], [true, 0, false, 92]);
  // Looked up once: the files before the switch never change.
  const reads = w.statusReads;
  w.sw.view(); w.sw.view();
  assert.equal(w.statusReads, reads);

  // Logged switch: its `from` names the account, and no reading in the span leaves it "No reading yet" (looked up once).
  const w2 = world();
  await preparedAndReady(w2); await w2.tick(2000);
  const at = w2.sw.view().switch.swapAt;
  w2.statusFiles = [rd(50, at + 1000)];
  assert.equal(w2.sw.view().accounts.find((a) => a.email === ME).reading, null);
  w2.statusFiles = [rd(50, at - 1000), rd(50, at + 1000)];
  assert.equal(w2.sw.view().accounts.find((a) => a.email === ME).reading, null, "not looked up again for the same span");
  assert.equal(w2.statusReads, 1);
});

test("Switch when the flush ends: armed only while a flush runs; once done NO lane is messaged and the swap waits for a whole idle minute", async () => {
  const w = world();
  assert.match((await w.sw.arm(JG)).error, /No flush is running/);
  w.flush = { n: 1204, title: "Flush 1204", phase: "running" };
  assert.equal((await w.sw.arm("nobody@example.com")).ok, false);
  assert.equal((await w.call(w.sw.arm(JG))).ok, true);
  assert.deepEqual(w.sw.view().armed, { to: JG, toShort: "me@", n: 1204, title: "Flush 1204", door: "mac", waiting: false, wait: "" });
  await w.tick(2000);
  assert.equal(w.sent.length, 0, "nothing is sent while the flush runs");
  w.flush = { ...w.flush, phase: "done" };
  await w.tick(2000);
  let a = w.sw.view().armed;
  assert.equal(a.waiting, true);
  assert.equal(a.wait, "All idle · switching in 60 s");
  assert.equal(w.sw.view().switch, null, "no Prepare, no switch yet");
  await w.tick(30000);
  assert.equal(w.sw.view().armed.wait, "All idle · switching in 30 s");
  // A lane going busy resets the minute.
  w.idle.A = { status: "busy" };
  await w.tick(29000);
  assert.equal(w.sw.view().armed.wait, "Waiting for A to go idle");
  w.idle.A = {};
  await w.tick(2000);
  assert.equal(w.sw.view().armed.wait, "All idle · switching in 60 s", "the minute starts again");
  await w.tick(59000);
  assert.equal(w.sw.view().switch, null, "59 s is not a minute");
  await w.tick(1000);
  const v = w.sw.view().switch;
  assert.deepEqual([v.phase, v.door, v.armed], ["watching", "mac", true]);
  assert.equal(w.sw.view().armed, null);
  assert.deepEqual(w.sent, [], "no note to any lane, before or at the swap");
  assert.deepEqual(v.lanes.map((l) => [l.key, l.state, l.asks]), [["A", "ready", 0], ["Integrator", "ready", 0], ["B", "offline", 0]]);
  // After the swap: watched like any switch; Control Room wakes nobody.
  w.restart("A"); w.restart("Integrator");
  await w.tick(5000);
  assert.equal(w.sw.view().switch.phase, "done");
  assert.deepEqual(w.sent, []);
  // Disarm; a later flush counts as the end of an armed one; no view is not due.
  assert.equal(L.armDue({ n: 3 }, null), false);
  assert.equal(L.armDue({ n: 3 }, { n: 3, phase: "running" }), false);
  assert.equal(L.armDue({ n: 3 }, { n: 3, phase: "done" }), true);
  assert.equal(L.armDue({ n: 3 }, { n: 4, phase: "running" }), true);
  const w2 = world();
  w2.flush = { n: 9, phase: "running" };
  await w2.sw.arm(JG);
  assert.equal(w2.sw.disarm().ok, true);
  assert.equal(w2.sw.view().armed, null);
  assert.equal(w2.sw.disarm().ok, false);
  // His own Prepare replaces an armed switch.
  await w2.sw.arm(JG);
  await w2.call(w2.sw.prepare(JG, "mac"));
  assert.equal(w2.sw.view().armed, null);
});

test("armed wait: any lane's change resets the minute; a background task, prompt text or an open prompt blocks it; Cancel until the swap", async () => {
  const w = world();
  const liveBefore = kcGet(w, L.LIVE_SERVICE);
  w.flush = { n: 5, title: "Flush 5", phase: "running" };
  await w.sw.arm(JG);
  w.flush = { n: 5, phase: "done" };
  await w.tick(2000);
  await w.tick(50000);
  assert.equal(w.sw.view().armed.wait, "All idle · switching in 10 s");
  // The Integrator did something between ticks (its transcript moved) but reads idle again: the minute starts over.
  w.idle.Integrator = { sig: "s1" };
  await w.tick(2000);
  assert.equal(w.sw.view().armed.wait, "All idle · switching in 60 s");
  w.bg.A = 1;
  await w.tick(2000);
  assert.equal(w.sw.view().armed.wait, "A has a background task running");
  w.bg.A = 0; w.idle.A = { box: { found: true, empty: false } };
  await w.tick(2000);
  assert.equal(w.sw.view().armed.wait, "A has text in the prompt box");
  w.idle.A = { box: { found: false, empty: false } }; w.idle.Integrator = { sig: "s1", needs: true };
  await w.tick(2000);
  assert.equal(w.sw.view().armed.wait, "A and Integrator have a prompt open");
  await w.tick(120000);
  assert.equal(w.sw.view().switch, null, "blocked lanes never swap");
  assert.deepEqual(w.sent, []);
  // Cancel while it waits: nothing sent or changed.
  assert.equal(w.sw.disarm().ok, true);
  w.idle = {};
  await w.tick(2000); await w.tick(61000);
  assert.equal(w.sw.view().switch, null);
  assert.equal(w.sw.view().armed, null);
  assert.equal(kcGet(w, L.LIVE_SERVICE), liveBefore, "the live sign-in untouched");
  assert.deepEqual(w.writes, [], "no file written");
});

test("armed wait gives up after 2 hours with a note, and nothing was sent", async () => {
  const w = world();
  w.flush = { n: 6, title: "Flush 6", phase: "running" };
  await w.sw.arm(JG);
  w.flush = { n: 6, phase: "done" };
  w.idle.A = { status: "busy" };
  await w.tick(2000);
  await w.tick(2 * 60 * 60 * 1000 - 1000);
  assert.ok(w.sw.view().armed, "still waiting at 2 hours");
  await w.tick(2000);
  assert.equal(w.sw.view().armed, null);
  assert.match(w.sw.view().armError, /^The switch after Flush 6 didn't start: the agents were not all idle for a minute within 2 hours \(Waiting for A to go idle\)/);
  assert.deepEqual(w.sent, []);
  assert.equal(w.sw.view().switch, null);
});

test("the swap records each lane's live session-only schedules and names them in the summary", async () => {
  const w = world();
  const t0 = w.now - 1800000, iso = (ms) => new Date(ms).toISOString();
  const use = (id, name, input, ts) => JSON.stringify({ type: "assistant", timestamp: iso(ts), message: { content: [{ type: "tool_use", id, name, input }] } });
  const res = (id, tur, ts) => JSON.stringify({ type: "user", timestamp: iso(ts), message: { content: [{ type: "tool_result", tool_use_id: id, content: "x" }] }, toolUseResult: tur });
  w.schedLines["/t/s-a.jsonl"] = [
    use("u1", "CronCreate", { cron: "7 * * * *", prompt: "p", recurring: true }, t0), res("u1", { id: "c1", humanSchedule: "Every hour at :07", recurring: true, durable: false }, t0 + 10),
    use("u2", "Monitor", { command: "x", description: "d", persistent: true }, t0 + 20), res("u2", { taskId: "bm1", timeoutMs: 0, persistent: true }, t0 + 30),
  ];
  w.schedLines["/t/s-i.jsonl"] = "fail";
  await preparedAndReady(w);
  await w.tick(2000);
  assert.equal(w.sw.view().switch.phase, "watching");
  assert.deepEqual(w.schedReads.map((r) => r.since), [w.lanes[0].startedAt, w.lanes[1].startedAt], "rows since each process started");
  w.restart("A"); w.restart("Integrator");
  await w.tick(5000);
  const text = w.sw.view().switch.result.text;
  assert.match(text, /Had schedules: A \(2\)\./);
  assert.match(text, /Couldn't check schedules for Integrator\./);
  assert.ok(!w.logs.some((m) => m.includes("Every hour") || m.includes('"p"')), "no schedule text in the log");
});

test("the phone arms with Face ID bound to an arm token, never a switch's", async () => {
  const seen = [];
  let verdict = false;
  const auth = { runOptions: async (t) => { seen.push(["opts", t]); return { challenge: "c" }; }, runVerify: async (t, a) => { seen.push(["verify", t, a.id]); return verdict; } };
  const w = world({ auth });
  w.flush = { n: 7, phase: "running" };
  const c = await w.sw.phoneArmCheck(JG);
  assert.equal(c.ok, true);
  assert.deepEqual(c.webauthn, { challenge: "c" });
  assert.equal((await w.sw.armPhone(c.token, null)).ok, false, "no assertion");
  assert.equal((await w.sw.armPhone(c.token, { id: "cred" })).ok, false, "Face ID said no");
  assert.equal(w.sw.view().armed, null);
  verdict = true;
  assert.equal((await w.sw.armPhone("other", { id: "cred" })).ok, false, "another token");
  assert.equal((await w.sw.armPhone(c.token, { id: "cred" })).ok, true);
  assert.equal(w.sw.view().armed.door, "phone");
  assert.equal((await w.sw.armPhone(c.token, { id: "cred" })).ok, false, "single use");
  assert.ok(seen.every((x) => x[1] === "acct:arm:" + c.token), "bound to the arm token");
  // Once the flush is done it waits for the idle minute and swaps by itself like the Mac's: Face ID was his yes.
  w.flush = { n: 7, phase: "done" };
  await w.tick(2000); await w.tick(60000);
  assert.deepEqual([w.sw.view().switch.door, w.sw.view().switch.armed], ["mac", true]);
  assert.deepEqual(w.sent, []);
  // An arm check expires after 2 minutes.
  const w2 = world({ auth });
  w2.flush = { n: 1, phase: "running" };
  const c2 = await w2.sw.phoneArmCheck(JG);
  w2.now += 2 * 60 * 1000 + 1;
  assert.match((await w2.sw.armPhone(c2.token, { id: "cred" })).error, /expired/);
});

test("an armed switch that cannot start says why in the rail, and × clears it", async () => {
  const w = world();
  w.flush = { n: 2, phase: "running" };
  await w.sw.arm(JG);
  w.files.set(PARK_FILE, JSON.stringify({ oauthAccount: oauth("someone@example.org") })); // me@ is gone from the parked dir
  w.flush = { n: 2, phase: "done" };
  await w.tick(2000); await w.tick(60000);
  assert.match(w.sw.view().armError, /^The switch after Flush 2 didn't start: /);
  w.sw.dismiss("armError");
  assert.equal(w.sw.view().armError, "");
});

// ---------- switching while the live account is at its limit (the coordinator, 2026-11-05 5:05 PM CST) ----------

test("at the limit: Prepare sends no note and swaps at once; the summary names the lanes the limit cut off", async () => {
  const w = world();
  w.limit = { scope: "session", resetsAt: w.now + 1800000 };
  w.laneState = { A: { paused: true, status: "working" }, Integrator: { status: "read" } };
  const v0 = w.sw.view();
  assert.deepEqual(v0.limit, { scope: "session", resetsAt: w.now + 1800000 });
  const r = await w.call(w.sw.prepare(JG, "mac"));
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(w.sent, [], "no lane gets the note: the ones the limit stopped can't answer");
  let v = w.sw.view().switch;
  assert.equal(v.phase, "watching", "swapped right away");
  assert.deepEqual(v.cutOff, ["A"]);
  assert.equal(L.emailOf(w.files.get(LIVE_FILE)), JG);
  assert.equal((await w.sw.askAgain("A")).ok, false);
  w.restart("A"); w.restart("Integrator"); await w.tick(5000);
  v = w.sw.view().switch;
  assert.equal(v.phase, "done");
  assert.match(v.result.text, /^Switched to me@\. 2 of 2 agents back with Remote Control on\. Cut off mid-task: A\./);
});

test("at the limit: a genuinely busy lane holds the swap with its reason; once it stops the swap goes; the phone waits for Face ID", async () => {
  const w = world();
  w.limit = { scope: "week", resetsAt: w.now + 86400000 };
  w.laneState = { A: { paused: true }, Integrator: { status: "working", step: "Editing state.js" } };
  await w.call(w.sw.prepare(JG, "mac"));
  let v = w.sw.view().switch;
  assert.equal(v.phase, "preparing");
  assert.deepEqual(v.lanes.map((l) => [l.key, l.state, l.reason]), [["A", "paused", ""], ["Integrator", "busy", "Working · Editing state.js"], ["B", "offline", ""]]);
  await w.tick(2000);
  assert.equal(w.sw.view().switch.phase, "preparing", "still busy");
  w.laneState.Integrator = { status: "read" };
  await w.tick(2000);
  assert.equal(w.sw.view().switch.phase, "watching");
  assert.deepEqual(w.sent, []);

  const p = world({ auth: { runOptions: async () => ({}), runVerify: async () => true } });
  p.limit = { scope: "session", resetsAt: p.now + 600000 };
  p.laneState = { A: { paused: true }, Integrator: { paused: true } };
  const r = await p.call(p.sw.prepare(JG, "phone"));
  await p.tick(2000);
  assert.equal(p.sw.view().switch.phase, "preparing", "a phone switch never swaps by itself");
  assert.equal((await p.sw.switchNow(r.token, { id: "cred" }, true)).ok, true);
  assert.deepEqual(p.sw.view().switch.cutOff, ["A", "Integrator"]);
});

test("the suggestion never offers an account out of room, and gives way to the limit banner", () => {
  const w = world();
  const t = w.now / 1000;
  w.usage = { five_hour: { pct: 40, resetsAt: t + 3600 }, seven_day: { pct: 98, resetsAt: t + 86400 }, ts: w.now };
  assert.ok(w.sw.view().suggest, "room unknown: offered (the page says so)");
  w.store.set("accountUsage", { [JG]: { five_hour: { pct: 10, resetsAt: t + 3600 }, seven_day: { pct: 99.5, resetsAt: t + 86400 }, ts: w.now } });
  assert.equal(w.sw.view().suggest, null, "me@ at 99%: never suggested");
  w.store.set("accountUsage", { [JG]: { five_hour: { pct: 10, resetsAt: t + 3600 }, seven_day: { pct: 50, resetsAt: t + 86400 }, ts: w.now } });
  assert.ok(w.sw.view().suggest);
  w.limit = { scope: "session", resetsAt: w.now + 600000 };
  assert.equal(w.sw.view().suggest, null, "at the limit the banner replaces it");
});

test("guard: after a refresh taken as the incoming account's own, a later clobber puts back the refreshed sign-in, not the stale copy", async () => {
  const w = world({ incomingExpires: Date.parse("2026-11-05T17:03:00Z") });
  await preparedAndReady(w); await w.tick(2000);
  const jgFresh = blob("jg-refreshed", w.now + 8 * 3600 * 1000);
  w.kc.set(`${L.LIVE_SERVICE}|${ACCT}`, jgFresh); await w.tick(10000);
  assert.equal(kcGet(w, L.copyService(JG)), jgFresh, "the rollback copy follows the refresh");
  w.kc.set(`${L.LIVE_SERVICE}|${ACCT}`, blob("me-again", w.now + 8 * 3600 * 1000)); await w.tick(10000);
  assert.equal(kcGet(w, L.LIVE_SERVICE), jgFresh, "restored to the refreshed sign-in");
});

test("a failed undo step does not keep the other steps from putting their part back", async () => {
  const w = world();
  const meBlob = kcGet(w, L.LIVE_SERVICE), jgBlob = kcGet(w, L.serviceFor(PARK));
  await preparedAndReady(w);
  let n = 0; w.failFile = (p) => p === LIVE_FILE && ++n === 2;   // the swap's own write lands; the undo's fails
  w.authWrong = true;                                               // the swap fails after every write
  await w.tick(2000);
  const v = w.sw.view().switch;
  assert.equal(v.phase, "failed"); assert.match(v.error, /Putting it back also failed \(EACCES/);
  assert.equal(kcGet(w, L.LIVE_SERVICE), meBlob, "live item put back"); assert.equal(kcGet(w, L.serviceFor(PARK)), jgBlob, "parked item put back");
  assert.equal(L.emailOf(w.files.get(PARK_FILE)), JG, "parked file put back");
});

test("notBackWhy: with no watchdog in the config it says nothing restarts an agent, and names no watchdog", () => {
  const why = L.notBackWhy({ rec: null, wd: { none: true }, logLine: "x", now: 1e12, bg: 2 });
  assert.equal(why, "Nothing on this Mac restarts an agent. Restart it yourself to move it to the new account.");
  assert.match(L.notBackWhy({ rec: null, wd: null, now: 1e12 }), /watchdog has no record/);
  assert.match(L.notBackWhy({ rec: null, wd: { at: 1e12 - 1000 }, now: 1e12 }), /^Waiting on the watchdog/);
  const io = require("fs").readFileSync(path.join(__dirname, "..", "src", "main", "account-io.js"), "utf8");
  assert.match(io, /if \(!WD_MANIFEST && !restarterOn\) return \{ none: true \};/);
});

test("notBackWhy: the background restarter on names itself and its Settings place, never a watchdog or Robots", () => {
  const now = 1e12;
  assert.equal(L.notBackWhy({ rec: null, wd: { restarter: true }, now }), "The background restarter has no record of a run. Turn it off and on again in Settings › Quit and restart.");
  assert.match(L.notBackWhy({ rec: null, wd: { restarter: true, at: now - 10 * 60 * 1000 }, now }), /^The background restarter hasn't run since .+ Settings › Quit and restart\.$/);
  assert.equal(L.notBackWhy({ rec: { status: "busy" }, wd: { restarter: true, at: now - 1000 }, now }), "Still busy: the restarter restarts an agent only once it is idle.");
  assert.equal(L.notBackWhy({ rec: null, wd: { restarter: true, at: now - 1000 }, now, bg: 1 }), "Background task running: the restarter restarts it once the task ends.");
  assert.equal(L.notBackWhy({ rec: null, wd: { restarter: true, at: now - 1000 }, now, logLine: "x" }), "Waiting on the restarter: it restarts an agent once it is idle with an empty prompt.");
});

test("the switch's sentences use config groupNames one / many for an agent; unset = agent / agents", () => {
  const w = { one: "lane", many: "lanes" }, lanes = [{ restarted: true, rc: true, account: true }];
  assert.match(L.summaryText({ ok: true, to: "me@example.org", lanes, w }), /\. 1 of 1 lane back with Remote Control on\./);
  assert.match(L.summaryText({ ok: false, to: "me@example.org", lanes: [{}, {}], w }), /, but 2 of 2 lanes did not come back\./);
  assert.match(L.summaryText({ ok: true, to: "me@example.org", lanes }), /\. 1 of 1 agent back with/);
  assert.equal(L.notBackWhy({ rec: null, wd: null, now: 1e12, w }), "The lane watchdog has no record of a run. Is it loaded? (Settings › Robots)");
  assert.equal(L.notBackWhy({ rec: { status: "busy" }, wd: { at: 1e12 - 1000 }, now: 1e12, w }), "Still busy: the watchdog restarts a lane only once it is idle.");
  assert.equal(L.notBackWhy({ rec: null, wd: { at: 1e12 - 1000 }, now: 1e12 }), "Waiting on the watchdog: it restarts an agent once it is idle with an empty prompt.");
  const src = (f) => require("fs").readFileSync(path.join(__dirname, "..", "src", "main", f), "utf8");
  assert.equal((src("account.js").match(/w: d\.words \? d\.words\(\) : null/g) || []).length, 3, "all three calls pass the words");
  assert.match(src("main.js"), /words: CONFIG\.groupNames,/);
});

// ---------- never strand the user on a dead sign-in (2026-12-04 7:34 AM CST: an expired login was swapped live) ----------

const { card } = require("../src/lib/acctview");
const DEAD = { ok: false, why: "Not logged in · Please run /login" };

test("dead login: a parked account whose login fails a real request is refused at Confirm; no lane is told, nothing written", async () => {
  const w = world();
  const before = new Map(w.kc), files = new Map(w.files);
  w.login = (dir) => (dir === PARK ? DEAD : { ok: true });
  const r = await w.call(w.sw.prepare(JG, "mac"));
  assert.equal(r.ok, false);
  assert.match(r.error, /^me@ needs a sign-in first: its saved login doesn't work \(Not logged in · Please run \/login\)\./);
  assert.ok(r.error.includes(`CLAUDE_CONFIG_DIR="${PARK}" claude /login`), "the one command to fix it");
  assert.deepEqual(w.loginCalls, [PARK]);
  assert.deepEqual(w.sent, [], "no lane hears of a switch");
  assert.equal(w.sw.view().switch, null);
  assert.deepEqual(w.kc, before); assert.deepEqual(w.files, files);
});

test("dead login: one that dies between Prepare and the swap stops the swap before any write", async () => {
  const w = world();
  const before = new Map(w.kc), files = new Map(w.files);
  await preparedAndReady(w);
  w.login = (dir) => (dir === PARK ? DEAD : { ok: true });
  await w.tick(2000);
  const v = w.sw.view().switch;
  assert.equal(v.phase, "failed");
  assert.match(v.error, /^me@ needs a sign-in first.*Nothing changed\.$/);
  assert.deepEqual(w.kc, before, "no keychain item written, not even a rollback copy");
  assert.deepEqual(w.files, files);
  assert.equal(w.kicks, undefined, "the watchdog is not started");
});

test("dead login: a swap whose live sign-in fails the real request afterward is rolled back, both items and both files", async () => {
  const w = world();
  const meBlob = kcGet(w, L.LIVE_SERVICE), jgBlob = kcGet(w, L.serviceFor(PARK));
  await preparedAndReady(w);
  w.login = (dir) => (dir === null ? DEAD : { ok: true });
  await w.tick(2000);
  const v = w.sw.view().switch;
  assert.equal(v.phase, "failed");
  assert.match(v.error, /^After the swap me@'s sign-in failed a real request \(Not logged in · Please run \/login\)\. Both sign-ins were put back as they were\.$/);
  assert.equal(kcGet(w, L.LIVE_SERVICE), meBlob); assert.equal(kcGet(w, L.serviceFor(PARK)), jgBlob);
  assert.equal(L.emailOf(w.files.get(LIVE_FILE)), ME); assert.equal(L.emailOf(w.files.get(PARK_FILE)), JG);
  assert.equal(w.sw.view().live, ME);
  assert.equal(w.kicks, undefined);
  assert.equal(w.store.get("accountSwitches"), undefined, "no switch logged");
});

test("the check's own refresh of the swapped-in sign-in is guarded as the new one: no clobber, no warning", async () => {
  const w = world();
  await preparedAndReady(w);
  const fresh = blob("jg-refreshed", w.now + 8 * 3600 * 1000);
  w.login = (dir) => { if (dir === null) w.kc.set(`${L.LIVE_SERVICE}|${ACCT}`, fresh); return { ok: true }; };
  await w.tick(2000);
  assert.equal(w.sw.view().switch.phase, "watching");
  w.login = null;
  await w.tick(15000);
  const v = w.sw.view().switch;
  assert.equal(kcGet(w, L.LIVE_SERVICE), fresh);
  assert.equal(kcGet(w, L.copyService(JG)), fresh, "the rollback copy is the refreshed one");
  assert.equal(v.restores, 0); assert.deepEqual(v.warnings, []);
});

test("card honesty: a live sign-in that stops working while the lanes come back turns the card to 'Signed out', and back", async () => {
  const w = world();
  await preparedAndReady(w); await w.tick(2000);
  assert.equal(card(w.sw.view().switch).title, "Now on me@");
  w.login = (dir) => (dir === null ? DEAD : { ok: true });
  await w.tick(30000);
  assert.equal(card(w.sw.view().switch).title, "Now on me@", "checked once a minute, not every tick");
  await w.tick(30000);
  let v = w.sw.view().switch, c = card(v, () => null, w.now, { one: "lane", many: "lanes" });
  assert.equal(c.title, "Signed out — lanes can't work");
  assert.match(c.signedOut, /^Claude Code is signed out \(Not logged in · Please run \/login\): no agent can work\. Type \/login/);
  w.login = null;
  await w.tick(60000);
  v = w.sw.view().switch;
  assert.equal(card(v).title, "Now on me@");
  assert.equal(card(v).signedOut, "");
});

test("sign-in ends: each account's refresh-token date read off its item, the number only, into the view", async () => {
  const w = world();
  const ends = (who, at) => JSON.stringify({ claudeAiOauth: { accessToken: `${MARK}-a-${who}`, refreshToken: `${MARK}-r-${who}`, expiresAt: w.now + 3600000, refreshTokenExpiresAt: at } });
  w.kc.set(`${L.LIVE_SERVICE}|${ACCT}`, ends("me", w.now + 20 * 86400000));
  w.kc.set(`${L.serviceFor(PARK)}|${ACCT}`, ends("jg", w.now - 60000));
  assert.equal(await w.sw.readEnds(), true);
  const v = w.sw.view();
  assert.deepEqual(v.ends.map((e) => [e.email, e.live, e.at - w.now]), [[ME, true, 20 * 86400000], [JG, false, -60000]]);
  assert.equal(v.ends[0].login, "");
  assert.equal(v.ends[1].login, `CLAUDE_CONFIG_DIR="${PARK}" claude /login`);
  assert.doesNotMatch(JSON.stringify(v), new RegExp(MARK), "no secret in the view");
  assert.equal(await w.sw.readEnds(), false, "unchanged: no redraw");
  w.kc.set(`${L.LIVE_SERVICE}|${ACCT}`, blob("me", w.now));
  await w.sw.readEnds();
  assert.deepEqual(w.sw.view().ends.map((e) => e.email), [JG], "no date in an item: no entry");
  assert.equal(L.blobSignInEnds("not json"), 0);
  assert.equal(L.blobSignInEnds(JSON.stringify({ claudeAiOauth: { refreshTokenExpiresAt: 1800000000 } })), 1800000000000, "seconds read as ms");
});

test("sign in from the card: start → the page's address → the code typed in → checked, re-read; never the code in a view", async () => {
  const w = world();
  const flush = () => new Promise((r) => setImmediate(r));
  assert.equal(w.sw.signInStart("stranger@example.org").ok, false, "only an account it knows");
  assert.equal(w.sw.signInStart(JG).ok, true);
  assert.equal(w.run.dir, PARK, "the parked account signs in its own folder");
  assert.equal(w.run.email, JG);
  assert.equal(w.sw.view().signin.phase, "starting");
  assert.equal(w.sw.signInStart(JG).ok, false, "one at a time");
  assert.equal(w.sw.signInCode("abc").ok, false, "no code before the page is open");
  w.run.page("https://claude.example/authorize?x=1"); await flush();
  assert.deepEqual({ ...w.sw.view().signin }, { email: JG, short: "me@", phase: "open", url: "https://claude.example/authorize?x=1", error: "" });
  assert.equal(w.sw.signInCode("   ").ok, false, "an empty code is refused");
  assert.equal(w.sw.signInCode("has space").ok, false, "a code with a space is not the whole code");
  assert.equal(w.sw.signInCode(" SECRETCODE#state ").ok, true);
  assert.deepEqual(w.run.sent, ["SECRETCODE#state"]);
  assert.equal(w.sw.view().signin.phase, "checking");
  w.loginCalls.length = 0;
  w.run.exit({ ok: true }); await flush(); await flush(); await flush();
  assert.equal(w.sw.view().signin.phase, "done");
  assert.deepEqual(w.loginCalls, [PARK], "the new sign-in answered a real request");
  assert.ok(!w.views.some((v) => v.includes("SECRETCODE")) && !w.logs.some((l) => l.includes("SECRETCODE")), "the code is never kept");
  w.sw.signInCancel();
  assert.equal(w.sw.view().signin, null, "Close clears the card");
});

test("sign in from the card: a refused code, the wrong account, Cancel kills the run; the live account signs in the default folder", async () => {
  const flush = () => new Promise((r) => setImmediate(r));
  const w = world();
  w.sw.signInStart(JG); w.run.page("https://claude.example/a"); await flush();
  w.sw.signInCode("bad#x"); w.run.exit({ ok: false, why: "Login failed: That code wasn't accepted." }); await flush();
  assert.equal(w.sw.view().signin.phase, "failed");
  assert.match(w.sw.view().signin.error, /wasn't accepted/);
  assert.equal(w.sw.signInStart(JG).ok, true, "Try again starts a fresh run");
  w.authWrong = true; w.run.page("https://claude.example/b"); await flush();
  w.sw.signInCode("ok#x"); w.run.exit({ ok: true }); await flush(); await flush(); await flush();
  assert.equal(w.sw.view().signin.phase, "failed");
  assert.match(w.sw.view().signin.error, /^That signed in as someone@example\.org, not /);
  w.authWrong = false;
  w.sw.signInStart(ME);
  assert.equal(w.run.dir, null, "live: the lanes' own folder");
  const run = w.run; w.sw.signInCancel();
  assert.equal(run.killed, true); assert.equal(w.sw.view().signin, null);
});

test("add an account: a new email signs in a fresh folder; kept and listed only once it answers; refusals", async () => {
  const flush = () => new Promise((r) => setImmediate(r));
  const w = world();
  const NEW = "Third@example.com", DIR = `${HOME}/.control-room/claude-new`;
  assert.match(w.sw.addStart("not an email").error, /whole email/);
  assert.match(w.sw.addStart(JG).error, /already here/, "an account it knows is not added twice");
  assert.equal(w.sw.addStart(NEW).ok, true);
  assert.deepEqual(w.made, ["third@example.com"], "one fresh folder, the email lower-cased");
  assert.equal(w.run.dir, DIR); assert.equal(w.run.email, "third@example.com");
  const v0 = w.sw.view().signin;
  assert.equal(v0.adding, true); assert.equal(v0.dir, undefined, "the folder is not in the view");
  assert.equal(w.sw.addStart("fourth@example.com").ok, false, "one sign-in at a time");
  // Fails: nothing kept, nothing listed; Try again reuses the same folder.
  w.run.page("https://claude.example/a"); await flush();
  w.sw.signInCode("bad#x"); w.run.exit({ ok: false, why: "Login failed: no." }); await flush();
  assert.equal(w.sw.view().signin.phase, "failed");
  assert.equal(w.kept, undefined);
  assert.equal(w.sw.addStart(NEW).ok, true);
  assert.deepEqual(w.made, ["third@example.com"], "Try again: no second folder");
  // Signs in: the folder now names the email; kept in config and listed.
  w.files.set(`${DIR}/.claude.json`, JSON.stringify({ oauthAccount: { emailAddress: "third@example.com" } }));
  w.run.page("https://claude.example/b"); await flush();
  w.sw.signInCode("ok#x"); w.run.exit({ ok: true }); await flush(); await flush(); await flush();
  assert.equal(w.sw.view().signin.phase, "done");
  assert.deepEqual(w.kept, [DIR]);
  assert.ok(w.sw.view().accounts.some((a) => a.email === "third@example.com" && !a.live), "listed as a parked account");
  assert.match(w.sw.addStart(NEW).error, /already here/);
});

test("add an account: the wrong account or a config that can't be written keeps nothing", async () => {
  const flush = () => new Promise((r) => setImmediate(r));
  const w = world();
  w.sw.addStart("third@example.com"); w.authWrong = true; w.run.page("https://claude.example/a"); await flush();
  w.sw.signInCode("ok#x"); w.run.exit({ ok: true }); await flush(); await flush(); await flush();
  assert.match(w.sw.view().signin.error, /^That signed in as someone@example\.org/);
  assert.equal(w.kept, undefined);
  w.authWrong = false; w.keepFails = true;
  w.files.set(`${HOME}/.control-room/claude-new/.claude.json`, JSON.stringify({ oauthAccount: { emailAddress: "third@example.com" } }));
  w.sw.addStart("third@example.com"); w.run.page("https://claude.example/b"); await flush();
  w.sw.signInCode("ok#x"); w.run.exit({ ok: true }); await flush(); await flush(); await flush();
  assert.equal(w.sw.view().signin.phase, "failed");
  assert.match(w.sw.view().signin.error, /couldn't keep it \(disk full\)/);
  assert.ok(!w.sw.view().accounts.some((a) => a.email === "third@example.com"), "not listed");
});

test("already ready: the last switch note answered Ready with nothing since; a newer prompt or an old note asks again", () => {
  const t = 10 * 3600000, note = { kind: "user", text: L.SWITCH_NOTE, ts: t - 5 * 60000 };
  const end = { kind: "stophook", blocked: false }, ready = { kind: "assistant", text: "Ready to switch." };
  assert.equal(L.alreadyReady([note, ready, end], { now: t }), true);
  assert.equal(L.alreadyReady([note, ready, end, { kind: "user", text: "do the next thing", ts: t - 60000 }], { now: t }), false);
  assert.equal(L.alreadyReady([note, { kind: "assistant", text: "Not ready: mid-import" }, end], { now: t }), false);
  assert.equal(L.alreadyReady([{ ...note, ts: t - L.READY_KEEP_MS - 60000 }, ready, end], { now: t }), false, "too old");
  assert.equal(L.alreadyReady([], { now: t }), false);
});

test("switchNote names the lane's running background tasks; laneAnswer finds either form", () => {
  assert.equal(L.switchNote([]), L.SWITCH_NOTE);
  assert.equal(L.switchNote(null), L.SWITCH_NOTE);
  assert.equal(L.switchNote(["", "  "]), L.SWITCH_NOTE);
  const n = L.switchNote(["Dev server", 'Watch "CI"\nrun 12']);
  assert.match(n, /stop any background tasks \(running now: "Dev server", "Watch 'CI' run 12"; write in your notes which ones/);
  assert.match(n, /reply only 'Ready to switch\.' \(or 'Not ready:' and why\)\.$/);
  assert.ok(!/[\n\r]/.test(n), "one line");
  assert.equal(n.slice(0, 60), L.SWITCH_NOTE.slice(0, 60), "the part laneAnswer matches by is unchanged");
  const many = L.switchNote(["a", "b", "c", "d", "e", "f", "g"]);
  assert.match(many, /running now: "a", "b", "c", "d", "e" and 2 more; /);
  assert.ok(L.switchNote(["x".repeat(300)]).length < L.SWITCH_NOTE.length + 120, "a long name is cut");
  const at = 1000, end = { kind: "stophook", blocked: false };
  assert.deepEqual(L.laneAnswer([{ kind: "user", text: n, ts: at }, { kind: "assistant", text: "Ready to switch." }, end], { after: at }), { state: "ready" });
  assert.equal(L.alreadyReady([{ kind: "user", text: n, ts: at }, { kind: "assistant", text: "Ready to switch." }, end], { now: at + 60000 }), true);
});

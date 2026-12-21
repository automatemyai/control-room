"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { registerRunActions } = require("../src/main/run-actions");
const { fromAppWindow } = require("../src/main/guard");

// A fake app window and ipcMain; no Electron, no tmux.
function setup() {
  const mainFrame = {}, wc = { mainFrame }, win = { webContents: wc, isDestroyed: () => false };
  const handlers = {}, started = [], copied = [], opened = [];
  const runner = {
    start: async (o) => { started.push(o); return { id: "abcd1234ef", status: "running" }; },
    list: async () => [], output: async () => ({}), stop: async () => ({}), get: () => ({}),
  };
  registerRunActions({
    ipc: { handle: (ch, fn) => { handlers[ch] = fn; } },
    runner, fromApp: (e) => fromAppWindow(e, win), validKey: (k) => ["E", "A"].includes(k),
    cwdOf: (k) => (k === "E" ? "/Users/j/acme" : null), paneOf: (k) => (k === "E" ? "%4" : null), nameOf: (k) => k + " Lane", tmuxBin: "/opt/homebrew/bin/tmux", session: "cc",
    clipboard: { writeText: (t) => copied.push(t) }, osascript: async (a) => opened.push(a),
  });
  const call = (ch, ev, ...args) => handlers[ch](ev, ...args);
  const app = { sender: wc, senderFrame: mainFrame };
  return { handlers, started, copied, opened, call, app, wc };
}

test("sender check: only the app window's top frame", () => {
  const mainFrame = {}, wc = { mainFrame }, win = { webContents: wc, isDestroyed: () => false };
  assert.equal(fromAppWindow({ sender: wc, senderFrame: mainFrame }, win), true);
  assert.equal(fromAppWindow({ sender: wc, senderFrame: {} }, win), false); // a sub-frame
  assert.equal(fromAppWindow({ sender: {}, senderFrame: mainFrame }, win), false); // another window
  assert.equal(fromAppWindow({ sender: wc }, { ...win, isDestroyed: () => true }), false);
  assert.equal(fromAppWindow(null, win), false);
});

test("the risk flag reads the user's own database script names from deps.dbWords", async () => {
  const handlers = {}, base = { ipc: { handle: (ch, fn) => { handlers[ch] = fn; } }, runner: {}, fromApp: () => true, validKey: () => true, cwdOf: () => "/x", nameOf: (k) => k };
  registerRunActions({ ...base, dbWords: () => ["db-push"] });
  assert.deepEqual((await handlers["cr:run-prepare"]({}, "E", "node scripts/db-push.mjs x")).risks, ["Writes to the database"]);
  registerRunActions(base);
  assert.deepEqual((await handlers["cr:run-prepare"]({}, "E", "node scripts/db-push.mjs x")).risks, []);
});

test("every run handler refuses callers other than the app window", async () => {
  const t = setup(), foreign = { sender: {}, senderFrame: {} };
  for (const ch of ["cr:run-prepare", "cr:run-start", "cr:run-cancel", "cr:runs", "cr:run-output", "cr:run-stop", "cr:run-reply", "cr:run-open", "cr:lane-open", "cr:copy"]) {
    const r = await t.call(ch, foreign, "E", "ls");
    assert.deepEqual(r, { ok: false, error: "Not from the app window." }, ch);
  }
  assert.equal(t.started.length, 0);
  assert.equal(t.copied.length, 0);
});

test("a run starts only from a prepared token, once, with the text main stored", async () => {
  const t = setup();
  const p = await t.call("cr:run-prepare", t.app, "E", "git push\n");
  assert.equal(p.ok, true);
  assert.equal(p.command, "git push");
  assert.equal(p.cwd, "/Users/j/acme");
  assert.deepEqual(p.risks, ["Pushes or commits code"]);
  assert.equal(t.started.length, 0, "prepare runs nothing");
  // start takes only the token: extra arguments (command text) are ignored
  const r = await t.call("cr:run-start", t.app, p.token, "rm -rf ~");
  assert.equal(r.ok, true);
  assert.deepEqual(t.started, [{ key: "E", lane: "E Lane", cwd: "/Users/j/acme", command: "git push", hand: true, pane: "%4" }]);
  const again = await t.call("cr:run-start", t.app, p.token);
  assert.equal(again.ok, false);
  assert.equal((await t.call("cr:run-start", t.app, "made-up")).ok, false);
  assert.equal(t.started.length, 1);
});

test("cancel spends the token; unknown agents and folders are refused", async () => {
  const t = setup();
  const p = await t.call("cr:run-prepare", t.app, "E", "ls");
  await t.call("cr:run-cancel", t.app, p.token);
  assert.equal((await t.call("cr:run-start", t.app, p.token)).ok, false);
  assert.match((await t.call("cr:run-prepare", t.app, "A", "ls")).error, /which folder/);
  assert.match((await t.call("cr:run-prepare", t.app, "Z", "ls")).error, /Unknown agent/);
  assert.match((await t.call("cr:run-prepare", t.app, "E", "  ")).error, /Nothing to run/);
  assert.equal(t.started.length, 0);
});

test("copy and open go through their own handlers", async () => {
  const t = setup();
  assert.equal((await t.call("cr:copy", t.app, "abc")).ok, true);
  assert.deepEqual(t.copied, ["abc"]);
  assert.equal((await t.call("cr:run-open", t.app, "abcd1234ef")).ok, true);
  assert.match(t.opened[0][3], /tmux -L crrun attach-session -t '=crrun:=run-abcd1234ef'/);
});

test("Open in Terminal for a lane: its own grouped session on the lanes' server, selecting that lane's window", async () => {
  const t = setup();
  assert.equal((await t.call("cr:lane-open", t.app, "A")).ok, true);
  assert.equal(t.opened[0][3], "do script \"exec /opt/homebrew/bin/tmux new-session -t '=cc' \\\\; select-window -t ':=A' \\\\; set-option destroy-unattached on\"");
  assert.equal((await t.call("cr:lane-open", t.app, "A;rm")).ok, false);
  assert.equal(t.opened.length, 1);
});

// ---------- a run from the phone: Face ID bound to the run's token ----------

const crypto = require("crypto");
const { createAuth } = require("../src/main/phone/auth");
const { RP_ID } = require("./fixtures/phone-host");

// Stands in for @simplewebauthn/server: the "signature" is the challenge; r.uv false = a passkey used without Face ID.
function fakeWebauthn(seen) {
  return {
    generateAuthenticationOptions: async (o) => ({ challenge: crypto.randomBytes(16).toString("base64url"), userVerification: o.userVerification, allowCredentials: o.allowCredentials }),
    async verifyAuthenticationResponse(o) {
      seen.push(o.requireUserVerification);
      const r = o.response || {};
      if (o.credential.id !== r.id || !(await o.expectedChallenge(r.challenge))) throw new Error("bad");
      return { verified: true, authenticationInfo: { newCounter: 1, userVerified: r.uv !== false } };
    },
  };
}

function phoneSetup() {
  const t = setup(), seen = [], clock = { now: Date.now() };
  const store = { data: { phoneCredentials: [{ id: "cred-1", publicKey: "AQID", counter: 0, transports: ["internal"] }] } };
  store.get = (k) => store.data[k]; store.set = (k, v) => { store.data[k] = v; };
  const auth = createAuth({ rpID: RP_ID, store, webauthn: fakeWebauthn(seen), now: () => clock.now, log: () => {} });
  const started = [];
  const { api } = registerRunActions({
    ipc: { handle: (ch, fn) => { t.handlers[ch] = fn; } }, fromApp: (e) => !!e && e.senderFrame === t.app.senderFrame, validKey: (k) => k === "E",
    cwdOf: () => "/Users/j/acme", paneOf: () => "%4", nameOf: (k) => k + " Lane", tmuxBin: "/opt/homebrew/bin/tmux", clipboard: { writeText() {} },
    runner: { start: async (o) => { started.push(o); return { id: "abcd1234ef", status: "running" }; } },
    phoneAuth: () => auth,
  });
  return { ...t, api, auth, started, seen, clock };
}
const assertion = (p, extra = {}) => ({ id: "cred-1", challenge: p.webauthn.challenge, ...extra });

test("phone run: prepare returns the token, the full confirm and a Face ID challenge (user verification required)", async () => {
  const t = phoneSetup();
  const p = await t.api.phoneRunPrepare("E", "git push\n");
  assert.equal(p.ok, true);
  assert.deepEqual([p.command, p.cwd, p.lane, p.risks], ["git push", "/Users/j/acme", "E Lane", ["Pushes or commits code"]]);
  assert.equal(p.webauthn.userVerification, "required");
  assert.match(p.webauthn.challenge, /^[\w-]+$/);
  assert.equal(t.started.length, 0, "prepare runs nothing");
  assert.equal((await t.api.phoneRunPrepare("Z", "ls")).ok, false);
});

test("phone run: starts only with a valid user-verified assertion over THIS token's challenge, once", async () => {
  const t = phoneSetup();
  // no assertion; the failed try spends the token
  let p = await t.api.phoneRunPrepare("E", "ls");
  assert.match((await t.api.phoneRunStart(p.token)).error, /Face ID did not confirm/);
  assert.equal((await t.api.phoneRunStart(p.token, assertion(p))).ok, false);
  // a passkey used without Face ID
  p = await t.api.phoneRunPrepare("E", "ls");
  assert.equal((await t.api.phoneRunStart(p.token, assertion(p, { uv: false }))).ok, false);
  // another run's challenge
  const a = await t.api.phoneRunPrepare("E", "ls"), b = await t.api.phoneRunPrepare("E", "rm -rf build");
  assert.equal((await t.api.phoneRunStart(b.token, assertion(a))).ok, false);
  assert.equal((await t.api.phoneRunStart(a.token, assertion(a))).ok, false, "a's challenge was spent by the wrong try");
  // an unknown passkey, and a sign-in challenge
  p = await t.api.phoneRunPrepare("E", "ls");
  assert.equal((await t.api.phoneRunStart(p.token, { ...assertion(p), id: "cred-9" })).ok, false);
  p = await t.api.phoneRunPrepare("E", "ls");
  const login = await t.auth.loginOptions();
  assert.equal((await t.api.phoneRunStart(p.token, { id: "cred-1", challenge: login.challenge })).ok, false);
  assert.equal(t.started.length, 0);
  // the real thing: runs the text main stored (extra arguments ignored), once
  p = await t.api.phoneRunPrepare("E", "echo hi");
  const r = await t.api.phoneRunStart(p.token, assertion(p), "rm -rf ~");
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(t.started, [{ key: "E", lane: "E Lane", cwd: "/Users/j/acme", command: "echo hi", hand: true, pane: "%4" }]);
  assert.equal((await t.api.phoneRunStart(p.token, assertion(p))).ok, false, "single use");
  assert.ok(t.seen.length > 0 && t.seen.every((x) => x === true), "verified with requireUserVerification");
  assert.equal(t.started.length, 1);
});

test("phone run: 2-minute expiry; a token works only at the door that prepared it", async (tt) => {
  const t = phoneSetup();
  let p = await t.api.phoneRunPrepare("E", "ls");
  assert.equal((await t.call("cr:run-start", t.app, p.token)).ok, false, "a phone token at the Mac's door");
  const m = await t.call("cr:run-prepare", t.app, "E", "ls");
  assert.equal(m.webauthn, undefined, "the Mac's confirm has no Face ID");
  assert.equal((await t.api.phoneRunStart(m.token, { id: "cred-1", challenge: "x" })).ok, false, "a Mac token at the phone's door");
  // Past 2 minutes the token is gone even with a good assertion.
  p = await t.api.phoneRunPrepare("E", "ls");
  const at = Date.now();
  tt.mock.method(Date, "now", () => at + 2 * 60 * 1000 + 1);
  t.clock.now = at + 2 * 60 * 1000 + 1;
  assert.match((await t.api.phoneRunStart(p.token, assertion(p))).error, /expired/);
  assert.equal(t.started.length, 0);
});

test("phone run: no phone door, no phone run; the IPC door has no phone channels", async () => {
  const t = setup();
  assert.equal(Object.keys(t.handlers).some((ch) => /phone/i.test(ch)), false);
  const { api } = registerRunActions({ ipc: { handle() {} }, fromApp: () => true, validKey: () => true,
    cwdOf: () => "/x", nameOf: (k) => k, tmuxBin: "/t", clipboard: {}, runner: {}, phoneAuth: () => null });
  assert.match((await api.phoneRunPrepare("E", "ls")).error, /Phone access is off/);
});

test("reply goes through its own guarded handler to the runner", async () => {
  const replies = [], handlers = {}, app = {};
  registerRunActions({ ipc: { handle: (ch, fn) => { handlers[ch] = fn; } }, fromApp: (e) => e === app, validKey: () => true,
    cwdOf: () => "/x", nameOf: (k) => k, tmuxBin: "/t", clipboard: {}, runner: { reply: async (id, text) => { replies.push([id, text]); return {}; } } });
  assert.deepEqual(await handlers["cr:run-reply"]({}, "abcd1234ef", "y"), { ok: false, error: "Not from the app window." });
  assert.deepEqual(await handlers["cr:run-reply"](app, "abcd1234ef", "y"), { ok: true });
  assert.deepEqual(replies, [["abcd1234ef", "y"]]);
});

test("Run all: one prepare and one token for the group; start passes exactly the commands shown", async () => {
  const t = setup();
  const p = await t.call("cr:run-prepare", t.app, "E", ["node a.mjs\n", "git push"]);
  assert.equal(p.ok, true);
  assert.deepEqual(p.steps, ["node a.mjs", "git push"]);
  assert.deepEqual(p.risks, ["Pushes or commits code"], "risk read over every command");
  assert.equal(t.started.length, 0);
  assert.equal((await t.call("cr:run-start", t.app, p.token)).ok, true);
  assert.deepEqual(t.started, [{ key: "E", lane: "E Lane", cwd: "/Users/j/acme", command: "node a.mjs\ngit push", steps: ["node a.mjs", "git push"], hand: true, pane: "%4" }]);
  assert.match((await t.call("cr:run-prepare", t.app, "E", ["ls"])).error, /Nothing to run/);
  assert.match((await t.call("cr:run-prepare", t.app, "E", ["ls", " "])).error, /Nothing to run/);
});

test("a command with a blank to fill in is flagged at prepare and never starts", async () => {
  const t = setup();
  const p = await t.call("cr:run-prepare", t.app, "E", "echo 'rk_live_PASTE_HERE' >> .env.local");
  assert.equal(p.ok, true);
  assert.deepEqual(p.blanks, ["rk_live_PASTE_HERE"]);
  const r = await t.call("cr:run-start", t.app, p.token);
  assert.equal(r.ok, false);
  assert.match(r.error, /blank to fill in \(rk_live_PASTE_HERE\)/);
  assert.equal(t.started.length, 0);
  const all = await t.call("cr:run-prepare", t.app, "E", ["ls", "export K=YOUR_API_KEY"]);
  assert.deepEqual(all.blanks, ["YOUR_API_KEY"]);
  assert.equal((await t.call("cr:run-start", t.app, all.token)).ok, false);
  assert.equal(t.started.length, 0);
  assert.equal("blanks" in (await t.call("cr:run-prepare", t.app, "E", "ls")), false, "no blanks, no field");
});

test("a path with a space left unquoted is flagged at prepare and never starts; quoted, it runs", async () => {
  const fs = require("fs"), os = require("os"), path = require("path");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cr-spaced-"));
  try {
    fs.mkdirSync(path.join(dir, "Home Server"));
    const script = path.join(dir, "Home Server", "save.sh");
    fs.writeFileSync(script, "true\n");
    const t = setup();
    const p = await t.call("cr:run-prepare", t.app, "E", script);
    assert.deepEqual(p.spaced, [script]);
    const r = await t.call("cr:run-start", t.app, p.token);
    assert.equal(r.ok, false);
    assert.match(r.error, /path with a space is not quoted/);
    assert.equal(t.started.length, 0);
    assert.equal("spaced" in (await t.call("cr:run-prepare", t.app, "E", JSON.stringify(script))), false, "quoted: no flag");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// The menu bar's agent rows (SPEC "Menu bar icon" › Agents): a Terminal already on that lane comes forward.
test("laneOpen brings forward a Terminal already showing that lane, else opens one", async () => {
  const { laneClientTty, focusTtyScript, LANE_CLIENTS_FMT } = require("../src/main/runner");
  const out = "/dev/ttys004\tcc-9\tcc\tB\n/dev/ttys007\tcc\tcc\tE\n/dev/ttys009\tother\t\tE\n";
  assert.equal(laneClientTty(out, "cc", "E"), "/dev/ttys007");
  assert.equal(laneClientTty(out, "cc", "B"), "/dev/ttys004", "a grouped view counts");
  assert.equal(laneClientTty(out, "cc", "A"), null);
  assert.equal(laneClientTty("bad\tcc\tcc\tE", "cc", "E"), null, "a tty that is not a ttys path is never used");
  assert.throws(() => focusTtyScript('/dev/ttys1"; do shell script "x'), /Bad tty/);
  const handlers = {}, scripts = [], asked = [];
  const make = (found) => registerRunActions({
    ipc: { handle: (ch, fn) => { handlers[ch] = fn; } }, runner: {}, fromApp: () => true, validKey: (k) => k === "E", session: "cc", tmuxBin: "/opt/homebrew/bin/tmux",
    tmux: async (a) => { asked.push(a); return out; }, osascript: async (a) => { scripts.push(a.join(" ")); return a.join(" ").includes("tty of t") ? (found ? "found\n" : "none\n") : ""; },
  });
  assert.deepEqual(await make(true).api.laneOpen("E"), { ok: true, reused: true });
  assert.deepEqual(asked[0], ["list-clients", "-F", LANE_CLIENTS_FMT]);
  assert.equal(scripts.length, 1, "no second window");
  scripts.length = 0;
  assert.deepEqual(await make(false).api.laneOpen("E"), { ok: true });
  assert.equal(scripts.length, 2);
  assert.match(scripts[1], /new-session -t '=cc'/);
});

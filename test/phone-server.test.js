"use strict";
const APP = "https://app.example.test"; // a made-up app (config appOrigin)
// The phone door (SPEC "Phone"): sign-in gates every route but the sign-in page and its two ceremonies; sessions
// end at 3 AM Central or after 2 idle hours; writes need the ts.net Origin and X-CR; pairing only inside its window and never after 5
// wrong codes; the code never reaches a log; and every phone route lands on the same function its IPC door calls.
// A bare node server on 127.0.0.1 with stubbed functions and a stubbed passkey library: no Electron, no tmux.
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("http");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { createPhoneServer, chatSummary, COOKIE } = require("../src/main/phone/server");
const { createAuth, PAIR_MS, nextCutoff } = require("../src/main/phone/auth");
const { RP_ID, ORIGIN } = require("./fixtures/phone-host");
const { ROUTES } = require("../src/main/phone/routes");
const { registerActions } = require("../src/main/actions");
const { createStateApi, registerStateIpc } = require("../src/main/state-api");
const { registerRunActions } = require("../src/main/run-actions");
const { createUpdates } = require("../src/main/updates");

// ---------- fakes ----------

function fakeStore(data = {}) { return { data, get: (k) => data[k], set: (k, v) => { data[k] = v; } }; }

// Stands in for @simplewebauthn/server: checks the challenge the way the real one does (through expectedChallenge),
// plus origin and RP ID; a "signature" is just the right challenge.
function fakeWebauthn() {
  const ch = () => crypto.randomBytes(16).toString("base64url");
  return {
    generateRegistrationOptions: async (o) => ({ challenge: ch(), rp: { id: o.rpID }, excludeCredentials: o.excludeCredentials }),
    generateAuthenticationOptions: async (o) => ({ challenge: ch(), rpId: o.rpID, allowCredentials: o.allowCredentials }),
    async verifyRegistrationResponse(o) {
      const r = o.response || {};
      if (o.expectedOrigin !== ORIGIN || o.expectedRPID !== RP_ID || !(await o.expectedChallenge(r.challenge))) throw new Error("bad");
      return { verified: true, registrationInfo: { credential: { id: r.id, publicKey: new Uint8Array([1, 2, 3]), counter: 0, transports: ["internal"] } } };
    },
    async verifyAuthenticationResponse(o) {
      const r = o.response || {};
      if (o.expectedOrigin !== ORIGIN || o.credential.id !== r.id || !(await o.expectedChallenge(r.challenge))) throw new Error("bad");
      return { verified: true, authenticationInfo: { newCounter: 1 } };
    },
  };
}

// Everything printed anywhere while a test runs (the server's and auth's log lines and the console).
function captureLogs() {
  const lines = [], saved = {};
  for (const m of ["log", "error", "warn", "info", "debug"]) { saved[m] = console[m]; console[m] = (...a) => lines.push(a.join(" ")); }
  return { lines, log: (m) => lines.push(String(m)), restore: () => Object.assign(console, saved) };
}

async function setup(t, { api = {}, build, files, shots, macName } = {}) {
  const logs = captureLogs();
  const clock = { now: Date.parse("2027-01-15T15:00:00Z") }; // 9:00 AM Central: the session runs to 3 AM tomorrow
  const store = fakeStore();
  const auth = createAuth({ rpID: RP_ID, store, webauthn: fakeWebauthn(), now: () => clock.now, log: logs.log });
  const server = createPhoneServer({ api, auth, build, files, shots, macName, port: 0, log: logs.log });
  const { port } = await server.listen();
  t.after(() => { server.close(); logs.restore(); });
  return { port, auth, server, store, clock, logs };
}

function request(port, method, p, { headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : Buffer.from(typeof body === "string" ? body : JSON.stringify(body));
    const req = http.request({ host: "127.0.0.1", port, method, path: p,
      headers: { ...(data ? { "Content-Type": "application/json", "Content-Length": data.length } : {}), ...headers } }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        let json = null; try { json = JSON.parse(text); } catch { /* not JSON */ }
        resolve({ status: res.statusCode, headers: res.headers, text, json });
      });
    });
    req.on("error", reject);
    if (data) req.write(data);
    req.end();
  });
}

const page = { Origin: ORIGIN, "X-CR": "1" };
const withSid = (sid, extra = page) => ({ ...extra, Cookie: `${COOKIE}=${sid}` });
const callApi = (ctx, sid, name, args, headers) => request(ctx.port, "POST", "/api/" + name, { headers: headers || withSid(sid), body: { args } });

// Pairs a phone through both ceremonies, returning the session id from the cookie and the whole verify answer.
async function pair(ctx, id = "cred-1") {
  const { code } = ctx.auth.openPairing();
  const o = await request(ctx.port, "POST", "/auth/register", { headers: page, body: { step: "options", code } });
  assert.equal(o.status, 200, o.text);
  const v = await request(ctx.port, "POST", "/auth/register", { headers: page, body: { step: "verify", response: { id, challenge: o.json.challenge } } });
  assert.equal(v.status, 200, v.text);
  const sid = new RegExp(`${COOKIE}=([0-9a-f]+)`).exec(String(v.headers["set-cookie"]))[1];
  return { sid, code, verify: v };
}

// ---------- sign-in gates ----------

test("no session: every API route and the event stream answer 401; the app's files too; the sign-in page is open", async (t) => {
  const ctx = await setup(t, { api: Object.fromEntries(Object.keys(ROUTES).map((n) => [n, () => assert.fail("ran " + n)])) });
  for (const name of [...Object.keys(ROUTES), "runPrepare", "runStart", "pickFiles", "nope"]) {
    const r = await callApi(ctx, null, name, [], page);
    assert.equal(r.status, 401, name);
  }
  assert.equal((await request(ctx.port, "GET", "/api/events")).status, 401);
  // A forged or stale cookie is no session either.
  assert.equal((await callApi(ctx, "a".repeat(64), "snapshot", [])).status, 401);
  assert.equal((await request(ctx.port, "GET", "/api/events", { headers: { Cookie: `${COOKIE}=${"b".repeat(64)}` } })).status, 401);
  for (const f of ["/app.js", "/lib/state.js", "/phone/shim.js", "/phone/phone.js", "/phone/index.html", "/themes/aquarium/scene.js"]) {
    assert.equal((await request(ctx.port, "GET", f)).status, 401, f);
  }
  const home = await request(ctx.port, "GET", "/");
  assert.equal(home.status, 200);
  assert.match(home.text, /Sign in with Face ID/);
  assert.match(home.headers["content-security-policy"], /default-src 'none'/);
  for (const f of ["/phone/signin.js", "/phone/signin.css", "/phone/manifest.webmanifest", "/phone/icon-180.png", "/themes/themes.css", "/themes/studio/tokens.css"]) {
    assert.equal((await request(ctx.port, "GET", f)).status, 200, f);
  }
});

test("X-Forwarded-* never stands in for a session or an origin", async (t) => {
  const ctx = await setup(t, { api: { snapshot: () => ({}) } });
  const fwd = { "X-Forwarded-For": "100.64.0.2", "X-Forwarded-Proto": "https", "X-Forwarded-Host": RP_ID, ...page };
  assert.equal((await callApi(ctx, null, "snapshot", [], fwd)).status, 401);
  const { sid } = await pair(ctx);
  assert.equal((await callApi(ctx, sid, "snapshot", [], { Cookie: `${COOKIE}=${sid}`, "X-CR": "1", "X-Forwarded-Host": RP_ID, "X-Forwarded-Proto": "https" })).status, 403);
});

test("pairing makes a passkey and a session: cookie HttpOnly, Secure, SameSite=Strict, until 3 AM Central; then calls work", async (t) => {
  let got = null;
  const ctx = await setup(t, { api: { snapshot: () => ({ roster: [], hello: 1 }), send: (...a) => { got = a; return { ok: true }; } } });
  const { sid, verify } = await pair(ctx);
  const c = String(verify.headers["set-cookie"]);
  const maxAge = Math.floor((nextCutoff(ctx.clock.now) - ctx.clock.now) / 1000);
  assert.equal(maxAge, 18 * 3600);
  for (const flag of ["HttpOnly", "Secure", "SameSite=Strict", "Path=/", `Max-Age=${maxAge}`]) assert.ok(c.includes(flag), flag);
  assert.match(sid, /^[0-9a-f]{64}$/); // 256 bits
  assert.equal(ctx.store.data.phoneCredentials.length, 1);
  assert.equal(ctx.store.data.phoneCredentials[0].counter, 0);
  assert.ok(!JSON.stringify(ctx.store.data).includes(sid), "the session id is never stored");
  const s = await callApi(ctx, sid, "snapshot", []);
  assert.equal(s.status, 200);
  assert.deepEqual(s.json, { roster: [], hello: 1 });
  const r = await callApi(ctx, sid, "send", ["A", "hi"]);
  assert.deepEqual(r.json, { ok: true });
  assert.deepEqual(got, ["A", "hi"]);
  const home = await request(ctx.port, "GET", "/", { headers: { Cookie: `${COOKIE}=${sid}` } });
  assert.match(home.text, /phone\/shim\.js/); // signed in: the app page
});

test("sign-in with the paired passkey makes a new session; a used challenge never works twice", async (t) => {
  const ctx = await setup(t, { api: { snapshot: () => ({}) } });
  const none = await request(ctx.port, "POST", "/auth/login", { headers: page, body: { step: "options" } });
  assert.deepEqual(none.json, { none: true });
  await pair(ctx, "cred-9");
  const o = await request(ctx.port, "POST", "/auth/login", { headers: page, body: { step: "options" } });
  assert.deepEqual(o.json.allowCredentials.map((c) => c.id), ["cred-9"]);
  const body = { step: "verify", response: { id: "cred-9", challenge: o.json.challenge } };
  const v = await request(ctx.port, "POST", "/auth/login", { headers: page, body });
  assert.equal(v.status, 200);
  const sid = new RegExp(`${COOKIE}=([0-9a-f]+)`).exec(String(v.headers["set-cookie"]))[1];
  assert.equal((await callApi(ctx, sid, "snapshot", [])).status, 200);
  assert.equal(ctx.store.data.phoneCredentials[0].counter, 1);
  assert.equal((await request(ctx.port, "POST", "/auth/login", { headers: page, body })).status, 403, "replayed");
  const unknown = await request(ctx.port, "POST", "/auth/login", { headers: page, body: { step: "verify", response: { id: "other", challenge: "x" } } });
  assert.equal(unknown.status, 403);
});

test("the sign-in log: what the phone says its last Face ID try met, and each verify's outcome; fixed fields only", async (t) => {
  const file = path.join(fs.mkdtempSync(path.join(require("os").tmpdir(), "cr-signin-")), "phone-signin.log");
  const auth = createAuth({ rpID: RP_ID, store: fakeStore(), webauthn: fakeWebauthn(), log: () => {} });
  const server = createPhoneServer({ api: {}, auth, port: 0, log: () => {}, signinLog: file });
  const { port } = await server.listen();
  t.after(() => server.close());
  await pair({ port, auth }, "cred-5");
  const last = { door: "sheet", name: "NotAllowedError", code: "ERROR_PASSTHROUGH_SEE_CAUSE_PROPERTY", ms: 4210.4, age: 61000, app: true, visible: true,
    message: "SECRET-MESSAGE", extra: "SECRET-EXTRA" };
  const o = await request(port, "POST", "/auth/login", { headers: page, body: { step: "options", last } });
  assert.equal(o.status, 200);
  await request(port, "POST", "/auth/login", { headers: page, body: { step: "options", last: { door: "<script>", name: "a b\nc", ms: "x", app: "yes" } } });
  assert.equal((await request(port, "POST", "/auth/login", { headers: page, body: { step: "verify", response: { id: "cred-5", challenge: "wrong" } } })).status, 403);
  assert.equal((await request(port, "POST", "/auth/login", { headers: page, body: { step: "verify", response: { id: "cred-5", challenge: o.json.challenge } } })).status, 200);
  const lines = fs.readFileSync(file, "utf8").trim().split("\n");
  assert.equal(lines.length, 5, lines.join("|"));
  assert.match(lines[0], / Central {2}register verify ok$/);
  assert.match(lines[1], /phone-reported door=sheet name=NotAllowedError code=ERROR_PASSTHROUGH_SEE_CAUSE_PROPERTY promptMs=4210 optionsAgeMs=61000 homeScreenApp=yes visible=yes$/);
  assert.match(lines[2], /phone-reported door=- name=- code=- promptMs=- optionsAgeMs=- homeScreenApp=- visible=-$/);
  assert.match(lines[3], /login verify refused 403$/);
  assert.match(lines[4], /login verify ok$/);
  assert.doesNotMatch(lines.join("\n"), /SECRET|cred-5|script/);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
});

test("the chat log: each transcript push and history answer, by lane, seq range and divider; never an item's text", async (t) => {
  const file = path.join(fs.mkdtempSync(path.join(require("os").tmpdir(), "cr-chat-")), "phone-chat.log");
  const items = [{ kind: "user", text: "SECRET-TEXT", seq: 7 }, { kind: "note", text: "Cleared", divider: true, seq: 9 }];
  const api = { transcriptItems: () => items, transcriptPage: () => ({ items: items.slice(0, 1), more: true, before: 7 }), phoneScrollNote: () => {} };
  const auth = createAuth({ rpID: RP_ID, store: fakeStore(), webauthn: fakeWebauthn(), log: () => {} });
  const server = createPhoneServer({ api, auth, port: 0, log: () => {}, chatLog: file });
  const { port } = await server.listen();
  t.after(() => server.close());
  const { sid } = await pair({ port, auth });
  server.push("transcript", { key: "H", items, reset: true }); // no phone connected: nothing sent, nothing logged
  await new Promise((resolve) => {
    http.get({ host: "127.0.0.1", port, path: "/api/events", headers: { Cookie: `${COOKIE}=${sid}` } }, (res) => {
      res.on("data", (c) => { if (String(c).includes(": open")) { server.push("transcript", { key: "H", items, reset: true }); server.push("transcript", { key: "<b>", items: [], reset: false }); res.destroy(); resolve(); } });
    });
  });
  await callApi({ port }, sid, "transcriptItems", ["H"]);
  await callApi({ port }, sid, "transcriptPage", ["H", 12, 50]);
  // The connection trace: the phone's own "conn" lines land as sent, a scroll line keeps its word, and the Mac says
  // when a stream opened and who ended it.
  assert.equal((await callApi({ port }, sid, "phoneScrollNote", [["conn 16:54:20 probe net snapshot timed-out ms=6001", "H open top=0"]])).status, 204);
  const all = fs.readFileSync(file, "utf8").trim().split("\n");
  const trace = all.filter((l) => / (stream|conn|scroll) /.test(l)).map((l) => l.split(" Central  ")[1]);
  assert.equal(trace[0], "stream open phones=1");
  assert.ok(trace.includes("conn 16:54:20 probe net snapshot timed-out ms=6001"), trace.join("|"));
  assert.ok(trace.includes("scroll H open top=0"), trace.join("|"));
  assert.ok(trace.some((l) => /^stream closed after=\d+s the phone closed it phones=0$/.test(l)), trace.join("|"));
  const lines = all.filter((l) => !/ (stream|conn|scroll) /.test(l));
  assert.equal(lines.length, 4, lines.join("|"));
  assert.match(lines[0], / Central {2}push key=H reset=yes items=2 seq=7-9 dividers=1 last=Cleared@9 phones=1 bytes=\d+$/);
  assert.match(lines[1], /push key=- reset=no items=0 seq=- dividers=0 phones=1/);
  assert.match(lines[2], /answer transcriptItems key=H items=2 seq=7-9 dividers=1 last=Cleared@9$/);
  assert.match(lines[3], /answer transcriptPage key=H before=12 items=1 seq=7-7 dividers=0 more=yes$/);
  assert.doesNotMatch(lines.join("\n"), /SECRET/);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
});

test("an expired session is refused, never refreshed; the event stream closes with it", async (t) => {
  const ctx = await setup(t, { api: { snapshot: () => ({}), activity: () => {} } });
  const { sid } = await pair(ctx);
  const end = nextCutoff(ctx.clock.now);
  // He keeps using it (each tap resets only the 2-hour idle clock) right up to 3 AM.
  while (ctx.clock.now < end - 3600_000) { ctx.clock.now += 3600_000; assert.equal((await callApi(ctx, sid, "activity", [])).status, 204); }
  ctx.clock.now = end - 1000;
  assert.equal((await callApi(ctx, sid, "snapshot", [])).status, 200);
  ctx.clock.now = end; // 3 AM Central, whatever happened in between
  assert.equal((await callApi(ctx, sid, "snapshot", [])).status, 401);
  assert.equal((await request(ctx.port, "GET", "/api/events", { headers: { Cookie: `${COOKIE}=${sid}` } })).status, 401);
});

test("a body over a route's limit is answered 413 with its reason, never a dropped connection (the phone would go offline)", async (t) => {
  const seen = [];
  const ctx = await setup(t, { api: { noteAdd: async (x) => { seen.push(x); return { ok: true }; } } });
  const { sid } = await pair(ctx);
  // The 413 can come back before the upload ends: settle only once both are done, so no write outlives the test.
  const post = (headers, write) => new Promise((resolve, reject) => {
    let answer = null, sent = false;
    const done = () => { if (answer && sent) resolve(answer); };
    const req = http.request({ host: "127.0.0.1", port: ctx.port, method: "POST", path: "/api/noteAdd",
      headers: { ...withSid(sid), "Content-Type": "application/json", ...headers } }, (res) => {
      const c = []; res.on("data", (d) => c.push(d)); res.on("end", () => { answer = { status: res.statusCode, text: Buffer.concat(c).toString() }; done(); });
    });
    req.on("error", reject);
    req.on("finish", () => { sent = true; done(); });
    write(req);
  });
  const body = Buffer.from(JSON.stringify({ args: ["x".repeat(4 << 20)] }));
  const big = await post({ "Content-Length": body.length }, (req) => req.end(body));
  assert.equal(big.status, 413);
  assert.match(big.text, /too large/i);
  const chunked = await post({ "Transfer-Encoding": "chunked" }, (req) => { // no Content-Length: the limit is met mid-stream
    req.write('{"args":["'); for (let i = 0; i < 64; i++) req.write("y".repeat(64 << 10)); req.end('"]}');
  });
  assert.equal(chunked.status, 413);
  assert.match(chunked.text, /too large/i);
  assert.deepEqual(seen, [], "the call never ran");
  assert.equal((await callApi(ctx, sid, "noteAdd", ["Call Dana"])).status, 200, "the server still answers");
});

test("writes need Origin = the ts.net origin and X-CR: 1, on the API and on both ceremonies", async (t) => {
  let ran = 0;
  const ctx = await setup(t, { api: { send: () => { ran++; return { ok: true }; }, answer: () => { ran++; return { ok: true }; } } });
  const { sid } = await pair(ctx);
  const bad = [
    { Cookie: `${COOKIE}=${sid}`, "X-CR": "1" },
    { Cookie: `${COOKIE}=${sid}`, "X-CR": "1", Origin: "https://evil.example" },
    { Cookie: `${COOKIE}=${sid}`, "X-CR": "1", Origin: "http://" + RP_ID },
    { Cookie: `${COOKIE}=${sid}`, "X-CR": "1", Origin: "http://127.0.0.1:4180" },
    { Cookie: `${COOKIE}=${sid}`, Origin: ORIGIN },
    { Cookie: `${COOKIE}=${sid}`, Origin: ORIGIN, "X-CR": "0" },
  ];
  for (const h of bad) {
    assert.equal((await callApi(ctx, sid, "send", ["A", "x"], h)).status, 403, JSON.stringify(h));
    assert.equal((await callApi(ctx, sid, "answer", ["A", "fp", { option: 1 }], h)).status, 403, JSON.stringify(h));
  }
  assert.equal(ran, 0);
  for (const p of ["/auth/register", "/auth/login"]) {
    assert.equal((await request(ctx.port, "POST", p, { headers: { "X-CR": "1" }, body: { step: "options" } })).status, 403, p);
    assert.equal((await request(ctx.port, "POST", p, { headers: { Origin: ORIGIN }, body: { step: "options" } })).status, 403, p);
  }
  assert.equal((await request(ctx.port, "GET", "/api/send", { headers: withSid(sid) })).status, 405);
});

test("pairing is refused outside its window: before the click, after 5 minutes, and after 5 wrong codes", async (t) => {
  const ctx = await setup(t);
  const reg = (code) => request(ctx.port, "POST", "/auth/register", { headers: page, body: { step: "options", code } });
  assert.equal((await reg("ABCDEFGH")).status, 403, "no click, no pairing");

  let { code } = ctx.auth.openPairing();
  assert.match(code, /^[A-HJ-NP-Z2-9]{8}$/);
  ctx.clock.now += PAIR_MS;
  assert.equal((await reg(code)).status, 403, "the window closed after 5 minutes");

  ({ code } = ctx.auth.openPairing());
  const wrong = code.replace(/^./, (c) => (c === "A" ? "B" : "A"));
  for (let i = 0; i < 4; i++) assert.equal((await reg(wrong)).status, 403);
  assert.equal((await reg(code.toLowerCase().slice(0, 4) + " " + code.slice(4))).status, 200, "the right code still works after 4 misses (any case, spaces ok)");

  ({ code } = ctx.auth.openPairing());
  for (let i = 0; i < 5; i++) assert.equal((await reg("WRONG" + i)).status, 403);
  assert.equal((await reg(code)).status, 403, "locked after 5 wrong codes");
  assert.equal(ctx.auth.pairingOpen(), false);

  // A verify with no open window makes nothing, even with a challenge from an earlier window.
  ({ code } = ctx.auth.openPairing());
  const o = await reg(code);
  ctx.clock.now += PAIR_MS;
  const v = await request(ctx.port, "POST", "/auth/register", { headers: page, body: { step: "verify", response: { id: "late", challenge: o.json.challenge } } });
  assert.equal(v.status, 403);
  assert.equal((ctx.store.data.phoneCredentials || []).length, 0);
});

test("one click pairs one phone: the code is spent by a successful pairing", async (t) => {
  const ctx = await setup(t);
  const { code } = await pair(ctx);
  const again = await request(ctx.port, "POST", "/auth/register", { headers: page, body: { step: "options", code } });
  assert.equal(again.status, 403);
});

test("the pairing code and session ids never appear in any log", async (t) => {
  const ctx = await setup(t, { api: { snapshot: () => ({}) } });
  const { code } = ctx.auth.openPairing();
  for (let i = 0; i < 3; i++) await request(ctx.port, "POST", "/auth/register", { headers: page, body: { step: "options", code: code.slice(0, 7) + "X" } });
  await request(ctx.port, "POST", "/auth/register", { headers: page, body: { step: "options", code: "not json" } });
  await request(ctx.port, "POST", "/auth/register", { headers: page, body: "{" + code });
  ctx.auth.forgetAll();
  const { sid, code: code2 } = await pair(ctx);
  await callApi(ctx, sid, "snapshot", []);
  const all = ctx.logs.lines.join("\n");
  for (const secret of [code, code2, sid]) assert.ok(!all.includes(secret), "a secret reached the log");
  assert.ok(ctx.logs.lines.some((l) => /paired/.test(l)), "it does log that a phone paired (without the code)");
});

test("Forget phones removes every passkey and signs every phone out, closing its stream", async (t) => {
  const ctx = await setup(t, { api: { snapshot: () => ({}) } });
  const { sid } = await pair(ctx);
  const ended = new Promise((resolve) => {
    http.get({ host: "127.0.0.1", port: ctx.port, path: "/api/events", headers: { Cookie: `${COOKIE}=${sid}` } }, (res) => {
      assert.equal(res.statusCode, 200);
      assert.match(res.headers["content-type"], /text\/event-stream/);
      let text = "";
      res.on("data", (c) => {
        text += c;
        if (text.includes(": open")) { ctx.server.push("state", { a: 1 }); }
        if (text.includes("event: state")) { assert.match(text, /data: \{"a":1\}/); ctx.auth.forgetAll(); }
      });
      res.on("end", () => resolve(text));
    });
  });
  const text = await ended;
  assert.match(text, /event: state/);
  assert.equal(ctx.store.data.phoneCredentials.length, 0);
  assert.equal((await callApi(ctx, sid, "snapshot", [])).status, 401);
  assert.equal(ctx.server.clients(), 0);
});

test("signed in, files outside the served folders stay unreachable; the desktop page is not served", async (t) => {
  const ctx = await setup(t);
  const { sid } = await pair(ctx);
  const h = { Cookie: `${COOKIE}=${sid}` };
  assert.equal((await request(ctx.port, "GET", "/app.js", { headers: h })).status, 200);
  assert.equal((await request(ctx.port, "GET", "/lib/state.js", { headers: h })).status, 200);
  for (const p of ["/../main/main.js", "/lib/../main/main.js", "/lib/%2e%2e/main/main.js", "/index.html", "/phone/../main/phone/auth.js",
    "/.gitignore", "/main/main.js", "/lib/state.js.map"]) {
    assert.equal((await request(ctx.port, "GET", p, { headers: h })).status, 404, p);
  }
});

// ---------- one function, two doors ----------

function bothDoors() {
  const handlers = {};
  const ipc = { handle: (ch, fn) => { handlers[ch] = fn; }, on: (ch, fn) => { handlers[ch] = fn; } };
  const store = fakeStore({ muted: {}, settings: {}, broadcasts: [] });
  const records = { A: { status: "read" } };
  const validKey = (k) => k === "A";
  const actionsApi = registerActions({
    ipc, composer: { sendText: async () => {}, stop: async () => {}, setMode: async () => ({ ok: true, mode: "auto" }) },
    answerer: { permission: async () => ({ moved: true }), question: async () => ({ moved: true }) },
    fromApp: (e) => !!(e && e.fromApp), validKey, records, isRunning: () => true, transcripts: {}, store,
    setLiveMode: () => {}, requestModel: () => ({}), dialogChanged: () => {}, clearNeeds: () => {},
  });
  const stateApi = createStateApi({ snapshot: () => ({ roster: [] }), validKey, commandReader: { list: () => [] }, cwdOf: () => null,
    itemsOf: () => [], setFocus: () => {}, onActivity: () => {}, records, store, schedulePush: () => {},
    settings: { alertStuck: [true, false], theme: ["studio"], remoteControl: ["on", "off"], remoteControlAgents: null }, afterSetting: () => {},
    chat: { page: () => ({ items: [], more: false, before: null }), search: (q) => ({ query: q, lanes: [] }), today: () => ({ lanes: [] }) },
    push: null });
  registerStateIpc(ipc, stateApi, { fromApp: (e) => !!(e && e.fromApp) });
  const started = [];
  const runApi = registerRunActions({
    ipc, fromApp: (e) => !!(e && e.fromApp), validKey, cwdOf: () => "/Users/j/acme", nameOf: (k) => k + " Lane", tmuxBin: "/opt/homebrew/bin/tmux",
    clipboard: { writeText: () => {} }, osascript: async () => {}, phoneAuth: () => null,
    runner: { start: async (o) => { started.push(o); return { id: "abcd1234ef" }; }, list: async () => [], output: async () => ({}),
      stop: async () => ({}), reply: async () => ({}), get: () => ({}) },
  }).api;
  // An add-on's routes (the table names them; main merges the add-on's functions into runApi): a stand-in registers each
  // one's function and its IPC door, the way an add-on does.
  for (const [name, r] of Object.entries(ROUTES)) {
    if (!/^(phoneP|p)roposal|^link[A-Z]|^phoneLinkRun/.test(name)) continue;
    runApi[name] = async () => ({ ok: true });
    if (r.channel) ipc.handle(r.channel, (e, ...a) => (e && e.fromApp ? runApi[name](...a) : { ok: false, error: "Not from the app window." }));
  }
  const updateApi = createUpdates({ appDir: path.join(__dirname, "no-such-app") }).phoneApi; // phone only: no IPC door
  const shotsApi = require("../src/main/shots").createShots({ dir: path.join(__dirname, "no-such-shots") }).phoneApi; // phone only too
  return { handlers, actionsApi, stateApi, runApi, updateApi, shotsApi, store, records, started };
}
// The object (of the four main hands the phone) that holds a function name.
const ownerOf = (d, name) => [d.stateApi, d.actionsApi, d.runApi, d.updateApi, d.shotsApi].find((o) => name in o);

const SAMPLE = {
  snapshot: [], transcriptItems: ["A"], commands: ["A"], phoneFocus: ["A"], markRead: ["A"], markUnread: ["A"], snooze: ["A"], activity: [], phonePresence: [true, 1000], phoneScrollNote: [["A open top=0"]], setMuted: ["A", true],
  setSetting: ["alertStuck", false], send: ["A", "hello"], stop: ["A"], background: ["A"], clearBox: ["A"], clearLane: ["A"], unholdClear: ["A"], restartAgent: ["A"], reconnectTools: ["A"], setMode: ["A", "acceptEdits"], setModel: ["A", "fable"], setModelPin: ["A", true],
  answer: ["A", "fp1", { option: 2 }], broadcast: ["wrap", "Wrap-up", ["A"]], broadcasts: [], broadcastSeen: ["b1", "A"], attachBlob: ["p.png", "AQID"], transcribe: ["AQID"],
  transcriptPage: ["A", 5, 80], searchChats: ["hello"], dailyRecap: [], robots: [], robotFix: ["com.example.hvac-nightly"], outsideAsk: ["A"], emailDraft: ["01a1ad82-0acd-7ea9-9e73-a1a78fff96b6", false],
  emailDraftStatus: ["01a1ad82-0acd-7ea9-9e73-a1a78fff96b6", false],
  emailSend: ["01a1ad82-0acd-7ea9-9e73-a1a78fff96b6", { hash: "abc123def4567890", bodyHtml: "<p>Hi</p>", save: true }],
  emailDiscard: ["01a1ad82-0acd-7ea9-9e73-a1a78fff96b6", "shorter"],
  browserFrame: ["4242-ledgerly", "v1a2b3c4d", "thumb", null, -1], browserUnwatch: ["4242-ledgerly", "v1a2b3c4d"],
  browserInput: ["4242-ledgerly", "v1a2b3c4d", "T1", { kind: "text", text: "1" }], browserControl: ["4242-ledgerly", "v1a2b3c4d", "T1", true], browserDone: ["4242-ledgerly", "v1a2b3c4d", "T1"],
  deskStatus: [], deskSetLink: ["https://app.example.test/triage-sidebar?token=x"], deskClear: [],
  sidebarChat: ["5f0c2a9e-1b3d-4c5e-8f70-9a1b2c3d4e5f"],
  fileInfo: ["0123456789abcdef0123456789abcdef"], fileText: ["0123456789abcdef0123456789abcdef"],
  selfCheckDismiss: [1762353000000], selfCheckView: [], whatsNew: [], selfCheckRun: [], selfCheckKeeper: ["setup-steps"], claudeAct: ["update"],
  aquariumFed: [], aquariumEat: [{ A: 2 }],
  notes: [], noteAdd: ["Call Dana"], noteEdit: ["n1", "Call Dana back"], noteTick: ["n1"], noteDelete: ["n1"], notePutBack: ["n1"], noteRemove: ["n1"], noteWhen: ["n1", "2026-11-23"], noteFor: ["n1", "A"], noteSend: ["n1", "A", "Look at this"], noteDone: ["n1", "Mailed it"],
  inboxDesk: [], inboxNext: [], inboxDrafts: [], inboxList: [], inboxBatch: ["0a1b2c3d-1111-4222-8333-444455556666"], inboxPeek: ["0a1b2c3d-1111-4222-8333-444455556666"],
  inboxSay: ["hi", null, null], inboxSteps: ["desk"], inboxModel: [null, "fable"], inboxClear: ["0a1b2c3d-1111-4222-8333-444455556666"], inboxStop: [null],
  inboxUpload: [null, "a.png", "AQID"], inboxAnswer: ["m1", "[clear] Clear", ["0a1b2c3d-1111-4222-8333-444455556666"]], inboxAct: ["0a1b2c3d-1111-4222-8333-444455556666", "archive"],
  accountCancel: [], accountDismiss: ["suggest"], accountSignIn: ["me@example.com"], accountAdd: ["new@example.com"], accountSignInCode: ["abc123#def456"], accountSignInCancel: [], phoneAccountPrepare: ["me@example.com"], phoneAccountCheck: ["0123abcd"],
  phoneAccountSwitch: ["0123abcd", { id: "cred-1", challenge: "x" }],
  accountAskAgain: ["A"], accountSkip: ["A", true], accountDisarm: [], phoneAccountArmCheck: ["me@example.com"],
  phoneAccountArm: ["0123abcd", { id: "cred-1", challenge: "x" }],
  phoneRunPrepare: ["A", "ls"], phoneRunStart: ["0123abcd", { id: "cred-1", challenge: "x" }], runCancel: ["0123abcd"], runs: ["A"],
  runOutput: ["abcd1234ef"], runStop: ["abcd1234ef"], runReply: ["abcd1234ef", "y"], runSentFull: ["abcd1234ef"],
  proposals: [], proposalCancel: ["0123abcd"], proposalForget: ["render-invoice-pdfs"], phoneProposalPrepare: ["0a1b2c3d-1111-4222-8333-444455556666", "a".repeat(64)],
  phoneProposalConfirm: ["0123abcd", { id: "cred-1", challenge: "x" }], phoneProposalDecline: ["0a1b2c3d-1111-4222-8333-444455556666", "a".repeat(64)],
  phoneUpdateApply: [], phoneUpdateStatus: [], phoneUpdateFetch: [], phoneUpdateCheck: [], laptopOpen: ["https://acme.ledgerly.example/x"],
  phoneShots: [], phoneShotAct: ["keep", "Screenshot 1.png", false],
  linkSnapshot: ["Laptop"], linkItems: ["A@Laptop"], linkPage: ["A@Laptop", 5, 80], linkSend: ["A@Laptop", "hello"], linkAnswer: ["A@Laptop", "fp1", { option: 2 }], linkMark: ["A@Laptop", "read"], linkUpdate: ["Laptop"], linkUpdateAll: [],
  linkCommands: ["A@Laptop"], linkAttach: ["A@Laptop", "/tmp/uploads/a.png"], linkSetMode: ["A@Laptop", "acceptEdits"], linkSetModel: ["A@Laptop", "opus"], linkRing: ["A@Laptop", "compact"],
  linkEmailDraft: ["A@Laptop", "0a1b2c3d-1111-4222-8333-444455556666", false], linkEmailDraftStatus: ["A@Laptop", "0a1b2c3d-1111-4222-8333-444455556666", false],
  linkEmailSend: ["A@Laptop", "0a1b2c3d-1111-4222-8333-444455556666", { hash: "abc123", bodyHtml: null, save: false }], linkEmailDiscard: ["A@Laptop", "0a1b2c3d-1111-4222-8333-444455556666", "why"],
  phoneLinkRunPrepare: ["A@Laptop", "ls"], phoneLinkRunStart: ["0123abcd", { id: "cred-1", challenge: "x" }], linkRunCancel: ["0123abcd"], linkRuns: ["A@Laptop"],
  linkRunOutput: ["A@Laptop", "abcd1234ef"], linkRunStop: ["A@Laptop", "abcd1234ef"], linkRunReply: ["A@Laptop", "abcd1234ef", "y"],
  pushKey: [], pushSubscribe: [{ endpoint: "https://web.push.apple.com/x", keys: { p256dh: "a", auth: "b" } }], pushUnsubscribe: ["https://web.push.apple.com/x"],
};

test("every phone route runs the very function its IPC door runs, with the same arguments", async (t) => {
  const d = bothDoors();
  // Main hands the phone { ...stateApi, ...actionsApi, ...runApi, ...updateApi, ...shotsApi }: each route name lives in exactly one.
  const main = fs.readFileSync(path.join(__dirname, "..", "src", "main", "main.js"), "utf8");
  assert.match(main, /api: \{ \.\.\.stateApi, \.\.\.actionsApi, \.\.\.runApi, \.\.\.updateApi, \.\.\.shotsApi \}/);
  assert.match(main, /const shotsApi = shots\.phoneApi;/);
  assert.match(main, /const updateApi = updates\.phoneApi;/);
  for (const name of Object.keys(ROUTES)) {
    assert.equal((name in d.stateApi) + (name in d.actionsApi) + (name in d.runApi) + (name in d.updateApi) + (name in d.shotsApi), 1, name);
    // The phone's own alert subscription and open-chat report have no IPC door (the Mac's window never subscribes, and its
    // focus is its own); every other route has one.
    if (ROUTES[name].phoneOnly) { assert.equal(ROUTES[name].channel, undefined, name); assert.ok(/^push[A-Z]|^phone(Focus|Presence|ScrollNote)$|^phoneRun(Prepare|Start)$|^phoneLinkRun(Prepare|Start)$|^phoneAccount(Prepare|Check|Switch|ArmCheck|Arm)$|^phoneUpdate(Apply|Status|Fetch|Check)$|^phoneProposal(Prepare|Confirm|Decline)$|^phoneShot(s|Act)$/.test(name), name); continue; }
    assert.equal(typeof d.handlers[ROUTES[name].channel], "function", `IPC channel ${ROUTES[name].channel} for ${name}`);
  }
  assert.deepEqual(Object.keys(SAMPLE).sort(), Object.keys(ROUTES).sort(), "the sample covers every route");
  // The server reads the same two objects at call time, as main's spread copy holds the same function objects.
  const api = new Proxy({}, { get: (_, k) => (ownerOf(d, k) || {})[k] });
  const ctx = await setup(t, { api });
  const { sid } = await pair(ctx);
  for (const [name, route] of Object.entries(ROUTES)) {
    const owner = ownerOf(d, name), real = owner[name], calls = [];
    owner[name] = (...a) => { calls.push(a.map((x) => (x instanceof Uint8Array ? [...x] : x))); return route.oneWay ? undefined : { ok: true, from: name }; };
    try {
      if (route.phoneOnly) {
        const viaPhone = await callApi(ctx, sid, name, SAMPLE[name]);
        assert.equal(calls.length, 1, name);
        assert.deepEqual(calls[0], SAMPLE[name], name);
        if (route.oneWay) assert.equal(viaPhone.status, 204, name); else assert.deepEqual(viaPhone.json, { ok: true, from: name });
        continue;
      }
      const ipcArgs = name === "attachBlob" ? ["p.png", new Uint8Array([1, 2, 3])] : name === "transcribe" ? [new Uint8Array([1, 2, 3])] : SAMPLE[name];
      const viaIpc = await d.handlers[route.channel]({ fromApp: true }, ...ipcArgs);
      const viaPhone = await callApi(ctx, sid, name, SAMPLE[name]);
      assert.equal(calls.length, 2, name);
      assert.deepEqual(calls[1], calls[0], name);
      if (route.oneWay) assert.equal(viaPhone.status, 204, name);
      else { assert.deepEqual(viaIpc, { ok: true, from: name }); assert.deepEqual(viaPhone.json, viaIpc, name); }
    } finally { owner[name] = real; }
  }
});

test("the answer door keeps its app-window check on IPC; the phone's door is its session", async (t) => {
  const d = bothDoors();
  let ran = 0;
  const real = d.actionsApi.answer;
  d.actionsApi.answer = (...a) => { ran++; return real(...a); };
  assert.deepEqual(await d.handlers["cr:answer"]({ fromApp: false }, "A", "fp", { option: 1 }), { ok: false, error: "Not from the app window." });
  assert.equal(ran, 0);
  assert.deepEqual(await d.handlers["cr:answer"]({ fromApp: true }, "A", "fp", { option: 1 }), { ok: true, moved: true });
  assert.equal(ran, 1);
});

test("the phone's email Send and Discard need the signed-in session and checked args", async (t) => {
  const ran = [];
  const api = { emailSend: async (...a) => { ran.push(a); return { ok: true, sentId: "m-1" }; }, emailDiscard: async (...a) => { ran.push(a); return { ok: true }; } };
  const ctx = await setup(t, { api });
  const ID = "01a1ad82-0acd-7ea9-9e73-a1a78fff96b6", opts = { hash: "abc123def4567890", bodyHtml: null, save: false };
  assert.equal((await callApi(ctx, null, "emailSend", [ID, opts], page)).status, 401, "no session");
  assert.equal((await callApi(ctx, null, "emailDiscard", [ID, "x"], page)).status, 401, "no session");
  assert.equal(ran.length, 0);
  const { sid } = await pair(ctx);
  assert.equal((await callApi(ctx, sid, "emailSend", ["--eval", opts])).status, 400);
  assert.equal((await callApi(ctx, sid, "emailSend", [ID, { hash: 1 }])).status, 400);
  assert.equal(ran.length, 0);
  assert.deepEqual((await callApi(ctx, sid, "emailSend", [ID, opts])).json, { ok: true, sentId: "m-1" });
  assert.deepEqual((await callApi(ctx, sid, "emailDiscard", [ID, "warmer"])).json, { ok: true });
  assert.deepEqual(ran, [[ID, opts], [ID, "warmer"]]);
});

test("the phone cannot reach the Mac's Run door, Open in Terminal, the Mac's file picker, paths, the clipboard, pairing, or the Mac's settings", async (t) => {
  for (const name of ["runPrepare", "runStart", "runOpen", "laneOpen", "copy", "pickFiles", "attachPath", "pairPhone", "forgetPhones", "phones", "forgetPhone", "focus", "selfCheckReviewed", "selfCheckDetails", "robotLogs", "accountPrepare", "accountSwitch", "accountArmFlush"]) {
    assert.ok(!(name in ROUTES), name);
  }
  const d = bothDoors();
  const ctx = await setup(t, { api: { ...d.stateApi, ...d.actionsApi, ...d.runApi } });
  const { sid } = await pair(ctx);
  // The Mac's token-only start and Open in Terminal are in the object main hands the phone, but no route reaches them.
  const prep = await d.runApi.runPrepare("A", "ls");
  for (const [n, a] of [["runStart", [prep.token]], ["runOpen", ["abcd1234ef"]], ["runPrepare", ["A", "ls"]], ["copy", ["x"]]]) {
    assert.equal((await callApi(ctx, sid, n, a)).status, 404, n);
  }
  assert.equal(d.started.length, 0);
  for (const [n, v] of [["theme", "studio"], ["layout", { panes: [], focused: null }], ["phoneServer", false], ["railWidth", 300]]) {
    assert.equal((await callApi(ctx, sid, "setSetting", [n, v])).status, 400, n);
  }
  assert.equal((await callApi(ctx, sid, "setSetting", ["alertStuck", false])).status, 204);
  assert.equal(d.store.data.settings.alertStuck, false);
  // Remote Control (SPEC "Remote Control"): one switch on both doors; the agents' map is checked key by key.
  assert.equal((await callApi(ctx, sid, "setSetting", ["remoteControl", "off"])).status, 204);
  assert.equal(d.store.data.settings.remoteControl, "off");
  await callApi(ctx, sid, "setSetting", ["remoteControl", "sometimes"]);
  assert.equal(d.store.data.settings.remoteControl, "off");
  await callApi(ctx, sid, "setSetting", ["remoteControlAgents", { A: "on" }]);
  assert.deepEqual(d.store.data.settings.remoteControlAgents, { A: "on" });
  for (const bad of [{ nope: "on" }, { A: "yes" }, ["A"], null, "on"]) await callApi(ctx, sid, "setSetting", ["remoteControlAgents", bad]);
  assert.deepEqual(d.store.data.settings.remoteControlAgents, { A: "on" }, "an unknown agent, another word or another shape changes nothing");
  await callApi(ctx, sid, "setSetting", ["remoteControlAgents", {}]);
  assert.deepEqual(d.store.data.settings.remoteControlAgents, {});
  assert.equal((await callApi(ctx, sid, "attachPath", ["/etc/passwd"])).status, 404);
  // A real read through the shared function: markRead on the phone marks the same record the window would.
  d.records.A = { status: "unread" };
  assert.equal((await callApi(ctx, sid, "markRead", ["A"])).status, 204);
  assert.equal(d.records.A.status, "read");
});

test("every theme's files resolve through the phone server, as the phone page asks for them", async (t) => {
  const Themes = require("../src/lib/themes");
  const ctx = await setup(t);
  const { sid } = await pair(ctx);
  const h = { Cookie: `${COOKIE}=${sid}` };
  // The page lives at "/", so the renderer's relative paths resolve from the site root.
  const url = (rel) => new URL(rel, "https://x/").pathname;
  for (const th of Themes.THEMES) {
    const a = Themes.assets(th.id);
    for (const rel of [a.tokens, a.css, a.scene].filter(Boolean)) {
      const r = await request(ctx.port, "GET", url(rel), { headers: h });
      assert.equal(r.status, 200, `${th.id}: ${rel}`);
      assert.match(r.headers["content-type"], rel.endsWith(".css") ? /text\/css/ : /text\/javascript/, rel);
    }
    // Colors paint the sign-in page too: tokens need no session.
    assert.equal((await request(ctx.port, "GET", url(a.tokens))).status, 200, `${th.id} tokens before sign-in`);
    // A scene's own loads (scene.js asks for them relative to the page).
    if (a.scene) {
      const src = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", a.scene), "utf8");
      for (const m of src.matchAll(/load\("([^"]+)"\)/g)) {
        assert.equal((await request(ctx.port, "GET", url(m[1]), { headers: h })).status, 200, `${th.id} scene loads ${m[1]}`);
      }
    }
  }
  // The registry's stylesheet imports every theme's tokens by a path the server answers.
  const css = await request(ctx.port, "GET", "/themes/themes.css");
  const imports = [...css.text.matchAll(/^@import\s+url\("([^"]+)"\)/gm)];
  assert.equal(imports.length, Themes.THEMES.length);
  for (const m of imports) {
    assert.equal((await request(ctx.port, "GET", new URL(m[1], "https://x/themes/themes.css").pathname)).status, 200, m[1]);
  }
});

// ---------- the Assistant's desk ----------

test("desk calls on the phone: signed-in session, the ts.net Origin and X-CR, else nothing runs; the link reaches the Mac's desk and never comes back", async (t) => {
  const TOKEN = "Zq3vK9xT_w2-LmP8rNs4bYc7HdE1fGh5JkA0uVoWiXy";
  const LINK = `https://app.example.test/triage-sidebar?token=${TOKEN}`;
  // A stand-in for an add-on's desk (state-api's `desk`: view, status, setLink, clear); the real one is its add-on's test.
  let link = null;
  const desk = { view: () => ({ set: !!link }), status: () => ({ set: !!link, masked: link ? "••••••••••••" : null, origin: APP }),
    setLink: async (text) => { link = text; return { ok: true }; }, clear: () => { link = null; return { ok: true }; } };
  let pushed = 0;
  const d = bothDoors();
  const stateApi = createStateApi({ snapshot: () => ({ desk: desk.view() }), validKey: () => true, commandReader: { list: () => [] }, cwdOf: () => null,
    itemsOf: () => [], setFocus() {}, onActivity() {}, records: {}, store: d.store, schedulePush() { pushed++; }, settings: {}, afterSetting() {},
    chat: { page() {}, search() {}, today() {} }, push: null, desk });
  const ctx = await setup(t, { api: stateApi });
  const NAMES = ["deskStatus", "deskSetLink", "deskClear"];
  for (const n of NAMES) assert.ok(ROUTES[n] && !ROUTES[n].passive && !ROUTES[n].phoneOnly, n);

  // No session: 401, and nothing ran.
  for (const n of NAMES) assert.equal((await callApi(ctx, null, n, n === "deskSetLink" ? [LINK] : [], page)).status, 401, n);
  assert.equal(desk.view().set, false);
  const { sid } = await pair(ctx);
  // A session without the page's Origin or X-CR: 403, and nothing ran.
  const bad = [{ Cookie: `${COOKIE}=${sid}`, "X-CR": "1" }, { Cookie: `${COOKIE}=${sid}`, "X-CR": "1", Origin: "https://evil.example" },
    { Cookie: `${COOKIE}=${sid}`, Origin: ORIGIN }];
  for (const h of bad) for (const n of NAMES) assert.equal((await callApi(ctx, sid, n, n === "deskSetLink" ? [LINK] : [], h)).status, 403, `${n} ${JSON.stringify(h)}`);
  assert.equal(desk.view().set, false);
  assert.equal(pushed, 0);
  assert.equal((await request(ctx.port, "GET", "/api/deskStatus", { headers: withSid(sid) })).status, 405);
  // Not a string, or too long: refused before anything runs.
  assert.equal((await callApi(ctx, sid, "deskSetLink", [{ token: TOKEN }])).status, 400);
  assert.equal((await callApi(ctx, sid, "deskSetLink", ["x".repeat(5000)])).status, 400);

  // Signed in from the page: no link yet; the paste is saved on the Mac (pushing a snapshot); only dots come back.
  assert.equal(ROUTES.deskUrl, undefined, "no route hands the token to a page");
  assert.deepEqual((await callApi(ctx, sid, "deskStatus", [])).json, { set: false, masked: null, origin: APP });
  const saved = await callApi(ctx, sid, "deskSetLink", [LINK]);
  assert.equal(saved.status, 200);
  assert.equal(saved.json.ok, true);
  assert.ok(!saved.text.includes(TOKEN), "the token never comes back from Settings");
  assert.equal(pushed, 1);
  assert.equal(desk.view().set, true);
  assert.equal(link, LINK, "the whole link, once, to the Mac's desk");
  const st = await callApi(ctx, sid, "deskStatus", []);
  assert.deepEqual(st.json, { set: true, masked: "••••••••••••", origin: APP });
  assert.ok(!(await callApi(ctx, sid, "snapshot", [])).text.includes(TOKEN), "the snapshot carries only set");
  const cleared = await callApi(ctx, sid, "deskClear", []);
  assert.deepEqual(cleared.json, { ok: true });
  assert.equal(desk.view().set, false);
  assert.ok(!ctx.logs.lines.join("\n").includes(TOKEN), "no log line holds the token");
});

test("the phone page frames only itself, and is framed by nothing", async (t) => {
  const ctx = await setup(t);
  const csp = (await request(ctx.port, "GET", "/")).headers["content-security-policy"];
  assert.match(csp, /; frame-src 'self';/, "its one frame: the Page view of a file");
  assert.match(csp, /frame-ancestors 'none'/);
});

test("GET /api/file/<id>?page=1: an HTML file as the page, its scripts on, framable by this page only; nothing else is ever framed", async (t) => {
  const { createChatFiles } = require("../src/main/chatfiles");
  const CF = require("../src/lib/chatfiles");
  const home = fs.realpathSync.native(fs.mkdtempSync(path.join(require("os").tmpdir(), "cr-files-page-")));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  fs.writeFileSync(path.join(home, "page.html"), "<h1>Hi</h1><script>alert(1)</script>");
  fs.writeFileSync(path.join(home, "pic.svg"), "<svg onload=alert(1)>");
  fs.writeFileSync(path.join(home, "report.pdf"), "%PDF-1.4 fake");
  const files = createChatFiles({ home });
  const id = (name) => /\[cr-file:([0-9a-f]{32})\]/.exec(files.rewrite(`Here.\n[file:${path.join(home, name)}]`))[1];
  const html = id("page.html"), svg = id("pic.svg"), pdf = id("report.pdf");
  const ctx = await setup(t, { files });
  assert.equal((await request(ctx.port, "GET", `/api/file/${html}?page=1`)).status, 401, "a signed-in session only");
  const { sid } = await pair(ctx);
  const get = (p, dest) => request(ctx.port, "GET", p, { headers: { Cookie: `${COOKIE}=${sid}`, ...(dest ? { "Sec-Fetch-Dest": dest } : {}) } });
  const r = await get(`/api/file/${html}?page=1`, "iframe");
  assert.equal(r.status, 200);
  assert.equal(r.headers["content-type"], "text/html; charset=utf-8");
  assert.equal(r.headers["content-security-policy"], `${CF.PAGE_CSP}; frame-ancestors 'self'`);
  assert.match(r.headers["content-security-policy"], /^sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline';/, "its own scripts run on the phone (ruled 2026-12-11)");
  assert.equal(r.headers["x-content-type-options"], "nosniff");
  assert.match(r.headers["content-disposition"], /^inline;/);
  // Not an HTML file: the plain answer, never framed.
  for (const other of [svg, pdf]) {
    const o = await get(`/api/file/${other}?page=1`);
    assert.notEqual(o.headers["content-type"], "text/html; charset=utf-8");
    assert.match(o.headers["content-security-policy"], /frame-ancestors 'none'/);
  }
  // The file without ?page=1 is still plain text, never framed.
  const plain = await get(`/api/file/${html}`);
  assert.equal(plain.headers["content-type"], "text/plain; charset=utf-8");
  assert.match(plain.headers["content-security-policy"], /frame-ancestors 'none'/);
  // A request made for a frame is refused everywhere else: the page itself, a file, a download, an asset.
  for (const dest of ["iframe", "frame", "embed", "object"]) {
    for (const p of ["/", "/phone/", `/api/file/${html}`, `/api/file/${html}?dl=1`, `/api/file/${html}?page=1&x=1`, `/api/file/${pdf}`, "/phone/phone.js"]) {
      assert.equal((await get(p, dest)).status, 404, `${dest} ${p}`);
    }
  }
  assert.equal((await get("/", "document")).status, 200);
});

// ---------- updates ----------

test("the phone page is stamped with the id of the code it is served; the sign-in page and a bad id are not", async (t) => {
  let id = "76c1b5553d520c84";
  const ctx = await setup(t, { api: { snapshot: () => ({}) }, build: () => id });
  assert.doesNotMatch((await request(ctx.port, "GET", "/")).text, /cr-build/); // signed out: the sign-in page
  const { sid } = await pair(ctx);
  const home = () => request(ctx.port, "GET", "/", { headers: { Cookie: `${COOKIE}=${sid}` } });
  let r = await home();
  assert.equal(r.status, 200);
  assert.equal(r.headers["cache-control"], "no-store");
  assert.match(r.text, /<meta name="cr-build" content="76c1b5553d520c84">/);
  assert.match(r.text, /<meta name="cr-zone" content="America\/Chicago">/); // the Mac's zone, for lib/central.js
  assert.match(r.text, /phone\/shim\.js/);
  id = "\"><script>x</script>";
  assert.match((await home()).text, /<meta name="cr-build" content="">/);
  id = null; // a dev run: no stamp
  assert.match((await home()).text, /<meta name="cr-build" content="">/);
});

test("the phone's Update: signed-in session, the ts.net Origin and X-CR; refused with nothing pending; one relaunch however many taps", async (t) => {
  const St = require("../src/lib/stamp");
  const os = require("os");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cr-upd-route-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const stamp = (over = {}) => St.makeStamp({ "main/main.js": "m1", "renderer/app.js": "a1", "package.json": "k1", ...over }, 1);
  const a = stamp();
  fs.writeFileSync(path.join(dir, "build.json"), JSON.stringify(a));
  const timers = { q: [], setTimeout(fn) { this.q.push(fn); }, clearTimeout() {} };
  let relaunched = 0, veils = 0;
  const u = createUpdates({ appDir: dir, loaded: () => ["main/main.js"], timers, relaunch: () => relaunched++, onRelaunching: () => veils++ });
  const ctx = await setup(t, { api: u.phoneApi });
  // No session: 401, nothing runs.
  assert.equal((await request(ctx.port, "POST", "/api/phoneUpdateApply", { headers: page, body: { args: [] } })).status, 401);
  const { sid } = await pair(ctx);
  // Not from the phone page: 403 (no X-CR, another origin).
  assert.equal((await callApi(ctx, sid, "phoneUpdateApply", [], { Origin: ORIGIN, Cookie: `${COOKIE}=${sid}` })).status, 403);
  assert.equal((await callApi(ctx, sid, "phoneUpdateApply", [], { Origin: "https://evil.example", "X-CR": "1", Cookie: `${COOKIE}=${sid}` })).status, 403);
  assert.equal((await callApi(ctx, sid, "phoneUpdateApply", ["extra"])).status, 400);
  // Nothing pending on the Mac: refused.
  let r = await callApi(ctx, sid, "phoneUpdateApply", []);
  assert.equal(r.status, 200);
  assert.equal(r.json.ok, false);
  // Main is newer: the relaunch starts once; a second tap (or the Mac's button) joins it.
  fs.writeFileSync(path.join(dir, "build.json"), JSON.stringify(stamp({ "main/main.js": "m2" })));
  u.check(); u.check();
  const [r1, r2] = await Promise.all([callApi(ctx, sid, "phoneUpdateApply", []), callApi(ctx, sid, "phoneUpdateApply", [])]);
  assert.deepEqual([r1.json.ok, r2.json.ok], [true, true]);
  assert.equal([r1, r2].filter((x) => x.json.already).length, 1);
  assert.equal(r1.json.run, a.id);
  assert.equal(u.apply().already, true);
  assert.equal(veils, 1);
  while (timers.q.length) timers.q.shift()(); // the veil's wait, then its 1.2 s
  assert.equal(relaunched, 1);
  // The wait's poll: passive (never his activity) and answers the running main's id.
  r = await callApi(ctx, sid, "phoneUpdateStatus", [], { ...withSid(sid), "X-CR-Auto": "1" });
  assert.equal(r.json.run, a.id);
});

test("the mail door reaches the server: the door hands on what main gives it, under the server's own name", () => {
  const read = (f) => fs.readFileSync(path.join(__dirname, "..", "src", "main", f), "utf8");
  assert.match(read("phone/door.js"), /function createPhoneDoor\(\{[^)]*\bmailDoor = null\b/);
  assert.match(read("phone/door.js"), /createPhoneServer\(\{[^)]*\bmailDoor\b/);
  assert.match(read("phone/server.js"), /function createPhoneServer\(\{[^\n]*\bmailDoor = null\b/);
  assert.match(read("main.js"), /createPhoneDoor\(\{[\s\S]{0,400}\bmailDoor: sidebar && MailMain\.door\(sidebar\)/);
});

test("every other route keeps frame-ancestors 'none': /phone/, the sign-in page, a 401, signed-in files", async (t) => {
  const ctx = await setup(t, { api: { snapshot: () => ({}) } });
  for (const p of ["/phone/", "/phone", "/", "/phone/signin.js", "/api/events", "/mail/probe", "/mail"]) {
    const r = await request(ctx.port, "GET", p);
    assert.match(r.headers["content-security-policy"], /frame-ancestors 'none'/, p);
    assert.doesNotMatch(r.headers["content-security-policy"], /frame-ancestors [^;]*https?:/, p);
  }
  const { sid } = await pair(ctx);
  for (const p of ["/phone/", "/", "/app.js"]) {
    const r = await request(ctx.port, "GET", p, { headers: { Cookie: `${COOKIE}=${sid}` } });
    assert.equal(r.status, 200, p);
    assert.match(r.headers["content-security-policy"], /frame-ancestors 'none'/, p);
  }
  const call = await callApi(ctx, sid, "snapshot", []);
  assert.match(call.headers["content-security-policy"], /frame-ancestors 'none'/);
});

// ---------- screenshots (SPEC "Screenshots" › Phone) ----------

test("GET /api/shot/<t|f>/<0|1>/<name>: a signed-in session only, the bare name checked by main, safe headers", async (t) => {
  const { createShots } = require("../src/main/shots");
  const root = fs.mkdtempSync(path.join(require("os").tmpdir(), "cr-shots-srv-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, "Screenshots");
  fs.mkdirSync(path.join(dir, "Keep"), { recursive: true });
  fs.writeFileSync(path.join(dir, "Shot 1.png"), "PNGDATA");
  fs.writeFileSync(path.join(dir, "Keep", "clip.mov"), "MOVDATA");
  fs.writeFileSync(path.join(root, "secret.png"), "SECRET");
  fs.symlinkSync(path.join(root, "secret.png"), path.join(dir, "link.png"));
  const img = { isEmpty: () => false, toJPEG: () => Buffer.from("THUMB"), resize: () => img };
  const shots = createShots({ dir, nativeImage: { createThumbnailFromPath: async () => img } });
  const ctx = await setup(t, { shots });
  assert.equal((await request(ctx.port, "GET", "/api/shot/f/0/Shot%201.png")).status, 401);
  const { sid } = await pair(ctx);
  const get = (p) => request(ctx.port, "GET", p, { headers: { Cookie: `${COOKIE}=${sid}` } });
  const f = await get("/api/shot/f/0/Shot%201.png");
  assert.equal(f.status, 200);
  assert.equal(f.text, "PNGDATA");
  assert.equal(f.headers["content-type"], "image/png");
  assert.equal(f.headers["x-content-type-options"], "nosniff");
  assert.match(f.headers["content-security-policy"], /frame-ancestors 'none'; sandbox/);
  assert.equal(f.headers["content-disposition"], "inline; filename*=UTF-8''Shot%201.png");
  assert.equal(f.headers["cache-control"], "private, no-store");
  const th = await get("/api/shot/t/0/Shot%201.png?at=5");
  assert.equal(th.status, 200);
  assert.equal(th.text, "THUMB");
  assert.equal(th.headers["content-type"], "image/jpeg");
  assert.equal(th.headers["cache-control"], "private, max-age=86400");
  const v = await get("/api/shot/f/1/clip.mov");
  assert.equal(v.text, "MOVDATA");
  assert.equal(v.headers["content-type"], "video/quicktime");
  // Wrong folder, outside it, a link, a hidden name, bad encoding, an unknown kind: 404. A POST: 405.
  for (const p of ["/api/shot/f/1/Shot%201.png", "/api/shot/f/0/..%2Fsecret.png", "/api/shot/f/0/link.png", "/api/shot/f/0/.x.png",
    "/api/shot/f/0/%E0%A4%A.png", "/api/shot/f/0/a.txt", "/api/shot/x/0/Shot%201.png", "/api/shot/f/2/Shot%201.png"]) {
    assert.equal((await get(p)).status, 404, p);
  }
  assert.equal((await request(ctx.port, "POST", "/api/shot/f/0/Shot%201.png", { headers: withSid(sid), body: {} })).status, 405);
});

// ---------- files in chat (SPEC "Files in chat") ----------

test("GET /api/file/<id>: a signed-in session only (never the mail sidebar's key), re-checked now, with safe headers", async (t) => {
  const { createChatFiles } = require("../src/main/chatfiles");
  const home = fs.realpathSync.native(fs.mkdtempSync(path.join(require("os").tmpdir(), "cr-files-srv-")));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  fs.writeFileSync(path.join(home, "report.pdf"), "%PDF-1.4 fake");
  fs.writeFileSync(path.join(home, "page.html"), "<script>alert(1)</script>");
  fs.writeFileSync(path.join(home, "pic.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  const files = createChatFiles({ home });
  const id = (name) => /\[cr-file:([0-9a-f]{32})\]/.exec(files.rewrite(`Here.\n[file:${path.join(home, name)}]`))[1];
  const pdf = id("report.pdf"), html = id("page.html"), png = id("pic.png");
  const ctx = await setup(t, { files });
  // No session: 401, whatever key it carries.
  for (const h of [{}, { "X-CR-Key": "k".repeat(43) }]) assert.equal((await request(ctx.port, "GET", `/api/file/${pdf}`, { headers: h })).status, 401);
  assert.equal((await request(ctx.port, "GET", `/api/file/${pdf}?key=${"k".repeat(43)}`)).status, 401);
  const { sid } = await pair(ctx);
  const get = (p) => request(ctx.port, "GET", p, { headers: { Cookie: `${COOKIE}=${sid}` } });
  const r = await get(`/api/file/${pdf}`);
  assert.equal(r.status, 200);
  assert.equal(r.text, "%PDF-1.4 fake");
  assert.equal(r.headers["content-type"], "application/pdf");
  assert.equal(r.headers["x-content-type-options"], "nosniff");
  assert.match(r.headers["content-disposition"], /^inline; filename="report\.pdf"; filename\*=UTF-8''report\.pdf$/);
  assert.match(r.headers["content-security-policy"], /frame-ancestors 'none'/);
  assert.equal(r.headers["cache-control"], "private, no-store");
  // HTML goes out as plain text, sandboxed; ?dl=1 is an attachment.
  const h = await get(`/api/file/${html}?dl=1`);
  assert.equal(h.status, 200);
  assert.equal(h.headers["content-type"], "text/plain; charset=utf-8");
  assert.match(h.headers["content-disposition"], /^attachment;/);
  assert.match(h.headers["content-security-policy"], /^sandbox; default-src 'none'/);
  const i = await get(`/api/file/${png}`);
  assert.equal(i.headers["content-type"], "image/png");
  assert.match(i.headers["content-security-policy"], /^sandbox;/);
  // Unknown id, a malformed one, and a POST.
  assert.equal((await get(`/api/file/${"0".repeat(32)}`)).status, 404);
  assert.equal((await get(`/api/file/../../etc/passwd`)).status, 404);
  assert.equal((await request(ctx.port, "POST", `/api/file/${pdf}`, { headers: withSid(sid), body: {} })).status, 405);
  // Re-checked at serve time: deleted → 404; swapped for a symlink to a key file → 404.
  fs.rmSync(path.join(home, "report.pdf"));
  assert.equal((await get(`/api/file/${pdf}`)).status, 404);
  fs.mkdirSync(path.join(home, ".ssh"));
  fs.writeFileSync(path.join(home, ".ssh", "id_ed25519"), "PRIVATE");
  fs.rmSync(path.join(home, "pic.png"));
  fs.symlinkSync(path.join(home, ".ssh", "id_ed25519"), path.join(home, "pic.png"));
  const s2 = await get(`/api/file/${png}`);
  assert.equal(s2.status, 404);
  assert.ok(!s2.text.includes("PRIVATE"));
  // Nothing logged names a file.
  assert.ok(!ctx.logs.lines.join("\n").includes(home), "no log line holds a path");
});

test("chat log names a long account-switch divider (a 31-character label was logged as -)", () => {
  const items = [{ kind: "note", text: "Switched to janedoe@", divider: true, seq: 4 }];
  assert.match(chatSummary(items), /last=Switched_to_janedoe@@4$/);
  assert.match(chatSummary([{ kind: "note", text: "<b>x</b>", divider: true, seq: 5 }]), /last=-@5$/);
});

test("the sign-in page names the Mac from config macName, escaped; unset or bad = an empty line the page hides", async (t) => {
  const page = async (macName) => (await request((await setup(t, { macName })).port, "GET", "/")).text;
  assert.match(await page("Work Mac Mini"), /<h1>Switchboard<\/h1>\s*<span class="si-sub">Work Mac Mini<\/span>/);
  assert.match(await page("Sam's Mac"), /<span class="si-sub">Sam&#39;s Mac<\/span>/);
  for (const bad of [undefined, "", "<b>x</b>", "a&b", "x".repeat(41), 7, "$&"]) assert.match(await page(bad), /<span class="si-sub"><\/span>/, String(bad));
  const fs = require("fs"), path = require("path"), dir = path.join(__dirname, "..", "src", "phone");
  assert.match(fs.readFileSync(path.join(dir, "signin.html"), "utf8"), /<span class="si-sub"><\/span>/, "the page ships with no name of its own");
  assert.match(fs.readFileSync(path.join(dir, "signin.css"), "utf8"), /\.si-sub:empty \{ display: none; \}/);
});

test("a failed pairing is reported to the sign-in log at once; fixed fields only", async (t) => {
  const file = path.join(fs.mkdtempSync(path.join(require("os").tmpdir(), "cr-signin-")), "phone-signin.log");
  const auth = createAuth({ rpID: RP_ID, store: fakeStore(), webauthn: fakeWebauthn(), log: () => {} });
  const server = createPhoneServer({ api: {}, auth, port: 0, log: () => {}, signinLog: file });
  const { port } = await server.listen();
  t.after(() => server.close());
  const r = await request(port, "POST", "/auth/register", { headers: page, body: { step: "report", last: { door: "pair", name: "NotAllowedError", code: "", ms: 9000, age: 0, app: true, visible: false, message: "SECRET" } } });
  assert.equal(r.status, 200);
  assert.equal((await request(port, "POST", "/auth/register", { body: { step: "report", last: { door: "pair" } } })).status, 403, "only from the page");
  const lines = fs.readFileSync(file, "utf8").trim().split("\n");
  assert.equal(lines.length, 1, lines.join("|"));
  assert.match(lines[0], /phone-reported door=pair name=NotAllowedError code=- promptMs=9000 optionsAgeMs=0 homeScreenApp=yes visible=no$/);
  assert.doesNotMatch(lines[0], /SECRET/);
});

test("a phone's browser guides to the Home Screen app; only a deep link may sign in there", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "src", "phone", "signin.html"), "utf8");
  const js = fs.readFileSync(path.join(__dirname, "..", "src", "phone", "signin.js"), "utf8");
  assert.match(html, /<section id="home" hidden>[\s\S]*Add to Home Screen[\s\S]*id="anyway" hidden/);
  assert.match(js, /if \(!standalone && \(ios \|\| android\)\) \{[\s\S]*\$\("anyway"\)\.hidden = !keepOpen\(\);[\s\S]*show\("home"\);\n  \} else \{\n    show\("signin"\);\n    prefetch\(\);/);
});

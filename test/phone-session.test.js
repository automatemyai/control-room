"use strict";
// Phone sessions (SPEC "Phone"): they survive an app restart through a 0600 file that holds only a SHA-256 of each
// session id (never the id); every session ends at the next 3:00 AM Central (DST-correct) or after 2 hours without a
// request he made; the event stream, passive routes and automatic reads never count as his activity; Forget phones
// and sign-out empty the file.
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("http");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { createPhoneServer, COOKIE } = require("../src/main/phone/server");
const { createAuth, IDLE_MS, nextCutoff } = require("../src/main/phone/auth");
const { RP_ID, ORIGIN } = require("./fixtures/phone-host");

const H = 3600_000;
const page = { Origin: ORIGIN, "X-CR": "1" };
function fakeStore(data = {}) { return { data, get: (k) => data[k], set: (k, v) => { data[k] = v; } }; }
function fakeWebauthn() {
  const ch = () => crypto.randomBytes(16).toString("base64url");
  return {
    generateRegistrationOptions: async () => ({ challenge: ch() }),
    generateAuthenticationOptions: async (o) => ({ challenge: ch(), allowCredentials: o.allowCredentials }),
    async verifyRegistrationResponse(o) {
      if (!(await o.expectedChallenge(o.response.challenge)) || o.expectedRPID !== RP_ID) throw new Error("bad");
      return { verified: true, registrationInfo: { credential: { id: o.response.id, publicKey: new Uint8Array([1]), counter: 0 } } };
    },
    async verifyAuthenticationResponse(o) {
      if (!(await o.expectedChallenge(o.response.challenge))) throw new Error("bad");
      return { verified: true, authenticationInfo: { newCounter: 1 } };
    },
  };
}

function tmpDir(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "cr-sess-"));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}

async function pairWith(auth) {
  const { code } = auth.openPairing();
  const o = await auth.registerOptions({ code });
  return auth.registerVerify({ response: { id: "cred-1", challenge: o.challenge } });
}

function makeAuth(clock, store, file) {
  return createAuth({ rpID: RP_ID, store, webauthn: fakeWebauthn(), now: () => clock.now, log: () => {}, sessionsFile: file });
}

// ---------- 3 AM Central ----------

test("a session ends at the next 3:00 AM Central, DST-correct", () => {
  const at = (iso) => new Date(nextCutoff(Date.parse(iso))).toISOString();
  // Winter (CST, UTC-6): 3 AM = 09:00Z.
  assert.equal(at("2027-01-15T08:59:00Z"), "2027-01-15T09:00:00.000Z"); // signed in 2:59 AM: ends a minute later
  assert.equal(at("2027-01-15T09:01:00Z"), "2027-01-16T09:00:00.000Z"); // 3:01 AM: tomorrow
  assert.equal(at("2027-01-15T09:00:00Z"), "2027-01-16T09:00:00.000Z"); // exactly 3:00: the next one
  // Summer (CDT, UTC-5): 3 AM = 08:00Z.
  assert.equal(at("2027-07-15T07:59:00Z"), "2027-07-15T08:00:00.000Z");
  assert.equal(at("2027-07-15T08:01:00Z"), "2027-07-16T08:00:00.000Z");
  // Spring forward, Sun 2027-03-14 (2:00 CST → 3:00 CDT): 1:30 AM CST signs in, ends at 3:00 CDT = 08:00Z.
  assert.equal(at("2027-03-14T07:30:00Z"), "2027-03-14T08:00:00.000Z");
  // Evening before spring forward: 10 PM CST Saturday → 3 AM CDT Sunday.
  assert.equal(at("2027-03-14T04:00:00Z"), "2027-03-14T08:00:00.000Z");
  // Fall back, Sun 2027-11-07 (2:00 CDT → 1:00 CST): 1:30 AM CDT (06:30Z) and 1:30 AM CST (07:30Z) both end at 3:00 CST = 09:00Z.
  assert.equal(at("2027-11-07T06:30:00Z"), "2027-11-07T09:00:00.000Z");
  assert.equal(at("2027-11-07T07:30:00Z"), "2027-11-07T09:00:00.000Z");
  assert.equal(at("2027-11-07T03:00:00Z"), "2027-11-07T09:00:00.000Z"); // 10 PM CDT Saturday: 11 hours, not 10
});

test("signed in at 2:59 AM the session lasts one minute; at 3:01 AM it lasts until 3 AM tomorrow", async (t) => {
  const store = fakeStore();
  for (const [iso, life] of [["2027-01-15T08:59:00Z", 60_000], ["2027-01-15T09:01:00Z", 24 * H - 60_000]]) {
    const clock = { now: Date.parse(iso) };
    const auth = makeAuth(clock, store, path.join(tmpDir(t), "s.json"));
    const s = await pairWith(auth);
    assert.equal(s.exp - clock.now, life, iso);
    assert.equal(s.maxAge, Math.floor(life / 1000));
    // Kept active (a tap an hour) so only the 3 AM end can stop it.
    while (clock.now < s.exp - H) { clock.now += H; assert.ok(auth.touch(s.id), iso); }
    clock.now = s.exp - 1;
    assert.ok(auth.session(s.id), iso);
    clock.now = s.exp;
    assert.equal(auth.session(s.id), null, iso);
  }
});

// ---------- persisted, hashed ----------

test("sessions survive an app restart; the file is 0600 and holds only a hash of each id", async (t) => {
  const dir = tmpDir(t), file = path.join(dir, "phone-sessions.json");
  const clock = { now: Date.parse("2027-01-15T15:00:00Z") }, store = fakeStore();
  const s = await pairWith(makeAuth(clock, store, file));
  const raw = fs.readFileSync(file, "utf8");
  assert.ok(!raw.includes(s.id), "the session id itself is never written");
  const rows = JSON.parse(raw);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].h, crypto.createHash("sha256").update(s.id).digest("hex"));
  assert.equal(rows[0].cred, "cred-1");
  assert.equal(rows[0].exp, s.exp);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  // Restart: a new auth reading the same file knows the session.
  clock.now += 30 * 60_000;
  const again = makeAuth(clock, store, file);
  assert.deepEqual(again.session(s.id), { exp: s.exp, idleExp: Math.min(s.exp, rows[0].seenAt + IDLE_MS) });
  assert.equal(again.session("f".repeat(64)), null);
});

test("expired sessions are dropped on load: past 3 AM, or idle 2 hours while the app was closed", async (t) => {
  const file = path.join(tmpDir(t), "s.json"), store = fakeStore();
  const clock = { now: Date.parse("2027-01-15T15:00:00Z") };
  const a = await pairWith(makeAuth(clock, store, file));
  clock.now += IDLE_MS; // closed for 2 hours
  const later = makeAuth(clock, store, file);
  assert.equal(later.session(a.id), null);
  const b = await pairWith(later);
  clock.now = b.exp; // reopened at 3 AM
  assert.equal(makeAuth(clock, store, file).session(b.id), null);
});

test("Forget phones and sign-out empty the session file", async (t) => {
  const file = path.join(tmpDir(t), "s.json"), store = fakeStore();
  const clock = { now: Date.parse("2027-01-15T15:00:00Z") };
  let auth = makeAuth(clock, store, file);
  const s1 = await pairWith(auth);
  auth.signOutAll();
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), []);
  assert.equal(makeAuth(clock, store, file).session(s1.id), null);
  auth = makeAuth(clock, store, file);
  const s2 = await pairWith(auth);
  assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).length, 1);
  auth.forgetAll();
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), []);
  assert.equal(makeAuth(clock, store, file).session(s2.id), null);
});

// ---------- 2 hours idle, through the server ----------

function request(port, method, p, { headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const req = http.request({ host: "127.0.0.1", port, method, path: p,
      headers: { ...(data ? { "Content-Type": "application/json", "Content-Length": data.length } : {}), ...headers } }, (res) => {
      if (String(res.headers["content-type"]).includes("event-stream")) { res.destroy(); resolve({ status: res.statusCode }); return; }
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode }));
    });
    req.on("error", reject);
    if (data) req.write(data);
    req.end();
  });
}

async function serve(t) {
  const clock = { now: Date.parse("2027-01-15T15:00:00Z") }, store = fakeStore();
  const auth = makeAuth(clock, store, null);
  const api = { snapshot: () => ({}), activity: () => {}, broadcasts: () => [], awayRecap: () => null, send: () => ({ ok: true }) };
  const server = createPhoneServer({ api, auth, port: 0, log: () => {} });
  const { port } = await server.listen();
  t.after(() => server.close());
  const s = await pairWith(auth);
  const h = { ...page, Cookie: `${COOKIE}=${s.id}` };
  const callApi = (name, extra = {}) => request(port, "POST", "/api/" + name, { headers: { ...h, ...extra }, body: { args: [] } });
  return { clock, auth, port, s, h, callApi };
}

test("2 hours with no request he made ends the session; his taps keep it going", async (t) => {
  const c = await serve(t);
  c.clock.now += IDLE_MS - 1000;
  assert.equal((await c.callApi("activity")).status, 204, "a tap at 1:59:59 counts");
  c.clock.now += IDLE_MS - 1000;
  assert.equal((await c.callApi("send")).status, 200, "a send counts too");
  c.clock.now += IDLE_MS;
  assert.equal((await c.callApi("activity")).status, 401, "2 hours after his last request: signed out");
});

test("the event stream, passive reads and automatic calls never extend the session", async (t) => {
  const c = await serve(t);
  for (let i = 0; i < 7; i++) {
    c.clock.now += 17 * 60_000; // ~2 hours of a phone left open
    assert.equal((await request(c.port, "GET", "/api/events", { headers: { Cookie: c.h.Cookie } })).status, 200);
    assert.equal((await c.callApi("snapshot")).status, 200);
    assert.equal((await c.callApi("broadcasts")).status, 200);
    assert.equal((await c.callApi("awayRecap")).status, 200);
    assert.equal((await c.callApi("send", { "X-CR-Auto": "1" })).status, 200, "a call the page marks automatic");
  }
  c.clock.now = Date.parse("2027-01-15T15:00:00Z") + IDLE_MS;
  assert.equal((await c.callApi("snapshot")).status, 401);
  assert.equal((await request(c.port, "GET", "/api/events", { headers: { Cookie: c.h.Cookie } })).status, 401);
});

test("the 3 AM end holds however busy he is", async (t) => {
  const c = await serve(t);
  while (c.clock.now < c.s.exp - H) { c.clock.now += H; assert.equal((await c.callApi("activity")).status, 204); }
  c.clock.now = c.s.exp;
  assert.equal((await c.callApi("activity")).status, 401);
});

test("opening the page counts as activity; the service worker script is public and never does", async (t) => {
  const c = await serve(t);
  c.clock.now += IDLE_MS - 1000;
  assert.equal((await request(c.port, "GET", "/", { headers: { Cookie: c.h.Cookie } })).status, 200);
  c.clock.now += IDLE_MS - 1000;
  assert.equal((await c.callApi("snapshot")).status, 200, "the page load reset the idle clock");
  const sw = await request(c.port, "GET", "/sw.js");
  assert.equal(sw.status, 200, "the alerts' service worker loads without a session");
  c.clock.now += 2000;
  assert.equal((await c.callApi("snapshot")).status, 401);
});

test("pairing closed or re-clicked while sign-up options are being made answers 'Pairing is closed', never a crash or a stale challenge", async () => {
  for (const close of ["forget", "reclick"]) {
    let release;
    const wa = fakeWebauthn();
    const gen = wa.generateRegistrationOptions;
    wa.generateRegistrationOptions = async (o) => { await new Promise((r) => { release = r; }); return gen(o); };
    const clock = { now: Date.parse("2027-01-15T15:00:00Z") };
    const auth = createAuth({ rpID: RP_ID, store: fakeStore(), webauthn: wa, now: () => clock.now, log: () => {} });
    const { code } = auth.openPairing();
    const pending = auth.registerOptions({ code });
    await new Promise((r) => setImmediate(r));
    if (close === "forget") auth.forgetAll(); else auth.openPairing();
    release();
    await assert.rejects(pending, (e) => e.status === 403 && /Pairing is closed/.test(e.message), close);
  }
});

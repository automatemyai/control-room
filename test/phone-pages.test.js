"use strict";
// The phone app's neutral page (SPEC "Phone pairing redesign", step 2; main/phone/pages.js): passkeys under the page's
// own name, a token in place of a cookie, CORS without credentials for that one origin, the pairing QR, and the page's
// own alert key. All of it off unless auth is made with `pages: true` (config phonePages); off, the page is a stranger.
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("http");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const P = require("../src/main/phone/pages");
const { createPhoneServer, COOKIE } = require("../src/main/phone/server");
const { createAuth } = require("../src/main/phone/auth");
const { createPush } = require("../src/main/phone/push");
const { RP_ID, ORIGIN } = require("./fixtures/phone-host");

const PAGE = "https://automatemyai.github.io";
const PAGE_RP = "automatemyai.github.io";

// ---------- the pure parts ----------

test("the neutral page's address and name are fixed", () => {
  assert.equal(P.ORIGIN, PAGE); assert.equal(P.RP_ID, PAGE_RP); assert.equal(P.APP_URL, PAGE + "/control-room/app/");
});

test("the pairing address carries the Mac and the code in its #fragment only", () => {
  const u = new URL(P.pairUrl("mini.example.ts.net", "ABCD2345"));
  assert.equal(u.origin + u.pathname, P.APP_URL);
  assert.equal(u.search, "");
  const m = /^#pair=([A-Za-z0-9_-]+)$/.exec(u.hash);
  assert.ok(m);
  assert.deepEqual(JSON.parse(Buffer.from(m[1], "base64url").toString("utf8")), { h: "mini.example.ts.net", c: "ABCD2345" });
});

test("the QR is an SVG image address", () => {
  const img = P.qrImage(P.pairUrl("mini.example.ts.net", "ABCD2345"));
  assert.match(img, /^data:image\/svg\+xml;base64,[A-Za-z0-9+/=]+$/);
  assert.match(Buffer.from(img.split(",")[1], "base64").toString("utf8"), /^<svg /);
});

test("a token is read from the neutral page alone, and only 64 hex", () => {
  const t = "a".repeat(64);
  assert.equal(P.bearer({ headers: { origin: PAGE, authorization: "Bearer " + t } }), t);
  assert.equal(P.bearer({ headers: { origin: ORIGIN, authorization: "Bearer " + t } }), null);
  assert.equal(P.bearer({ headers: { authorization: "Bearer " + t } }), null);
  for (const a of ["Bearer " + "a".repeat(63), "Bearer " + "g".repeat(64), "Basic " + t, t, ""]) assert.equal(P.bearer({ headers: { origin: PAGE, authorization: a } }), null, a);
});

// ---------- auth ----------

function fakeStore(data = {}) { return { data, get: (k) => data[k], set: (k, v) => { data[k] = v; } }; }
function fakeWebauthn(seen = []) {
  const ch = () => crypto.randomBytes(16).toString("base64url");
  const ok = (o, r) => [].concat(o.expectedOrigin).includes(r.origin) && [].concat(o.expectedRPID).includes(r.rpId);
  return {
    seen,
    generateRegistrationOptions: async (o) => ({ challenge: ch(), rp: { id: o.rpID } }),
    generateAuthenticationOptions: async (o) => ({ challenge: ch(), rpId: o.rpID, allowCredentials: o.allowCredentials }),
    async verifyRegistrationResponse(o) {
      const r = o.response || {};
      seen.push({ kind: "register", origin: o.expectedOrigin, rp: o.expectedRPID });
      if (!ok(o, r) || !(await o.expectedChallenge(r.challenge))) throw new Error("bad");
      return { verified: true, registrationInfo: { credential: { id: r.id, publicKey: new Uint8Array([1]), counter: 0, transports: ["internal"] } } };
    },
    async verifyAuthenticationResponse(o) {
      const r = o.response || {};
      seen.push({ kind: "assert", origin: o.expectedOrigin, rp: o.expectedRPID });
      if (!ok(o, r) || o.credential.id !== r.id || !(await o.expectedChallenge(r.challenge))) throw new Error("bad");
      return { verified: true, authenticationInfo: { newCounter: 1, userVerified: true } };
    },
  };
}
function makeAuth({ pages = true, store = fakeStore() } = {}) {
  const wa = fakeWebauthn();
  const auth = createAuth({ rpID: RP_ID, store, webauthn: wa, now: () => Date.parse("2027-01-15T15:00:00Z"), log: () => {}, pages });
  return { auth, wa, store };
}
async function pairPage(auth, id, { origin = PAGE, rpId = PAGE_RP } = {}) {
  const { code } = auth.openPairing();
  const o = await auth.registerOptions({ code }, { pages: true });
  return { opts: o, session: await auth.registerVerify({ response: { id, challenge: o.challenge, origin, rpId } }, { pages: true }) };
}
async function pairOwn(auth, id) {
  const { code } = auth.openPairing();
  const o = await auth.registerOptions({ code });
  return auth.registerVerify({ response: { id, challenge: o.challenge, origin: ORIGIN, rpId: RP_ID } });
}

test("off: no QR, and the neutral page can neither pair nor have its passkey offered", async () => {
  const store = fakeStore();
  await pairPage(makeAuth({ store }).auth, "p1");
  const { auth } = makeAuth({ pages: false, store });
  assert.equal(auth.pages, false);
  const opened = auth.openPairing();
  assert.equal("qr" in opened, false);
  await assert.rejects(auth.registerOptions({ code: opened.code }, { pages: true }), /doesn't take the phone app's page/);
  assert.deepEqual(await auth.loginOptions({ pages: true }), { none: true });
  assert.deepEqual(await auth.loginOptions(), { none: true }, "a pages passkey is never a Mac page's");
  await assert.rejects(auth.loginVerify({ response: { id: "p1", challenge: "x", origin: PAGE, rpId: PAGE_RP } }, { pages: true }), /not known here/);
});

test("on: the QR names this Mac and the open code", () => {
  const { auth } = makeAuth();
  const o = auth.openPairing();
  const frag = new URL(o.qr).hash.replace("#pair=", "");
  assert.deepEqual(JSON.parse(Buffer.from(frag, "base64url").toString("utf8")), { h: RP_ID, c: o.code });
});

test("on: a pairing from the page is under the page's name, checked against its origin only, saved rp pages, and is a sign-in", async () => {
  const { auth, store, wa } = makeAuth();
  const { opts, session } = await pairPage(auth, "p1");
  assert.equal(opts.rp.id, PAGE_RP);
  assert.deepEqual(wa.seen[0], { kind: "register", origin: PAGE, rp: PAGE_RP });
  assert.equal(store.data.phoneCredentials[0].rp, "pages");
  assert.equal("home" in store.data.phoneCredentials[0], false);
  assert.ok(auth.session(session.id), "the pairing's session is live: no Face ID right after");
  await assert.rejects(pairPage(auth, "p2", { origin: ORIGIN }), /could not be checked/);
  await assert.rejects(pairPage(auth, "p3", { rpId: RP_ID }), /could not be checked/);
});

test("on: one page's pairing challenge never completes the other's", async () => {
  const { auth } = makeAuth();
  const { code } = auth.openPairing();
  const o = await auth.registerOptions({ code }, { pages: true });
  await assert.rejects(auth.registerVerify({ response: { id: "x", challenge: o.challenge, origin: ORIGIN, rpId: RP_ID } }), /could not be checked/);
});

test("on: the page's sign-in offers its own passkeys only, and a Mac's page never gets them", async () => {
  const { auth } = makeAuth();
  await pairOwn(auth, "h1");
  await pairPage(auth, "p1");
  const lo = await auth.loginOptions({ pages: true });
  assert.deepEqual([lo.rpId, lo.scope, lo.allowCredentials.map((c) => c.id)], [PAGE_RP, "pages", ["p1"]]);
  const s = await auth.loginVerify({ response: { id: "p1", challenge: lo.challenge, origin: PAGE, rpId: PAGE_RP } }, { pages: true });
  assert.ok(auth.session(s.id));
  const own = await auth.loginOptions();
  assert.deepEqual(own.allowCredentials.map((c) => c.id), ["h1"]);
  await assert.rejects(auth.loginVerify({ response: { id: "p1", challenge: own.challenge, origin: PAGE, rpId: PAGE_RP } }), /not known here/);
  const lo2 = await auth.loginOptions({ pages: true });
  await assert.rejects(auth.loginVerify({ response: { id: "h1", challenge: lo2.challenge, origin: ORIGIN, rpId: RP_ID } }, { pages: true }), /not known here/);
});

test("on: a run's Face ID check from a page session uses the page's passkey and origin", async () => {
  const { auth } = makeAuth();
  await pairOwn(auth, "h1");
  const { session } = await pairPage(auth, "p1");
  const ro = await auth.during(session.id, () => auth.runOptions("tok-1"));
  assert.deepEqual([ro.rpId, ro.allowCredentials.map((c) => c.id)], [PAGE_RP, ["p1"]]);
  assert.equal(await auth.runVerify("tok-1", { id: "p1", challenge: ro.challenge, origin: ORIGIN, rpId: PAGE_RP }), false);
  const again = await auth.during(session.id, () => auth.runOptions("tok-2"));
  assert.equal(await auth.runVerify("tok-2", { id: "p1", challenge: again.challenge, origin: PAGE, rpId: PAGE_RP }), true);
});

// ---------- the server ----------

function request(port, method, p, { headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const req = http.request({ host: "127.0.0.1", port, method, path: p,
      headers: { ...(data ? { "Content-Type": "application/json", "Content-Length": data.length } : {}), ...headers } }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => { const text = Buffer.concat(chunks).toString("utf8"); let j = null; try { j = JSON.parse(text); } catch { /* not json */ } resolve({ status: res.statusCode, headers: res.headers, text, json: j }); });
    });
    req.on("error", reject);
    if (data) req.write(data);
    req.end();
  });
}
async function serve(t, { pages = true, files = null } = {}) {
  const made = makeAuth({ pages });
  const server = createPhoneServer({ api: { snapshot: () => ({ agents: {} }) }, auth: made.auth, port: 0, log: () => {}, files });
  const { port } = await server.listen();
  t.after(() => server.close());
  return { port, ...made };
}
const PG = { Origin: PAGE, "X-CR": "1" };
async function pairOverHttp(port, auth, id) {
  const { code } = auth.openPairing();
  const o = await request(port, "POST", "/auth/register", { headers: PG, body: { step: "options", code } });
  assert.equal(o.status, 200);
  return request(port, "POST", "/auth/register", { headers: PG, body: { step: "verify", response: { id, challenge: o.json.challenge, origin: PAGE, rpId: PAGE_RP } } });
}

test("on: the page pairs over the door and gets a token in the body, never a cookie", async (t) => {
  const { port, auth } = await serve(t);
  const v = await pairOverHttp(port, auth, "p1");
  assert.equal(v.status, 200);
  assert.equal(v.headers["set-cookie"], undefined);
  assert.match(v.json.token, /^[0-9a-f]{64}$/);
  assert.equal(v.headers["access-control-allow-origin"], PAGE);
  assert.equal(v.headers["access-control-allow-credentials"], undefined);
  assert.ok(auth.session(v.json.token));
});

test("on: the token works from the page alone; a Mac's own page needs its cookie", async (t) => {
  const { port, auth } = await serve(t);
  const tok = (await pairOverHttp(port, auth, "p1")).json.token;
  const call = await request(port, "POST", "/api/snapshot", { headers: { ...PG, Authorization: "Bearer " + tok }, body: { args: [] } });
  assert.deepEqual([call.status, call.json], [200, { agents: {} }]);
  assert.equal(call.headers["access-control-allow-origin"], PAGE);
  const own = await request(port, "POST", "/api/snapshot", { headers: { Origin: ORIGIN, "X-CR": "1", Authorization: "Bearer " + tok }, body: { args: [] } });
  assert.equal(own.status, 401);
  const cookieFromPage = await request(port, "POST", "/api/snapshot", { headers: { ...PG, Cookie: `${COOKIE}=${tok}` }, body: { args: [] } });
  assert.equal(cookieFromPage.status, 401, "the page's requests are read by token only");
  assert.equal((await request(port, "POST", "/api/snapshot", { headers: { Origin: PAGE, Authorization: "Bearer " + tok }, body: { args: [] } })).status, 403, "without X-CR it is not the page");
  const ev = await request(port, "GET", "/api/nosuch", { headers: { Origin: PAGE, Authorization: "Bearer " + "0".repeat(64) } });
  assert.equal(ev.status, 401);
  // sign-out ends the token
  assert.equal((await request(port, "POST", "/auth/logout", { headers: { ...PG, Authorization: "Bearer " + tok } })).status, 204);
  assert.equal(auth.session(tok), null);
});

test("on: the page's preflight allows its token header without credentials; a page, script or style does not exist to it", async (t) => {
  const { port } = await serve(t);
  const pre = await request(port, "OPTIONS", "/api/snapshot", { headers: { Origin: PAGE, "Access-Control-Request-Method": "POST" } });
  assert.equal(pre.status, 204);
  assert.deepEqual([pre.headers["access-control-allow-origin"], pre.headers["access-control-allow-headers"], pre.headers["access-control-allow-credentials"]],
    [PAGE, "Content-Type, X-CR, X-CR-Auto, Authorization", undefined]);
  for (const p of ["/", "/phone/", "/sw.js", "/phone/signin.js", "/styles.css"]) assert.equal((await request(port, "GET", p, { headers: { Origin: PAGE } })).status, 404, p);
});

test("off: the neutral page is a stranger: no CORS, no pairing, no token", async (t) => {
  const { port, auth } = await serve(t, { pages: false });
  const pre = await request(port, "OPTIONS", "/api/snapshot", { headers: { Origin: PAGE, "Access-Control-Request-Method": "POST" } });
  assert.equal(pre.status, 405);
  assert.equal(pre.headers["access-control-allow-origin"], undefined);
  const { code } = auth.openPairing();
  assert.equal((await request(port, "POST", "/auth/register", { headers: PG, body: { step: "options", code } })).status, 403);
  const s = await pairOwn(auth, "h1");
  assert.equal((await request(port, "POST", "/api/snapshot", { headers: { ...PG, Authorization: "Bearer " + s.id }, body: { args: [] } })).status, 401);
});

test("on: a chat file answers the page with CORP cross-origin, by token", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cr-pages-file-")), pic = path.join(dir, "a.png");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(pic, "png");
  const id = "ab".repeat(16);
  const files = { serve: (got) => (got === id ? { ok: true, fd: fs.openSync(pic, "r"), headers: { "Content-Type": "image/png", "Cross-Origin-Resource-Policy": "same-origin" } } : { ok: false }) };
  const { port, auth } = await serve(t, { files });
  const tok = (await pairOverHttp(port, auth, "p1")).json.token;
  const r = await request(port, "GET", "/api/file/" + id, { headers: { Origin: PAGE, Authorization: "Bearer " + tok } });
  assert.deepEqual([r.status, r.text, r.headers["cross-origin-resource-policy"], r.headers["access-control-allow-origin"]], [200, "png", "cross-origin", PAGE]);
  assert.equal((await request(port, "GET", "/api/file/" + id, { headers: { Origin: PAGE } })).status, 401);
});

// ---------- alerts ----------

test("the page's own alert key signs its subscription's alerts; a bad key is refused", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cr-pages-push-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const sent = [];
  const wp = { generateVAPIDKeys: () => ({ publicKey: "M".repeat(87), privateKey: "m".repeat(43) }), sendNotification: async (sub, body, o) => { sent.push(o.vapidDetails); return { statusCode: 201 }; } };
  const push = createPush({ dir, subject: ORIGIN, webpush: wp, log: () => {} });
  const sub = { endpoint: "https://web.push.apple.com/abc", keys: { p256dh: "p".repeat(20), auth: "a".repeat(16) } };
  const key = { publicKey: "K".repeat(87), privateKey: "k".repeat(43) };
  assert.equal(push.subscribe(sub, "p1", null, { publicKey: "short", privateKey: "x" }).ok, false);
  assert.equal(push.subscribe(sub, "p1", null, key).ok, true);
  const saved = JSON.parse(fs.readFileSync(path.join(dir, "push-subs.json"), "utf8"));
  assert.deepEqual(saved[0].key, key);
  assert.equal(fs.statSync(path.join(dir, "push-subs.json")).mode & 0o777, 0o600);
  assert.deepEqual(await push.send({ title: "t", body: "b" }), { sent: 1, dropped: 0 });
  assert.deepEqual([sent[0].publicKey, sent[0].privateKey], [key.publicKey, key.privateKey]);
});

"use strict";
// One phone app, every Mac directly (SPEC "One phone, every Mac directly: the design"), the server half and the worker:
// the pure rules (phone/direct.js), the door's CORS for a LINKED Mac's page only, passkeys under the tailnet's name
// beside the old host ones, the phone API id, and the worker keeping the app page whole. All of it off unless the
// door is given `direct`; off, every answer is as before.
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("http");
const crypto = require("crypto");
const D = require("../src/main/phone/direct");
const SW = require("../src/phone/sw");
const { createPhoneServer, COOKIE } = require("../src/main/phone/server");
const { createAuth } = require("../src/main/phone/auth");
const { ROUTES } = require("../src/main/phone/routes");
const { RP_ID, ORIGIN } = require("./fixtures/phone-host");

const TAILNET = "example.ts.net";
const PEER = "https://laptop.example.ts.net";  // a linked Mac of the same tailnet
const STRANGER = "https://other.example.ts.net"; // same tailnet, never linked

// ---------- the pure rules ----------

test("the tailnet's name is the host minus its first label, and only for a Tailscale name", () => {
  assert.equal(D.tailnetOf("cr.example.ts.net"), "example.ts.net");
  assert.equal(D.tailnetOf("CR.Example.ts.net"), "example.ts.net");
  for (const h of ["other-example.ts.net", "ts.net", "cr.example.com", "cr.example.ts.net.evil.com", "", null, "cr..ts.net", "a b.example.ts.net"]) assert.equal(D.tailnetOf(h), "", String(h));
});

test("the switch is on by default with a Tailscale address, no link needed; false turns it off; set and ignored says why", () => {
  assert.deepEqual(D.mode({ flag: true, host: RP_ID }), { on: true, tailnet: TAILNET, why: "" });
  assert.deepEqual(D.mode({ flag: null, host: RP_ID }), { on: true, tailnet: TAILNET, why: "" });
  assert.deepEqual(D.mode({ flag: false, host: RP_ID }), { on: false, tailnet: "", why: "" });
  const noTail = D.mode({ flag: true, host: "mac.example.com" });
  assert.equal(noTail.on, false); assert.match(noTail.why, /not a Tailscale name/);
  assert.deepEqual(D.mode({ flag: null, host: "mac.example.com" }), { on: false, tailnet: "", why: "" }, "unset and no tailnet: no words");
});

test("trusted: each linked Mac of the same tailnet, never this Mac, never another tailnet's", () => {
  assert.deepEqual(D.others(RP_ID, ["laptop.example.ts.net", RP_ID, "mac.other-example.ts.net", "x.example.com", "laptop.example.ts.net", 7], TAILNET), [PEER]);
  assert.deepEqual(D.others(RP_ID, null, TAILNET), []);
  assert.deepEqual(D.others(RP_ID, ["laptop.example.ts.net"], ""), []);
});

test("another origin may call the API, the two ceremonies and the sign-out, never a page, a script or a style", () => {
  for (const p of ["/api/snapshot", "/api/events", "/api/file/" + "a".repeat(32), "/auth/login", "/auth/register", "/auth/logout"]) assert.equal(D.callable(p), true, p);
  for (const p of ["/", "/phone/", "/sw.js", "/phone/shim.js", "/styles.css", "/api/", "/link/pair", "/auth/other"]) assert.equal(D.callable(p), false, p);
});

test("the CSP gains the linked origins in connect-src, img-src and frame-src; the tailnet wildcard never frames", () => {
  assert.match(D.csp("img-src 'self' data: blob:; connect-src 'self';", [], TAILNET), new RegExp(`connect-src 'self' https://\\*\\.example\\.ts\\.net;`), "the tailnet's wildcard");
  const base = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; manifest-src 'self'; frame-src 'self'; base-uri 'none'";
  assert.equal(D.csp(base, []), base);
  const c = D.csp(base, [PEER]);
  assert.match(c, new RegExp(`img-src 'self' data: blob: ${PEER};`));
  assert.match(c, new RegExp(`connect-src 'self' ${PEER};`));
  assert.match(c, /script-src 'self';/); assert.match(c, new RegExp(`frame-src 'self' ${PEER};`));
  assert.equal(c.split(PEER).length, 4);
  assert.match(D.csp(base, [], TAILNET), /frame-src 'self';/, "an unlinked tailnet Mac is never framed");
});

test("the phone API id follows the routes' names and kinds", () => {
  const a = D.phoneApi({ x: { passive: true }, y: {} });
  assert.match(a, /^[0-9a-f]{12}$/);
  assert.equal(D.phoneApi({ y: {}, x: { passive: true } }), a);           // order never matters
  assert.notEqual(D.phoneApi({ x: {}, y: {} }), a);                        // a kind changed
  assert.notEqual(D.phoneApi({ x: { passive: true }, y: {}, z: {} }), a);  // a route added
});

test("which passkeys a sign-in offers: another Mac's page always gets the tailnet ones", () => {
  assert.equal(D.scopeOf({ asked: "host", cross: true, hasHost: true, hasTailnet: true }), "tailnet");
  assert.equal(D.scopeOf({ asked: "tailnet", hasHost: true, hasTailnet: true }), "tailnet");
  assert.equal(D.scopeOf({ asked: "host", hasHost: false, hasTailnet: true }), "host");
  assert.equal(D.scopeOf({ hasHost: true, hasTailnet: true }), "host");
  assert.equal(D.scopeOf({ hasHost: false, hasTailnet: true }), "tailnet");
  assert.equal(D.scopeOf({ hasHost: false, hasTailnet: false }), "host");
});

// ---------- the door ----------

function fakeStore(data = {}) { return { data, get: (k) => data[k], set: (k, v) => { data[k] = v; } }; }
// Stands in for @simplewebauthn/server: records what each check was asked to expect, and passes when the response's
// own origin and rpId (as a phone would have signed them) are among them.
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

function makeAuth({ direct = true, peers = [PEER], store = fakeStore() } = {}) {
  const wa = fakeWebauthn();
  const auth = createAuth({ rpID: RP_ID, store, webauthn: wa, now: () => Date.parse("2027-01-15T15:00:00Z"), log: () => {},
    direct: direct ? { tailnet: TAILNET, others: () => peers } : null });
  return { auth, wa, store, peers };
}
async function pair(auth, id, { origin = ORIGIN, rpId = TAILNET } = {}) {
  const { code } = auth.openPairing();
  const o = await auth.registerOptions({ code });
  return { opts: o, session: await auth.registerVerify({ response: { id, challenge: o.challenge, origin, rpId } }) };
}

test("direct off: a pairing is under the host name, saved with no rp, and no answer names a scope", async () => {
  const { auth, store } = makeAuth({ direct: false });
  const { opts } = await pair(auth, "c1", { rpId: RP_ID });
  assert.equal(opts.rp.id, RP_ID);
  assert.equal("rp" in store.data.phoneCredentials[0], false);
  const lo = await auth.loginOptions({ scope: "tailnet", cross: true });
  assert.equal(lo.rpId, RP_ID); assert.equal("scope" in lo, false);
  assert.equal(auth.direct, false);
  assert.deepEqual(auth.trusted(), [ORIGIN]);
});

test("direct off: a tailnet passkey left from when it was on is never offered or accepted", async () => {
  const store = fakeStore();
  await pair(makeAuth({ store }).auth, "t1");
  const { auth } = makeAuth({ direct: false, store });
  assert.deepEqual(await auth.loginOptions(), { none: true });
  await assert.rejects(auth.loginVerify({ response: { id: "t1", challenge: "x", origin: ORIGIN, rpId: TAILNET } }), /not known here/);
  await assert.rejects(auth.runOptions("tok"), /no longer paired/);
});

test("direct on: a new pairing is under the tailnet's name, from this Mac's page or a linked Mac's, never a stranger's", async () => {
  const { auth, store, wa } = makeAuth();
  const a = await pair(auth, "t1");
  assert.equal(a.opts.rp.id, TAILNET);
  assert.equal(store.data.phoneCredentials[0].rp, "tailnet");
  assert.deepEqual(wa.seen[0], { kind: "register", origin: [ORIGIN, PEER], rp: TAILNET });
  await pair(auth, "t2", { origin: PEER });
  await assert.rejects(pair(auth, "t3", { origin: STRANGER }), /could not be checked/);
  await assert.rejects(pair(auth, "t4", { rpId: RP_ID }), /could not be checked/);
  assert.equal(store.data.phoneCredentials.length, 2);
});

test("direct on: a passkey saved before keeps the host name and works on this Mac's page only", async () => {
  const store = fakeStore();
  await pair(makeAuth({ direct: false, store }).auth, "h1", { rpId: RP_ID });
  const { auth, wa } = makeAuth({ store });
  await pair(auth, "t1");
  // no scope asked: the host ones, as before
  const lo = await auth.loginOptions();
  assert.deepEqual([lo.rpId, lo.scope, lo.allowCredentials.map((c) => c.id)], [RP_ID, "host", ["h1"]]);
  const s = await auth.loginVerify({ response: { id: "h1", challenge: lo.challenge, origin: ORIGIN, rpId: RP_ID } });
  assert.ok(auth.session(s.id));
  assert.deepEqual(wa.seen.at(-1), { kind: "assert", origin: ORIGIN, rp: RP_ID });
  // a linked Mac's page gets the tailnet ones whatever it asks, and can never use the host one
  const lc = await auth.loginOptions({ scope: "host", cross: true });
  assert.deepEqual([lc.rpId, lc.scope, lc.allowCredentials.map((c) => c.id)], [TAILNET, "tailnet", ["t1"]]);
  await assert.rejects(auth.loginVerify({ response: { id: "h1", challenge: lc.challenge, origin: PEER, rpId: RP_ID } }, { cross: true }), /not known here/);
  const lc2 = await auth.loginOptions({ cross: true });
  const s2 = await auth.loginVerify({ response: { id: "t1", challenge: lc2.challenge, origin: PEER, rpId: TAILNET } }, { cross: true });
  assert.ok(auth.session(s2.id));
  assert.deepEqual(wa.seen.at(-1), { kind: "assert", origin: [ORIGIN, PEER], rp: TAILNET });
  // the host passkey signed on a linked Mac's page is refused even without the cross mark
  const l3 = await auth.loginOptions({ scope: "host" });
  await assert.rejects(auth.loginVerify({ response: { id: "h1", challenge: l3.challenge, origin: PEER, rpId: RP_ID } }), /Sign-in failed/);
});

test("direct on: unlinking ends a Mac's trust at once", async () => {
  const peers = [PEER];
  const { auth } = makeAuth({ peers });
  await pair(auth, "t1");
  peers.length = 0;
  assert.deepEqual(auth.trusted(), [ORIGIN]);
  const lo = await auth.loginOptions({ scope: "tailnet" });
  await assert.rejects(auth.loginVerify({ response: { id: "t1", challenge: lo.challenge, origin: PEER, rpId: TAILNET } }), /Sign-in failed/);
});

test("direct on: a run's Face ID check uses the kind of passkey its session signed in with", async () => {
  const store = fakeStore();
  await pair(makeAuth({ direct: false, store }).auth, "h1", { rpId: RP_ID });
  const { auth } = makeAuth({ store });
  const t = (await pair(auth, "t1")).session;
  const lo = await auth.loginOptions({ scope: "host" });
  const h = await auth.loginVerify({ response: { id: "h1", challenge: lo.challenge, origin: ORIGIN, rpId: RP_ID } });
  const viaTail = await auth.during(t.id, () => auth.runOptions("tok-1"));
  assert.deepEqual([viaTail.rpId, viaTail.allowCredentials.map((c) => c.id)], [TAILNET, ["t1"]]);
  const viaHost = await auth.during(h.id, () => auth.runOptions("tok-2"));
  assert.deepEqual([viaHost.rpId, viaHost.allowCredentials.map((c) => c.id)], [RP_ID, ["h1"]]);
  // the check itself: the credential's own rpID, the token's own challenge, from a linked Mac's page for a tailnet one
  assert.equal(await auth.runVerify("tok-1", { id: "t1", challenge: viaTail.challenge, origin: PEER, rpId: TAILNET }), true);
  assert.equal(await auth.runVerify("tok-2", { id: "h1", challenge: viaHost.challenge, origin: PEER, rpId: RP_ID }), false);
  const again = await auth.during(h.id, () => auth.runOptions("tok-3"));
  assert.equal(await auth.runVerify("tok-3", { id: "h1", challenge: again.challenge, origin: ORIGIN, rpId: RP_ID }), true);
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
async function serve(t, { direct = true, peers = [PEER], api = {}, files = null } = {}) {
  const made = makeAuth({ direct, peers });
  const server = createPhoneServer({ api: { snapshot: () => ({ agents: {} }), ...api }, auth: made.auth, port: 0, log: () => {}, files,
    direct: direct ? { tailnet: TAILNET, others: () => peers, addonPages: () => ["link", "../x", "nope"] } : null });
  const { port } = await server.listen();
  t.after(() => server.close());
  const { session } = await pair(made.auth, "t1", direct ? {} : { rpId: RP_ID });
  return { port, ...made, cookie: `${COOKIE}=${session.id}` };
}
const CORS = ["access-control-allow-origin", "access-control-allow-credentials", "access-control-allow-methods", "access-control-allow-headers"];
const noCors = (r) => { for (const h of CORS) assert.equal(r.headers[h], undefined, h); };

test("direct off: no CORS header, no preflight, a linked Mac's page is refused, the page and the worker carry nothing new", async (t) => {
  const { port, cookie } = await serve(t, { direct: false });
  const pre = await request(port, "OPTIONS", "/api/snapshot", { headers: { Origin: PEER, "Access-Control-Request-Method": "POST" } });
  assert.equal(pre.status, 405); noCors(pre);
  const call = await request(port, "POST", "/api/snapshot", { headers: { Origin: PEER, "X-CR": "1", Cookie: cookie }, body: { args: [] } });
  assert.equal(call.status, 403); noCors(call);
  const own = await request(port, "POST", "/api/snapshot", { headers: { Origin: ORIGIN, "X-CR": "1", Cookie: cookie }, body: { args: [] } });
  assert.deepEqual(own.json, { agents: {} }); noCors(own);
  const page = await request(port, "GET", "/", { headers: { Cookie: cookie } });
  assert.equal(page.headers["x-cr-page"], undefined);
  assert.equal(page.text.includes("cr-phone-api"), false);
  assert.equal(page.headers["content-security-policy"].includes("ts.net"), false);
  const sw = await request(port, "GET", "/sw.js");
  assert.match(sw.text, /const DIRECT = false === true;/);
  assert.match(sw.text, /const APP_FILES_STAMP = \[\];/);
});

test("a chat file's bytes: this Mac's page alone with direct off, a linked Mac's page too with it on, never signed out", async (t) => {
  const fs = require("fs"), os = require("os"), path = require("path");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cr-direct-file-")), pic = path.join(dir, "a.png");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(pic, "png");
  const id = "ab".repeat(16);
  const files = { serve: (got) => (got === id ? { ok: true, fd: fs.openSync(pic, "r"), headers: { "Content-Type": "image/png", "Cross-Origin-Resource-Policy": "same-origin" } } : { ok: false }) };
  const off = await serve(t, { direct: false, files });
  const a = await request(off.port, "GET", "/api/file/" + id, { headers: { Cookie: off.cookie } });
  assert.deepEqual([a.status, a.text, a.headers["cross-origin-resource-policy"]], [200, "png", "same-origin"]);
  const on = await serve(t, { files });
  const b = await request(on.port, "GET", "/api/file/" + id, { headers: { Cookie: on.cookie } });
  assert.deepEqual([b.status, b.text, b.headers["cross-origin-resource-policy"]], [200, "png", "same-site"]);
  assert.equal((await request(on.port, "GET", "/api/file/" + id)).status, 401);
  // A Page view (field report 2026-12-23): framable by the linked Macs' pages too, and says so to the viewer's check.
  const pg = { ...files, servePage: async (got, o) => (got === id ? { ok: true, body: Buffer.from("<p>"), headers: { "Content-Type": "text/html", "Content-Security-Policy": `frame-ancestors ${o.pageAncestors}` } } : { ok: false }) };
  const onP = await serve(t, { files: pg });
  const c = await request(onP.port, "GET", "/api/file/" + id + "?page=1", { headers: { Cookie: onP.cookie, Origin: PEER } });
  assert.equal(c.status, 200);
  assert.match(c.headers["content-security-policy"], new RegExp(`frame-ancestors 'self' .*${PEER}`));
  assert.equal(c.headers["x-cr-framable"], "1");
  assert.equal(c.headers["access-control-expose-headers"], "X-CR-Framable");
  const offP = await serve(t, { direct: false, files: pg });
  const d = await request(offP.port, "GET", "/api/file/" + id + "?page=1", { headers: { Cookie: offP.cookie } });
  assert.equal(d.headers["content-security-policy"], "frame-ancestors 'self'");
  assert.equal(d.headers["x-cr-framable"], undefined);
  assert.equal((await request(on.port, "GET", "/api/file/" + "cd".repeat(16), { headers: { Cookie: on.cookie } })).status, 404);
});

test("direct on: a linked Mac's page is answered with CORS for its origin alone, on the callable paths alone", async (t) => {
  const { port, cookie } = await serve(t);
  const pre = await request(port, "OPTIONS", "/api/send", { headers: { Origin: PEER, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "content-type,x-cr" } });
  assert.equal(pre.status, 204);
  assert.deepEqual([pre.headers["access-control-allow-origin"], pre.headers["access-control-allow-credentials"], pre.headers["access-control-allow-methods"], pre.headers["access-control-allow-headers"], pre.headers.vary],
    [PEER, "true", "GET, POST", "Content-Type, X-CR, X-CR-Auto", "Origin"]);
  for (const p of ["/auth/login", "/auth/register"]) assert.equal((await request(port, "OPTIONS", p, { headers: { Origin: PEER } })).status, 204);
  const call = await request(port, "POST", "/api/snapshot", { headers: { Origin: PEER, "X-CR": "1", Cookie: cookie }, body: { args: [] } });
  assert.equal(call.status, 200);
  assert.deepEqual([call.headers["access-control-allow-origin"], call.headers["access-control-allow-credentials"], call.headers.vary], [PEER, "true", "Origin"]);
  assert.deepEqual(call.json, { agents: {}, phoneApi: require("../src/main/phone/direct").phoneApi(ROUTES) });
  // signed out: the 401 still carries the headers, so the page can read it and ask for Face ID
  const out = await request(port, "POST", "/api/snapshot", { headers: { Origin: PEER, "X-CR": "1" }, body: { args: [] } });
  assert.equal(out.status, 401); assert.equal(out.headers["access-control-allow-origin"], PEER);
  // without X-CR it is not the page
  assert.equal((await request(port, "POST", "/api/snapshot", { headers: { Origin: PEER, Cookie: cookie }, body: { args: [] } })).status, 403);
  // a page, a script, a style, the worker: none exists to another origin
  for (const p of ["/", "/phone/shim.js", "/styles.css", "/sw.js", "/phone/signin.js"]) {
    const r = await request(port, "GET", p, { headers: { Origin: PEER, Cookie: cookie } });
    assert.equal(r.status, 404, p); noCors(r);
  }
});

test("sign-out on Remove: a linked Mac's page ends its session here, the cookie clears, a stranger cannot", async (t) => {
  const { port, cookie, auth } = await serve(t);
  const id = cookie.split("=")[1];
  assert.equal((await request(port, "OPTIONS", "/auth/logout", { headers: { Origin: PEER, "Access-Control-Request-Method": "POST" } })).status, 204);
  assert.equal((await request(port, "POST", "/auth/logout", { headers: { Origin: STRANGER, "X-CR": "1", Cookie: cookie } })).status, 403);
  assert.equal((await request(port, "POST", "/auth/logout", { headers: { Origin: PEER, Cookie: cookie } })).status, 403, "without X-CR it is not the page");
  assert.ok(auth.session(id), "a refused sign-out ends nothing");
  const r = await request(port, "POST", "/auth/logout", { headers: { Origin: PEER, "X-CR": "1", Cookie: cookie } });
  assert.equal(r.status, 204);
  assert.equal(r.headers["access-control-allow-origin"], PEER);
  assert.match(String(r.headers["set-cookie"]), new RegExp("^" + COOKIE + "=; Path=/; Max-Age=0;"));
  assert.equal(auth.session(id), null);
  assert.equal((await request(port, "POST", "/api/snapshot", { headers: { Origin: PEER, "X-CR": "1", Cookie: cookie }, body: { args: [] } })).status, 401);
  // no session (already out, or never in): the same answer
  assert.equal((await request(port, "POST", "/auth/logout", { headers: { Origin: PEER, "X-CR": "1", Cookie: cookie } })).status, 204);
  assert.equal((await request(port, "POST", "/auth/logout", { headers: { Origin: PEER, "X-CR": "1" } })).status, 204);
});

test("endSession: ends one session, hands its passkey to the listeners (never undefined), the passkey stays paired", async () => {
  const made = makeAuth({ direct: true, peers: [PEER] });
  const { session } = await pair(made.auth, "t1", {});
  const heard = [];
  made.auth.onSignOut((one) => heard.push(one));
  const n = made.auth.count();
  assert.equal(made.auth.endSession(session.id), true);
  assert.equal(made.auth.session(session.id), null);
  assert.equal(heard.length, 1); assert.notEqual(heard[0], undefined);
  assert.equal(made.auth.count(), n);
  assert.equal(made.auth.endSession(session.id), false);
  assert.equal(made.auth.endSession(null), false);
  assert.equal(heard.length, 1);
});

test("direct on: a Mac that is not linked, or no longer linked, gets nothing", async (t) => {
  const { port, cookie, peers } = await serve(t);
  for (const o of [STRANGER, "https://laptop.example.ts.net.evil.com", "http://laptop.example.ts.net", "null"]) {
    const pre = await request(port, "OPTIONS", "/api/snapshot", { headers: { Origin: o } });
    assert.equal(pre.status, 405, o); noCors(pre);
    const call = await request(port, "POST", "/api/snapshot", { headers: { Origin: o, "X-CR": "1", Cookie: cookie }, body: { args: [] } });
    assert.equal(call.status, 403, o); noCors(call);
  }
  peers.length = 0; // Unlink
  const gone = await request(port, "POST", "/api/snapshot", { headers: { Origin: PEER, "X-CR": "1", Cookie: cookie }, body: { args: [] } });
  assert.equal(gone.status, 403); noCors(gone);
  const page = await request(port, "GET", "/", { headers: { Cookie: cookie } });
  assert.equal(page.headers["content-security-policy"].includes(PEER), false);
});

test("direct on: this Mac's own page is marked, carries its phone API id, and its CSP names the linked Macs", async (t) => {
  const { port, cookie } = await serve(t);
  const page = await request(port, "GET", "/", { headers: { Cookie: cookie } });
  assert.equal(page.headers["x-cr-page"], "app");
  assert.match(page.text, new RegExp(`<meta name="cr-phone-api" content="${D.phoneApi(ROUTES)}">`));
  assert.match(page.headers["content-security-policy"], new RegExp(`connect-src 'self' ${PEER} https://\\*\\.${TAILNET.replace(/\./g, "\\.")};`), "plus any Mac of the tailnet, for Add a Mac by name");
  assert.match(page.headers["content-security-policy"], /script-src 'self';/);
  const signin = await request(port, "GET", "/");
  assert.equal(signin.headers["x-cr-page"], undefined);
  const own = await request(port, "POST", "/api/snapshot", { headers: { Origin: ORIGIN, "X-CR": "1", Cookie: cookie }, body: { args: [] } });
  assert.equal(own.status, 200); noCors(own);
});

test("direct on: a sign-in from a linked Mac's page gets the tailnet passkeys and sets this Mac's own cookie", async (t) => {
  const { port } = await serve(t);
  const page = { Origin: PEER, "X-CR": "1" };
  const o = await request(port, "POST", "/auth/login", { headers: page, body: { step: "options", scope: "host" } });
  assert.deepEqual([o.json.rpId, o.json.scope], [TAILNET, "tailnet"]);
  const v = await request(port, "POST", "/auth/login", { headers: page, body: { step: "verify", response: { id: "t1", challenge: o.json.challenge, origin: PEER, rpId: TAILNET } } });
  assert.equal(v.status, 200);
  assert.match(String(v.headers["set-cookie"]), /^__Host-cr=[0-9a-f]{64}; Path=\/; Max-Age=\d+; HttpOnly; Secure; SameSite=Strict$/);
  assert.equal(v.headers["access-control-allow-origin"], PEER);
});

test("direct on: the worker is stamped on, with the app page's own files, and its version follows the linked Macs", async (t) => {
  const { port, peers } = await serve(t);
  const sw = await request(port, "GET", "/sw.js");
  assert.match(sw.text, /const DIRECT = true === true;/);
  const files = JSON.parse(/const APP_FILES_STAMP = (\[.*?\]);/.exec(sw.text)[1]);
  for (const p of ["/styles.css", "/phone/shim.js", "/phone/phone.js", "/lib/conn.js", "/vendor/marked.umd.js", "/addons/link/renderer.js"]) assert.ok(files.includes(p), p);
  assert.equal(files.some((p) => p.includes("..") || p.includes("nope") || p.startsWith("/api")), false);
  const v = (text) => /const VERSION = "([0-9a-f]{16})";/.exec(text)[1];
  peers.length = 0;
  assert.notEqual(v((await request(port, "GET", "/sw.js")).text), v(sw.text));
});

// ---------- the worker ----------

const req = (p, mode = "no-cors", method = "GET") => ({ url: ORIGIN + p, mode, method });
function fakeCaches() {
  const stores = new Map();
  const open = async (name) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const m = stores.get(name);
    return {
      addAll: async (reqs) => { for (const q of reqs) m.set(new URL(q.url).pathname, new Response("cached " + new URL(q.url).pathname)); },
      put: async (q, r) => { m.set(new URL(q.url).pathname, r); },
      match: async (q) => { const r = m.get(typeof q === "string" ? q : new URL(q.url).pathname); return r ? r.clone() : undefined; },
    };
  };
  return { open, keys: async () => [...stores.keys()], has: async (n) => stores.has(n), delete: async (n) => stores.delete(n), stores };
}
const appPage = (body = "app") => new Response(body, { status: 200, headers: { "X-CR-Page": "app" } });
const kept = (caches) => [...(caches.stores.get(SW.PREFIX + SW.VERSION) || new Map()).keys()].sort();

test("the worker, direct off: no static file is touched and no page is ever stored", async () => {
  assert.equal(SW.DIRECT, false); // unstamped
  for (const p of ["/styles.css", "/chat.js", "/phone/shim.js", "/addons/link/renderer.js"]) assert.equal(SW.route("GET", ORIGIN + p, "no-cors", ORIGIN), "pass", p);
  const caches = fakeCaches();
  const shell = SW.createShell({ fetch: async () => appPage(), caches, origin: ORIGIN });
  assert.equal(await (await shell.handle(req("/", "navigate"))).text(), "app");
  assert.equal(await shell.handle(req("/styles.css")), undefined);
  await shell.ensureApp();
  assert.deepEqual(kept(caches), []);
});

test("the worker, direct on: which requests are files", () => {
  const r = (p, mode = "no-cors", method = "GET") => SW.route(method, ORIGIN + p, mode, ORIGIN, true);
  for (const p of ["/styles.css", "/chat.js", "/phone/shim.js", "/themes/aquarium/draw.js", "/vendor/marked.umd.js", "/addons/link/renderer.js"]) assert.equal(r(p), "file", p);
  assert.equal(r("/"), "pass"); assert.equal(r("/", "navigate"), "page"); assert.equal(r("/lib/conn.js"), "shell");
  for (const p of ["/api/snapshot", "/api/file/" + "a".repeat(32), "/api/shot/t/0/a.png", "/api/events", "/auth/login", "/link/x.js", "/sw.js", "/phone/", "/other/x.js", "/styles.css?v=1", "/phone/../api/x.js"]) assert.equal(r(p), "pass", p);
  assert.equal(r("/styles.css", "no-cors", "POST"), "pass");
  assert.equal(SW.route("GET", PEER + "/styles.css", "no-cors", ORIGIN, true), "pass");
});

test("the worker, direct on: the Mac first and a 200 kept; the Mac gone, the kept copy; never the sign-in page or a refusal", async () => {
  const caches = fakeCaches();
  let up = true, page = appPage("app v1");
  const answers = { "/styles.css": () => new Response("css v1"), "/chat.js": () => new Response("no", { status: 401 }) };
  const shell = SW.createShell({ direct: true, caches, origin: ORIGIN, timeoutMs: 50,
    fetch: async (q) => { if (!up) throw new TypeError("gone"); const p = new URL(q.url).pathname; return p === "/" ? page : answers[p](); } });
  // signed out: the sign-in page passes through and is not kept
  page = new Response("sign in", { status: 200 });
  assert.equal(await (await shell.handle(req("/", "navigate"))).text(), "sign in");
  assert.deepEqual(kept(caches), []);
  page = appPage("app v1");
  assert.equal(await (await shell.handle(req("/", "navigate"))).text(), "app v1");
  assert.equal(await (await shell.handle(req("/styles.css"))).text(), "css v1");
  assert.equal((await shell.handle(req("/chat.js"))).status, 401);
  assert.deepEqual(kept(caches), ["/", "/styles.css"]);
  up = false;
  assert.equal(await (await shell.handle(req("/", "navigate"))).text(), "app v1");
  assert.equal(await (await shell.handle(req("/styles.css"))).text(), "css v1");
  assert.equal((await shell.handle(req("/chat.js"))).type, "error");
  // Tailscale's gateway answer counts as gone too
  up = true; page = new Response("bad gateway", { status: 502 });
  assert.equal(await (await shell.handle(req("/", "navigate"))).text(), "app v1");
});

test("the worker, direct on: no kept app page → the offline screen, as before", async () => {
  const caches = fakeCaches();
  const shell = SW.createShell({ direct: true, caches, origin: ORIGIN, fetch: async (q) => { if (new URL(q.url).pathname === "/") throw new TypeError("gone"); return new Response("x"); } });
  await shell.install();
  assert.equal(await (await shell.handle(req("/", "navigate"))).text(), "cached " + SW.OFFLINE);
});

test("the worker, direct on: the signed-in page's one ask keeps the app page and its file list; forgetting drops all of it", async () => {
  const caches = fakeCaches();
  const shell = SW.createShell({ direct: true, caches, origin: ORIGIN, appFiles: ["/styles.css", "/gone.js", "/chat.js"],
    fetch: async (q) => { const p = new URL(q.url).pathname; if (p === "/gone.js") throw new TypeError("x"); return p === "/" ? appPage() : new Response("f " + p); } });
  await shell.ensureApp();
  assert.deepEqual(kept(caches), ["/", "/chat.js", "/styles.css"]);
  await shell.clear();
  assert.deepEqual(await caches.keys(), []);
});

test("the worker, direct on: a signed-out ask keeps no page", async () => {
  const caches = fakeCaches();
  const shell = SW.createShell({ direct: true, caches, origin: ORIGIN, appFiles: [], fetch: async () => new Response("sign in") });
  await shell.ensureApp();
  assert.deepEqual(kept(caches), []);
});

// Pairing is the trust (his 2026-12-20 12:28 PM CST): a Mac not linked to the phone's home Mac trusts that home Mac's
// page once a phone was paired from it here, and stops when that phone is removed. Another tailnet never counts.
test("pairing is the trust: a pairing from an unlinked Mac's page saves its origin, which is trusted until Forget", async () => {
  const HOME = "https://church.example.ts.net";
  const { auth, store } = makeAuth({ peers: [] });
  assert.deepEqual(auth.trusted(), [ORIGIN]);
  const { code } = auth.openPairing();
  const o = await auth.registerOptions({ code });
  await auth.registerVerify({ response: { id: "c9", challenge: o.challenge, origin: HOME, rpId: TAILNET } }, { from: HOME });
  assert.equal(store.data.phoneCredentials[0].home, HOME);
  assert.deepEqual(auth.homes(), [HOME]);
  assert.deepEqual(auth.trusted(), [ORIGIN, HOME]);
  assert.equal(auth.forget("c9"), true);
  assert.deepEqual(auth.trusted(), [ORIGIN], "removed: trusted no more");
  // Another tailnet's page is never saved as a home, and its pairing fails the origin check.
  const p2 = auth.openPairing(), o2 = await auth.registerOptions({ code: p2.code });
  await assert.rejects(auth.registerVerify({ response: { id: "c8", challenge: o2.challenge, origin: "https://x.other-example.ts.net", rpId: TAILNET } }, { from: "https://x.other-example.ts.net" }));
  assert.deepEqual(auth.homes(), []);
});

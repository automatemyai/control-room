"use strict";
// The mail sidebar probe (probe.js): open without a session, framable by the mail app only, no data and no powers.
// It is answered by this add-on's door, so a Control Room without the add-on has no such route.
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("http");
const crypto = require("crypto");
const { handleProbe, PROBE_HTML, MISSIVE_JS } = require("../probe");
const { handleMissive } = require("../phone-missive");
const { createPhoneServer } = require("../../../main/phone/server");
const { createAuth } = require("../../../main/phone/auth");
const { RP_ID } = require("../../../../test/fixtures/phone-host");

function request(port, method, p, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, method, path: p, headers }, (res) => {
      let text = "";
      res.setEncoding("utf8");
      res.on("data", (d) => { text += d; });
      res.on("end", () => { let json = null; try { json = JSON.parse(text); } catch { /* not json */ } resolve({ status: res.statusCode, headers: res.headers, text, json }); });
    });
    req.on("error", reject);
    req.end();
  });
}

// The door alone, as the phone server calls it: anything it does not answer is a 404 here.
async function setup(t) {
  const server = http.createServer((req, res) => { if (!handleMissive(req, res, null)) { res.writeHead(404); res.end(); } });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => server.close());
  return server.address().port;
}

test("the probe: open without a session, framable by the mail app only, its one inline script hashed, the mail app's script allowed", async (t) => {
  const port = await setup(t);
  const r = await request(port, "GET", "/missive/probe");
  assert.equal(r.status, 200);
  assert.equal(r.text, PROBE_HTML);
  assert.match(r.headers["content-type"], /^text\/html/);
  assert.equal(r.headers["cache-control"], "no-store");
  const csp = r.headers["content-security-policy"];
  const fa = /frame-ancestors ([^;]+)/.exec(csp)[1].split(" ");
  assert.ok(fa.includes("https://mail.missiveapp.com") && fa.includes("https://integrations.missiveapp.com"));
  assert.ok(!fa.includes("*") && !fa.includes("'none'"), "never * (fails on iOS) and never 'none'");
  assert.match(csp, /default-src 'none'/);
  assert.doesNotMatch(/script-src[^;]*/.exec(csp)[0], /unsafe|\*/, "no unsafe or wildcard script source");
  const inline = /<script>([\s\S]*?)<\/script>/.exec(r.text)[1];
  const hash = "sha256-" + crypto.createHash("sha256").update(inline, "utf8").digest("base64");
  assert.match(csp, new RegExp(`script-src '${hash.replace(/[+/]/g, "\\$&")}' ${MISSIVE_JS.replace(/\./g, "\\.")};`));
  assert.ok(r.text.includes(`<script src="${MISSIVE_JS}"></script>`));
  assert.equal(r.headers["set-cookie"], undefined, "the page itself sets no cookie");
  // Only GET: nothing to post to.
  assert.equal(handleProbe({ url: "/missive/probe", method: "POST", headers: {} }, {}), false);
  assert.notEqual((await request(port, "POST", "/missive/probe")).status, 200);
});

test("the probe's cookie check: value 1, SameSite=None; Secure, scoped to the probe; reports only whether it came back", async (t) => {
  const port = await setup(t);
  const first = await request(port, "GET", "/missive/probe/cookie");
  assert.equal(first.status, 200);
  assert.deepEqual(first.json, { back: false });
  const set = String(first.headers["set-cookie"]);
  assert.match(set, /^cr-probe=1; Path=\/missive\/probe; Max-Age=600; Secure; SameSite=None$/);
  assert.doesNotMatch(set, /HttpOnly/, "the page must be able to read it back");
  const second = await request(port, "GET", "/missive/probe/cookie", { Cookie: "cr-probe=1" });
  assert.deepEqual(second.json, { back: true });
  assert.equal(second.headers["set-cookie"], undefined);
  assert.match(second.headers["content-security-policy"], /frame-ancestors https:\/\/mail\.missiveapp\.com/);
});

test("the probe holds no Control Room data hooks: no API, no stream, no lanes, no ids", () => {
  const { AGENTS } = require("../../../../test/fixtures/roster");
  for (const hook of ["/api/", "EventSource", "window.cr", "/phone/", "shim.js", "__Host-cr", "X-CR", "snapshot", "postMessage",
    "localStorage", "sessionStorage", "storeSet", "storeGet", "credentials.create", "credentials.get", "innerHTML", "ids[", "ids.join", "ids.map"]) {
    assert.ok(!PROBE_HTML.includes(hook), "probe holds " + hook);
  }
  for (const name of AGENTS.flatMap((a) => [a.key, a.name])) {
    if (name === "Control Room") continue; // the app's own name, also one sample lane's
    if (typeof name === "string" && name.length > 2) assert.ok(!new RegExp(`\\b${name}\\b`).test(PROBE_HTML), "probe names " + name);
  }
  // Every fetch goes to the probe's own cookie check, nowhere else.
  const fetches = [...PROBE_HTML.matchAll(/fetch\("([^"]*)"/g)].map((m) => m[1]);
  assert.ok(fetches.length > 0 && fetches.every((u) => u === "/missive/probe/cookie"), fetches.join());
  // Scripts: the mail app's own, and the one inline script.
  const srcs = [...PROBE_HTML.matchAll(/<script src="([^"]*)"/g)].map((m) => m[1]);
  assert.deepEqual(srcs, [MISSIVE_JS]);
});

test("the probe lives behind the mail door: the phone server answers it only when the door is handed in", async (t) => {
  const auth = createAuth({ rpID: RP_ID, store: { get: () => undefined, set: () => {} }, webauthn: {}, log: () => {} });
  const start = async (mailDoor) => {
    const s = createPhoneServer({ api: {}, auth, mailDoor, port: 0, log: () => {} });
    const { port } = await s.listen();
    t.after(() => s.close());
    return port;
  };
  const off = await start(null), on = await start((req, res) => handleMissive(req, res, null));
  assert.notEqual((await request(off, "GET", "/missive/probe")).status, 200, "no add-on, no probe");
  assert.equal((await request(on, "GET", "/missive/probe")).status, 200);
  for (const p of ["/missive/probe/x", "/missive/probe/"]) {
    const r = await request(on, "GET", p);
    assert.notEqual(r.status, 200, p);
    assert.match(r.headers["content-security-policy"], /frame-ancestors 'none'/, p);
  }
});
